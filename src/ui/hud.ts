import type { HeistScore, HudSnapshot, StyleEvent } from '../types.ts';

export interface HudCallbacks {
  onSelectStage: (stageIndex: number) => void;
  onRestart: () => void;
  onNextStage: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onOpenStageSelect: () => void;
}

export interface StageMenuSummary {
  index: number;
  id: string;
  name: string;
  subtitle: string;
  lootLabel: string;
  isEndless?: boolean;
  bestGrade?: string;
  bestScore?: number;
}

const SVG_CREST = `<svg class="title-crest" viewBox="0 0 64 48" fill="none" aria-hidden="true">
  <path d="M12 40L48 8M52 40L16 8" stroke="#0d0a10" stroke-width="6.5" stroke-linecap="round"/>
  <path d="M12 40L48 8M52 40L16 8" stroke="#cbd5e1" stroke-width="3" stroke-linecap="round"/>
  <path d="M10 35L17 42M54 35L47 42" stroke="#b47b17" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M22 21L25 11L32 16L39 11L42 21Z" fill="#fbbf24" stroke="#0d0a10" stroke-width="2.5" stroke-linejoin="round"/>
  <circle cx="32" cy="18" r="2" fill="#dc2626"/>
</svg>`;

const SVG_SHIELD = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <path d="M8 1L2 3.4V7.5C2 11.2 4.6 13.9 8 15c3.4-1.1 6-3.8 6-7.5V3.4L8 1z"/>
</svg>`;

const SVG_POISE = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <path d="M8 1.5l1.8 4.1 4.4.4-3.3 2.9 1 4.4L8 11l-3.9 2.3 1-4.4-3.3-2.9 4.4-.4L8 1.5z"/>
</svg>`;

const SVG_SWORD = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <path d="M14.2 1.8l-3.4.5-6.2 6.2-1.4-.9-1.1 1.1 1.9 1.9L1.5 13l1.5 1.5 2.4-2.5 1.9 1.9 1.1-1.1-.9-1.4 6.2-6.2.5-3.4z"/>
</svg>`;

const SVG_CROWN = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
  <path d="M2 12l-1-7 4 3 3-5 3 5 4-3-1 7H2zm0 1.5h12V15H2v-1.5z"/>
</svg>`;

const SVG_SOUND_ON = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3 8v4h3.5L11 16V4L6.5 8H3z" fill="currentColor" stroke="none"/>
  <path d="M14 7.5a4 4 0 0 1 0 5"/>
  <path d="M16.5 5a7.5 7.5 0 0 1 0 10"/>
</svg>`;

const SVG_SOUND_OFF = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3 8v4h3.5L11 16V4L6.5 8H3z" fill="currentColor" stroke="none"/>
  <path d="M14 8l4 4M18 8l-4 4"/>
</svg>`;

const SVG_RESTART = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3.5 10a6.5 6.5 0 1 0 2-4.7L3.5 7.5"/>
  <path d="M3.5 3.5v4h4"/>
</svg>`;

const SVG_STAGES = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="3" y="4" width="5.5" height="5" rx="0.8"/>
  <rect x="11.5" y="4" width="5.5" height="5" rx="0.8"/>
  <rect x="3" y="11" width="5.5" height="5" rx="0.8"/>
  <rect x="11.5" y="11" width="5.5" height="5" rx="0.8"/>
</svg>`;

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const secs = Math.floor(rem);
  const tenths = Math.floor((rem - secs) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatScore(value: number): string {
  return Math.round(Math.max(0, value)).toLocaleString('en-US');
}

function waxSealSvg(grade: HeistScore['grade']): string {
  const palette: Record<HeistScore['grade'], { outer: string; inner: string; rim: string }> = {
    S: { outer: '#b91c1c', inner: '#7f1d1d', rim: '#fbbf24' },
    A: { outer: '#dc2626', inner: '#7f1d1d', rim: '#fca5a5' },
    B: { outer: '#0284c7', inner: '#0c4a6e', rim: '#7dd3fc' },
    C: { outer: '#57534e', inner: '#292524', rim: '#a8a29e' },
  };
  const c = palette[grade];
  return `<svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="M50 3c6 0 10 5 16 6 6 1 12-1 17 4 4 4 3 11 5 16 3 6 9 10 9 16 0 7-5 12-5 18 0 6 3 13-1 18-4 5-12 5-17 8-5 4-9 8-16 8-6 0-12-4-18-5-6 0-12 4-18 1-5-3-7-10-11-15-5-5-10-10-9-17 1-6 6-11 5-17-1-6-6-12-3-18 3-5 10-7 15-11 5-4 8-10 15-11 3 0 4-1 6-1z" fill="${c.outer}" stroke="#0d0a10" stroke-width="3.5"/>
    <circle cx="50" cy="50" r="32" fill="${c.inner}" stroke="${c.rim}" stroke-width="2.5"/>
  </svg>`;
}

interface PlayingDomRefs {
  root: HTMLElement;
  statusPlaque: HTMLElement;
  hpPipsWrap: HTMLElement;
  hpPips: HTMLElement[];
  poisePipsWrap: HTMLElement;
  poisePips: HTMLElement[];
  staggerTag: HTMLElement;
  weightBadge: HTMLElement;
  weightLabel: HTMLElement;
  weightKg: HTMLElement;
  weaponName: HTMLElement;
  lootStrip: HTMLElement;
  lootLabel: HTMLElement;
  lootFill: HTMLElement;
  lootPct: HTMLElement;
  ribbon: HTMLElement;
  wavePill: HTMLElement;
  objectiveText: HTMLElement;
  timerText: HTMLElement;
  bestDivider: HTMLElement;
  bestChip: HTMLElement;
  tunnelBanner: HTMLElement;
  scoreLabel: HTMLElement;
  scoreValue: HTMLElement;
  muteBtn: HTMLButtonElement;
  styleFeed: HTMLElement;
  hintText: HTMLElement;
}

export class HudController {
  private readonly root: HTMLElement;
  private stages: StageMenuSummary[];
  private readonly callbacks: HudCallbacks;

  private readonly playingRefs: PlayingDomRefs;
  private readonly overlayEl: HTMLElement;

  private stagesVersion = 1;
  private renderedOverlayKey = '';
  private renderedStyleKey = '';
  private lastMuted: boolean | null = null;
  private lastWeightCategory = '';
  private lastWeightKg = '';
  private lastWeaponLabel = '';
  private lastObjective = '';
  private lastTimer = '';
  private lastScore = '';
  private lastScoreLabel = '';
  private lastWave = -1;
  private lastBest = -1;
  private lastHint = '';
  private lastLootText = '';
  private lastLootPct = -1;
  private lastCarryingLoot: boolean | null = null;
  private lastStaggered: boolean | null = null;
  private lastTunnelWarn: boolean | null = null;
  private lastHpFilled = -1;
  private lastHpLow: boolean | null = null;
  private lastPoiseFilled = -1;
  private lastMaxHp = 0;
  private lastMaxPoise = 0;

  constructor(root: HTMLElement, stages: StageMenuSummary[], callbacks: HudCallbacks) {
    this.root = root;
    this.stages = [...stages];
    this.callbacks = callbacks;

    this.root.textContent = '';

    const playingRoot = document.createElement('div');
    playingRoot.className = 'hud-playing tk-hidden';
    playingRoot.innerHTML = `
      <div class="hud-tl">
        <div class="iron-plate hud-status-plaque" data-role="status-plaque">
          <div class="hud-meter-row">
            <span class="hud-meter-label hud-meter-label--hp">${SVG_SHIELD}HP</span>
            <div class="hud-pips" data-role="hp-pips"></div>
          </div>
          <div class="hud-meter-row">
            <span class="hud-meter-label hud-meter-label--poise">${SVG_POISE}POISE</span>
            <div class="hud-pips" data-role="poise-pips"></div>
            <span class="hud-stagger-tag tk-hidden" data-role="stagger-tag">STAGGER</span>
          </div>
        </div>
        <div class="hud-loadout-row">
          <div class="hud-weight-badge" data-role="weight-badge" data-weight="LIGHT">
            <span data-role="weight-label">LIGHT</span>
            <span class="weight-kg tabular" data-role="weight-kg">0.0 kg</span>
          </div>
          <div class="hud-weapon-chip" data-role="weapon-chip">
            ${SVG_SWORD}
            <span data-role="weapon-name">Dagger</span>
          </div>
        </div>
        <div class="hud-loot-strip tk-hidden" data-role="loot-strip">
          <span class="hud-loot-strip-label" data-role="loot-label">LOOT</span>
          <div class="hud-loot-bar-track">
            <div class="hud-loot-bar-fill" data-role="loot-fill"></div>
          </div>
          <span class="hud-loot-bar-pct tabular" data-role="loot-pct">100%</span>
        </div>
      </div>

      <div class="hud-tc">
        <div class="hud-ribbon" data-role="ribbon">
          <span class="hud-wave-pill tk-hidden tabular" data-role="wave-pill">WAVE 1</span>
          <span class="hud-objective" data-role="objective">STEAL THE LOOT</span>
          <span class="hud-ribbon-divider"></span>
          <span class="hud-timer tabular" data-role="timer">00:00.0</span>
          <span class="hud-ribbon-divider tk-hidden" data-role="best-divider"></span>
          <span class="hud-best-chip tabular tk-hidden" data-role="best-chip">BEST 0</span>
        </div>
        <div class="hud-tunnel-warning tk-hidden" data-role="tunnel-warn">
          LOW TUNNEL — DUCK (S)
        </div>
      </div>

      <div class="hud-tr">
        <div class="hud-tr-bar">
          <div class="iron-plate hud-score-plate">
            <span class="hud-score-label" data-role="score-label">SCORE</span>
            <span class="hud-score-value tabular" data-role="score-value">0</span>
          </div>
          <button type="button" class="hud-icon-btn" data-role="btn-mute" title="Toggle Mute (M)" aria-label="Toggle Mute">
            ${SVG_SOUND_ON}
            <span class="hud-icon-key">M</span>
          </button>
          <button type="button" class="hud-icon-btn" data-role="btn-restart" title="Restart Heist (R)" aria-label="Restart Heist">
            ${SVG_RESTART}
            <span class="hud-icon-key">R</span>
          </button>
          <button type="button" class="hud-icon-btn" data-role="btn-stages" title="Stages / Pause (Esc)" aria-label="Open Stages Menu">
            ${SVG_STAGES}
            <span class="hud-icon-key">ESC</span>
          </button>
        </div>
        <div class="hud-style-feed" data-role="style-feed"></div>
      </div>

      <div class="hud-bc">
        <div class="hud-hint tk-hidden" data-role="hint"></div>
        <div class="hud-controls">
          <span><kbd>A/D</kbd>Move</span>
          <span class="ctrl-sep">·</span>
          <span><kbd>W/Space</kbd>Jump</span>
          <span class="ctrl-sep">·</span>
          <span><kbd>S</kbd>Duck</span>
          <span class="ctrl-sep">·</span>
          <span><kbd>Mouse/LMB</kbd>Swing</span>
          <span class="ctrl-sep">·</span>
          <span><kbd>E/RMB</kbd>Grab/Throw</span>
          <span class="ctrl-sep">·</span>
          <span><kbd>Shift/Q</kbd>Kick</span>
          <span class="ctrl-sep">·</span>
          <span><kbd>R</kbd>Restart</span>
        </div>
      </div>
    `;

    const query = <T extends HTMLElement>(role: string): T => {
      const el = playingRoot.querySelector<T>(`[data-role="${role}"]`);
      if (!el) throw new Error(`Missing HUD role element: ${role}`);
      return el;
    };

    const muteBtn = query<HTMLButtonElement>('btn-mute');
    const restartBtn = query<HTMLButtonElement>('btn-restart');
    const stagesBtn = query<HTMLButtonElement>('btn-stages');

    muteBtn.addEventListener('click', () => this.callbacks.onToggleMute());
    restartBtn.addEventListener('click', () => this.callbacks.onRestart());
    stagesBtn.addEventListener('click', () => this.callbacks.onOpenStageSelect());

    this.playingRefs = {
      root: playingRoot,
      statusPlaque: query('status-plaque'),
      hpPipsWrap: query('hp-pips'),
      hpPips: [],
      poisePipsWrap: query('poise-pips'),
      poisePips: [],
      staggerTag: query('stagger-tag'),
      weightBadge: query('weight-badge'),
      weightLabel: query('weight-label'),
      weightKg: query('weight-kg'),
      weaponName: query('weapon-name'),
      lootStrip: query('loot-strip'),
      lootLabel: query('loot-label'),
      lootFill: query('loot-fill'),
      lootPct: query('loot-pct'),
      ribbon: query('ribbon'),
      wavePill: query('wave-pill'),
      objectiveText: query('objective'),
      timerText: query('timer'),
      bestDivider: query('best-divider'),
      bestChip: query('best-chip'),
      tunnelBanner: query('tunnel-warn'),
      scoreLabel: query('score-label'),
      scoreValue: query('score-value'),
      muteBtn,
      styleFeed: query('style-feed'),
      hintText: query('hint'),
    };

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'hud-overlay';

    // Delegated click handler on overlay so modal buttons remain snappy and clean
    this.overlayEl.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const actionEl = target?.closest<HTMLElement>('[data-action]');
      if (!actionEl) return;

      const action = actionEl.dataset.action;
      switch (action) {
        case 'select-stage': {
          const raw = actionEl.dataset.stageIndex;
          const idx = raw !== undefined ? Number.parseInt(raw, 10) : NaN;
          if (Number.isFinite(idx)) {
            this.callbacks.onSelectStage(idx);
          }
          break;
        }
        case 'play-current': {
          const raw = actionEl.dataset.stageIndex;
          const idx = raw !== undefined ? Number.parseInt(raw, 10) : 0;
          this.callbacks.onSelectStage(Number.isFinite(idx) ? idx : 0);
          break;
        }
        case 'restart':
          this.callbacks.onRestart();
          break;
        case 'next-stage':
          this.callbacks.onNextStage();
          break;
        case 'resume':
          this.callbacks.onTogglePause();
          break;
        case 'toggle-mute':
          this.callbacks.onToggleMute();
          break;
        case 'stage-select':
          this.callbacks.onOpenStageSelect();
          break;
        default:
          break;
      }
    });

    this.root.appendChild(playingRoot);
    this.root.appendChild(this.overlayEl);
  }

  public updateStageSummaries(stages: StageMenuSummary[]): void {
    this.stages = [...stages];
    this.stagesVersion += 1;
    // Force refresh on next render if an overlay showing stages is open
    if (this.renderedOverlayKey.startsWith('title|') || this.renderedOverlayKey.startsWith('paused|')) {
      this.renderedOverlayKey = '';
    }
  }

  public render(snapshot: HudSnapshot): void {
    const showPlayingHud = snapshot.mode === 'playing';
    this.playingRefs.root.classList.toggle('tk-hidden', !showPlayingHud);

    if (showPlayingHud) {
      this.updatePlayingHud(snapshot);
    }

    this.updateOverlay(snapshot);
  }

  private ensurePips(
    container: HTMLElement,
    cache: HTMLElement[],
    maxCount: number,
    variantClass: string,
  ): void {
    const clamped = Math.max(1, Math.min(20, Math.round(maxCount)));
    if (cache.length === clamped) return;

    container.textContent = '';
    cache.length = 0;

    for (let i = 0; i < clamped; i += 1) {
      const pip = document.createElement('span');
      pip.className = `hud-pip ${variantClass}`;
      container.appendChild(pip);
      cache.push(pip);
    }
  }

  private updatePlayingHud(snapshot: HudSnapshot): void {
    const refs = this.playingRefs;

    // Health pips (normalized to at most 10 crisp segments when max > 10)
    const hpSegments = Math.max(1, Math.min(10, Math.round(snapshot.playerMaxHp <= 12 ? snapshot.playerMaxHp : 10)));
    if (hpSegments !== this.lastMaxHp) {
      this.ensurePips(refs.hpPipsWrap, refs.hpPips, hpSegments, 'hud-pip--hp');
      this.lastMaxHp = hpSegments;
      this.lastHpFilled = -1;
    }
    const hpRatio = snapshot.playerMaxHp > 0 ? Math.max(0, Math.min(1, snapshot.playerHp / snapshot.playerMaxHp)) : 0;
    const hpFilled = hpRatio > 0 ? Math.max(1, Math.round(hpRatio * hpSegments)) : 0;
    const hpLow = hpRatio <= 0.3 && hpRatio > 0;
    if (hpFilled !== this.lastHpFilled || hpLow !== this.lastHpLow) {
      for (let i = 0; i < refs.hpPips.length; i += 1) {
        const pip = refs.hpPips[i];
        pip.classList.toggle('is-filled', i < hpFilled);
        pip.classList.toggle('is-low', hpLow);
      }
      this.lastHpFilled = hpFilled;
      this.lastHpLow = hpLow;
    }

    // Poise pips
    const poiseSegments = Math.max(
      1,
      Math.min(8, Math.round(snapshot.playerMaxPoise <= 10 ? snapshot.playerMaxPoise : 6)),
    );
    if (poiseSegments !== this.lastMaxPoise) {
      this.ensurePips(refs.poisePipsWrap, refs.poisePips, poiseSegments, 'hud-pip--poise');
      this.lastMaxPoise = poiseSegments;
      this.lastPoiseFilled = -1;
    }
    const poiseRatio =
      snapshot.playerMaxPoise > 0 ? Math.max(0, Math.min(1, snapshot.playerPoise / snapshot.playerMaxPoise)) : 0;
    const poiseFilled = poiseRatio > 0 ? Math.max(1, Math.round(poiseRatio * poiseSegments)) : 0;
    if (poiseFilled !== this.lastPoiseFilled) {
      for (let i = 0; i < refs.poisePips.length; i += 1) {
        refs.poisePips[i].classList.toggle('is-filled', i < poiseFilled);
      }
      this.lastPoiseFilled = poiseFilled;
    }

    // Stagger state
    if (snapshot.playerStaggered !== this.lastStaggered) {
      refs.statusPlaque.classList.toggle('is-staggered', snapshot.playerStaggered);
      refs.staggerTag.classList.toggle('tk-hidden', !snapshot.playerStaggered);
      this.lastStaggered = snapshot.playerStaggered;
    }

    // Weight badge
    if (snapshot.weightCategory !== this.lastWeightCategory) {
      refs.weightBadge.dataset.weight = snapshot.weightCategory;
      refs.weightLabel.textContent = snapshot.weightCategory;
      this.lastWeightCategory = snapshot.weightCategory;
    }
    const weightKgText = `${Math.max(0, snapshot.heldMassKg).toFixed(1)} kg`;
    if (weightKgText !== this.lastWeightKg) {
      refs.weightKg.textContent = weightKgText;
      this.lastWeightKg = weightKgText;
    }

    // Weapon label
    const weaponText = snapshot.weaponLabel || 'Bare Hands';
    if (weaponText !== this.lastWeaponLabel) {
      refs.weaponName.textContent = weaponText;
      this.lastWeaponLabel = weaponText;
    }

    // Loot integrity strip (shown when hauling loot)
    if (snapshot.carryingLoot !== this.lastCarryingLoot) {
      refs.lootStrip.classList.toggle('tk-hidden', !snapshot.carryingLoot);
      refs.ribbon.classList.toggle('is-extracting', snapshot.carryingLoot);
      this.lastCarryingLoot = snapshot.carryingLoot;
    }
    if (snapshot.carryingLoot) {
      if (snapshot.lootLabel !== this.lastLootText) {
        refs.lootLabel.textContent = snapshot.lootLabel;
        this.lastLootText = snapshot.lootLabel;
      }
      const pct = Math.max(0, Math.min(100, Math.round(snapshot.lootIntegrity)));
      if (pct !== this.lastLootPct) {
        refs.lootFill.style.transform = `scaleX(${pct / 100})`;
        refs.lootPct.textContent = `${pct}%`;
        this.lastLootPct = pct;
      }
    }

    // Top-Center Ribbon
    const showWave = snapshot.isEndless;
    refs.wavePill.classList.toggle('tk-hidden', !showWave);
    if (showWave && snapshot.waveNumber !== this.lastWave) {
      refs.wavePill.textContent = `WAVE ${snapshot.waveNumber}`;
      this.lastWave = snapshot.waveNumber;
    }

    const objective = snapshot.objectiveText || snapshot.stageName;
    if (objective !== this.lastObjective) {
      refs.objectiveText.textContent = objective;
      this.lastObjective = objective;
    }

    const formattedTime = formatTime(snapshot.elapsedSeconds);
    if (formattedTime !== this.lastTimer) {
      refs.timerText.textContent = formattedTime;
      this.lastTimer = formattedTime;
    }

    refs.bestDivider.classList.toggle('tk-hidden', !showWave);
    refs.bestChip.classList.toggle('tk-hidden', !showWave);
    if (showWave && snapshot.endlessBest !== this.lastBest) {
      refs.bestChip.textContent = `BEST ${formatScore(snapshot.endlessBest)}`;
      this.lastBest = snapshot.endlessBest;
    }

    // Tunnel warning
    if (snapshot.tunnelWarning !== this.lastTunnelWarn) {
      refs.tunnelBanner.classList.toggle('tk-hidden', !snapshot.tunnelWarning);
      this.lastTunnelWarn = snapshot.tunnelWarning;
    }

    // Score & Mute
    const activeScoreLabel = snapshot.isEndless ? 'SCORE' : 'STYLE';
    if (activeScoreLabel !== this.lastScoreLabel) {
      refs.scoreLabel.textContent = activeScoreLabel;
      this.lastScoreLabel = activeScoreLabel;
    }
    const rawScore = snapshot.isEndless ? snapshot.endlessScore : snapshot.styleTotal;
    const scoreText = formatScore(rawScore);
    if (scoreText !== this.lastScore) {
      refs.scoreValue.textContent = scoreText;
      this.lastScore = scoreText;
    }

    if (snapshot.muted !== this.lastMuted) {
      refs.muteBtn.classList.toggle('is-muted', snapshot.muted);
      refs.muteBtn.innerHTML = `${snapshot.muted ? SVG_SOUND_OFF : SVG_SOUND_ON}<span class="hud-icon-key">M</span>`;
      refs.muteBtn.title = snapshot.muted ? 'Unmute Audio (M)' : 'Mute Audio (M)';
      this.lastMuted = snapshot.muted;
    }

    // Style Combo Feed
    this.updateStyleFeed(snapshot.styleFeed);

    // Bottom Hint
    const hint = snapshot.hintText.trim();
    if (hint !== this.lastHint) {
      refs.hintText.textContent = hint;
      refs.hintText.classList.toggle('tk-hidden', hint.length === 0);
      this.lastHint = hint;
    }
  }

  private updateStyleFeed(events: StyleEvent[]): void {
    const recent = [...events].sort((a, b) => b.time - a.time || b.id - a.id).slice(0, 5);
    const key = recent.map((e) => `${e.id}:${e.points}`).join('|');
    if (key === this.renderedStyleKey) return;
    this.renderedStyleKey = key;

    const feed = this.playingRefs.styleFeed;
    feed.textContent = '';

    for (const ev of recent) {
      const row = document.createElement('div');
      row.className = 'hud-style-item';
      row.style.borderRightColor = ev.color || 'var(--tk-gold)';

      const labelSpan = document.createElement('span');
      labelSpan.textContent = ev.label;

      const ptsSpan = document.createElement('span');
      ptsSpan.className = 'style-pts tabular';
      ptsSpan.textContent = `+${formatScore(ev.points)}`;

      row.appendChild(labelSpan);
      row.appendChild(ptsSpan);
      feed.appendChild(row);
    }
  }

  private buildOverlayKey(snapshot: HudSnapshot): string {
    switch (snapshot.mode) {
      case 'playing':
        return 'playing';
      case 'title':
        return `title|${snapshot.stageIndex}|${this.stagesVersion}`;
      case 'paused':
        return `paused|${snapshot.stageIndex}|${this.stagesVersion}`;
      case 'debrief': {
        const d = snapshot.debrief;
        const dKey = d
          ? `${d.stageId}:${d.totalScore}:${d.grade}:${d.elapsedSeconds.toFixed(1)}:${d.lootIntegrity}`
          : 'none';
        return `debrief|${snapshot.stageIndex}|${dKey}`;
      }
      case 'gameover':
        return `gameover|${snapshot.stageIndex}|${snapshot.isEndless ? 1 : 0}|${snapshot.waveNumber}|${Math.round(snapshot.endlessScore)}|${Math.round(snapshot.endlessBest)}`;
    }
  }

  private updateOverlay(snapshot: HudSnapshot): void {
    const key = this.buildOverlayKey(snapshot);

    // Sync mute button label inside paused/title modals without rebuilding DOM
    if (key === this.renderedOverlayKey) {
      if (snapshot.mode === 'title' || snapshot.mode === 'paused') {
        const modalMute = this.overlayEl.querySelector<HTMLButtonElement>('[data-action="toggle-mute"]');
        if (modalMute) {
          const desired = snapshot.muted ? 'Audio Off (M)' : 'Audio On (M)';
          if (modalMute.dataset.label !== desired) {
            modalMute.dataset.label = desired;
            modalMute.innerHTML = `${snapshot.muted ? SVG_SOUND_OFF : SVG_SOUND_ON}<span>${desired}</span>`;
          }
        }
      }
      return;
    }

    this.renderedOverlayKey = key;

    if (snapshot.mode === 'playing') {
      this.overlayEl.className = 'hud-overlay';
      this.overlayEl.textContent = '';
      return;
    }

    this.overlayEl.className = `hud-overlay is-active${snapshot.mode === 'gameover' ? ' is-gameover' : ''}`;

    switch (snapshot.mode) {
      case 'title':
        this.overlayEl.innerHTML = this.renderTitleOverlay(snapshot);
        break;
      case 'paused':
        this.overlayEl.innerHTML = this.renderPausedOverlay(snapshot);
        break;
      case 'debrief':
        this.overlayEl.innerHTML = this.renderDebriefOverlay(snapshot);
        break;
      case 'gameover':
        this.overlayEl.innerHTML = this.renderGameOverOverlay(snapshot);
        break;
    }
  }

  private renderStageCards(currentStageIndex: number): string {
    return this.stages
      .map((stage) => {
        const isCurrent = stage.index === currentStageIndex;
        const numeral = stage.isEndless ? '∞' : (ROMAN_NUMERALS[stage.index] ?? String(stage.index + 1));
        const hasBest = Boolean(stage.bestGrade || (typeof stage.bestScore === 'number' && stage.bestScore > 0));
        const bestHtml = hasBest
          ? `<span class="stage-best-row">
              ${
                stage.bestGrade
                  ? `<span class="stage-grade-badge" data-grade="${escapeHtml(stage.bestGrade)}">${escapeHtml(stage.bestGrade)}</span>`
                  : ''
              }
              ${
                typeof stage.bestScore === 'number' && stage.bestScore > 0
                  ? `<span class="stage-best-score tabular">${formatScore(stage.bestScore)}</span>`
                  : ''
              }
            </span>`
          : '';

        return `<button
          type="button"
          class="stage-card${isCurrent ? ' is-current' : ''}${stage.isEndless ? ' is-endless' : ''}"
          data-action="select-stage"
          data-stage-index="${stage.index}"
        >
          <div class="stage-card-top">
            <span class="stage-numeral">${escapeHtml(numeral)}</span>
            ${bestHtml}
          </div>
          <div class="stage-name">${escapeHtml(stage.name)}</div>
          <div class="stage-subtitle">${escapeHtml(stage.subtitle)}</div>
          <div class="stage-loot">${SVG_CROWN}<span>${escapeHtml(stage.lootLabel)}</span></div>
        </button>`;
      })
      .join('');
  }

  private renderTitleOverlay(snapshot: HudSnapshot): string {
    const selectedStage = this.stages.find((s) => s.index === snapshot.stageIndex) ?? this.stages[0];
    const playLabel = selectedStage ? `Play: ${selectedStage.name}` : 'Play Heist';
    const audioLabel = snapshot.muted ? 'Audio Off (M)' : 'Audio On (M)';

    return `<section class="iron-plate overlay-shell" role="dialog" aria-label="Tiny Knights, Heavy Swords Stage Select">
      <span class="iron-rivet tl"></span>
      <span class="iron-rivet tr"></span>
      <span class="iron-rivet bl"></span>
      <span class="iron-rivet br"></span>

      <header class="title-header">
        ${SVG_CREST}
        <h1 class="title-heading">TINY KNIGHTS, HEAVY SWORDS</h1>
        <p class="title-tagline">Active-Ragdoll Physics Brawler &amp; Heist</p>
        <div class="title-rule"></div>
      </header>

      <div class="title-cta-row">
        <button type="button" class="tk-btn tk-btn-primary" data-action="play-current" data-stage-index="${selectedStage?.index ?? 0}">
          ${escapeHtml(playLabel)}
        </button>
        <button type="button" class="tk-btn" data-action="toggle-mute" data-label="${escapeHtml(audioLabel)}">
          ${snapshot.muted ? SVG_SOUND_OFF : SVG_SOUND_ON}
          <span>${escapeHtml(audioLabel)}</span>
        </button>
      </div>

      <div class="section-caption">Choose a Heist</div>
      <div class="stage-grid">
        ${this.renderStageCards(snapshot.stageIndex)}
      </div>

      <div class="overlay-footnote">
        Move with A/D · Jump with W/Space · Duck with S · Aim &amp; Swing with Mouse/LMB · Grab/Throw with E/RMB · Kick with Shift/Q
      </div>
    </section>`;
  }

  private renderPausedOverlay(snapshot: HudSnapshot): string {
    const audioLabel = snapshot.muted ? 'Audio Off (M)' : 'Audio On (M)';

    return `<section class="iron-plate overlay-shell overlay-shell--paused" role="dialog" aria-label="Heist Paused">
      <span class="iron-rivet tl"></span>
      <span class="iron-rivet tr"></span>
      <span class="iron-rivet bl"></span>
      <span class="iron-rivet br"></span>

      <header class="pause-header">
        <h2 class="pause-title">PAUSED</h2>
        <p class="pause-subtitle">${escapeHtml(snapshot.stageName)} — ${escapeHtml(snapshot.stageSubtitle)}</p>
      </header>

      <div class="title-cta-row">
        <button type="button" class="tk-btn tk-btn-primary" data-action="resume">Resume (Esc)</button>
        <button type="button" class="tk-btn" data-action="restart">Restart (R)</button>
        <button type="button" class="tk-btn" data-action="toggle-mute" data-label="${escapeHtml(audioLabel)}">
          ${snapshot.muted ? SVG_SOUND_OFF : SVG_SOUND_ON}
          <span>${escapeHtml(audioLabel)}</span>
        </button>
      </div>

      <div class="section-caption">Switch Heist</div>
      <div class="stage-grid">
        ${this.renderStageCards(snapshot.stageIndex)}
      </div>
    </section>`;
  }

  private renderDebriefOverlay(snapshot: HudSnapshot): string {
    const d = snapshot.debrief;
    const grade: HeistScore['grade'] = d?.grade ?? 'B';
    const stageName = d?.stageName ?? snapshot.stageName;
    const elapsed = d?.elapsedSeconds ?? snapshot.elapsedSeconds;
    const par = d?.parTimeSeconds ?? 60;
    const integrity = Math.max(0, Math.min(100, Math.round(d?.lootIntegrity ?? snapshot.lootIntegrity)));
    const totalScore = d?.totalScore ?? snapshot.styleTotal;
    const timeScore = d?.timeScore ?? 0;
    const styleScore = d?.styleScore ?? snapshot.styleTotal;
    const integrityScore = d?.integrityScore ?? 0;
    const kos = d?.kos ?? 0;
    const disarms = d?.disarms ?? 0;
    const parries = d?.parries ?? 0;
    const breakdown = d?.styleBreakdown ?? [];

    const hasNextStage = snapshot.stageIndex < this.stages.length - 1;
    const nextStageLabel = hasNextStage
      ? this.stages[snapshot.stageIndex + 1]?.isEndless
        ? 'Endless Train'
        : 'Next Heist'
      : 'First Heist';

    const breakdownHtml =
      breakdown.length > 0
        ? breakdown
            .map(
              (item) => `<div class="debrief-row">
                <span>${escapeHtml(item.label)}${item.count > 1 ? `<span class="debrief-row-count tabular">×${item.count}</span>` : ''}</span>
                <span class="debrief-row-pts tabular">+${formatScore(item.points)}</span>
              </div>`,
            )
            .join('')
        : `<div class="debrief-empty">Clean getaway — no style bonuses recorded.</div>`;

    return `<section class="iron-plate overlay-shell debrief-shell" role="dialog" aria-label="Heist Debrief Scorecard">
      <span class="iron-rivet tl"></span>
      <span class="iron-rivet tr"></span>
      <span class="iron-rivet bl"></span>
      <span class="iron-rivet br"></span>

      <header class="debrief-header">
        <div class="debrief-title-group">
          <span class="debrief-eyebrow">${d?.isEndless ? 'TRAIN ROOF LEDGER' : 'HEIST COMPLETE'}</span>
          <h2 class="debrief-title">${escapeHtml(stageName)}</h2>
        </div>
        <div class="wax-seal" data-grade="${grade}" aria-label="Grade ${grade}">
          ${waxSealSvg(grade)}
          <span class="wax-seal-grade">${grade}</span>
        </div>
      </header>

      <div class="debrief-metrics">
        <div class="debrief-metric">
          <span class="debrief-metric-label">TIME / PAR</span>
          <span class="debrief-metric-value tabular">${formatTime(elapsed)} / ${formatTime(par)}</span>
          <span class="debrief-metric-sub tabular">+${formatScore(timeScore)} pts</span>
        </div>
        <div class="debrief-metric">
          <span class="debrief-metric-label">LOOT INTEGRITY</span>
          <span class="debrief-metric-value tabular">${integrity}%</span>
          <div class="debrief-integrity-track">
            <div class="debrief-integrity-fill" style="width:${integrity}%"></div>
          </div>
          <span class="debrief-metric-sub tabular">+${formatScore(integrityScore)} pts</span>
        </div>
      </div>

      <div class="debrief-combat-strip tabular">
        <span>KOs<strong>${kos}</strong></span>
        <span>Disarms<strong>${disarms}</strong></span>
        <span>Parries<strong>${parries}</strong></span>
        <span>Style<strong>+${formatScore(styleScore)}</strong></span>
      </div>

      <div class="debrief-breakdown">
        ${breakdownHtml}
      </div>

      <div class="debrief-total-bar">
        <span class="debrief-total-label">TOTAL SCORE</span>
        <span class="debrief-total-value tabular">${formatScore(totalScore)}</span>
      </div>

      <div class="debrief-actions">
        ${
          hasNextStage
            ? `<button type="button" class="tk-btn tk-btn-primary" data-action="next-stage">${escapeHtml(nextStageLabel)}</button>`
            : ''
        }
        <button type="button" class="tk-btn${hasNextStage ? '' : ' tk-btn-primary'}" data-action="restart">Replay (R)</button>
        <button type="button" class="tk-btn" data-action="stage-select">Stage Select</button>
      </div>
    </section>`;
  }

  private renderGameOverOverlay(snapshot: HudSnapshot): string {
    if (snapshot.isEndless) {
      const wavesSurvived = Math.max(0, snapshot.waveNumber - 1);
      const isNewBest = snapshot.endlessScore > 0 && snapshot.endlessScore >= snapshot.endlessBest;

      return `<section class="iron-plate overlay-shell overlay-shell--compact" role="dialog" aria-label="Endless Train Run Ended">
        <span class="iron-rivet tl"></span>
        <span class="iron-rivet tr"></span>
        <span class="iron-rivet bl"></span>
        <span class="iron-rivet br"></span>

        <h2 class="gameover-title">TRAIN ROOF RUN ENDED</h2>
        ${isNewBest ? `<span class="new-best-pill">NEW LOCAL BEST</span>` : ''}
        <p class="gameover-copy">The Royal Express claimed another knight. Ready to board again?</p>

        <div class="gameover-stats">
          <div class="gameover-stat">
            <div class="gameover-stat-label">WAVES</div>
            <div class="gameover-stat-value tabular">${wavesSurvived}</div>
          </div>
          <div class="gameover-stat">
            <div class="gameover-stat-label">SCORE</div>
            <div class="gameover-stat-value tabular">${formatScore(snapshot.endlessScore)}</div>
          </div>
          <div class="gameover-stat">
            <div class="gameover-stat-label">BEST</div>
            <div class="gameover-stat-value tabular">${formatScore(snapshot.endlessBest)}</div>
          </div>
        </div>

        <div class="debrief-actions">
          <button type="button" class="tk-btn tk-btn-primary" data-action="restart">Retry Heist (R)</button>
          <button type="button" class="tk-btn" data-action="stage-select">Stage Select</button>
        </div>
      </section>`;
    }

    return `<section class="iron-plate overlay-shell overlay-shell--compact" role="dialog" aria-label="Knight Fallen">
      <span class="iron-rivet tl"></span>
      <span class="iron-rivet tr"></span>
      <span class="iron-rivet bl"></span>
      <span class="iron-rivet br"></span>

      <h2 class="gameover-title">KNIGHT FALLEN</h2>
      <p class="gameover-copy">${escapeHtml(snapshot.stageName)} proved too treacherous. Dust off your visor and strike again.</p>

      <div class="debrief-actions">
        <button type="button" class="tk-btn tk-btn-primary" data-action="restart">Retry Heist (R)</button>
        <button type="button" class="tk-btn" data-action="stage-select">Stage Select</button>
      </div>
    </section>`;
  }
}
