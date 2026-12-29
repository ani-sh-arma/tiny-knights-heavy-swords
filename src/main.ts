import './style.css';
import {
  FIXED_DT,
  GRAVITY_Y,
  type CameraState,
  type FloatingText,
  type GameEvent,
  type HeistScore,
  type HudSnapshot,
  type KnightInput,
  type Particle,
  type TorchLight,
  type VerletChain,
} from './types.ts';
import { initRapier } from './physics/world.ts';
import { GameSimulation } from './game/simulation.ts';
import { STAGES } from './levels/stages.ts';
import { SoundEngine } from './audio/sfx.ts';
import { SceneRenderer, type SceneRenderState } from './render/sceneRenderer.ts';
import { drawKnight, drawProjectile, drawWeapon } from './render/knightRenderer.ts';
import { HudController, type StageMenuSummary } from './ui/hud.ts';

interface SavedProgress {
  grades: Record<string, string>;
  scores: Record<string, number>;
  endlessBest: number;
}

const STORAGE_KEY = 'tiny_knights_heavy_swords_progress_v1';

function loadProgress(): SavedProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { grades: {}, scores: {}, endlessBest: 0 };
    const parsed = JSON.parse(raw) as Partial<SavedProgress>;
    return {
      grades: parsed.grades ?? {},
      scores: parsed.scores ?? {},
      endlessBest: parsed.endlessBest ?? 0,
    };
  } catch {
    return { grades: {}, scores: {}, endlessBest: 0 };
  }
}

function saveProgress(progress: SavedProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function buildStageSummaries(progress: SavedProgress): StageMenuSummary[] {
  return STAGES.map((s) => ({
    index: s.index,
    id: s.id,
    name: s.name,
    subtitle: s.subtitle,
    lootLabel: s.loot.label,
    isEndless: s.isEndless,
    bestGrade: progress.grades[s.id],
    bestScore: s.isEndless ? progress.endlessBest : progress.scores[s.id],
  }));
}

function createBannerChain(x: number, y: number, color: string, length = 1.9): VerletChain {
  const count = 6;
  const seg = length / (count - 1);
  const nodes = [];
  for (let i = 0; i < count; i++) {
    nodes.push({ x, y: y + i * seg, oldX: x, oldY: y + i * seg });
  }
  return {
    nodes,
    segmentLength: seg,
    color,
    outlineColor: '#141118',
    widthStart: 0.42,
    widthEnd: 0.36,
  };
}

function stepBannerChain(chain: VerletChain, windX: number, dt: number): void {
  const nodes = chain.nodes;
  if (nodes.length < 2) return;
  const anchorX = nodes[0].x;
  const anchorY = nodes[0].y;
  const dt2 = dt * dt;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const vx = (n.x - n.oldX) * 0.97;
    const vy = (n.y - n.oldY) * 0.97;
    n.oldX = n.x;
    n.oldY = n.y;
    n.x += vx + windX * dt2 * 1.1;
    n.y += vy + GRAVITY_Y * dt2 * 0.75;
  }
  for (let iter = 0; iter < 4; iter++) {
    nodes[0].x = anchorX;
    nodes[0].y = anchorY;
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 0.0001;
      const diff = (d - chain.segmentLength) / d;
      if (i === 0) {
        b.x -= dx * diff;
        b.y -= dy * diff;
      } else {
        a.x += dx * diff * 0.5;
        a.y += dy * diff * 0.5;
        b.x -= dx * diff * 0.5;
        b.y -= dy * diff * 0.5;
      }
    }
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root') as HTMLElement | null;
  if (!canvas || !hudRoot) {
    throw new Error('Missing #game-canvas or #hud-root in index.html');
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to initialize 2D canvas context');
  }

  const rapier = await initRapier();
  const sound = new SoundEngine();
  const renderer = new SceneRenderer();
  const progress = loadProgress();

  let mode: HudSnapshot['mode'] = 'title';
  let activeDebrief: HeistScore | null = null;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;

  const particles: Particle[] = [];
  const floatingTexts: FloatingText[] = [];
  let torches: TorchLight[] = [];
  let banners: VerletChain[] = [];

  const camera: CameraState = {
    x: 0,
    y: -1.5,
    zoom: 1.0,
    targetZoom: 1.0,
    trauma: 0,
    shakeX: 0,
    shakeY: 0,
    shakeAngle: 0,
    lookAheadX: 0,
    lookAheadY: 0,
  };

  // Input state
  const keys = new Set<string>();
  let mouseScreenX = viewW * 0.65;
  let mouseScreenY = viewH * 0.5;
  let mouseLeftDown = false;
  let pendingJumpPressed = false;
  let pendingGrabPressed = false;
  let pendingKickPressed = false;

  const spawnBurst = (
    x: number,
    y: number,
    count: number,
    kind: Particle['kind'],
    color: string,
    speed: number,
    size: number,
    gravity = 16,
  ): void => {
    for (let i = 0; i < count; i++) {
      if (particles.length > 260) particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.85);
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.5,
        size: size * (0.7 + Math.random() * 0.7),
        color,
        alpha: 1,
        life: 0,
        maxLife: 0.25 + Math.random() * 0.38,
        gravity,
        kind,
        angle: Math.random() * Math.PI * 2,
        vAngle: (Math.random() - 0.5) * 16,
      });
    }
  };

  const addFloatText = (x: number, y: number, text: string, color = '#FBBF24', scale = 1.0): void => {
    floatingTexts.push({
      x,
      y: y - 0.4,
      vy: -2.1,
      text,
      color,
      life: 0,
      maxLife: 1.05,
      scale,
    });
  };

  const handleGameEvent = (ev: GameEvent): void => {
    sound.playEvent(ev, camera.x, viewW / 62);

    switch (ev.type) {
      case 'clash':
      case 'boltParry':
        spawnBurst(ev.x, ev.y, 16, 'spark', '#FEF08A', 9.5, 0.08, 12);
        particles.push({
          x: ev.x,
          y: ev.y,
          vx: 0,
          vy: 0,
          size: 0.25,
          color: '#FDE047',
          alpha: 0.9,
          life: 0,
          maxLife: 0.22,
          gravity: 0,
          kind: 'ring',
        });
        camera.trauma = Math.min(1, camera.trauma + 0.26 * ev.intensity);
        if (ev.label) addFloatText(ev.x, ev.y, ev.label, '#FDE047', 1.15);
        break;
      case 'hit':
      case 'headshot':
      case 'friendlyFire':
        spawnBurst(ev.x, ev.y, ev.type === 'headshot' ? 18 : 10, 'spark', ev.type === 'headshot' ? '#FBBF24' : '#FCA5A5', 8.0, 0.075, 16);
        camera.trauma = Math.min(1, camera.trauma + 0.24 * ev.intensity);
        if (ev.label) addFloatText(ev.x, ev.y, ev.label, ev.type === 'headshot' ? '#FBBF24' : '#F87171', 1.15);
        break;
      case 'disarm':
        spawnBurst(ev.x, ev.y, 14, 'spark', '#FBBF24', 8.5, 0.08, 14);
        camera.trauma = Math.min(1, camera.trauma + 0.3);
        addFloatText(ev.x, ev.y, 'DISARM!', '#FBBF24', 1.25);
        break;
      case 'crateBreak':
        spawnBurst(ev.x, ev.y, 16, 'wood', '#92400E', 7.5, 0.14, 22);
        spawnBurst(ev.x, ev.y, 8, 'dust', '#D6D3D1', 3.5, 0.22, -2);
        camera.trauma = Math.min(1, camera.trauma + 0.22);
        break;
      case 'ropeSnap':
        spawnBurst(ev.x, ev.y, 10, 'spark', '#FDE68A', 5.5, 0.07, 10);
        addFloatText(ev.x, ev.y, 'SNAP!', '#FDE68A', 1.0);
        break;
      case 'chandelierDrop':
        spawnBurst(ev.x, ev.y, 24, 'spark', '#FBBF24', 11.0, 0.1, 18);
        spawnBurst(ev.x, ev.y, 12, 'dust', '#CBD5E1', 5.0, 0.3, -1);
        camera.trauma = Math.min(1, camera.trauma + 0.65);
        addFloatText(ev.x, ev.y, 'CHANDELIER CRUSH!', '#FBBF24', 1.35);
        break;
      case 'footstep':
        spawnBurst(ev.x, ev.y, Math.max(2, Math.round(ev.intensity * 5)), 'dust', '#94A3B8', 2.2, 0.12, -1.5);
        break;
      case 'kick':
        spawnBurst(ev.x, ev.y, 6, 'dust', '#E2E8F0', 4.5, 0.13, 4);
        if (ev.label) addFloatText(ev.x, ev.y, ev.label, '#38BDF8', 1.0);
        break;
      case 'lootGrab':
        spawnBurst(ev.x, ev.y, 18, 'gold', '#FBBF24', 6.5, 0.1, 8);
        if (ev.label) addFloatText(ev.x, ev.y, ev.label, '#FBBF24', 1.2);
        break;
      case 'ko':
      case 'ringout':
        spawnBurst(ev.x, ev.y, 16, 'gold', '#FDE047', 8.0, 0.1, 14);
        camera.trauma = Math.min(1, camera.trauma + 0.42);
        if (ev.label) addFloatText(ev.x, ev.y, ev.label, ev.type === 'ringout' ? '#38BDF8' : '#FBBF24', 1.3);
        break;
      case 'drawbridgeTrip':
        spawnBurst(ev.x, ev.y, 12, 'dust', '#D6D3D1', 5.0, 0.18, 8);
        camera.trauma = Math.min(1, camera.trauma + 0.35);
        addFloatText(ev.x, ev.y, 'TRAP SPRUNG!', '#FBBF24', 1.2);
        break;
      case 'stageClear':
        spawnBurst(ev.x, ev.y, 32, 'gold', '#FBBF24', 10.5, 0.12, 10);
        addFloatText(ev.x, ev.y, 'HEIST COMPLETE!', '#FBBF24', 1.5);
        break;
      default:
        break;
    }
  };

  const sim = new GameSimulation(rapier, {
    onEvent: handleGameEvent,
    onStageClear: (score) => {
      activeDebrief = score;
      mode = 'debrief';
      sound.setHeistTension(false);
      // Persist best grade & score
      const prevScore = progress.scores[score.stageId] ?? 0;
      if (score.totalScore > prevScore) {
        progress.scores[score.stageId] = score.totalScore;
        progress.grades[score.stageId] = score.grade;
        saveProgress(progress);
        hud.updateStageSummaries(buildStageSummaries(progress));
      }
    },
    onPlayerDefeated: (endlessScore) => {
      activeDebrief = endlessScore;
      mode = 'gameover';
      sound.setHeistTension(false);
      if (endlessScore && endlessScore.totalScore > progress.endlessBest) {
        progress.endlessBest = endlessScore.totalScore;
        saveProgress(progress);
        hud.updateStageSummaries(buildStageSummaries(progress));
      }
    },
  });

  const loadAndSetupStage = (index: number, enterPlaying: boolean): void => {
    sim.loadStage(index);
    particles.length = 0;
    floatingTexts.length = 0;
    activeDebrief = null;

    torches = sim.stage.torches.map((t, i) => ({
      x: t.x,
      y: t.y,
      radius: t.radius ?? 4.2,
      phase: i * 1.7,
    }));
    banners = (sim.stage.banners ?? []).map((b) => createBannerChain(b.x, b.y, b.color, b.length ?? 1.9));

    const sp = sim.stage.playerSpawn;
    camera.x = sp.x + 2.0;
    camera.y = sp.y - 1.2;
    camera.trauma = 0;
    camera.zoom = 0.96;
    camera.targetZoom = 0.96;

    sound.setHeistTension(false);
    if (enterPlaying) {
      mode = 'playing';
      sound.unlock();
      sound.startMusic();
    }
  };

  const hud = new HudController(hudRoot, buildStageSummaries(progress), {
    onSelectStage: (stageIndex) => {
      loadAndSetupStage(stageIndex, true);
    },
    onRestart: () => {
      loadAndSetupStage(sim.stageIndex, true);
    },
    onNextStage: () => {
      const nextIdx = (sim.stageIndex + 1) % STAGES.length;
      loadAndSetupStage(nextIdx, true);
    },
    onTogglePause: () => {
      if (mode === 'playing') mode = 'paused';
      else if (mode === 'paused') mode = 'playing';
    },
    onToggleMute: () => {
      sound.unlock();
      sound.toggleMute();
    },
    onOpenStageSelect: () => {
      mode = 'title';
      sound.setHeistTension(false);
    },
  });

  // Load Stage 1 immediately in background behind title screen!
  loadAndSetupStage(0, false);

  // Resize handler
  const handleResize = (): void => {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    canvas.style.width = `${viewW}px`;
    canvas.style.height = `${viewH}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  window.addEventListener('resize', handleResize);
  handleResize();

  // Keyboard & Mouse listeners
  window.addEventListener('keydown', (e) => {
    sound.unlock();
    const code = e.code;

    if (code === 'KeyM') {
      sound.toggleMute();
      return;
    }
    if (code === 'KeyR' && (mode === 'playing' || mode === 'gameover' || mode === 'debrief' || mode === 'paused')) {
      loadAndSetupStage(sim.stageIndex, true);
      return;
    }
    if (code === 'Escape') {
      if (mode === 'playing') mode = 'paused';
      else if (mode === 'paused') mode = 'playing';
      return;
    }

    if (mode !== 'playing') return;

    if (!keys.has(code)) {
      if (code === 'KeyW' || code === 'Space' || code === 'ArrowUp') {
        pendingJumpPressed = true;
      }
      if (code === 'KeyE') {
        pendingGrabPressed = true;
      }
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyQ') {
        pendingKickPressed = true;
      }
    }
    keys.add(code);

    if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
      e.preventDefault();
    }
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  window.addEventListener('blur', () => {
    keys.clear();
    mouseLeftDown = false;
  });

  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    mouseScreenX = e.clientX - rect.left;
    mouseScreenY = e.clientY - rect.top;
  });

  canvas.addEventListener('mousedown', (e) => {
    sound.unlock();
    if (mode !== 'playing') return;
    if (e.button === 0) {
      mouseLeftDown = true;
    } else if (e.button === 2) {
      pendingGrabPressed = true;
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      mouseLeftDown = false;
    }
  });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  // Main 60 FPS visual loop with fixed 120 Hz physics accumulator
  let lastFrameTime = performance.now();
  let accumulator = 0;
  let fpsSmooth = 60;

  const frame = (now: number): void => {
    const rawDt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    fpsSmooth = fpsSmooth * 0.92 + (1 / rawDt) * 0.08;

    const aimWorld = renderer.screenToWorld(mouseScreenX, mouseScreenY, camera, viewW, viewH);

    // Build current player input
    let moveX = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveX -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveX += 1;
    const jump = keys.has('KeyW') || keys.has('Space') || keys.has('ArrowUp');
    const crouch = keys.has('KeyS') || keys.has('ArrowDown');

    const isPlaying = mode === 'playing';
    const isPaused = mode === 'paused';

    if (!isPaused) {
      accumulator += rawDt;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < 4) {
        const stepInput: KnightInput = {
          moveX,
          jump,
          jumpPressed: pendingJumpPressed,
          crouch,
          aimWorldX: aimWorld.x,
          aimWorldY: aimWorld.y,
          primaryHold: mouseLeftDown,
          grabPressed: pendingGrabPressed,
          grabHeld: keys.has('KeyE'),
          kickPressed: pendingKickPressed,
        };
        pendingJumpPressed = false;
        pendingGrabPressed = false;
        pendingKickPressed = false;

        sim.stepFixed(stepInput, isPlaying);

        // Step ambient banners
        const wind = sim.getWindX();
        for (const b of banners) {
          stepBannerChain(b, wind, FIXED_DT);
        }

        accumulator -= FIXED_DT;
        steps += 1;
      }
      if (accumulator > FIXED_DT * 4) accumulator = 0;
    }

    // Update music tension & sequencer
    sound.setHeistTension(isPlaying && sim.isCarryingLoot());
    sound.update(rawDt);

    // Update particles & floating text
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life += rawDt;
      if (p.life >= p.maxLife) {
        particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'ring') {
        p.size += rawDt * 6.5;
        p.alpha = 1 - p.life / p.maxLife;
      } else {
        p.vy += p.gravity * rawDt;
        p.x += p.vx * rawDt;
        p.y += p.vy * rawDt;
        if (p.angle !== undefined && p.vAngle !== undefined) {
          p.angle += p.vAngle * rawDt;
        }
        p.alpha = Math.max(0, 1 - p.life / p.maxLife);
      }
    }

    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const ft = floatingTexts[i];
      ft.life += rawDt;
      ft.y += ft.vy * rawDt;
      ft.vy *= 0.94;
      if (ft.life >= ft.maxLife) {
        floatingTexts.splice(i, 1);
      }
    }

    // Update camera with smooth player tracking, directional mouse look-ahead, and trauma shake
    const pPos = sim.player.getTorsoPos();
    const pVel = sim.player.limbs.pelvis.body.linvel();
    const speedMag = Math.hypot(pVel.x, pVel.y);

    const desiredLookX = isPlaying ? Math.max(-2.6, Math.min(2.6, (aimWorld.x - pPos.x) * 0.28)) : 2.2;
    const desiredLookY = isPlaying ? Math.max(-1.4, Math.min(1.4, (aimWorld.y - pPos.y) * 0.18)) : -0.6;
    camera.lookAheadX += (desiredLookX - camera.lookAheadX) * Math.min(1, rawDt * 6);
    camera.lookAheadY += (desiredLookY - camera.lookAheadY) * Math.min(1, rawDt * 6);

    const targetCamX = Math.max(
      sim.stage.bounds.minX + 6,
      Math.min(sim.stage.bounds.maxX - 6, pPos.x + camera.lookAheadX),
    );
    const targetCamY = Math.max(
      sim.stage.bounds.minY + 3,
      Math.min(sim.stage.bounds.maxY - 2, pPos.y - 0.8 + camera.lookAheadY),
    );
    camera.x += (targetCamX - camera.x) * Math.min(1, rawDt * 7.5);
    camera.y += (targetCamY - camera.y) * Math.min(1, rawDt * 6.5);

    // Subtle dynamic zoom-out during fast movement or big boss fights
    const baseZoom = viewW < 1000 ? 0.82 : 0.96;
    camera.targetZoom = Math.max(0.76, baseZoom - Math.min(0.12, speedMag * 0.008));
    camera.zoom += (camera.targetZoom - camera.zoom) * Math.min(1, rawDt * 3.5);

    // Velocity-scaled trauma shake decay
    camera.trauma = Math.max(0, camera.trauma - rawDt * 1.9);
    const shakeSq = camera.trauma * camera.trauma;
    camera.shakeX = (Math.random() * 2 - 1) * 0.36 * shakeSq;
    camera.shakeY = (Math.random() * 2 - 1) * 0.36 * shakeSq;
    camera.shakeAngle = (Math.random() * 2 - 1) * 0.025 * shakeSq;

    // Render full scene
    const renderState: SceneRenderState = {
      stage: sim.stage,
      platforms: sim.physics.platforms,
      props: sim.props.props,
      oilZones: sim.props.oilZones,
      loot: sim.props.loot,
      extraction: sim.props.extraction,
      torches,
      banners,
      particles,
      floatingTexts,
      camera,
      simTime: sim.physics.simTime,
      playerPos: pPos,
      carryingLoot: sim.isCarryingLoot(),
      aimWorld,
      tunnelWarning: sim.props.tunnelWarningActive,
    };

    ctx.clearRect(0, 0, viewW, viewH);
    renderer.drawBackground(ctx, renderState, viewW, viewH);
    renderer.beginWorldTransform(ctx, camera, viewW, viewH);
    renderer.drawWorldBack(ctx, renderState);
    renderer.drawProps(ctx, renderState);

    // Dropped weapons behind knights
    for (const w of sim.weapons.weapons) {
      if (w.holderKnightId === null) drawWeapon(ctx, w);
    }

    // Loot treasure
    if (sim.props.loot && !sim.props.loot.extracted) {
      renderer.drawLoot(ctx, sim.props.loot, sim.physics.simTime);
    }

    // Guards & Player active-ragdoll knights
    for (const g of sim.guards) {
      drawKnight(ctx, g, sim.physics.simTime);
    }
    drawKnight(ctx, sim.player, sim.physics.simTime);

    // Held weapons & flying crossbow bolts
    for (const w of sim.weapons.weapons) {
      if (w.holderKnightId !== null) drawWeapon(ctx, w);
    }
    for (const proj of sim.weapons.projectiles) {
      drawProjectile(ctx, proj);
    }

    renderer.drawWorldFront(ctx, renderState);
    renderer.endWorldTransform(ctx);
    renderer.drawPostOverlay(ctx, renderState, viewW, viewH);

    // Update HUD
    const carryingLoot = sim.isCarryingLoot();
    const objectiveText = sim.stage.isEndless
      ? `ENDLESS TRAIN ROOF — WAVE ${sim.waveNumber}`
      : carryingLoot
        ? `HAUL TO ${sim.stage.extraction.label.toUpperCase()}`
        : `STEAL ${sim.stage.loot.label.toUpperCase()}`;

    hud.render({
      mode,
      stageIndex: sim.stageIndex,
      stageId: sim.stage.id,
      stageName: sim.stage.name,
      stageSubtitle: sim.stage.subtitle,
      isEndless: Boolean(sim.stage.isEndless),
      waveNumber: sim.waveNumber,
      endlessScore: sim.endlessScore + sim.styleTotal,
      endlessBest: Math.max(progress.endlessBest, sim.endlessScore + sim.styleTotal),
      playerHp: Math.round(sim.player.hp),
      playerMaxHp: sim.player.maxHp,
      playerPoise: Math.round(sim.player.poise),
      playerMaxPoise: sim.player.maxPoise,
      playerStaggered: sim.player.state === 'STAGGERED' || sim.player.state === 'RECOVERING',
      weightCategory: sim.player.getWeightCategory(),
      heldMassKg: Number(sim.player.getHeldMassKg().toFixed(1)),
      weaponLabel: sim.player.weapon ? sim.player.weapon.spec.label : 'Bare Hands',
      carryingLoot,
      lootLabel: sim.stage.loot.label,
      lootIntegrity: Math.round(sim.props.loot?.integrity ?? 100),
      objectiveText,
      elapsedSeconds: sim.elapsedSeconds,
      styleFeed: sim.styleFeed,
      styleTotal: sim.styleTotal,
      hintText: sim.stage.hintText,
      tunnelWarning: sim.props.tunnelWarningActive,
      muted: sound.isMuted(),
      debrief: activeDebrief,
      fps: Math.round(fpsSmooth),
    });

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}

bootstrap().catch((err) => {
  console.error('Failed to bootstrap Tiny Knights, Heavy Swords:', err);
});
