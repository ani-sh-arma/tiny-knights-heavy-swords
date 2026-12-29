import type { GameEvent, SurfaceMaterial } from '../types.ts';

type AudioContextCtor = new () => AudioContext;

interface MelodyStep {
  note: number | null; // MIDI note number
  bass: number | null; // MIDI note number
  kick: number; // 0..1 velocity
  tamb: number; // 0..1 velocity
}

const DEFAULT_VIEW_WIDTH_METERS = 22;
const NORMAL_BPM = 126;
const HEIST_BPM = 150;
const MUSIC_BASE_GAIN = 0.16;
const SFX_BASE_GAIN = 0.85;
const MASTER_BASE_GAIN = 0.85;

// Per-channel minimum intervals (seconds) to avoid clipping during pileups/tumbles
const COOLDOWN_CLATTER = 0.045;
const COOLDOWN_FOOTSTEP = 0.055;
const COOLDOWN_WHOOSH = 0.08;
const COOLDOWN_CLASH = 0.032;
const COOLDOWN_HIT = 0.032;

// 32 eighth-note steps (4 bars of 4/4) in D Dorian — jaunty medieval heist loop
// D4=62, E4=64, F4=65, G4=67, A4=69, B4=71, C5=72, D5=74, E5=76, F5=77
// D2=38, G2=43, A2=45, C3=48, D3=50, F3=53, G3=55, A3=57
const MEDIEVAL_SEQUENCE: readonly MelodyStep[] = [
  // Bar 1 (D Dorian home)
  { note: 62, bass: 38, kick: 0.9, tamb: 0.0 },
  { note: 65, bass: null, kick: 0.0, tamb: 0.45 },
  { note: 69, bass: 45, kick: 0.0, tamb: 0.0 },
  { note: 67, bass: null, kick: 0.55, tamb: 0.55 },
  { note: 69, bass: 38, kick: 0.75, tamb: 0.0 },
  { note: 72, bass: null, kick: 0.0, tamb: 0.45 },
  { note: 74, bass: 50, kick: 0.5, tamb: 0.0 },
  { note: 69, bass: null, kick: 0.0, tamb: 0.6 },
  // Bar 2 (C major bounce)
  { note: 72, bass: 48, kick: 0.9, tamb: 0.0 },
  { note: 69, bass: null, kick: 0.0, tamb: 0.45 },
  { note: 67, bass: 43, kick: 0.0, tamb: 0.0 },
  { note: 64, bass: null, kick: 0.55, tamb: 0.55 },
  { note: 65, bass: 48, kick: 0.75, tamb: 0.0 },
  { note: 67, bass: null, kick: 0.0, tamb: 0.45 },
  { note: 69, bass: 45, kick: 0.45, tamb: 0.0 },
  { note: null, bass: null, kick: 0.35, tamb: 0.65 },
  // Bar 3 (lift to upper Dorian)
  { note: 74, bass: 38, kick: 0.95, tamb: 0.0 },
  { note: 76, bass: null, kick: 0.0, tamb: 0.48 },
  { note: 77, bass: 45, kick: 0.0, tamb: 0.0 },
  { note: 74, bass: null, kick: 0.55, tamb: 0.58 },
  { note: 71, bass: 43, kick: 0.78, tamb: 0.0 },
  { note: 67, bass: null, kick: 0.0, tamb: 0.48 },
  { note: 69, bass: 43, kick: 0.5, tamb: 0.0 },
  { note: 71, bass: null, kick: 0.0, tamb: 0.62 },
  // Bar 4 (cadence back to D)
  { note: 72, bass: 48, kick: 0.9, tamb: 0.0 },
  { note: 69, bass: null, kick: 0.0, tamb: 0.45 },
  { note: 67, bass: 45, kick: 0.35, tamb: 0.0 },
  { note: 65, bass: null, kick: 0.6, tamb: 0.58 },
  { note: 64, bass: 45, kick: 0.8, tamb: 0.0 },
  { note: 62, bass: null, kick: 0.0, tamb: 0.5 },
  { note: 62, bass: 38, kick: 0.65, tamb: 0.0 },
  { note: 65, bass: 45, kick: 0.4, tamb: 0.7 },
];

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private disposed = false;

  private lastPlayTimes = new Map<string, number>();
  private pendingTimers = new Set<number>();

  // Procedural music sequencer state
  private musicPlaying = false;
  private carryingLoot = false;
  private currentBpm = NORMAL_BPM;
  private stepIndex = 0;
  private stepAccumulator = 0;
  private activeMusicSources = new Set<AudioScheduledSourceNode>();

  public unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return;

      try {
        const ctx = new Ctor();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-14, ctx.currentTime);
        compressor.knee.setValueAtTime(18, ctx.currentTime);
        compressor.ratio.setValueAtTime(6, ctx.currentTime);
        compressor.attack.setValueAtTime(0.004, ctx.currentTime);
        compressor.release.setValueAtTime(0.15, ctx.currentTime);

        const masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(this.muted ? 0 : MASTER_BASE_GAIN, ctx.currentTime);

        const sfxGain = ctx.createGain();
        sfxGain.gain.setValueAtTime(SFX_BASE_GAIN, ctx.currentTime);

        const musicGain = ctx.createGain();
        musicGain.gain.setValueAtTime(this.musicPlaying ? MUSIC_BASE_GAIN : 0, ctx.currentTime);

        sfxGain.connect(compressor);
        musicGain.connect(compressor);
        compressor.connect(masterGain);
        masterGain.connect(ctx.destination);

        this.ctx = ctx;
        this.compressor = compressor;
        this.masterGain = masterGain;
        this.sfxGain = sfxGain;
        this.musicGain = musicGain;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 1.5);
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    if (this.musicPlaying && this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(MUSIC_BASE_GAIN, this.ctx.currentTime, 0.04);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_BASE_GAIN, this.ctx.currentTime, 0.015);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public startMusic(): void {
    if (this.disposed) return;
    this.musicPlaying = true;
    this.stepAccumulator = 0;
    if (this.ctx && this.musicGain) {
      this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.musicGain.gain.setTargetAtTime(MUSIC_BASE_GAIN, this.ctx.currentTime, 0.06);
    }
  }

  public stopMusic(): void {
    this.musicPlaying = false;
    this.stepAccumulator = 0;
    if (this.ctx && this.musicGain) {
      const now = this.ctx.currentTime;
      this.musicGain.gain.cancelScheduledValues(now);
      this.musicGain.gain.setTargetAtTime(0, now, 0.03);
    }
    for (const src of this.activeMusicSources) {
      try {
        src.stop();
      } catch {
        // Already stopped
      }
      try {
        src.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.activeMusicSources.clear();
  }

  public setHeistTension(carryingLoot: boolean): void {
    this.carryingLoot = carryingLoot;
  }

  public update(dt: number): void {
    if (this.disposed || !this.musicPlaying) return;
    const safeDt = clamp(dt, 0, 0.1);

    const targetBpm = this.carryingLoot ? HEIST_BPM : NORMAL_BPM;
    const blend = 1 - Math.exp(-safeDt * 3.5);
    this.currentBpm += (targetBpm - this.currentBpm) * blend;

    const ctx = this.ctx;
    if (!ctx || !this.musicGain || ctx.state !== 'running') return;

    const stepDuration = 60 / this.currentBpm / 2; // eighth-note steps
    this.stepAccumulator += safeDt;

    // Catch up at most 2 steps to prevent bursts after tab switch
    let stepsTriggered = 0;
    while (this.stepAccumulator >= stepDuration && stepsTriggered < 2) {
      this.stepAccumulator -= stepDuration;
      this.playMusicStep(ctx, this.musicGain, this.stepIndex, stepDuration);
      this.stepIndex = (this.stepIndex + 1) % MEDIEVAL_SEQUENCE.length;
      stepsTriggered += 1;
    }
  }

  public playEvent(
    event: GameEvent,
    cameraX: number,
    viewWidthMeters: number = DEFAULT_VIEW_WIDTH_METERS,
  ): void {
    if (this.disposed || this.muted) return;
    const ctx = this.ctx;
    const sfxGain = this.sfxGain;
    if (!ctx || !sfxGain || ctx.state !== 'running') return;

    const halfWidth =
      Number.isFinite(viewWidthMeters) && viewWidthMeters > 0
        ? viewWidthMeters * 0.5
        : DEFAULT_VIEW_WIDTH_METERS * 0.5;
    const pan = clamp((event.x - cameraX) / halfWidth, -0.85, 0.85);
    const intensity = clamp(event.intensity, 0.15, 1.5);
    const now = ctx.currentTime;

    switch (event.type) {
      case 'clash':
        if (!this.allowRateLimited('clash', now, COOLDOWN_CLASH)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthClash(ctx, dest, now, intensity, false));
        break;
      case 'boltParry':
        if (!this.allowRateLimited('clash', now, COOLDOWN_CLASH)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthClash(ctx, dest, now, intensity, true));
        break;
      case 'hit':
        if (!this.allowRateLimited('hit', now, COOLDOWN_HIT)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthHit(ctx, dest, now, intensity, false, false));
        break;
      case 'headshot':
        if (!this.allowRateLimited('hit', now, COOLDOWN_HIT)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthHit(ctx, dest, now, intensity, true, false));
        break;
      case 'friendlyFire':
        if (!this.allowRateLimited('hit', now, COOLDOWN_HIT)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthHit(ctx, dest, now, intensity, false, true));
        break;
      case 'disarm':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthDisarm(ctx, dest, now, intensity));
        break;
      case 'clatter':
        if (!this.allowRateLimited('clatter', now, COOLDOWN_CLATTER)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) =>
          this.synthSurfaceTap(ctx, dest, now, intensity, event.material ?? 'metal', true),
        );
        break;
      case 'footstep':
        if (!this.allowRateLimited('footstep', now, COOLDOWN_FOOTSTEP)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) =>
          this.synthSurfaceTap(ctx, dest, now, intensity, event.material ?? 'stone', false),
        );
        break;
      case 'whoosh':
        if (!this.allowRateLimited('whoosh', now, COOLDOWN_WHOOSH)) return;
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthWhoosh(ctx, dest, now, intensity));
        break;
      case 'crateBreak':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthCrateBreak(ctx, dest, now, intensity));
        break;
      case 'ropeSnap':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthRopeSnap(ctx, dest, now, intensity));
        break;
      case 'chandelierDrop':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthChandelierDrop(ctx, dest, now, intensity));
        break;
      case 'kick':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthKick(ctx, dest, now, intensity));
        break;
      case 'boltFire':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthBoltFire(ctx, dest, now, intensity));
        break;
      case 'lootGrab':
        this.playWithPan(ctx, sfxGain, pan * 0.5, (dest) => this.synthLootGrab(ctx, dest, now));
        break;
      case 'lootDrop':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthLootDrop(ctx, dest, now, intensity));
        break;
      case 'tunnelWarn':
        this.playWithPan(ctx, sfxGain, pan * 0.4, (dest) => this.synthTunnelWarn(ctx, dest, now));
        break;
      case 'drawbridgeTrip':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthDrawbridgeTrip(ctx, dest, now));
        break;
      case 'ko':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthKo(ctx, dest, now, intensity));
        break;
      case 'ringout':
        this.playWithPan(ctx, sfxGain, pan, (dest) => this.synthRingout(ctx, dest, now));
        break;
      case 'stageClear':
        this.synthStageClear(ctx, sfxGain, now);
        break;
      default: {
        const _exhaustive: never = event.type;
        void _exhaustive;
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopMusic();
    this.lastPlayTimes.clear();
    if (typeof window !== 'undefined') {
      for (const timerId of this.pendingTimers) {
        window.clearTimeout(timerId);
      }
    }
    this.pendingTimers.clear();
    this.noiseBuffer = null;

    const nodes: Array<AudioNode | null> = [
      this.musicGain,
      this.sfxGain,
      this.compressor,
      this.masterGain,
    ];
    for (const node of nodes) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
    }
    this.musicGain = null;
    this.sfxGain = null;
    this.compressor = null;
    this.masterGain = null;

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }

  // ---------------------------------------------------------------------------
  // Routing & Helpers
  // ---------------------------------------------------------------------------

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private allowRateLimited(key: string, now: number, cooldownSec: number): boolean {
    const prev = this.lastPlayTimes.get(key);
    if (prev !== undefined && now - prev < cooldownSec) {
      return false;
    }
    this.lastPlayTimes.set(key, now);
    return true;
  }

  private playWithPan(
    ctx: AudioContext,
    sfxGain: GainNode,
    pan: number,
    builder: (dest: AudioNode) => void,
  ): void {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, ctx.currentTime);
      panner.connect(sfxGain);
      builder(panner);
      // Disconnect panner after voices have settled
      this.scheduleDisconnect(panner, 2.2);
    } else {
      builder(sfxGain);
    }
  }

  private scheduleDisconnect(node: AudioNode, delaySec: number): void {
    if (typeof window === 'undefined') return;
    const timerId = window.setTimeout(() => {
      this.pendingTimers.delete(timerId);
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }, delaySec * 1000);
    this.pendingTimers.add(timerId);
  }

  private spawnNoise(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    gainPeak: number,
    attack = 0.004,
    trackAsMusic = false,
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, startTime);
    filter.frequency.setValueAtTime(Math.max(40, freqStart), startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startTime + duration);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(attack, duration * 0.4));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    const offset = randomRange(0, Math.max(0.01, this.noiseBuffer.duration - duration - 0.02));
    if (trackAsMusic) this.trackMusicSource(src);
    src.onended = () => {
      if (trackAsMusic) this.activeMusicSources.delete(src);
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
    src.start(startTime, offset, duration + 0.02);
  }

  private trackMusicSource(src: AudioScheduledSourceNode): void {
    this.activeMusicSources.add(src);
  }

  private cleanupOnEnd(src: AudioScheduledSourceNode, nodes: AudioNode[], isMusic = false): void {
    if (isMusic) this.trackMusicSource(src);
    src.onended = () => {
      if (isMusic) this.activeMusicSources.delete(src);
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // SFX Synthesizers
  // ---------------------------------------------------------------------------

  /** Inharmonic FM bell synthesis for steel-on-steel clashes & bolt parries. */
  private synthClash(
    ctx: AudioContext,
    dest: AudioNode,
    now: number,
    intensity: number,
    isBoltParry: boolean,
  ): void {
    const level = clamp(intensity, 0.25, 1.35);
    const baseFreq = (isBoltParry ? 740 : 520) + level * 210 + randomRange(-28, 35);
    const ringDuration = 0.26 + level * 0.28;

    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(baseFreq, now);
    carrier.frequency.exponentialRampToValueAtTime(baseFreq * 0.96, now + ringDuration);

    // Classic inharmonic bell ratios ~2.76x and ~5.4x
    const mod1 = ctx.createOscillator();
    mod1.type = 'sine';
    mod1.frequency.setValueAtTime(baseFreq * 2.76, now);

    const mod1Gain = ctx.createGain();
    const mod1Depth = baseFreq * (0.9 + level * 1.4);
    mod1Gain.gain.setValueAtTime(mod1Depth, now);
    mod1Gain.gain.exponentialRampToValueAtTime(1, now + ringDuration * 0.55);

    const mod2 = ctx.createOscillator();
    mod2.type = 'sine';
    mod2.frequency.setValueAtTime(baseFreq * 5.4, now);

    const mod2Gain = ctx.createGain();
    const mod2Depth = baseFreq * (0.45 + level * 0.95);
    mod2Gain.gain.setValueAtTime(mod2Depth, now);
    mod2Gain.gain.exponentialRampToValueAtTime(1, now + ringDuration * 0.28);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.32 * level, now + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, now + ringDuration);

    mod1.connect(mod1Gain);
    mod2.connect(mod2Gain);
    mod1Gain.connect(carrier.frequency);
    mod2Gain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(dest);

    this.cleanupOnEnd(carrier, [carrier, mod1, mod1Gain, mod2, mod2Gain, env]);
    carrier.start(now);
    mod1.start(now);
    mod2.start(now);
    carrier.stop(now + ringDuration + 0.03);
    mod1.stop(now + ringDuration + 0.03);
    mod2.stop(now + ringDuration + 0.03);

    // Metallic spark burst transient
    this.spawnNoise(ctx, dest, now, 0.055, 'highpass', 2400 + level * 1200, 4800, 1.5, 0.2 * level, 0.002);

    if (isBoltParry) {
      // Extra crisp upward deflection zing
      const zing = ctx.createOscillator();
      zing.type = 'triangle';
      zing.frequency.setValueAtTime(1180, now + 0.01);
      zing.frequency.exponentialRampToValueAtTime(2650, now + 0.12);
      const zingGain = ctx.createGain();
      zingGain.gain.setValueAtTime(0.0001, now + 0.01);
      zingGain.gain.linearRampToValueAtTime(0.14 * level, now + 0.016);
      zingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      zing.connect(zingGain);
      zingGain.connect(dest);
      this.cleanupOnEnd(zing, [zing, zingGain]);
      zing.start(now + 0.01);
      zing.stop(now + 0.15);
    }
  }

  private synthHit(
    ctx: AudioContext,
    dest: AudioNode,
    now: number,
    intensity: number,
    isHeadshot: boolean,
    isFriendlyFire: boolean,
  ): void {
    const level = clamp(intensity, 0.25, 1.35);

    // Heavy metallic/armor thud
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    const startFreq = isFriendlyFire ? 130 : isHeadshot ? 195 : 165;
    thud.frequency.setValueAtTime(startFreq + level * 35, now);
    thud.frequency.exponentialRampToValueAtTime(38, now + 0.16);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.42 * level, now + 0.004);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    thud.connect(thudGain);
    thudGain.connect(dest);
    this.cleanupOnEnd(thud, [thud, thudGain]);
    thud.start(now);
    thud.stop(now + 0.2);

    // Filtered crunch transient
    const crunchFreq = isFriendlyFire ? 540 : 950 + level * 420;
    this.spawnNoise(ctx, dest, now, 0.095, 'bandpass', crunchFreq, 380, 1.6, 0.34 * level, 0.003);

    if (isHeadshot) {
      // Bright hollow helmet-pop ping!
      const pingFreqs = [1180 + randomRange(-40, 40), 1920 + randomRange(-60, 60)];
      for (let i = 0; i < pingFreqs.length; i++) {
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'sine' : 'triangle';
        const f = pingFreqs[i];
        osc.frequency.setValueAtTime(f * 0.94, now);
        osc.frequency.exponentialRampToValueAtTime(f * 1.12, now + 0.035);
        osc.frequency.exponentialRampToValueAtTime(f * 1.02, now + 0.26);

        const g = ctx.createGain();
        const peak = (i === 0 ? 0.24 : 0.13) * level;
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(peak, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

        osc.connect(g);
        g.connect(dest);
        this.cleanupOnEnd(osc, [osc, g]);
        osc.start(now);
        osc.stop(now + 0.3);
      }
    } else if (isFriendlyFire) {
      // Dull comical bronze clonk
      const clonk = ctx.createOscillator();
      clonk.type = 'sine';
      clonk.frequency.setValueAtTime(310, now + 0.01);
      clonk.frequency.exponentialRampToValueAtTime(220, now + 0.14);
      const clonkGain = ctx.createGain();
      clonkGain.gain.setValueAtTime(0.0001, now + 0.01);
      clonkGain.gain.linearRampToValueAtTime(0.18 * level, now + 0.015);
      clonkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      clonk.connect(clonkGain);
      clonkGain.connect(dest);
      this.cleanupOnEnd(clonk, [clonk, clonkGain]);
      clonk.start(now + 0.01);
      clonk.stop(now + 0.17);
    }
  }

  private synthDisarm(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.5, 1.3);

    // Double metallic rattle
    const offsets = [0, 0.052];
    for (let i = 0; i < offsets.length; i++) {
      const t = now + offsets[i];
      const f = i === 0 ? 880 : 1240;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t);
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(f * 2.76, t);
      const modG = ctx.createGain();
      modG.gain.setValueAtTime(f * 1.4, t);
      modG.gain.exponentialRampToValueAtTime(1, t + 0.12);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.24 * level, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

      mod.connect(modG);
      modG.connect(osc.frequency);
      osc.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, mod, modG, g]);
      osc.start(t);
      mod.start(t);
      osc.stop(t + 0.2);
      mod.stop(t + 0.2);
    }

    // Spinning zing
    const zing = ctx.createOscillator();
    zing.type = 'triangle';
    zing.frequency.setValueAtTime(760, now + 0.03);
    zing.frequency.exponentialRampToValueAtTime(2200, now + 0.16);
    zing.frequency.exponentialRampToValueAtTime(1180, now + 0.34);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(26, now + 0.03);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(85, now + 0.03);

    const zingGain = ctx.createGain();
    zingGain.gain.setValueAtTime(0.0001, now + 0.03);
    zingGain.gain.linearRampToValueAtTime(0.16 * level, now + 0.045);
    zingGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);

    lfo.connect(lfoGain);
    lfoGain.connect(zing.frequency);
    zing.connect(zingGain);
    zingGain.connect(dest);
    this.cleanupOnEnd(zing, [zing, lfo, lfoGain, zingGain]);
    zing.start(now + 0.03);
    lfo.start(now + 0.03);
    zing.stop(now + 0.38);
    lfo.stop(now + 0.38);

    this.spawnNoise(ctx, dest, now, 0.08, 'highpass', 3000, 5400, 1.8, 0.16 * level, 0.002);
  }

  private synthSurfaceTap(
    ctx: AudioContext,
    dest: AudioNode,
    now: number,
    intensity: number,
    material: SurfaceMaterial,
    isClatter: boolean,
  ): void {
    const level = clamp(intensity, 0.15, 1.2) * (isClatter ? 0.72 : 0.38);
    const jitter = randomRange(0.84, 1.22);

    if (material === 'metal' || material === 'gear') {
      this.spawnNoise(ctx, dest, now, isClatter ? 0.075 : 0.045, 'bandpass', 2100 * jitter, 980, 3.2, 0.22 * level, 0.002);
      const pingFreq = (isClatter ? 760 : 540) * jitter;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(pingFreq, now);
      osc.frequency.exponentialRampToValueAtTime(pingFreq * 0.92, now + (isClatter ? 0.11 : 0.055));

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(pingFreq * 2.41, now);

      const g = ctx.createGain();
      const dur = isClatter ? 0.12 : 0.06;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.18 * level, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(g);
      osc2.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, osc2, g]);
      osc.start(now);
      osc2.start(now);
      osc.stop(now + dur + 0.01);
      osc2.stop(now + dur + 0.01);
    } else if (material === 'wood' || material === 'train') {
      this.spawnNoise(ctx, dest, now, isClatter ? 0.065 : 0.04, 'bandpass', 460 * jitter, 180, 2.4, 0.24 * level, 0.002);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const f = (isClatter ? 210 : 145) * jitter;
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.55, now + 0.065);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.24 * level, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      osc.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, g]);
      osc.start(now);
      osc.stop(now + 0.085);
    } else {
      // stone / tunnel
      this.spawnNoise(ctx, dest, now, isClatter ? 0.06 : 0.038, 'bandpass', 1050 * jitter, 320, 1.8, 0.2 * level, 0.002);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime((isClatter ? 175 : 115) * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.05);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.18 * level, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.058);
      osc.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, g]);
      osc.start(now);
      osc.stop(now + 0.065);
    }
  }

  private synthWhoosh(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    if (!this.noiseBuffer) return;
    const level = clamp(intensity, 0.2, 1.3);
    const dur = 0.14 + (1.3 - Math.min(level, 1.1)) * 0.09;
    const peakFreq = 460 + level * 820;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.2, now);
    filter.frequency.setValueAtTime(peakFreq * 0.42, now);
    filter.frequency.exponentialRampToValueAtTime(peakFreq, now + dur * 0.38);
    filter.frequency.exponentialRampToValueAtTime(peakFreq * 0.32, now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24 * level, now + dur * 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    const offset = randomRange(0, Math.max(0.01, this.noiseBuffer.duration - dur - 0.02));
    this.cleanupOnEnd(src, [src, filter, gain]);
    src.start(now, offset, dur + 0.02);
  }

  private synthCrateBreak(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.4, 1.3);
    // Low woody thud
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(145, now);
    thud.frequency.exponentialRampToValueAtTime(46, now + 0.16);
    const thudG = ctx.createGain();
    thudG.gain.setValueAtTime(0.0001, now);
    thudG.gain.linearRampToValueAtTime(0.36 * level, now + 0.004);
    thudG.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    thud.connect(thudG);
    thudG.connect(dest);
    this.cleanupOnEnd(thud, [thud, thudG]);
    thud.start(now);
    thud.stop(now + 0.2);

    // Snappy wood crackle bursts
    const burstCount = 4;
    for (let i = 0; i < burstCount; i++) {
      const t = now + i * randomRange(0.016, 0.032);
      const freq = randomRange(900, 2600);
      this.spawnNoise(ctx, dest, t, randomRange(0.03, 0.055), 'bandpass', freq, freq * 0.45, 2.5, 0.26 * level * (1 - i * 0.14), 0.002);
    }
  }

  private synthRopeSnap(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.45, 1.3);
    // Sharp whip twang
    const twang = ctx.createOscillator();
    twang.type = 'sawtooth';
    twang.frequency.setValueAtTime(1320, now);
    twang.frequency.exponentialRampToValueAtTime(195, now + 0.16);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, now);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.16);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28 * level, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    twang.connect(filter);
    filter.connect(g);
    g.connect(dest);
    this.cleanupOnEnd(twang, [twang, filter, g]);
    twang.start(now);
    twang.stop(now + 0.2);

    // Crisp fiber snap transient
    this.spawnNoise(ctx, dest, now, 0.045, 'highpass', 1800, 4200, 1.2, 0.28 * level, 0.001);
  }

  private synthChandelierDrop(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.6, 1.4);

    // Deep booming impact
    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(98, now);
    boom.frequency.exponentialRampToValueAtTime(28, now + 0.45);
    const boomG = ctx.createGain();
    boomG.gain.setValueAtTime(0.0001, now);
    boomG.gain.linearRampToValueAtTime(0.5 * level, now + 0.008);
    boomG.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
    boom.connect(boomG);
    boomG.connect(dest);
    this.cleanupOnEnd(boom, [boom, boomG]);
    boom.start(now);
    boom.stop(now + 0.5);

    this.spawnNoise(ctx, dest, now, 0.34, 'lowpass', 920, 180, 1.2, 0.36 * level, 0.005);

    // Dramatic crashing chain clatter
    for (let i = 0; i < 6; i++) {
      const t = now + i * randomRange(0.024, 0.044);
      const base = randomRange(620, 1750);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, t);
      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(base * 2.76, t);
      const modG = ctx.createGain();
      modG.gain.setValueAtTime(base * 1.6, t);
      modG.gain.exponentialRampToValueAtTime(1, t + 0.14);
      const g = ctx.createGain();
      const peak = 0.2 * level * (1 - i * 0.1);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

      mod.connect(modG);
      modG.connect(osc.frequency);
      osc.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, mod, modG, g]);
      osc.start(t);
      mod.start(t);
      osc.stop(t + 0.2);
      mod.stop(t + 0.2);
    }
  }

  private synthKick(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.35, 1.3);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(185, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.12);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.38 * level, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc.connect(g);
    g.connect(dest);
    this.cleanupOnEnd(osc, [osc, g]);
    osc.start(now);
    osc.stop(now + 0.15);

    this.spawnNoise(ctx, dest, now, 0.045, 'bandpass', 620, 260, 1.4, 0.18 * level, 0.002);
  }

  private synthBoltFire(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.4, 1.2);
    const twang = ctx.createOscillator();
    twang.type = 'triangle';
    twang.frequency.setValueAtTime(510, now);
    twang.frequency.exponentialRampToValueAtTime(145, now + 0.09);
    twang.frequency.exponentialRampToValueAtTime(192, now + 0.16);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28 * level, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    twang.connect(g);
    g.connect(dest);
    this.cleanupOnEnd(twang, [twang, g]);
    twang.start(now);
    twang.stop(now + 0.18);

    this.spawnNoise(ctx, dest, now, 0.035, 'highpass', 2200, 4400, 1.8, 0.16 * level, 0.001);
  }

  private synthLootGrab(ctx: AudioContext, dest: AudioNode, now: number): void {
    // Ascending golden harp/lute arpeggio (D major sparkle)
    const notes = [74, 78, 81, 86, 88]; // D5, F#5, A5, D6, E6
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.055;
      const freq = midiToFreq(notes[i]);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      const overtone = ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(freq * 2, t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(i === notes.length - 1 ? 0.24 : 0.18, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);

      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.35, t);

      osc.connect(g);
      overtone.connect(oGain);
      oGain.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, overtone, oGain, g]);
      osc.start(t);
      overtone.start(t);
      osc.stop(t + 0.44);
      overtone.stop(t + 0.44);
    }
  }

  private synthLootDrop(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.4, 1.3);
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(108, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.22);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.38 * level, now + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    thud.connect(g);
    g.connect(dest);
    this.cleanupOnEnd(thud, [thud, g]);
    thud.start(now);
    thud.stop(now + 0.26);

    this.spawnNoise(ctx, dest, now, 0.12, 'lowpass', 380, 120, 1.1, 0.24 * level, 0.004);
  }

  private synthTunnelWarn(ctx: AudioContext, dest: AudioNode, now: number): void {
    // Low brass train horn blast: two detuned sawtooth oscillators through warm lowpass filter
    const dur = 0.62;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(146.83, now); // D3

    const osc2 = ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(148.1, now); // Slightly detuned D3 for rich brass beating

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(2.0, now);
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 0.09);
    filter.frequency.exponentialRampToValueAtTime(420, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.26, now + 0.055);
    g.gain.setValueAtTime(0.24, now + dur - 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(g);
    g.connect(dest);
    this.cleanupOnEnd(osc1, [osc1, osc2, filter, g]);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.03);
    osc2.stop(now + dur + 0.03);
  }

  private synthDrawbridgeTrip(ctx: AudioContext, dest: AudioNode, now: number): void {
    // Ratcheting wooden clanks
    const ratchetTimes = [0, 0.065, 0.12, 0.165];
    for (let i = 0; i < ratchetTimes.length; i++) {
      const t = now + ratchetTimes[i];
      this.spawnNoise(ctx, dest, t, 0.04, 'bandpass', 520 + i * 95, 220, 2.8, 0.24, 0.002);
      const click = ctx.createOscillator();
      click.type = 'triangle';
      click.frequency.setValueAtTime(220 + i * 32, t);
      click.frequency.exponentialRampToValueAtTime(85, t + 0.045);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, t);
      cg.gain.linearRampToValueAtTime(0.22, t + 0.002);
      cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      click.connect(cg);
      cg.connect(dest);
      this.cleanupOnEnd(click, [click, cg]);
      click.start(t);
      click.stop(t + 0.06);
    }

    // Heavy chain release
    const releaseStart = now + 0.2;
    this.spawnNoise(ctx, dest, releaseStart, 0.28, 'bandpass', 2400, 1100, 2.2, 0.22, 0.008);
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(102, releaseStart + 0.06);
    thud.frequency.exponentialRampToValueAtTime(34, releaseStart + 0.34);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, releaseStart + 0.06);
    tg.gain.linearRampToValueAtTime(0.32, releaseStart + 0.075);
    tg.gain.exponentialRampToValueAtTime(0.0001, releaseStart + 0.36);
    thud.connect(tg);
    tg.connect(dest);
    this.cleanupOnEnd(thud, [thud, tg]);
    thud.start(releaseStart + 0.06);
    thud.stop(releaseStart + 0.38);
  }

  private synthKo(ctx: AudioContext, dest: AudioNode, now: number, intensity: number): void {
    const level = clamp(intensity, 0.6, 1.35);
    // Dramatic punchy boom
    const boom = ctx.createOscillator();
    boom.type = 'triangle';
    boom.frequency.setValueAtTime(160, now);
    boom.frequency.exponentialRampToValueAtTime(32, now + 0.38);

    const boomG = ctx.createGain();
    boomG.gain.setValueAtTime(0.0001, now);
    boomG.gain.linearRampToValueAtTime(0.46 * level, now + 0.005);
    boomG.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    boom.connect(boomG);
    boomG.connect(dest);
    this.cleanupOnEnd(boom, [boom, boomG]);
    boom.start(now);
    boom.stop(now + 0.44);

    // Metallic armor gong ring
    const gong = ctx.createOscillator();
    gong.type = 'sine';
    gong.frequency.setValueAtTime(330, now);
    const mod = ctx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(330 * 2.76, now);
    const modG = ctx.createGain();
    modG.gain.setValueAtTime(580, now);
    modG.gain.exponentialRampToValueAtTime(1, now + 0.38);

    const gongG = ctx.createGain();
    gongG.gain.setValueAtTime(0.0001, now);
    gongG.gain.linearRampToValueAtTime(0.24 * level, now + 0.003);
    gongG.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    mod.connect(modG);
    modG.connect(gong.frequency);
    gong.connect(gongG);
    gongG.connect(dest);
    this.cleanupOnEnd(gong, [gong, mod, modG, gongG]);
    gong.start(now);
    mod.start(now);
    gong.stop(now + 0.55);
    mod.stop(now + 0.55);

    this.spawnNoise(ctx, dest, now, 0.14, 'bandpass', 1200, 320, 1.3, 0.28 * level, 0.003);
  }

  private synthRingout(ctx: AudioContext, dest: AudioNode, now: number): void {
    // Classic falling whistle
    const whistle = ctx.createOscillator();
    whistle.type = 'sine';
    whistle.frequency.setValueAtTime(1380, now);
    whistle.frequency.exponentialRampToValueAtTime(220, now + 0.44);

    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.0001, now);
    wg.gain.linearRampToValueAtTime(0.22, now + 0.02);
    wg.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

    whistle.connect(wg);
    wg.connect(dest);
    this.cleanupOnEnd(whistle, [whistle, wg]);
    whistle.start(now);
    whistle.stop(now + 0.48);

    // Distant comedic thump
    const t = now + 0.44;
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(115, t);
    thump.frequency.exponentialRampToValueAtTime(34, t + 0.18);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, t);
    tg.gain.linearRampToValueAtTime(0.32, t + 0.006);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    thump.connect(tg);
    tg.connect(dest);
    this.cleanupOnEnd(thump, [thump, tg]);
    thump.start(t);
    thump.stop(t + 0.22);
  }

  private synthStageClear(ctx: AudioContext, dest: AudioNode, now: number): void {
    // Triumphant medieval brass/lute fanfare: D -> G -> A -> D major
    const chords: ReadonlyArray<{ time: number; dur: number; notes: readonly number[]; gain: number }> = [
      { time: 0.0, dur: 0.24, notes: [50, 57, 62, 66], gain: 0.12 },
      { time: 0.22, dur: 0.24, notes: [55, 59, 62, 67], gain: 0.13 },
      { time: 0.44, dur: 0.26, notes: [57, 61, 64, 69], gain: 0.13 },
      { time: 0.7, dur: 0.78, notes: [50, 57, 62, 66, 74], gain: 0.15 },
    ];

    for (const chord of chords) {
      const t = now + chord.time;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1600, t);
      filter.frequency.exponentialRampToValueAtTime(680, t + chord.dur);
      filter.connect(dest);
      this.scheduleDisconnect(filter, chord.time + chord.dur + 0.25);

      for (const midi of chord.notes) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(midiToFreq(midi), t);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(chord.gain, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + chord.dur);

        osc.connect(g);
        g.connect(filter);
        this.cleanupOnEnd(osc, [osc, g]);
        osc.start(t);
        osc.stop(t + chord.dur + 0.02);
      }
    }

    // Sparkly lute flourish over final chord
    const flourish = [74, 78, 81, 86];
    for (let i = 0; i < flourish.length; i++) {
      const t = now + 0.7 + i * 0.07;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(flourish[i]), t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(g);
      g.connect(dest);
      this.cleanupOnEnd(osc, [osc, g]);
      osc.start(t);
      osc.stop(t + 0.58);
    }
  }

  // ---------------------------------------------------------------------------
  // Procedural Medieval Step-Sequencer
  // ---------------------------------------------------------------------------

  private playMusicStep(
    ctx: AudioContext,
    dest: AudioNode,
    stepIdx: number,
    stepDuration: number,
  ): void {
    const step = MEDIEVAL_SEQUENCE[stepIdx];
    const t = ctx.currentTime + 0.01;

    if (step.note !== null) {
      this.playLuteNote(ctx, dest, t, midiToFreq(step.note), stepDuration * 1.6, 0.34);
    }

    if (step.bass !== null) {
      this.playBassDrone(ctx, dest, t, midiToFreq(step.bass), stepDuration * 2.4, 0.42);
    }

    if (step.kick > 0) {
      this.playFrameDrum(ctx, dest, t, step.kick * (this.carryingLoot ? 1.12 : 1.0));
    }

    if (this.carryingLoot) {
      // Energetic double-time tambourine!
      const mainTamb = step.tamb > 0 ? step.tamb : 0.38;
      this.playTambourine(ctx, dest, t, mainTamb * 0.95);
      this.playTambourine(ctx, dest, t + stepDuration * 0.5, 0.28);
    } else if (step.tamb > 0) {
      this.playTambourine(ctx, dest, t, step.tamb);
    }
  }

  private playLuteNote(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    freq: number,
    duration: number,
    volume: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'sawtooth';
    harmonic.frequency.setValueAtTime(freq, startTime);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.28, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(1.4, startTime);
    filter.frequency.setValueAtTime(freq * 4.2, startTime);
    filter.frequency.exponentialRampToValueAtTime(freq * 1.35, startTime + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(volume, startTime + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    harmonic.connect(harmonicGain);
    harmonicGain.connect(filter);
    filter.connect(env);
    env.connect(dest);

    this.cleanupOnEnd(osc, [osc, harmonic, harmonicGain, filter, env], true);
    this.trackMusicSource(harmonic);
    harmonic.onended = () => {
      this.activeMusicSources.delete(harmonic);
    };

    osc.start(startTime);
    harmonic.start(startTime);
    osc.stop(startTime + duration + 0.02);
    harmonic.stop(startTime + duration + 0.02);
  }

  private playBassDrone(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    freq: number,
    duration: number,
    volume: number,
  ): void {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);

    // Subtle fifth drone shimmer
    const fifth = ctx.createOscillator();
    fifth.type = 'sine';
    fifth.frequency.setValueAtTime(freq * 1.5, startTime);
    const fifthGain = ctx.createGain();
    fifthGain.gain.setValueAtTime(0.22, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, startTime);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(volume, startTime + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(filter);
    fifth.connect(fifthGain);
    fifthGain.connect(filter);
    filter.connect(env);
    env.connect(dest);

    this.cleanupOnEnd(osc, [osc, fifth, fifthGain, filter, env], true);
    this.trackMusicSource(fifth);
    fifth.onended = () => {
      this.activeMusicSources.delete(fifth);
    };

    osc.start(startTime);
    fifth.start(startTime);
    osc.stop(startTime + duration + 0.02);
    fifth.stop(startTime + duration + 0.02);
  }

  private playFrameDrum(ctx: AudioContext, dest: AudioNode, startTime: number, velocity: number): void {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(128, startTime);
    osc.frequency.exponentialRampToValueAtTime(54, startTime + 0.1);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.42 * velocity, startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.12);

    osc.connect(env);
    env.connect(dest);
    this.cleanupOnEnd(osc, [osc, env], true);
    osc.start(startTime);
    osc.stop(startTime + 0.13);
  }

  private playTambourine(ctx: AudioContext, dest: AudioNode, startTime: number, velocity: number): void {
    this.spawnNoise(ctx, dest, startTime, 0.055, 'highpass', 5800, 7400, 1.5, 0.24 * velocity, 0.002, true);
  }
}
