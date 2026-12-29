import {
  PIXELS_PER_METER,
  type CameraState,
  type ExtractionZone,
  type FloatingText,
  type LootEntity,
  type OilZone,
  type Particle,
  type PropEntity,
  type StageDef,
  type StageTheme,
  type TorchLight,
  type Vec2,
  type VerletChain,
} from '../types.ts';
import type { StaticPlatform } from '../physics/world.ts';

export interface SceneRenderState {
  stage: StageDef;
  platforms: StaticPlatform[];
  props: PropEntity[];
  oilZones: OilZone[];
  loot: LootEntity | null;
  extraction: ExtractionZone | null;
  torches: TorchLight[];
  banners: VerletChain[];
  particles: Particle[];
  floatingTexts: FloatingText[];
  camera: CameraState;
  simTime: number;
  playerPos: Vec2;
  carryingLoot: boolean;
  aimWorld: Vec2;
  tunnelWarning: boolean;
}

const INK = '#141118';
const INK_W = 0.036;
const GOLD = '#FBBF24';
const GOLD_BRIGHT = '#FEF3C7';
const GOLD_DEEP = '#B45309';

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function posMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  outerR: number,
  innerR: number,
  rot: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i * Math.PI) / 4;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawHazardStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  stripeW: number,
  yellow: string,
  black: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = yellow;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = black;
  for (let sx = x - h - stripeW; sx < x + w + h + stripeW; sx += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(sx, y + h);
    ctx.lineTo(sx + stripeW, y + h);
    ctx.lineTo(sx + stripeW + h, y);
    ctx.lineTo(sx + h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export class SceneRenderer {
  private lastViewW = 1280;
  private lastViewH = 720;

  public worldToScreen(
    wx: number,
    wy: number,
    camera: CameraState,
    viewW: number,
    viewH: number,
  ): Vec2 {
    const scale = camera.zoom * PIXELS_PER_METER;
    const cx = camera.x + camera.shakeX;
    const cy = camera.y + camera.shakeY;
    const dx = (wx - cx) * scale;
    const dy = (wy - cy) * scale;
    const cos = Math.cos(camera.shakeAngle);
    const sin = Math.sin(camera.shakeAngle);
    return {
      x: viewW * 0.5 + dx * cos - dy * sin,
      y: viewH * 0.5 + dx * sin + dy * cos,
    };
  }

  public screenToWorld(
    sx: number,
    sy: number,
    camera: CameraState,
    viewW: number,
    viewH: number,
  ): Vec2 {
    const scale = camera.zoom * PIXELS_PER_METER;
    const cx = camera.x + camera.shakeX;
    const cy = camera.y + camera.shakeY;
    const dx = sx - viewW * 0.5;
    const dy = sy - viewH * 0.5;
    const cos = Math.cos(-camera.shakeAngle);
    const sin = Math.sin(-camera.shakeAngle);
    const rx = (dx * cos - dy * sin) / scale;
    const ry = (dx * sin + dy * cos) / scale;
    return {
      x: cx + rx,
      y: cy + ry,
    };
  }

  public beginWorldTransform(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    viewW: number,
    viewH: number,
  ): void {
    this.lastViewW = viewW;
    this.lastViewH = viewH;
    const scale = camera.zoom * PIXELS_PER_METER;
    const cx = camera.x + camera.shakeX;
    const cy = camera.y + camera.shakeY;
    ctx.save();
    ctx.translate(viewW * 0.5, viewH * 0.5);
    if (camera.shakeAngle !== 0) {
      ctx.rotate(camera.shakeAngle);
    }
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }

  public endWorldTransform(ctx: CanvasRenderingContext2D): void {
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // BACKGROUND & PARALLAX
  // ---------------------------------------------------------------------------

  public drawBackground(
    ctx: CanvasRenderingContext2D,
    state: SceneRenderState,
    viewW: number,
    viewH: number,
  ): void {
    this.lastViewW = viewW;
    this.lastViewH = viewH;
    const theme: StageTheme = state.stage.theme;
    const camX = state.camera.x * PIXELS_PER_METER;
    const camY = state.camera.y * PIXELS_PER_METER;
    const t = state.simTime;

    switch (theme) {
      case 'banquet':
        this.drawBanquetBg(ctx, viewW, viewH, camX, camY, t);
        break;
      case 'gorge':
        this.drawGorgeBg(ctx, viewW, viewH, camX, camY, t);
        break;
      case 'belfry':
        this.drawBelfryBg(ctx, viewW, viewH, camX, camY, t);
        break;
      case 'train':
        this.drawTrainBg(
          ctx,
          viewW,
          viewH,
          camX,
          camY,
          t,
          state.stage.trainSpeed ?? 24,
        );
        break;
      case 'vault':
        this.drawVaultBg(ctx, viewW, viewH, camX, camY, t);
        break;
    }
  }

  private drawBanquetBg(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    camY: number,
    t: number,
  ): void {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#18101E');
    grad.addColorStop(0.45, '#2A1826');
    grad.addColorStop(0.8, '#3B1E22');
    grad.addColorStop(1, '#1B1014');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle warm hearth wash near lower walls
    const hearthGlow = ctx.createLinearGradient(0, h * 0.45, 0, h);
    hearthGlow.addColorStop(0, 'rgba(251, 146, 60, 0)');
    hearthGlow.addColorStop(0.6, `rgba(217, 119, 6, ${0.09 + Math.sin(t * 2.3) * 0.015})`);
    hearthGlow.addColorStop(1, 'rgba(120, 53, 15, 0.22)');
    ctx.fillStyle = hearthGlow;
    ctx.fillRect(0, h * 0.45, w, h * 0.55);

    // Layer 1: Gothic stained-glass arches (slow parallax)
    const period1 = 360;
    const off1 = posMod(camX * 0.14, period1);
    const yShift1 = -camY * 0.06;
    for (let x = -off1 - period1; x < w + period1; x += period1) {
      const idx = Math.floor((x + camX * 0.14) / period1);
      const archW = 140;
      const archTop = h * 0.08 + yShift1;
      const archBot = h * 0.72 + yShift1;
      const cx = x + period1 * 0.5;

      // Glowing stained glass backdrop
      const glassGrad = ctx.createLinearGradient(cx, archTop, cx, archBot);
      const isWarm = posMod(idx, 2) === 0;
      glassGrad.addColorStop(0, isWarm ? 'rgba(251, 191, 36, 0.28)' : 'rgba(56, 189, 248, 0.16)');
      glassGrad.addColorStop(0.45, isWarm ? 'rgba(234, 88, 12, 0.2)' : 'rgba(167, 139, 250, 0.18)');
      glassGrad.addColorStop(1, 'rgba(30, 18, 32, 0.35)');
      ctx.fillStyle = glassGrad;
      ctx.beginPath();
      ctx.moveTo(cx - archW * 0.5, archBot);
      ctx.lineTo(cx - archW * 0.5, archTop + archW * 0.55);
      ctx.quadraticCurveTo(cx - archW * 0.48, archTop + 18, cx, archTop);
      ctx.quadraticCurveTo(cx + archW * 0.48, archTop + 18, cx + archW * 0.5, archTop + archW * 0.55);
      ctx.lineTo(cx + archW * 0.5, archBot);
      ctx.closePath();
      ctx.fill();

      // Mullion tracery silhouette
      ctx.strokeStyle = '#1E1220';
      ctx.lineWidth = 6;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(cx, archTop + 16);
      ctx.lineTo(cx, archBot);
      ctx.moveTo(cx - archW * 0.26, archTop + 56);
      ctx.lineTo(cx - archW * 0.26, archBot);
      ctx.moveTo(cx + archW * 0.26, archTop + 56);
      ctx.lineTo(cx + archW * 0.26, archBot);
      ctx.moveTo(cx - archW * 0.5, archTop + (archBot - archTop) * 0.48);
      ctx.lineTo(cx + archW * 0.5, archTop + (archBot - archTop) * 0.48);
      ctx.stroke();

      // Rose medallion at arch apex
      ctx.beginPath();
      ctx.arc(cx, archTop + 62, 26, 0, Math.PI * 2);
      ctx.fillStyle = isWarm ? 'rgba(253, 224, 71, 0.25)' : 'rgba(244, 114, 182, 0.16)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#1E1220';
      ctx.stroke();

      // Angled light shaft
      ctx.save();
      ctx.fillStyle = isWarm ? 'rgba(251, 191, 36, 0.045)' : 'rgba(147, 197, 253, 0.03)';
      ctx.beginPath();
      ctx.moveTo(cx - archW * 0.35, archTop + 70);
      ctx.lineTo(cx + archW * 0.35, archTop + 70);
      ctx.lineTo(cx + archW * 1.15, h);
      ctx.lineTo(cx - archW * 0.05, h);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Layer 2: Colonnade pillars & arched stone ceiling ribs
    const period2 = 240;
    const off2 = posMod(camX * 0.28, period2);
    const yShift2 = -camY * 0.12;
    ctx.fillStyle = '#1D121D';
    for (let x = -off2 - period2; x < w + period2; x += period2) {
      ctx.fillRect(x - 22, 0, 44, h);
      // Pillar cap highlight
      ctx.fillStyle = '#2B1B2B';
      ctx.fillRect(x - 28, h * 0.18 + yShift2, 56, 16);
      ctx.fillStyle = '#1D121D';
      // Ribbed vault arch spanning to next pillar
      ctx.strokeStyle = '#170E18';
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.moveTo(x, h * 0.19 + yShift2);
      ctx.quadraticCurveTo(x + period2 * 0.5, -20 + yShift2, x + period2, h * 0.19 + yShift2);
      ctx.stroke();
      // Hanging heraldic tapestry silhouette between pillars
      const tx = x + period2 * 0.5;
      ctx.fillStyle = '#3D1422';
      ctx.beginPath();
      ctx.moveTo(tx - 24, h * 0.26 + yShift2);
      ctx.lineTo(tx + 24, h * 0.26 + yShift2);
      ctx.lineTo(tx + 24, h * 0.56 + yShift2);
      ctx.lineTo(tx, h * 0.62 + yShift2);
      ctx.lineTo(tx - 24, h * 0.56 + yShift2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#1D121D';
    }

    // Layer 3: Lower stone wainscoting arches + warm dust motes
    const period3 = 160;
    const off3 = posMod(camX * 0.45, period3);
    ctx.fillStyle = '#140D15';
    ctx.fillRect(0, h * 0.78, w, h * 0.22);
    ctx.fillStyle = '#241722';
    for (let x = -off3 - period3; x < w + period3; x += period3) {
      ctx.fillRect(x, h * 0.75, 16, h * 0.25);
      ctx.fillRect(x, h * 0.75, period3, 8);
    }

    this.drawAmbientMotes(ctx, w, h, camX * 0.5, t, 'rgba(253, 224, 71, 0.35)', 28);
  }

  private drawGorgeBg(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    camY: number,
    t: number,
  ): void {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0F1426');
    grad.addColorStop(0.32, '#1E213C');
    grad.addColorStop(0.62, '#593245');
    grad.addColorStop(0.84, '#B45338');
    grad.addColorStop(1, '#261822');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Twinkling high stars
    for (let i = 0; i < 42; i++) {
      const sx = posMod(hash(i * 3.1) * w * 1.4 - camX * 0.03, w);
      const sy = hash(i * 7.7) * h * 0.38;
      const pulse = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.1 + i * 1.9));
      ctx.fillStyle = `rgba(254, 243, 199, ${pulse})`;
      ctx.fillRect(sx, sy, i % 5 === 0 ? 2.5 : 1.5, i % 5 === 0 ? 2.5 : 1.5);
    }

    // Dramatic crescent moon
    const moonX = w * 0.78 - camX * 0.02;
    const moonY = h * 0.19 - camY * 0.02;
    const moonHalo = ctx.createRadialGradient(moonX, moonY, 18, moonX, moonY, 140);
    moonHalo.addColorStop(0, 'rgba(254, 243, 199, 0.38)');
    moonHalo.addColorStop(0.4, 'rgba(251, 191, 36, 0.12)');
    moonHalo.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = moonHalo;
    ctx.beginPath();
    ctx.arc(moonX, moonY, 140, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#FEF3C7';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#181C34';
    ctx.beginPath();
    ctx.arc(moonX + 13, moonY - 7, 30, 0, Math.PI * 2);
    ctx.fill();

    // Layer 1: Distant jagged mountain range
    this.drawMountainLayer(ctx, w, h, camX * 0.08, h * 0.54 - camY * 0.04, 150, 210, '#2B233D', 11);

    // Subtle mist band
    const mist1 = ctx.createLinearGradient(0, h * 0.48, 0, h * 0.75);
    mist1.addColorStop(0, 'rgba(244, 162, 97, 0)');
    mist1.addColorStop(0.5, 'rgba(244, 162, 97, 0.18)');
    mist1.addColorStop(1, 'rgba(42, 26, 42, 0)');
    ctx.fillStyle = mist1;
    ctx.fillRect(0, h * 0.48, w, h * 0.27);

    // Layer 2: Mid craggy ridges + distant castle spire silhouette
    this.drawMountainLayer(ctx, w, h, camX * 0.2, h * 0.65 - camY * 0.08, 120, 150, '#1D182C', 37);

    const spireX = posMod(w * 0.34 - camX * 0.2, w + 400) - 200;
    const spireBase = h * 0.52 - camY * 0.08;
    ctx.fillStyle = '#1B1426';
    ctx.fillRect(spireX - 18, spireBase - 90, 36, 120);
    ctx.beginPath();
    ctx.moveTo(spireX - 24, spireBase - 90);
    ctx.lineTo(spireX, spireBase - 148);
    ctx.lineTo(spireX + 24, spireBase - 90);
    ctx.closePath();
    ctx.fill();
    // Distant warm watchtower beacon
    ctx.fillStyle = `rgba(251, 191, 36, ${0.7 + 0.3 * Math.sin(t * 4)})`;
    ctx.fillRect(spireX - 4, spireBase - 76, 8, 12);

    // Layer 3: Foreground canyon walls & deep swirling fog
    this.drawMountainLayer(ctx, w, h, camX * 0.42, h * 0.8 - camY * 0.12, 90, 100, '#120E19', 73);
    const fogGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
    fogGrad.addColorStop(0, 'rgba(251, 146, 60, 0)');
    fogGrad.addColorStop(0.45, 'rgba(217, 119, 6, 0.12)');
    fogGrad.addColorStop(0.85, 'rgba(19, 25, 42, 0.72)');
    fogGrad.addColorStop(1, 'rgba(11, 13, 24, 0.92)');
    ctx.fillStyle = fogGrad;
    ctx.fillRect(0, h * 0.66, w, h * 0.34);

    // Drifting wind streaks across the gorge
    ctx.strokeStyle = 'rgba(254, 243, 199, 0.14)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) {
      const len = 45 + hash(i * 9.3) * 85;
      const speed = 130 + hash(i * 5.2) * 140;
      const wx = posMod(hash(i * 1.7) * w + t * speed - camX * 0.35, w + len * 2) - len;
      const wy = h * (0.22 + hash(i * 4.4) * 0.58) + Math.sin(t * 2 + i) * 6;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(wx + len, wy + Math.sin(t + i) * 2);
      ctx.stroke();
    }
  }

  private drawMountainLayer(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    scrollX: number,
    baseY: number,
    peakHeight: number,
    step: number,
    color: string,
    seed: number,
  ): void {
    const startIdx = Math.floor(scrollX / step) - 2;
    const endIdx = startIdx + Math.ceil(w / step) + 5;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-step, h + 10);
    for (let i = startIdx; i <= endIdx; i++) {
      const x = i * step - scrollX;
      const hFrac = hash(i * 1.37 + seed);
      const ridge = i % 2 === 0 ? 0.55 + hFrac * 0.45 : 0.18 + hFrac * 0.35;
      ctx.lineTo(x, baseY - peakHeight * ridge);
    }
    ctx.lineTo(w + step, h + 10);
    ctx.closePath();
    ctx.fill();
  }

  private drawBelfryBg(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    camY: number,
    t: number,
  ): void {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0F0B1A');
    grad.addColorStop(0.5, '#1F162A');
    grad.addColorStop(1, '#14101C');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Giant backlit amber clock-face rose window
    const faceX = w * 0.52 - camX * 0.05;
    const faceY = h * 0.38 - camY * 0.05;
    const faceR = Math.min(w, h) * 0.36;
    const faceGlow = ctx.createRadialGradient(faceX, faceY, faceR * 0.2, faceX, faceY, faceR * 1.55);
    faceGlow.addColorStop(0, 'rgba(251, 191, 36, 0.26)');
    faceGlow.addColorStop(0.55, 'rgba(217, 119, 6, 0.11)');
    faceGlow.addColorStop(1, 'rgba(20, 14, 28, 0)');
    ctx.fillStyle = faceGlow;
    ctx.beginPath();
    ctx.arc(faceX, faceY, faceR * 1.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.24)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(faceX, faceY, faceR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 4;
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(faceX + Math.cos(a) * faceR * 0.78, faceY + Math.sin(a) * faceR * 0.78);
      ctx.lineTo(faceX + Math.cos(a) * faceR * 0.96, faceY + Math.sin(a) * faceR * 0.96);
      ctx.stroke();
    }
    // Giant clock hands silhouetted inside
    ctx.save();
    ctx.translate(faceX, faceY);
    ctx.strokeStyle = '#181122';
    ctx.lineCap = 'round';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(t * 0.04 - 0.8) * faceR * 0.56, Math.sin(t * 0.04 - 0.8) * faceR * 0.56);
    ctx.stroke();
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(t * 0.22 - 1.6) * faceR * 0.82, Math.sin(t * 0.22 - 1.6) * faceR * 0.82);
    ctx.stroke();
    ctx.restore();

    // Layer 1: Huge slowly rotating silhouette gears
    const gears = [
      { bx: 0.18, by: 0.3, r: 150, teeth: 14, speed: 0.11, color: '#1B1325' },
      { bx: 0.84, by: 0.26, r: 185, teeth: 18, speed: -0.09, color: '#1A1224' },
      { bx: 0.32, by: 0.72, r: 130, teeth: 12, speed: -0.15, color: '#22172B' },
      { bx: 0.72, by: 0.7, r: 145, teeth: 16, speed: 0.13, color: '#201529' },
    ];
    for (const g of gears) {
      const gx = posMod(g.bx * w - camX * 0.12, w + g.r * 2) - g.r;
      const gy = g.by * h - camY * 0.1;
      this.drawSilhouetteGear(ctx, gx, gy, g.r, g.teeth, t * g.speed, g.color);
    }

    // Layer 2: Vertical belfry timber rafters & cross-braces
    const period = 300;
    const off = posMod(camX * 0.26, period);
    ctx.strokeStyle = '#16101E';
    ctx.fillStyle = '#16101E';
    for (let x = -off - period; x < w + period; x += period) {
      ctx.fillRect(x, 0, 26, h);
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(x + 26, h * 0.15);
      ctx.lineTo(x + period, h * 0.45);
      ctx.moveTo(x + 26, h * 0.45);
      ctx.lineTo(x + period, h * 0.15);
      ctx.stroke();
    }

    // Layer 3: Hanging counterweight chains
    const chainPeriod = 220;
    const chainOff = posMod(camX * 0.4, chainPeriod);
    for (let x = -chainOff - chainPeriod; x < w + chainPeriod; x += chainPeriod) {
      const idx = Math.floor((x + camX * 0.4) / chainPeriod);
      const sway = Math.sin(t * 0.9 + idx) * 8;
      ctx.strokeStyle = '#2A1E34';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x + 90, 0);
      ctx.lineTo(x + 90 + sway, h * 0.68);
      ctx.stroke();
      ctx.fillStyle = '#1C1425';
      ctx.fillRect(x + 76 + sway, h * 0.65, 28, 42);
    }

    this.drawAmbientMotes(ctx, w, h, camX * 0.35, t, 'rgba(251, 191, 36, 0.32)', 24);
  }

  private drawSilhouetteGear(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    teeth: number,
    rot: number,
    color: string,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.beginPath();
    const outerR = r * 1.12;
    const innerR = r * 0.94;
    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i++) {
      const a0 = i * step;
      const a1 = a0 + step * 0.22;
      const a2 = a0 + step * 0.48;
      const a3 = a0 + step * 0.72;
      if (i === 0) ctx.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      else ctx.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      ctx.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    }
    ctx.closePath();
    ctx.fill();

    // Spokes via even-odd cutout effect using dark inner circle + spokes
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(251, 191, 36, 0.04)';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = r * 0.12;
    for (let s = 0; s < 5; s++) {
      const sa = (s * Math.PI * 2) / 5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sa) * r * 0.88, Math.sin(sa) * r * 0.88);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawTrainBg(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    camY: number,
    t: number,
    trainSpeed: number,
  ): void {
    const pxSpeed = trainSpeed * PIXELS_PER_METER;
    // Moonlit sapphire sky gradient
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#070B19');
    grad.addColorStop(0.42, '#13203B');
    grad.addColorStop(0.75, '#273654');
    grad.addColorStop(1, '#0E1320');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Stars
    for (let i = 0; i < 60; i++) {
      const sx = posMod(hash(i * 4.7) * w - t * 6 - camX * 0.02, w);
      const sy = hash(i * 8.3) * h * 0.5;
      const alpha = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.5 + i));
      ctx.fillStyle = `rgba(226, 232, 240, ${alpha})`;
      const sz = i % 7 === 0 ? 2.6 : 1.5;
      ctx.fillRect(sx, sy, sz, sz);
    }

    // Moon with silver-blue corona
    const mx = w * 0.74;
    const my = h * 0.21;
    const halo = ctx.createRadialGradient(mx, my, 20, mx, my, 170);
    halo.addColorStop(0, 'rgba(226, 232, 240, 0.32)');
    halo.addColorStop(0.5, 'rgba(125, 211, 252, 0.1)');
    halo.addColorStop(1, 'rgba(14, 19, 32, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, 170, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.arc(mx, my, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.beginPath();
    ctx.arc(mx - 10, my + 8, 9, 0, Math.PI * 2);
    ctx.arc(mx + 12, my - 10, 6, 0, Math.PI * 2);
    ctx.fill();

    // Fast-streaking clouds
    ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
    for (let i = 0; i < 10; i++) {
      const cw = 130 + hash(i * 6.1) * 180;
      const ch = 12 + hash(i * 3.7) * 18;
      const cx = posMod(hash(i * 9.1) * (w + 400) - t * (pxSpeed * 0.08 + i * 9), w + cw * 2) - cw;
      const cy = h * (0.08 + hash(i * 2.9) * 0.38);
      roundedRectPath(ctx, cx, cy, cw, ch, ch * 0.5);
      ctx.fill();
    }

    // Layer 1: Distant alpine peaks scrolling steadily
    this.drawMountainLayer(
      ctx,
      w,
      h,
      t * pxSpeed * 0.07 + camX * 0.1,
      h * 0.62 - camY * 0.04,
      155,
      180,
      '#162138',
      91,
    );

    // Layer 2: Sweeping moonlit stone viaduct arches scrolling fast!
    const archPeriod = 220;
    const viaductScroll = t * pxSpeed * 0.36 + camX * 0.25;
    const vOff = posMod(viaductScroll, archPeriod);
    const vTop = h * 0.6 - camY * 0.08;
    ctx.fillStyle = '#111728';
    ctx.fillRect(0, vTop, w, 18);
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(0, vTop, w, 4);
    for (let x = -vOff - archPeriod; x < w + archPeriod; x += archPeriod) {
      // Pier
      ctx.fillStyle = '#111728';
      ctx.fillRect(x, vTop + 14, 38, h - vTop);
      // Arch spandrel
      ctx.beginPath();
      ctx.moveTo(x + 38, vTop + 14);
      ctx.lineTo(x + archPeriod, vTop + 14);
      ctx.lineTo(x + archPeriod, vTop + 100);
      ctx.quadraticCurveTo(x + 38 + (archPeriod - 38) * 0.5, vTop - 2, x + 38, vTop + 100);
      ctx.closePath();
      ctx.fill();
    }

    // Layer 3: High-speed pine silhouettes whipping past
    const pinePeriod = 110;
    const pineScroll = t * pxSpeed * 0.85 + camX * 0.55;
    const pOff = posMod(pineScroll, pinePeriod);
    ctx.fillStyle = '#0A0E1A';
    for (let x = -pOff - pinePeriod; x < w + pinePeriod; x += pinePeriod) {
      const idx = Math.floor((x + pineScroll) / pinePeriod);
      const treeH = 95 + hash(idx * 2.13) * 95;
      const base = h * 0.96;
      const tx = x + hash(idx * 5.7) * 40;
      ctx.fillRect(tx - 5, base - 24, 10, 32);
      for (let tier = 0; tier < 3; tier++) {
        const ty = base - 22 - tier * (treeH * 0.27);
        const tw = (36 - tier * 8) * (0.85 + hash(idx + tier) * 0.35);
        ctx.beginPath();
        ctx.moveTo(tx - tw, ty);
        ctx.lineTo(tx, ty - treeH * 0.42);
        ctx.lineTo(tx + tw, ty);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Speed wind streaks & glowing coal sparks trailing right-to-left
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.2)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 16; i++) {
      const len = 55 + hash(i * 3.3) * 110;
      const sx = posMod(hash(i * 7.1) * (w + 300) - t * (pxSpeed * 1.15 + i * 20), w + len * 2) - len;
      const sy = hash(i * 4.9) * h * 0.88;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + len, sy);
      ctx.stroke();
    }
    for (let i = 0; i < 10; i++) {
      const sx = posMod(hash(i * 11.4) * (w + 200) - t * (pxSpeed * 1.35 + i * 28), w + 100) - 50;
      const sy = h * 0.35 + hash(i * 6.2) * h * 0.45 + Math.sin(t * 7 + i) * 10;
      ctx.fillStyle = `rgba(251, 191, 36, ${0.4 + hash(i) * 0.4})`;
      ctx.fillRect(sx, sy, 6, 2);
    }
  }

  private drawVaultBg(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    camX: number,
    camY: number,
    t: number,
  ): void {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#0E0B1D');
    grad.addColorStop(0.38, '#1E1633');
    grad.addColorStop(0.75, '#3D271E');
    grad.addColorStop(1, '#1A1214');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Layer 1: Soaring vaulted cathedral ribs & golden sunbeams
    const period1 = 320;
    const off1 = posMod(camX * 0.14, period1);
    const yShift1 = -camY * 0.05;
    for (let x = -off1 - period1; x < w + period1; x += period1) {
      const cx = x + period1 * 0.5;
      // Tall golden sunbeam shaft
      const beam = ctx.createLinearGradient(cx, 0, cx, h);
      beam.addColorStop(0, 'rgba(253, 224, 71, 0.16)');
      beam.addColorStop(0.55, 'rgba(251, 191, 36, 0.06)');
      beam.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(cx - 32, 0);
      ctx.lineTo(cx + 32, 0);
      ctx.lineTo(cx + 120, h);
      ctx.lineTo(cx - 60, h);
      ctx.closePath();
      ctx.fill();

      // Ribbed vault arches
      ctx.strokeStyle = '#181124';
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.moveTo(x, h * 0.65 + yShift1);
      ctx.quadraticCurveTo(x + period1 * 0.5, -35 + yShift1, x + period1, h * 0.65 + yShift1);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(251, 191, 36, 0.2)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Layer 2: Fluted golden-trimmed royal pillars & treasure-heap silhouettes
    const period2 = 260;
    const off2 = posMod(camX * 0.28, period2);
    for (let x = -off2 - period2; x < w + period2; x += period2) {
      // Pile of gold silhouette in alcove
      ctx.fillStyle = 'rgba(180, 83, 9, 0.28)';
      ctx.beginPath();
      ctx.moveTo(x + 30, h * 0.86);
      ctx.quadraticCurveTo(x + period2 * 0.5, h * 0.62, x + period2 - 30, h * 0.86);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
      ctx.beginPath();
      ctx.arc(x + period2 * 0.45, h * 0.74, 3, 0, Math.PI * 2);
      ctx.arc(x + period2 * 0.56, h * 0.78, 2.5, 0, Math.PI * 2);
      ctx.fill();

      // Pillar
      ctx.fillStyle = '#1C1426';
      ctx.fillRect(x - 24, 0, 48, h);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
      ctx.fillRect(x - 24, 0, 4, h);
      ctx.fillRect(x + 20, 0, 4, h);
      ctx.fillStyle = '#B45309';
      ctx.fillRect(x - 30, h * 0.16, 60, 12);
      ctx.fillRect(x - 30, h * 0.74, 60, 12);
    }

    // Layer 3: Ornate balustrade silhouette
    const period3 = 120;
    const off3 = posMod(camX * 0.42, period3);
    ctx.fillStyle = '#140E1A';
    ctx.fillRect(0, h * 0.82, w, h * 0.18);
    ctx.fillStyle = '#2B1F2E';
    ctx.fillRect(0, h * 0.77, w, 9);
    for (let x = -off3 - period3; x < w + period3; x += period3) {
      ctx.fillRect(x, h * 0.77, 14, h * 0.23);
    }

    this.drawAmbientMotes(ctx, w, h, camX * 0.4, t, 'rgba(253, 224, 71, 0.5)', 36);
  }

  private drawAmbientMotes(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    scrollX: number,
    t: number,
    color: string,
    count: number,
  ): void {
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const mx = posMod(hash(i * 5.3) * w * 1.3 - scrollX * 0.4 + Math.sin(t * 0.7 + i) * 22, w);
      const my = posMod(hash(i * 9.7) * h - t * (10 + hash(i) * 14), h);
      const r = 1.2 + hash(i * 2.4) * 2;
      ctx.beginPath();
      ctx.arc(mx, my, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------------------------------------------------------------------------
  // WORLD BACK: TORCHES, BANNERS, EXTRACTION, PLATFORMS, OIL
  // ---------------------------------------------------------------------------

  public drawWorldBack(ctx: CanvasRenderingContext2D, state: SceneRenderState): void {
    const t = state.simTime;

    // 1. Soft warm torchlight halos & wall sconces
    for (const torch of state.torches) {
      this.drawTorch(ctx, torch, t);
    }

    // 2. Hanging Verlet banners
    for (const banner of state.banners) {
      this.drawBanner(ctx, banner);
    }

    // 3. Extraction zone
    if (state.extraction) {
      this.drawExtraction(ctx, state.extraction, t, state.carryingLoot);
    }

    // 4. Static platforms
    const trainSpeed = state.stage.trainSpeed ?? 0;
    for (const platform of state.platforms) {
      this.drawPlatform(ctx, platform, t, trainSpeed);
    }

    // 5. Oil slick zones
    for (const zone of state.oilZones) {
      this.drawOilZone(ctx, zone, t);
    }
  }

  private drawTorch(ctx: CanvasRenderingContext2D, torch: TorchLight, t: number): void {
    const flick =
      Math.sin(t * 11.3 + torch.phase) * 0.08 +
      Math.sin(t * 23.7 + torch.phase * 2.1) * 0.04;
    const rad = torch.radius * (1 + flick);

    // Warm radial halo
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(torch.x, torch.y - 0.14, 0.05, torch.x, torch.y - 0.14, rad);
    halo.addColorStop(0, `rgba(251, 191, 36, ${0.26 + flick * 0.25})`);
    halo.addColorStop(0.38, `rgba(234, 88, 12, ${0.12 + flick * 0.12})`);
    halo.addColorStop(1, 'rgba(234, 88, 12, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(torch.x, torch.y - 0.14, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Wrought iron wall sconce
    ctx.save();
    ctx.translate(torch.x, torch.y);
    ctx.lineWidth = INK_W * 0.9;
    ctx.strokeStyle = INK;
    ctx.fillStyle = '#3F3A42';
    // Bracket plate
    roundedRectPath(ctx, -0.09, -0.05, 0.18, 0.42, 0.03);
    ctx.fill();
    ctx.stroke();
    // Torch shaft
    ctx.fillStyle = '#6B4423';
    ctx.beginPath();
    ctx.moveTo(-0.045, 0.26);
    ctx.lineTo(0.045, 0.26);
    ctx.lineTo(0.08, -0.08);
    ctx.lineTo(-0.08, -0.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Iron bowl
    ctx.fillStyle = '#27242C';
    ctx.beginPath();
    ctx.moveTo(-0.12, -0.06);
    ctx.lineTo(0.12, -0.06);
    ctx.lineTo(0.075, 0.02);
    ctx.lineTo(-0.075, 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Animated layered flame
    const swayX = Math.sin(t * 14 + torch.phase) * 0.035;
    const fH = 0.28 + flick * 0.45;
    ctx.fillStyle = '#EA580C';
    ctx.beginPath();
    ctx.moveTo(-0.09, -0.06);
    ctx.quadraticCurveTo(-0.12, -0.18, swayX, -0.06 - fH);
    ctx.quadraticCurveTo(0.12, -0.18, 0.09, -0.06);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.moveTo(-0.055, -0.06);
    ctx.quadraticCurveTo(-0.07, -0.15, swayX * 0.7, -0.06 - fH * 0.72);
    ctx.quadraticCurveTo(0.07, -0.15, 0.055, -0.06);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = GOLD_BRIGHT;
    ctx.beginPath();
    ctx.arc(swayX * 0.3, -0.11, 0.032, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawBanner(ctx: CanvasRenderingContext2D, chain: VerletChain): void {
    const nodes = chain.nodes;
    if (nodes.length < 2) return;

    const leftPts: Vec2[] = [];
    const rightPts: Vec2[] = [];
    const n = nodes.length;

    for (let i = 0; i < n; i++) {
      const prev = nodes[Math.max(0, i - 1)];
      const next = nodes[Math.min(n - 1, i + 1)];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const frac = i / (n - 1);
      const halfW = (chain.widthStart + (chain.widthEnd - chain.widthStart) * frac) * 0.5;
      leftPts.push({ x: nodes[i].x + nx * halfW, y: nodes[i].y + ny * halfW });
      rightPts.push({ x: nodes[i].x - nx * halfW, y: nodes[i].y - ny * halfW });
    }

    // Swallowtail tip notch
    const last = nodes[n - 1];
    const prevLast = nodes[n - 2];
    const tdx = last.x - prevLast.x;
    const tdy = last.y - prevLast.y;
    const tlen = Math.hypot(tdx, tdy) || 1;
    const notchX = last.x - (tdx / tlen) * 0.24;
    const notchY = last.y - (tdy / tlen) * 0.24;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(leftPts[0].x, leftPts[0].y);
    for (let i = 1; i < n; i++) ctx.lineTo(leftPts[i].x, leftPts[i].y);
    ctx.lineTo(notchX, notchY);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(rightPts[i].x, rightPts[i].y);
    ctx.closePath();

    ctx.fillStyle = chain.color;
    ctx.fill();
    ctx.lineWidth = INK_W;
    ctx.strokeStyle = chain.outlineColor || INK;
    ctx.stroke();

    // Gold center heraldic stripe
    ctx.beginPath();
    ctx.moveTo(nodes[0].x, nodes[0].y);
    for (let i = 1; i < n - 1; i++) ctx.lineTo(nodes[i].x, nodes[i].y);
    ctx.lineTo(notchX, notchY);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = Math.max(0.03, chain.widthStart * 0.14);
    ctx.stroke();

    // Iron hanging rod
    const top = nodes[0];
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(leftPts[0].x - 0.08, top.y);
    ctx.lineTo(rightPts[0].x + 0.08, top.y);
    ctx.stroke();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 0.04;
    ctx.stroke();
    ctx.restore();
  }

  private drawExtraction(
    ctx: CanvasRenderingContext2D,
    ex: ExtractionZone,
    t: number,
    carryingLoot: boolean,
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * (carryingLoot ? 6 : 2.6));
    const glowAlpha = carryingLoot ? 0.25 + pulse * 0.18 : 0.1 + pulse * 0.06;

    // Glowing vertical drop beacon column
    ctx.save();
    const beam = ctx.createLinearGradient(ex.x, ex.y - ex.height * 2.2, ex.x, ex.y + ex.height * 0.6);
    beam.addColorStop(0, 'rgba(251, 191, 36, 0)');
    beam.addColorStop(0.7, `rgba(251, 191, 36, ${glowAlpha * 0.6})`);
    beam.addColorStop(1, `rgba(251, 191, 36, ${glowAlpha})`);
    ctx.fillStyle = beam;
    ctx.fillRect(ex.x - ex.width * 0.5, ex.y - ex.height * 2.2, ex.width, ex.height * 2.8);

    // Animated dashed target zone ring
    ctx.strokeStyle = carryingLoot ? GOLD : 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = carryingLoot ? 0.055 : 0.036;
    ctx.setLineDash([0.2, 0.16]);
    ctx.lineDashOffset = -t * 0.9;
    roundedRectPath(
      ctx,
      ex.x - ex.width * 0.5,
      ex.y - ex.height * 0.5,
      ex.width,
      ex.height,
      0.16,
    );
    ctx.stroke();
    ctx.setLineDash([]);

    if (ex.kind === 'balloon' || ex.kind === 'heli_balloon') {
      const bob = Math.sin(t * (ex.kind === 'heli_balloon' ? 3.4 : 1.9)) * 0.16;
      const tilt = ex.kind === 'heli_balloon' ? -0.14 + Math.sin(t * 2.6) * 0.04 : Math.sin(t * 1.1) * 0.03;
      const bx = ex.x;
      const by = ex.y - 1.55 + bob;

      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(tilt);

      // Tether rope for train sky-balloon
      if (ex.kind === 'heli_balloon') {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 0.06;
        ctx.beginPath();
        ctx.moveTo(0.25, 1.45);
        ctx.quadraticCurveTo(1.2, 2.35, 2.6, 2.65);
        ctx.stroke();
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 0.025;
        ctx.stroke();
      }

      // Basket suspension ropes
      ctx.strokeStyle = '#47301C';
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      ctx.moveTo(-0.38, 0.45);
      ctx.lineTo(-0.28, 1.25);
      ctx.moveTo(0.38, 0.45);
      ctx.lineTo(0.28, 1.25);
      ctx.moveTo(-0.18, 0.52);
      ctx.lineTo(-0.14, 1.25);
      ctx.moveTo(0.18, 0.52);
      ctx.lineTo(0.14, 1.25);
      ctx.stroke();

      // Burner flame glow
      const bFlick = 0.65 + 0.35 * Math.sin(t * 15);
      ctx.fillStyle = `rgba(251, 146, 60, ${0.7 * bFlick})`;
      ctx.beginPath();
      ctx.ellipse(0, 0.96, 0.14 * bFlick, 0.2 * bFlick, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = GOLD_BRIGHT;
      ctx.beginPath();
      ctx.arc(0, 1.0, 0.06 * bFlick, 0, Math.PI * 2);
      ctx.fill();

      // Balloon envelope (royal teal & gold striped)
      const envR = 0.98;
      ctx.beginPath();
      ctx.moveTo(-0.38, 0.45);
      ctx.bezierCurveTo(-envR * 1.15, -0.05, -envR * 1.1, -1.25, 0, -1.45);
      ctx.bezierCurveTo(envR * 1.1, -1.25, envR * 1.15, -0.05, 0.38, 0.45);
      ctx.closePath();
      ctx.fillStyle = ex.kind === 'heli_balloon' ? '#0EA5E9' : '#0284C7';
      ctx.fill();

      // Cream & gold gores clipped to envelope
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#FEF3C7';
      ctx.beginPath();
      ctx.ellipse(0, -0.45, 0.42, 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = GOLD;
      ctx.fillRect(-envR * 1.2, -0.52, envR * 2.4, 0.16);
      ctx.fillRect(-envR * 1.2, -0.25, envR * 2.4, 0.07);
      // Center highlight band
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.ellipse(-0.36, -0.58, 0.22, 0.72, -0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.lineWidth = INK_W * 1.1;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Trailing pennant streamer for heli_balloon
      if (ex.kind === 'heli_balloon') {
        const wave = Math.sin(t * 14) * 0.14;
        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.moveTo(-0.92, -0.55);
        ctx.lineTo(-1.85, -0.48 + wave);
        ctx.lineTo(-1.62, -0.3 + wave * 0.7);
        ctx.lineTo(-1.85, -0.14 + wave);
        ctx.lineTo(-0.9, -0.28);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = INK_W * 0.8;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }

      // Woven wicker basket
      roundedRectPath(ctx, -0.42, 1.22, 0.84, 0.48, 0.07);
      ctx.fillStyle = '#92400E';
      ctx.fill();
      ctx.strokeStyle = '#78350F';
      ctx.lineWidth = 0.025;
      ctx.beginPath();
      ctx.moveTo(-0.42, 1.38);
      ctx.lineTo(0.42, 1.38);
      ctx.moveTo(-0.42, 1.54);
      ctx.lineTo(0.42, 1.54);
      ctx.moveTo(-0.14, 1.22);
      ctx.lineTo(-0.14, 1.7);
      ctx.moveTo(0.14, 1.22);
      ctx.lineTo(0.14, 1.7);
      ctx.stroke();
      roundedRectPath(ctx, -0.42, 1.22, 0.84, 0.48, 0.07);
      ctx.lineWidth = INK_W;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Sandbags
      ctx.fillStyle = '#D6D3D1';
      for (const sx of [-0.46, 0.46]) {
        ctx.beginPath();
        ctx.ellipse(sx, 1.48, 0.09, 0.13, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = INK_W * 0.75;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }
      ctx.restore();
    } else {
      // Armored getaway minecart
      const cy = ex.y + ex.height * 0.5 - 0.1;
      ctx.save();
      ctx.translate(ex.x, cy);
      // Track rail strip
      ctx.fillStyle = '#475569';
      ctx.fillRect(-1.35, -0.02, 2.7, 0.1);
      ctx.lineWidth = INK_W * 0.8;
      ctx.strokeStyle = INK;
      ctx.strokeRect(-1.35, -0.02, 2.7, 0.1);

      // Cart body
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.moveTo(-0.78, -0.82);
      ctx.lineTo(0.78, -0.82);
      ctx.lineTo(0.62, -0.18);
      ctx.lineTo(-0.62, -0.18);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = INK_W;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Gold trim band & rivets
      ctx.fillStyle = GOLD;
      ctx.fillRect(-0.75, -0.78, 1.5, 0.1);
      ctx.strokeRect(-0.75, -0.78, 1.5, 0.1);
      ctx.fillStyle = '#CBD5E1';
      for (const rx of [-0.55, -0.2, 0.2, 0.55]) {
        ctx.beginPath();
        ctx.arc(rx, -0.35, 0.032, 0, Math.PI * 2);
        ctx.fill();
      }

      // Wheels
      for (const wx of [-0.4, 0.4]) {
        ctx.fillStyle = '#1E293B';
        ctx.beginPath();
        ctx.arc(wx, -0.12, 0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(wx, -0.12, 0.05, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Floating crisp diegetic label above extraction zone
    const labelY = ex.y - ex.height * 0.65 - Math.sin(t * 2.5) * 0.06;
    ctx.font = 'bold 0.22px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 0.065;
    ctx.strokeStyle = INK;
    ctx.strokeText(ex.label.toUpperCase(), ex.x, labelY);
    ctx.fillStyle = carryingLoot ? GOLD_BRIGHT : GOLD;
    ctx.fillText(ex.label.toUpperCase(), ex.x, labelY);
    ctx.restore();
  }

  private drawPlatform(
    ctx: CanvasRenderingContext2D,
    platform: StaticPlatform,
    simTime: number,
    trainSpeed: number,
  ): void {
    const { def } = platform;
    const pos = platform.body.translation();
    const rot = platform.body.rotation();
    const hw = def.w * 0.5;
    const hh = def.h * 0.5;

    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rot);

    if (def.material === 'train') {
      this.drawTrainCarShape(ctx, def.w, def.h, simTime, trainSpeed);
      ctx.restore();
      return;
    }

    if (def.material === 'tunnel') {
      drawHazardStripes(ctx, -hw, -hh, def.w, def.h, 0.28, '#FACC15', '#18181B');
      ctx.lineWidth = INK_W;
      ctx.strokeStyle = INK;
      ctx.strokeRect(-hw, -hh, def.w, def.h);
      ctx.restore();
      return;
    }

    if (def.material === 'stone') {
      // Base stone fill
      roundedRectPath(ctx, -hw, -hh, def.w, def.h, 0.05);
      const sg = ctx.createLinearGradient(0, -hh, 0, hh);
      sg.addColorStop(0, '#57535E');
      sg.addColorStop(0.28, '#3F3A47');
      sg.addColorStop(1, '#26222C');
      ctx.fillStyle = sg;
      ctx.fill();

      // Clipped bevelled ashlar blocks
      ctx.save();
      ctx.clip();
      const rowH = Math.min(0.42, def.h * 0.5);
      const rows = Math.max(1, Math.ceil(def.h / rowH));
      ctx.strokeStyle = 'rgba(20, 17, 24, 0.55)';
      ctx.lineWidth = 0.024;
      for (let r = 0; r < rows; r++) {
        const ry = -hh + r * rowH;
        const shift = (r % 2) * 0.45;
        ctx.beginPath();
        ctx.moveTo(-hw, ry);
        ctx.lineTo(hw, ry);
        ctx.stroke();
        for (let bx = -hw - shift; bx < hw + 0.9; bx += 0.9) {
          ctx.beginPath();
          ctx.moveTo(bx, ry);
          ctx.lineTo(bx, ry + rowH);
          ctx.stroke();
          // Subtle per-block tone tint
          const shade = hash(Math.round(def.x * 3) * 17 + r * 31 + Math.round(bx * 5));
          if (shade > 0.65) {
            ctx.fillStyle = 'rgba(255, 245, 220, 0.055)';
            ctx.fillRect(bx + 0.02, ry + 0.02, 0.86, rowH - 0.04);
          } else if (shade < 0.28) {
            ctx.fillStyle = 'rgba(10, 8, 16, 0.16)';
            ctx.fillRect(bx + 0.02, ry + 0.02, 0.86, rowH - 0.04);
          }
        }
      }
      // Top warm ledge highlight
      ctx.fillStyle = 'rgba(254, 243, 199, 0.18)';
      ctx.fillRect(-hw, -hh, def.w, 0.07);
      // Moss tufts along edges
      ctx.fillStyle = '#3F6212';
      for (let mx = -hw + 0.35; mx < hw - 0.35; mx += 1.65) {
        if (hash(mx * 7.3 + def.x) > 0.55) {
          ctx.beginPath();
          ctx.ellipse(mx, -hh + 0.04, 0.18, 0.055, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      roundedRectPath(ctx, -hw, -hh, def.w, def.h, 0.05);
      ctx.lineWidth = INK_W;
      ctx.strokeStyle = INK;
      ctx.stroke();
    } else if (def.material === 'wood') {
      roundedRectPath(ctx, -hw, -hh, def.w, def.h, 0.04);
      const wg = ctx.createLinearGradient(0, -hh, 0, hh);
      wg.addColorStop(0, '#9A5B2F');
      wg.addColorStop(0.45, '#7C4320');
      wg.addColorStop(1, '#4B2814');
      ctx.fillStyle = wg;
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(30, 14, 6, 0.48)';
      ctx.lineWidth = 0.02;
      const plankH = Math.max(0.18, def.h * 0.34);
      for (let py = -hh + plankH; py < hh; py += plankH) {
        ctx.beginPath();
        ctx.moveTo(-hw, py);
        ctx.lineTo(hw, py);
        ctx.stroke();
      }
      // Subtle grain streaks
      for (let gx = -hw + 0.2; gx < hw; gx += 0.9) {
        ctx.strokeStyle = 'rgba(255, 224, 180, 0.08)';
        ctx.beginPath();
        ctx.moveTo(gx, -hh + 0.08);
        ctx.lineTo(gx + 0.55, -hh + 0.08);
        ctx.stroke();
      }
      // Iron end brackets & nails
      ctx.fillStyle = '#334155';
      ctx.fillRect(-hw + 0.08, -hh, 0.14, def.h);
      ctx.fillRect(hw - 0.22, -hh, 0.14, def.h);
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.arc(-hw + 0.15, 0, 0.028, 0, Math.PI * 2);
      ctx.arc(hw - 0.15, 0, 0.028, 0, Math.PI * 2);
      ctx.fill();
      // Top highlight
      ctx.fillStyle = 'rgba(254, 243, 199, 0.18)';
      ctx.fillRect(-hw, -hh, def.w, 0.055);
      ctx.restore();

      roundedRectPath(ctx, -hw, -hh, def.w, def.h, 0.04);
      ctx.lineWidth = INK_W;
      ctx.strokeStyle = INK;
      ctx.stroke();
    } else {
      // 'metal' or 'gear' static surface: riveted iron plate
      roundedRectPath(ctx, -hw, -hh, def.w, def.h, 0.04);
      const mg = ctx.createLinearGradient(0, -hh, 0, hh);
      mg.addColorStop(0, '#64748B');
      mg.addColorStop(0.25, '#475569');
      mg.addColorStop(1, '#1E293B');
      ctx.fillStyle = mg;
      ctx.fill();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(-hw, -hh, def.w, 0.055);
      // Rivets along top/bottom
      ctx.fillStyle = '#CBD5E1';
      for (let rx = -hw + 0.28; rx < hw - 0.2; rx += 0.65) {
        ctx.beginPath();
        ctx.arc(rx, -hh + 0.12, 0.028, 0, Math.PI * 2);
        if (def.h > 0.45) ctx.arc(rx, hh - 0.12, 0.028, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      roundedRectPath(ctx, -hw, -hh, def.w, def.h, 0.04);
      ctx.lineWidth = INK_W;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawTrainCarShape(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    simTime: number,
    trainSpeed: number,
  ): void {
    const hw = w * 0.5;
    const hh = h * 0.5;
    const bounce = Math.sin(simTime * 19 + w * 0.3) * 0.015;
    ctx.save();
    ctx.translate(0, bounce);

    // Couplers extending past ends
    ctx.fillStyle = '#1E293B';
    ctx.strokeStyle = INK;
    ctx.lineWidth = INK_W;
    ctx.fillRect(-hw - 0.32, -0.05, 0.35, 0.18);
    ctx.strokeRect(-hw - 0.32, -0.05, 0.35, 0.18);
    ctx.fillRect(hw - 0.03, -0.05, 0.35, 0.18);
    ctx.strokeRect(hw - 0.03, -0.05, 0.35, 0.18);

    // Main ornate crimson carriage body
    roundedRectPath(ctx, -hw, -hh, w, h, 0.09);
    const cg = ctx.createLinearGradient(0, -hh, 0, hh);
    cg.addColorStop(0, '#991B1B');
    cg.addColorStop(0.55, '#7F1D1D');
    cg.addColorStop(1, '#3B1014');
    ctx.fillStyle = cg;
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Gold royal trim strips
    ctx.fillStyle = GOLD;
    ctx.fillRect(-hw, -hh + 0.18, w, 0.075);
    ctx.fillRect(-hw, hh - 0.32, w, 0.065);

    // Warm arched carriage windows
    const winSpacing = 1.45;
    for (let wx = -hw + 0.85; wx < hw - 0.65; wx += winSpacing) {
      roundedRectPath(ctx, wx - 0.36, -hh + 0.44, 0.72, Math.min(0.65, h * 0.35), 0.12);
      const wg = ctx.createLinearGradient(wx, -hh + 0.44, wx, -hh + 1.05);
      wg.addColorStop(0, '#FDE68A');
      wg.addColorStop(0.6, '#F59E0B');
      wg.addColorStop(1, '#B45309');
      ctx.fillStyle = wg;
      ctx.fill();
      ctx.lineWidth = INK_W * 0.9;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Tiny diagonal glass highlight
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.beginPath();
      ctx.moveTo(wx - 0.24, -hh + 0.5);
      ctx.lineTo(wx - 0.04, -hh + 0.5);
      ctx.lineTo(wx - 0.24, -hh + 0.85);
      ctx.closePath();
      ctx.fill();
    }

    // Iron roof cap
    ctx.fillStyle = '#334155';
    ctx.fillRect(-hw, -hh, w, 0.18);
    ctx.fillStyle = 'rgba(226, 232, 240, 0.25)';
    ctx.fillRect(-hw, -hh, w, 0.05);

    // Heavy iron chassis underframe
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-hw, hh - 0.26, w, 0.28);
    ctx.restore();

    roundedRectPath(ctx, -hw, -hh, w, h, 0.09);
    ctx.lineWidth = INK_W * 1.1;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Rivets along chassis
    ctx.fillStyle = '#94A3B8';
    for (let rx = -hw + 0.3; rx < hw - 0.2; rx += 0.7) {
      ctx.beginPath();
      ctx.arc(rx, hh - 0.12, 0.028, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spinning spoked iron wheels
    const wheelR = 0.34;
    const wheelRot = simTime * (trainSpeed || 20) * 1.65;
    const wheelOffsets = w > 5 ? [-hw + 0.95, hw - 0.95] : [0];
    for (const wx of wheelOffsets) {
      ctx.save();
      ctx.translate(wx, hh + 0.12);
      ctx.rotate(wheelRot);
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = INK_W * 1.05;
      ctx.strokeStyle = INK;
      ctx.stroke();

      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 0.05;
      for (let s = 0; s < 4; s++) {
        const a = (s * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * -wheelR * 0.8, Math.sin(a) * -wheelR * 0.8);
        ctx.lineTo(Math.cos(a) * wheelR * 0.8, Math.sin(a) * wheelR * 0.8);
        ctx.stroke();
      }
      ctx.fillStyle = GOLD;
      ctx.beginPath();
      ctx.arc(0, 0, 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = INK_W * 0.7;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  private drawOilZone(ctx: CanvasRenderingContext2D, zone: OilZone, t: number): void {
    const hw = zone.width * 0.5;
    const topY = zone.y - zone.height * 0.5;
    ctx.save();
    // Glossy obsidian puddle silhouette
    roundedRectPath(ctx, zone.x - hw, topY, zone.width, Math.max(0.11, zone.height), 0.06);
    const og = ctx.createLinearGradient(zone.x - hw, topY, zone.x + hw, topY + zone.height);
    og.addColorStop(0, '#0F0E17');
    og.addColorStop(0.32, '#1E1B2E');
    og.addColorStop(0.55, '#0F172A');
    og.addColorStop(0.8, '#261C33');
    og.addColorStop(1, '#0C0A12');
    ctx.fillStyle = og;
    ctx.fill();

    // Iridescent sheen highlights drifting across puddle
    ctx.save();
    ctx.clip();
    const sheenShift = Math.sin(t * 2.1 + zone.x) * 0.35;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.beginPath();
    ctx.ellipse(zone.x - hw * 0.35 + sheenShift, topY + 0.04, hw * 0.26, 0.035, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(192, 132, 252, 0.26)';
    ctx.beginPath();
    ctx.ellipse(zone.x + hw * 0.28 - sheenShift, topY + 0.045, hw * 0.22, 0.032, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(251, 191, 36, 0.16)';
    ctx.beginPath();
    ctx.ellipse(zone.x + sheenShift * 0.5, topY + 0.03, hw * 0.14, 0.024, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.lineWidth = INK_W * 0.7;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // PROPS
  // ---------------------------------------------------------------------------

  public drawProps(ctx: CanvasRenderingContext2D, state: SceneRenderState): void {
    const t = state.simTime;
    const bridgePlanks: PropEntity[] = [];

    for (const prop of state.props) {
      if (prop.broken) continue;
      if (prop.kind === 'bridgePlank') {
        bridgePlanks.push(prop);
      }
      this.drawProp(ctx, prop, t, state.stage.trainSpeed ?? 0);
    }

    // Draw rope handrails linking consecutive suspension bridge planks
    if (bridgePlanks.length >= 2) {
      bridgePlanks.sort((a, b) => a.body.translation().x - b.body.translation().x);
      ctx.save();
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 0.055;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < bridgePlanks.length; i++) {
        const p = bridgePlanks[i].body.translation();
        const postTopY = p.y - 0.62;
        if (i === 0) ctx.moveTo(p.x, postTopY);
        else ctx.lineTo(p.x, postTopY);
      }
      ctx.stroke();

      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 0.022;
      ctx.stroke();

      // Vertical rope droppers on every other plank
      ctx.lineWidth = 0.03;
      ctx.strokeStyle = '#78350F';
      for (let i = 0; i < bridgePlanks.length; i++) {
        if (i % 2 !== 0 && i !== bridgePlanks.length - 1) continue;
        const p = bridgePlanks[i].body.translation();
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 0.62);
        ctx.lineTo(p.x, p.y - 0.06);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawProp(
    ctx: CanvasRenderingContext2D,
    prop: PropEntity,
    t: number,
    trainSpeed: number,
  ): void {
    const pos = prop.body.translation();
    const rot = prop.body.rotation();
    const hw = prop.width * 0.5;
    const hh = prop.height * 0.5;

    switch (prop.kind) {
      case 'chandelier': {
        this.drawChandelier(ctx, prop, pos, rot, t);
        return;
      }
      case 'pendulumBell': {
        this.drawPendulumBell(ctx, prop, pos, rot);
        return;
      }
      case 'seesaw': {
        this.drawSeesaw(ctx, prop, pos, rot);
        return;
      }
      case 'lever': {
        this.drawLever(ctx, prop, pos);
        return;
      }
      default:
        break;
    }

    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rot);

    switch (prop.kind) {
      case 'crate': {
        roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, 0.035);
        ctx.fillStyle = '#92400E';
        ctx.fill();
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Inner wood panel & slats
        ctx.fillStyle = '#B45309';
        ctx.fillRect(-hw + 0.07, -hh + 0.07, prop.width - 0.14, prop.height - 0.14);
        ctx.strokeStyle = '#78350F';
        ctx.lineWidth = 0.025;
        ctx.strokeRect(-hw + 0.07, -hh + 0.07, prop.width - 0.14, prop.height - 0.14);
        // Diagonal brace
        ctx.lineWidth = 0.09;
        ctx.strokeStyle = '#92400E';
        ctx.beginPath();
        ctx.moveTo(-hw + 0.09, -hh + 0.09);
        ctx.lineTo(hw - 0.09, hh - 0.09);
        ctx.stroke();
        ctx.lineWidth = 0.02;
        ctx.strokeStyle = '#451A03';
        ctx.stroke();

        // Damage cracks
        if (prop.hp < prop.maxHp * 0.75) {
          ctx.strokeStyle = INK;
          ctx.lineWidth = 0.025;
          ctx.beginPath();
          ctx.moveTo(-hw * 0.5, -hh * 0.1);
          ctx.lineTo(0, hh * 0.15);
          ctx.lineTo(hw * 0.4, -hh * 0.3);
          if (prop.hp < prop.maxHp * 0.45) {
            ctx.moveTo(0, hh * 0.15);
            ctx.lineTo(hw * 0.2, hh * 0.65);
          }
          ctx.stroke();
        }
        break;
      }

      case 'barrel': {
        roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, Math.min(hw * 0.45, 0.16));
        const bg = ctx.createLinearGradient(-hw, 0, hw, 0);
        bg.addColorStop(0, '#5C2B14');
        bg.addColorStop(0.32, '#9A4D24');
        bg.addColorStop(0.68, '#7C3A1B');
        bg.addColorStop(1, '#431E0E');
        ctx.fillStyle = bg;
        ctx.fill();

        // Stave lines
        ctx.strokeStyle = 'rgba(20, 12, 8, 0.5)';
        ctx.lineWidth = 0.02;
        ctx.beginPath();
        ctx.moveTo(-hw * 0.45, -hh + 0.03);
        ctx.lineTo(-hw * 0.45, hh - 0.03);
        ctx.moveTo(0, -hh + 0.02);
        ctx.lineTo(0, hh - 0.02);
        ctx.moveTo(hw * 0.45, -hh + 0.03);
        ctx.lineTo(hw * 0.45, hh - 0.03);
        ctx.stroke();

        // Iron hoops
        ctx.fillStyle = '#334155';
        ctx.fillRect(-hw + 0.01, -hh * 0.62, prop.width - 0.02, 0.085);
        ctx.fillRect(-hw + 0.01, hh * 0.45, prop.width - 0.02, 0.085);
        ctx.lineWidth = INK_W * 0.7;
        ctx.strokeStyle = INK;
        ctx.strokeRect(-hw + 0.01, -hh * 0.62, prop.width - 0.02, 0.085);
        ctx.strokeRect(-hw + 0.01, hh * 0.45, prop.width - 0.02, 0.085);

        // Bung plug
        ctx.fillStyle = '#451A03';
        ctx.beginPath();
        ctx.arc(0, 0, 0.045, 0, Math.PI * 2);
        ctx.fill();

        roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, Math.min(hw * 0.45, 0.16));
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();
        break;
      }

      case 'table': {
        // Legs underneath
        ctx.fillStyle = '#4A2511';
        ctx.strokeStyle = INK;
        ctx.lineWidth = INK_W;
        ctx.fillRect(-hw + 0.18, -hh + 0.12, 0.16, prop.height - 0.12);
        ctx.strokeRect(-hw + 0.18, -hh + 0.12, 0.16, prop.height - 0.12);
        ctx.fillRect(hw - 0.34, -hh + 0.12, 0.16, prop.height - 0.12);
        ctx.strokeRect(hw - 0.34, -hh + 0.12, 0.16, prop.height - 0.12);
        // Stretcher bar
        ctx.fillRect(-hw + 0.24, hh - 0.28, prop.width - 0.48, 0.1);
        ctx.strokeRect(-hw + 0.24, hh - 0.28, prop.width - 0.48, 0.1);

        // Tabletop slab
        const topH = Math.min(0.24, prop.height * 0.36);
        roundedRectPath(ctx, -hw, -hh, prop.width, topH, 0.04);
        ctx.fillStyle = '#854D27';
        ctx.fill();
        ctx.stroke();

        // Crimson royal runner cloth drape
        const clothW = prop.width * 0.72;
        ctx.fillStyle = '#991B1B';
        ctx.beginPath();
        ctx.moveTo(-clothW * 0.5, -hh + 0.01);
        ctx.lineTo(clothW * 0.5, -hh + 0.01);
        ctx.lineTo(clothW * 0.5, -hh + topH + 0.14);
        ctx.lineTo(clothW * 0.44, -hh + topH + 0.07);
        ctx.lineTo(-clothW * 0.44, -hh + topH + 0.07);
        ctx.lineTo(-clothW * 0.5, -hh + topH + 0.14);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = INK_W * 0.8;
        ctx.strokeStyle = INK;
        ctx.stroke();
        // Gold hem
        ctx.fillStyle = GOLD;
        ctx.fillRect(-clothW * 0.5 + 0.02, -hh + 0.04, clothW - 0.04, 0.04);
        break;
      }

      case 'bridgePlank': {
        roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, 0.03);
        ctx.fillStyle = '#7C4320';
        ctx.fill();
        ctx.fillStyle = 'rgba(254, 243, 199, 0.16)';
        ctx.fillRect(-hw, -hh, prop.width, 0.04);
        ctx.lineWidth = INK_W * 0.9;
        ctx.strokeStyle = INK;
        ctx.stroke();
        // Iron end bolts
        ctx.fillStyle = '#94A3B8';
        ctx.beginPath();
        ctx.arc(-hw + 0.09, 0, 0.024, 0, Math.PI * 2);
        ctx.arc(hw - 0.09, 0, 0.024, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'gear': {
        const r = prop.radius ?? hw;
        const teeth = prop.gearTeeth ?? 12;
        const outerR = r * 1.07;
        const rootR = r * 0.91;
        const step = (Math.PI * 2) / teeth;
        ctx.beginPath();
        for (let i = 0; i < teeth; i++) {
          const a0 = i * step;
          const a1 = a0 + step * 0.2;
          const a2 = a0 + step * 0.48;
          const a3 = a0 + step * 0.68;
          if (i === 0) ctx.moveTo(Math.cos(a0) * rootR, Math.sin(a0) * rootR);
          else ctx.lineTo(Math.cos(a0) * rootR, Math.sin(a0) * rootR);
          ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
          ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
          ctx.lineTo(Math.cos(a3) * rootR, Math.sin(a3) * rootR);
        }
        ctx.closePath();

        // Cutout holes between spokes using even-odd fill
        const spokes = 6;
        for (let s = 0; s < spokes; s++) {
          const sa = (s * Math.PI * 2) / spokes;
          const hx = Math.cos(sa) * r * 0.54;
          const hy = Math.sin(sa) * r * 0.54;
          const hr = r * 0.19;
          ctx.moveTo(hx + hr, hy);
          ctx.arc(hx, hy, hr, 0, Math.PI * 2, true);
        }

        const gg = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, outerR);
        gg.addColorStop(0, '#D97706');
        gg.addColorStop(0.55, '#92400E');
        gg.addColorStop(1, '#451A03');
        ctx.fillStyle = gg;
        ctx.fill('evenodd');
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Inner bevel rim
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.35)';
        ctx.lineWidth = 0.035;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
        ctx.stroke();

        // Central axle hub
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.09, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      }

      case 'drawbridge': {
        roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, 0.04);
        ctx.fillStyle = '#6B3B1E';
        ctx.fill();
        // Iron strapping bands & rivets
        ctx.fillStyle = '#334155';
        const straps = [-hw * 0.72, 0, hw * 0.72];
        for (const sx of straps) {
          ctx.fillRect(sx - 0.1, -hh, 0.2, prop.height);
        }
        ctx.fillStyle = '#CBD5E1';
        for (const sx of straps) {
          ctx.beginPath();
          ctx.arc(sx, 0, 0.032, 0, Math.PI * 2);
          ctx.fill();
        }
        roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, 0.04);
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();
        // Hinge collar on left end
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.arc(-hw + 0.08, 0, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      }

      case 'helmet': {
        const mainColor = prop.color ?? '#CBD5E1';
        const plumeColor = prop.plumeColor ?? '#DC2626';
        // Plume tail
        ctx.fillStyle = plumeColor;
        ctx.beginPath();
        ctx.moveTo(0, -hh * 0.8);
        ctx.quadraticCurveTo(-hw * 0.9, -hh * 1.9, -hw * 1.5, -hh * 0.8);
        ctx.quadraticCurveTo(-hw * 0.5, -hh * 0.95, 0, -hh * 0.35);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = INK_W * 0.8;
        ctx.strokeStyle = INK;
        ctx.stroke();
        // Helmet dome
        ctx.fillStyle = mainColor;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(hw, hh), Math.PI, 0, false);
        ctx.lineTo(hw, hh * 0.75);
        ctx.lineTo(-hw, hh * 0.75);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = INK_W * 0.9;
        ctx.strokeStyle = INK;
        ctx.stroke();
        // Visor slit
        ctx.fillStyle = INK;
        ctx.fillRect(-hw * 0.1, -hh * 0.05, hw * 0.95, 0.055);
        break;
      }

      case 'tunnelSign': {
        // Dramatic yellow/black striped overhead iron tunnel girder
        drawHazardStripes(ctx, -hw, -hh, prop.width, prop.height, 0.32, '#FACC15', '#18181B');
        // Recessed center nameplate
        const plateW = Math.min(prop.width * 0.82, 2.2);
        const plateH = Math.min(prop.height * 0.52, 0.52);
        roundedRectPath(ctx, -plateW * 0.5, -plateH * 0.5, plateW, plateH, 0.06);
        ctx.fillStyle = '#18181B';
        ctx.fill();
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = '#FACC15';
        ctx.stroke();

        // Bold "LOW BRIDGE!" warning text
        ctx.font = `900 ${Math.max(0.22, plateH * 0.54)}px "Trebuchet MS", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FDE047';
        ctx.fillText('LOW BRIDGE!', 0, 0.01);

        // Outer iron girder border & rivets
        ctx.lineWidth = INK_W * 1.3;
        ctx.strokeStyle = INK;
        ctx.strokeRect(-hw, -hh, prop.width, prop.height);

        // Flashing corner beacons
        const blink = 0.5 + 0.5 * Math.sin(t * 16);
        ctx.fillStyle = blink > 0.5 ? '#EF4444' : '#7F1D1D';
        ctx.beginPath();
        ctx.arc(-hw + 0.16, hh - 0.16, 0.085, 0, Math.PI * 2);
        ctx.arc(hw - 0.16, hh - 0.16, 0.085, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      }

      case 'trainCar': {
        this.drawTrainCarShape(ctx, prop.width, prop.height, t, trainSpeed);
        break;
      }

      default:
        break;
    }

    ctx.restore();
  }

  private drawChandelier(
    ctx: CanvasRenderingContext2D,
    prop: PropEntity,
    pos: Vec2,
    rot: number,
    t: number,
  ): void {
    // Draw chain links from ropeBodies if available
    if (prop.ropeBodies && prop.ropeBodies.length > 0 && !prop.ropeSevered) {
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.08;
      ctx.beginPath();
      if (prop.anchorPos) {
        ctx.moveTo(prop.anchorPos.x, prop.anchorPos.y);
      } else {
        const first = prop.ropeBodies[0].translation();
        ctx.moveTo(first.x, first.y);
      }
      for (const rb of prop.ropeBodies) {
        const rp = rb.translation();
        ctx.lineTo(rp.x, rp.y);
      }
      ctx.lineTo(pos.x, pos.y - prop.height * 0.35);
      ctx.stroke();

      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 0.036;
      ctx.setLineDash([0.09, 0.06]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    } else if (prop.anchorPos && !prop.ropeSevered) {
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.07;
      ctx.beginPath();
      ctx.moveTo(prop.anchorPos.x, prop.anchorPos.y);
      ctx.lineTo(pos.x, pos.y - prop.height * 0.3);
      ctx.stroke();
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 0.03;
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rot);

    const hw = prop.width * 0.5;
    const hh = prop.height * 0.5;

    // Warm chandelier aura
    const aura = ctx.createRadialGradient(0, -0.05, 0.1, 0, -0.05, prop.width * 1.45);
    aura.addColorStop(0, 'rgba(251, 191, 36, 0.28)');
    aura.addColorStop(0.5, 'rgba(234, 88, 12, 0.09)');
    aura.addColorStop(1, 'rgba(234, 88, 12, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -0.05, prop.width * 1.45, 0, Math.PI * 2);
    ctx.fill();

    // Central wrought-iron spire & suspension ring
    ctx.strokeStyle = INK;
    ctx.lineWidth = INK_W;
    ctx.fillStyle = '#3F3A42';
    ctx.beginPath();
    ctx.arc(0, -hh - 0.06, 0.08, 0, Math.PI * 2);
    ctx.stroke();

    // Curved iron arms
    ctx.strokeStyle = '#27242C';
    ctx.lineWidth = 0.09;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -hh + 0.05);
    ctx.quadraticCurveTo(-hw * 0.55, hh * 0.45, -hw * 0.92, -0.02);
    ctx.moveTo(0, -hh + 0.05);
    ctx.quadraticCurveTo(hw * 0.55, hh * 0.45, hw * 0.92, -0.02);
    ctx.stroke();

    // Main horizontal brass-trimmed hoop
    roundedRectPath(ctx, -hw, -0.04, prop.width, 0.16, 0.06);
    ctx.fillStyle = '#3F3A42';
    ctx.fill();
    ctx.fillStyle = GOLD;
    ctx.fillRect(-hw + 0.06, 0.01, prop.width - 0.12, 0.05);
    roundedRectPath(ctx, -hw, -0.04, prop.width, 0.16, 0.06);
    ctx.lineWidth = INK_W;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Flickering wax candles along hoop
    const candleCount = prop.width > 1.8 ? 5 : 3;
    for (let i = 0; i < candleCount; i++) {
      const frac = i / (candleCount - 1);
      const cx = -hw + 0.2 + frac * (prop.width - 0.4);
      // Drip dish
      ctx.fillStyle = GOLD;
      ctx.fillRect(cx - 0.09, -0.09, 0.18, 0.05);
      // Wax body
      ctx.fillStyle = '#FEF3C7';
      ctx.fillRect(cx - 0.045, -0.28, 0.09, 0.19);
      ctx.lineWidth = INK_W * 0.65;
      ctx.strokeStyle = INK;
      ctx.strokeRect(cx - 0.045, -0.28, 0.09, 0.19);
      // Flame
      const flick = Math.sin(t * 15 + i * 2.1 + pos.x) * 0.022;
      ctx.fillStyle = '#FB923C';
      ctx.beginPath();
      ctx.moveTo(cx - 0.045, -0.28);
      ctx.quadraticCurveTo(cx + flick, -0.49, cx + 0.045, -0.28);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = GOLD_BRIGHT;
      ctx.beginPath();
      ctx.arc(cx, -0.32, 0.024, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center bottom finial
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(0, hh * 0.55, 0.09, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = INK_W * 0.85;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.restore();
  }

  private drawPendulumBell(
    ctx: CanvasRenderingContext2D,
    prop: PropEntity,
    pos: Vec2,
    rot: number,
  ): void {
    const pivot = prop.bellPivot;
    if (pivot) {
      // Pivot mount bracket
      ctx.save();
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = INK;
      ctx.lineWidth = INK_W;
      ctx.beginPath();
      ctx.arc(pivot.x, pivot.y, 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Long iron swinging arm
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.16;
      ctx.beginPath();
      ctx.moveTo(pivot.x, pivot.y);
      ctx.lineTo(pos.x, pos.y - prop.height * 0.35);
      ctx.stroke();
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 0.08;
      ctx.stroke();
      ctx.restore();
    }

    // Gleaming bronze bell
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rot);
    const hw = prop.width * 0.5;
    const hh = prop.height * 0.5;

    // Clapper peeking below rim
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.arc(0, hh * 0.92, hw * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = INK_W * 0.9;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Bell skirt silhouette
    ctx.beginPath();
    ctx.moveTo(-hw * 0.42, -hh * 0.85);
    ctx.quadraticCurveTo(0, -hh * 1.15, hw * 0.42, -hh * 0.85);
    ctx.bezierCurveTo(hw * 0.55, -hh * 0.1, hw * 0.72, hh * 0.32, hw * 1.02, hh * 0.78);
    ctx.lineTo(-hw * 1.02, hh * 0.78);
    ctx.bezierCurveTo(-hw * 0.72, hh * 0.32, -hw * 0.55, -hh * 0.1, -hw * 0.42, -hh * 0.85);
    ctx.closePath();

    const bg = ctx.createLinearGradient(-hw, 0, hw, 0);
    bg.addColorStop(0, '#78350F');
    bg.addColorStop(0.28, '#F59E0B');
    bg.addColorStop(0.45, '#FEF3C7');
    bg.addColorStop(0.7, '#B45309');
    bg.addColorStop(1, '#451A03');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = INK_W * 1.1;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Decorative bronze bands
    ctx.strokeStyle = '#78350F';
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.56, -hh * 0.18);
    ctx.lineTo(hw * 0.56, -hh * 0.18);
    ctx.moveTo(-hw * 0.85, hh * 0.48);
    ctx.lineTo(hw * 0.85, hh * 0.48);
    ctx.stroke();
    ctx.restore();
  }

  private drawSeesaw(
    ctx: CanvasRenderingContext2D,
    prop: PropEntity,
    pos: Vec2,
    rot: number,
  ): void {
    const hw = prop.width * 0.5;
    const hh = prop.height * 0.5;

    // Upright iron fulcrum triangle behind plank
    ctx.save();
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = INK;
    ctx.lineWidth = INK_W;
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y - 0.05);
    ctx.lineTo(pos.x + 0.42, pos.y + 0.62);
    ctx.lineTo(pos.x - 0.42, pos.y + 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Rotating timber plank
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rot);
    roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, 0.04);
    ctx.fillStyle = '#9A5B2F';
    ctx.fill();
    ctx.fillStyle = 'rgba(254, 243, 199, 0.2)';
    ctx.fillRect(-hw, -hh, prop.width, 0.045);
    // Iron end caps
    ctx.fillStyle = '#475569';
    ctx.fillRect(-hw, -hh, 0.24, prop.height);
    ctx.fillRect(hw - 0.24, -hh, 0.24, prop.height);
    roundedRectPath(ctx, -hw, -hh, prop.width, prop.height, 0.04);
    ctx.lineWidth = INK_W;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Center gold pivot bolt
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(0, 0, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawLever(ctx: CanvasRenderingContext2D, prop: PropEntity, pos: Vec2): void {
    const flipped = Boolean(prop.leverTriggered);
    const angle = flipped ? 0.58 : -0.58;

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // Handle rod pivoting from stone base
    ctx.save();
    ctx.translate(0, 0.12);
    ctx.rotate(angle);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -0.78);
    ctx.stroke();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 0.06;
    ctx.stroke();

    // Crimson handle knob
    ctx.fillStyle = flipped ? '#22C55E' : '#EF4444';
    ctx.beginPath();
    ctx.arc(0, -0.82, 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = INK_W;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.arc(-0.04, -0.86, 0.04, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Stone pedestal base
    roundedRectPath(ctx, -0.34, 0.04, 0.68, 0.28, 0.06);
    ctx.fillStyle = '#475569';
    ctx.fill();
    ctx.lineWidth = INK_W;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // LOOT
  // ---------------------------------------------------------------------------

  public drawLoot(ctx: CanvasRenderingContext2D, loot: LootEntity, simTime: number): void {
    if (loot.extracted) return;

    const pos = loot.body.translation();
    const rot = loot.body.rotation();
    const hw = loot.width * 0.5;
    const hh = loot.height * 0.5;
    const pulse = 0.5 + 0.5 * Math.sin(simTime * 5.2);

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // Golden shimmer halo behind treasure
    const auraR = Math.max(loot.width, loot.height) * (1.35 + pulse * 0.2);
    const aura = ctx.createRadialGradient(0, 0, 0.06, 0, 0, auraR);
    aura.addColorStop(0, `rgba(253, 224, 71, ${0.42 + pulse * 0.18})`);
    aura.addColorStop(0.55, 'rgba(251, 191, 36, 0.14)');
    aura.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, auraR, 0, Math.PI * 2);
    ctx.fill();

    // Orbiting sparkle stars
    for (let i = 0; i < 4; i++) {
      const a = simTime * 1.9 + (i * Math.PI) / 2;
      const rx = Math.cos(a) * (hw + 0.26);
      const ry = Math.sin(a) * (hh + 0.22);
      const sr = 0.065 + 0.04 * (0.5 + 0.5 * Math.sin(simTime * 7 + i * 1.7));
      ctx.fillStyle = GOLD_BRIGHT;
      drawFourPointStar(ctx, rx, ry, sr, sr * 0.28, simTime * 2);
      ctx.fill();
    }

    ctx.rotate(rot);

    switch (loot.kind) {
      case 'roast_crown': {
        // Golden scalloped platter
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.ellipse(0, hh * 0.55, hw * 1.05, hh * 0.24, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = INK_W;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Roast turkey body
        ctx.fillStyle = '#B45309';
        ctx.beginPath();
        ctx.ellipse(-hw * 0.08, hh * 0.16, hw * 0.68, hh * 0.42, -0.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Glazed specular highlight
        ctx.fillStyle = '#F59E0B';
        ctx.beginPath();
        ctx.ellipse(-hw * 0.18, hh * 0.02, hw * 0.36, hh * 0.14, -0.1, 0, Math.PI * 2);
        ctx.fill();
        // Drumstick bone & frill
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.moveTo(hw * 0.42, hh * 0.2);
        ctx.lineTo(hw * 0.78, hh * 0.04);
        ctx.lineTo(hw * 0.82, hh * 0.14);
        ctx.lineTo(hw * 0.46, hh * 0.32);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Gleaming royal crown perched on top
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.moveTo(-hw * 0.44, -hh * 0.18);
        ctx.lineTo(-hw * 0.52, -hh * 0.78);
        ctx.lineTo(-hw * 0.2, -hh * 0.45);
        ctx.lineTo(0, -hh * 0.92);
        ctx.lineTo(hw * 0.2, -hh * 0.45);
        ctx.lineTo(hw * 0.52, -hh * 0.78);
        ctx.lineTo(hw * 0.44, -hh * 0.18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Crown jewels
        ctx.fillStyle = '#EF4444';
        ctx.beginPath();
        ctx.arc(0, -hh * 0.38, 0.06, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0EA5E9';
        ctx.beginPath();
        ctx.arc(-hw * 0.26, -hh * 0.34, 0.045, 0, Math.PI * 2);
        ctx.arc(hw * 0.26, -hh * 0.34, 0.045, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'gold_anvil': {
        ctx.beginPath();
        // Base feet
        ctx.moveTo(-hw * 0.78, hh);
        ctx.lineTo(hw * 0.78, hh);
        ctx.lineTo(hw * 0.58, hh * 0.48);
        // Waist
        ctx.quadraticCurveTo(hw * 0.32, hh * 0.1, hw * 0.46, -hh * 0.2);
        // Right heel
        ctx.lineTo(hw * 0.88, -hh * 0.22);
        ctx.lineTo(hw * 0.88, -hh * 0.68);
        // Flat top face
        ctx.lineTo(-hw * 0.48, -hh * 0.68);
        // Pointed left horn
        ctx.quadraticCurveTo(-hw * 1.15, -hh * 0.62, -hw * 1.1, -hh * 0.32);
        ctx.quadraticCurveTo(-hw * 0.8, -hh * 0.14, -hw * 0.42, -hh * 0.14);
        ctx.quadraticCurveTo(-hw * 0.28, hh * 0.18, -hw * 0.58, hh * 0.48);
        ctx.closePath();

        const ag = ctx.createLinearGradient(-hw, -hh, hw, hh);
        ag.addColorStop(0, '#FEF08A');
        ag.addColorStop(0.35, GOLD);
        ag.addColorStop(0.75, '#D97706');
        ag.addColorStop(1, '#92400E');
        ctx.fillStyle = ag;
        ctx.fill();
        ctx.lineWidth = INK_W * 1.15;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Shiny diagonal gleam stripe
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.beginPath();
        ctx.moveTo(-hw * 0.25, -hh * 0.64);
        ctx.lineTo(hw * 0.08, -hh * 0.64);
        ctx.lineTo(-hw * 0.18, hh * 0.35);
        ctx.lineTo(-hw * 0.36, hh * 0.35);
        ctx.closePath();
        ctx.fill();

        // Stamped "999"
        ctx.font = `bold ${Math.max(0.14, loot.height * 0.22)}px "Trebuchet MS", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = GOLD_DEEP;
        ctx.fillText('999', hw * 0.14, hh * 0.05);
        break;
      }

      case 'chronometer': {
        const r = Math.min(hw, hh) * 0.92;
        // Top hanging ring
        ctx.strokeStyle = INK;
        ctx.lineWidth = INK_W * 1.8;
        ctx.beginPath();
        ctx.arc(0, -r - 0.12, 0.14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = INK_W * 0.9;
        ctx.stroke();

        // Outer brass astrolabe gimbal
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = INK_W * 1.1;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Ivory clock dial
        ctx.fillStyle = '#FEF3C7';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Dial ticks
        ctx.strokeStyle = '#78350F';
        ctx.lineWidth = 0.028;
        for (let i = 0; i < 12; i++) {
          const a = (i * Math.PI) / 6;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
          ctx.lineTo(Math.cos(a) * r * 0.76, Math.sin(a) * r * 0.76);
          ctx.stroke();
        }
        // Spinning brass hands
        ctx.strokeStyle = '#141118';
        ctx.lineCap = 'round';
        ctx.lineWidth = 0.045;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(simTime * 0.9) * r * 0.45, Math.sin(simTime * 0.9) * r * 0.45);
        ctx.stroke();
        ctx.lineWidth = 0.028;
        ctx.strokeStyle = '#DC2626';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(simTime * 4.2) * r * 0.64, Math.sin(simTime * 4.2) * r * 0.64);
        ctx.stroke();
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(0, 0, 0.06, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'duke_safe': {
        roundedRectPath(ctx, -hw, -hh, loot.width, loot.height, 0.08);
        const sg = ctx.createLinearGradient(-hw, -hh, hw, hh);
        sg.addColorStop(0, '#334155');
        sg.addColorStop(0.5, '#1E293B');
        sg.addColorStop(1, '#0F172A');
        ctx.fillStyle = sg;
        ctx.fill();
        ctx.lineWidth = INK_W * 1.15;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Gold corner plates
        ctx.fillStyle = GOLD;
        const cSz = 0.16;
        ctx.fillRect(-hw + 0.04, -hh + 0.04, cSz, cSz);
        ctx.fillRect(hw - cSz - 0.04, -hh + 0.04, cSz, cSz);
        ctx.fillRect(-hw + 0.04, hh - cSz - 0.04, cSz, cSz);
        ctx.fillRect(hw - cSz - 0.04, hh - cSz - 0.04, cSz, cSz);

        // Recessed door frame
        roundedRectPath(ctx, -hw + 0.11, -hh + 0.11, loot.width - 0.22, loot.height - 0.22, 0.04);
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 0.032;
        ctx.stroke();

        // Gold combination dial
        const dr = Math.min(hw, hh) * 0.34;
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.arc(-hw * 0.12, 0, dr, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = INK_W * 0.85;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.strokeStyle = '#78350F';
        ctx.lineWidth = 0.025;
        for (let i = 0; i < 4; i++) {
          const a = simTime * 0.6 + (i * Math.PI) / 2;
          ctx.beginPath();
          ctx.moveTo(-hw * 0.12 + Math.cos(a) * dr * 0.3, Math.sin(a) * dr * 0.3);
          ctx.lineTo(-hw * 0.12 + Math.cos(a) * dr * 0.9, Math.sin(a) * dr * 0.9);
          ctx.stroke();
        }
        // Brass pull handle
        ctx.strokeStyle = '#FEF08A';
        ctx.lineWidth = 0.06;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(hw * 0.42, -hh * 0.24);
        ctx.lineTo(hw * 0.42, hh * 0.24);
        ctx.stroke();
        break;
      }

      case 'imperial_chest': {
        // Overflowing coins & jewels mound peeking from cracked-open lid
        ctx.fillStyle = GOLD;
        ctx.beginPath();
        ctx.ellipse(0, -hh * 0.12, hw * 0.82, hh * 0.38, 0, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#EF4444';
        ctx.beginPath();
        ctx.arc(-hw * 0.22, -hh * 0.2, 0.085, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.arc(hw * 0.28, -hh * 0.18, 0.075, 0, Math.PI * 2);
        ctx.fill();

        // Lower chest base
        roundedRectPath(ctx, -hw, -hh * 0.15, loot.width, hh * 1.15, 0.05);
        ctx.fillStyle = '#7C2D12';
        ctx.fill();
        ctx.lineWidth = INK_W * 1.1;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Tilted open lid
        ctx.save();
        ctx.translate(-hw, -hh * 0.18);
        ctx.rotate(-0.28);
        roundedRectPath(ctx, 0, -hh * 0.58, loot.width, hh * 0.56, 0.16);
        ctx.fillStyle = '#9A3412';
        ctx.fill();
        ctx.fillStyle = GOLD;
        ctx.fillRect(loot.width * 0.14, -hh * 0.58, 0.12, hh * 0.56);
        ctx.fillRect(loot.width * 0.86 - 0.12, -hh * 0.58, 0.12, hh * 0.56);
        roundedRectPath(ctx, 0, -hh * 0.58, loot.width, hh * 0.56, 0.16);
        ctx.lineWidth = INK_W * 1.05;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.restore();

        // Gold vertical straps & front clasp
        ctx.fillStyle = GOLD;
        ctx.fillRect(-hw + 0.12, -hh * 0.15, 0.12, hh * 1.15);
        ctx.fillRect(hw - 0.24, -hh * 0.15, 0.12, hh * 1.15);
        roundedRectPath(ctx, -0.14, -hh * 0.18, 0.28, 0.28, 0.04);
        ctx.fillStyle = '#FEF08A';
        ctx.fill();
        ctx.lineWidth = INK_W * 0.85;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.fillStyle = INK;
        ctx.beginPath();
        ctx.arc(0, -hh * 0.04, 0.045, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // WORLD FRONT: PARTICLES, FLOATING TEXTS, RETICLE, DIEGETIC ARROWS
  // ---------------------------------------------------------------------------

  public drawWorldFront(ctx: CanvasRenderingContext2D, state: SceneRenderState): void {
    const t = state.simTime;

    // 1. Particles
    for (const p of state.particles) {
      const lifeFrac = p.maxLife > 0 ? Math.max(0, Math.min(1, p.life / p.maxLife)) : 0;
      const alpha = p.alpha * lifeFrac;
      if (alpha <= 0.01) continue;

      ctx.save();
      ctx.globalAlpha = alpha;
      switch (p.kind) {
        case 'spark':
        case 'blood_spark': {
          const speed = Math.hypot(p.vx, p.vy);
          const len = Math.max(p.size * 1.8, Math.min(0.45, speed * 0.032));
          const ang = speed > 0.05 ? Math.atan2(p.vy, p.vx) : 0;
          ctx.translate(p.x, p.y);
          ctx.rotate(ang);
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size * 0.55;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-len, 0);
          ctx.lineTo(len * 0.4, 0);
          ctx.stroke();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = p.size * 0.22;
          ctx.beginPath();
          ctx.moveTo(-len * 0.45, 0);
          ctx.lineTo(len * 0.35, 0);
          ctx.stroke();
          break;
        }
        case 'dust': {
          const r = p.size * (1.25 - lifeFrac * 0.45);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'wood': {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.angle ?? 0);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size * 1.4, -p.size * 0.42, p.size * 2.8, p.size * 0.84);
          ctx.strokeStyle = INK;
          ctx.lineWidth = INK_W * 0.5;
          ctx.strokeRect(-p.size * 1.4, -p.size * 0.42, p.size * 2.8, p.size * 0.84);
          break;
        }
        case 'gold': {
          ctx.fillStyle = p.color;
          drawFourPointStar(ctx, p.x, p.y, p.size * 1.35, p.size * 0.4, p.angle ?? t * 4);
          ctx.fill();
          break;
        }
        case 'oil': {
          const ang = Math.atan2(p.vy, p.vx);
          ctx.translate(p.x, p.y);
          ctx.rotate(ang);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * 1.35, p.size * 0.72, 0, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        case 'ring': {
          const expand = 1 + (1 - lifeFrac) * 2.2;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(0.018, p.size * 0.14 * lifeFrac);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * expand, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
      }
      ctx.restore();
    }

    // 2. Floating combat / style texts
    for (const ft of state.floatingTexts) {
      const lifeFrac = ft.maxLife > 0 ? Math.max(0, Math.min(1, ft.life / ft.maxLife)) : 0;
      const age = 1 - lifeFrac;
      const pop = age < 0.15 ? 0.65 + (age / 0.15) * 0.55 : 1.0;
      const alpha = lifeFrac < 0.35 ? lifeFrac / 0.35 : 1;

      ctx.save();
      ctx.translate(ft.x, ft.y);
      ctx.scale(ft.scale * pop, ft.scale * pop);
      ctx.globalAlpha = alpha;
      ctx.font = '900 0.34px "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 0.085;
      ctx.strokeStyle = INK;
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, 0, 0);
      ctx.restore();
    }

    // 3. Subtle diegetic golden aiming reticle
    this.drawAimReticle(ctx, state.aimWorld, t);

    // 4. Diegetic pointer arrows (extraction when carrying loot; off-screen loot otherwise)
    if (state.carryingLoot && state.extraction) {
      this.drawDirectionalArrow(
        ctx,
        state.playerPos,
        { x: state.extraction.x, y: state.extraction.y },
        GOLD,
        GOLD_BRIGHT,
        t,
        true,
      );
    } else if (!state.carryingLoot && state.loot && !state.loot.extracted) {
      const lPos = state.loot.body.translation();
      const sPos = this.worldToScreen(
        lPos.x,
        lPos.y,
        state.camera,
        this.lastViewW,
        this.lastViewH,
      );
      const margin = 52;
      const offScreen =
        sPos.x < margin ||
        sPos.x > this.lastViewW - margin ||
        sPos.y < margin ||
        sPos.y > this.lastViewH - margin;
      if (offScreen) {
        this.drawDirectionalArrow(
          ctx,
          state.playerPos,
          lPos,
          'rgba(251, 191, 36, 0.85)',
          GOLD_BRIGHT,
          t,
          false,
        );
      }
    }
  }

  private drawAimReticle(ctx: CanvasRenderingContext2D, aim: Vec2, t: number): void {
    const r = 0.22;
    ctx.save();
    ctx.translate(aim.x, aim.y);

    ctx.globalAlpha = 0.72;
    ctx.rotate(t * 0.65);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.055;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 0.026;
    ctx.stroke();

    // Four delicate cardinal ticks
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r * 0.65), Math.sin(a) * (r * 0.65));
      ctx.lineTo(Math.cos(a) * (r * 1.38), Math.sin(a) * (r * 1.38));
      ctx.stroke();
    }

    ctx.fillStyle = GOLD_BRIGHT;
    ctx.beginPath();
    ctx.arc(0, 0, 0.036, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawDirectionalArrow(
    ctx: CanvasRenderingContext2D,
    from: Vec2,
    to: Vec2,
    fill: string,
    inner: string,
    t: number,
    prominent: boolean,
  ): void {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1.35) return;

    const ang = Math.atan2(dy, dx);
    const bob = Math.sin(t * (prominent ? 7.5 : 4.2)) * 0.14;
    const orbit = (prominent ? 1.55 : 1.35) + bob;
    const ax = from.x + Math.cos(ang) * orbit;
    const ay = from.y - 0.35 + Math.sin(ang) * orbit;
    const sz = prominent ? 0.34 : 0.25;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(ang);

    if (prominent) {
      const glow = ctx.createRadialGradient(0, 0, 0.05, 0, 0, sz * 1.9);
      glow.addColorStop(0, 'rgba(251, 191, 36, 0.48)');
      glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, sz * 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.moveTo(sz, 0);
    ctx.lineTo(-sz * 0.68, -sz * 0.68);
    ctx.lineTo(-sz * 0.32, 0);
    ctx.lineTo(-sz * 0.68, sz * 0.68);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = INK_W * 1.1;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(sz * 0.55, 0);
    ctx.lineTo(-sz * 0.2, -sz * 0.28);
    ctx.lineTo(-sz * 0.1, 0);
    ctx.lineTo(-sz * 0.2, sz * 0.28);
    ctx.closePath();
    ctx.fillStyle = inner;
    ctx.fill();

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // SCREEN-SPACE POST OVERLAY
  // ---------------------------------------------------------------------------

  public drawPostOverlay(
    ctx: CanvasRenderingContext2D,
    state: SceneRenderState,
    viewW: number,
    viewH: number,
  ): void {
    // Subtle warm torchlight vignette around screen edges
    const maxR = Math.hypot(viewW * 0.5, viewH * 0.5);
    const vig = ctx.createRadialGradient(
      viewW * 0.5,
      viewH * 0.48,
      Math.min(viewW, viewH) * 0.32,
      viewW * 0.5,
      viewH * 0.5,
      maxR * 1.04,
    );
    vig.addColorStop(0, 'rgba(251, 191, 36, 0.02)');
    vig.addColorStop(0.68, 'rgba(20, 14, 24, 0.1)');
    vig.addColorStop(1, 'rgba(14, 10, 18, 0.46)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, viewW, viewH);

    // Pulsing crimson/amber low-tunnel warning banner
    if (state.tunnelWarning) {
      const pulse = 0.5 + 0.5 * Math.sin(state.simTime * 15);
      const bannerW = Math.min(viewW - 40, 490);
      const bannerH = 54;
      const bx = (viewW - bannerW) * 0.5;
      const by = 78;

      ctx.save();
      // Subtle pulsing top danger edge glow
      ctx.fillStyle = `rgba(220, 38, 38, ${0.12 + pulse * 0.14})`;
      ctx.fillRect(0, 0, viewW, 12);

      // Banner drop shadow & frame
      roundedRectPath(ctx, bx, by, bannerW, bannerH, 10);
      ctx.fillStyle = `rgba(28, 12, 16, ${0.88 + pulse * 0.08})`;
      ctx.fill();

      // Top & bottom hazard stripe bands
      ctx.save();
      ctx.clip();
      drawHazardStripes(ctx, bx, by, bannerW, 7, 14, '#FACC15', '#18181B');
      drawHazardStripes(ctx, bx, by + bannerH - 7, bannerW, 7, 14, '#FACC15', '#18181B');
      ctx.restore();

      roundedRectPath(ctx, bx, by, bannerW, bannerH, 10);
      ctx.lineWidth = 3;
      ctx.strokeStyle = pulse > 0.5 ? '#EF4444' : '#F59E0B';
      ctx.stroke();

      ctx.font = '900 18px "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      const msg = '⚠ LOW TUNNEL — HOLD S TO DUCK!';
      ctx.strokeText(msg, viewW * 0.5, by + bannerH * 0.5 + 1);
      ctx.fillStyle = pulse > 0.5 ? '#FEF08A' : '#FDBA74';
      ctx.fillText(msg, viewW * 0.5, by + bannerH * 0.5 + 1);
      ctx.restore();
    }
  }
}
