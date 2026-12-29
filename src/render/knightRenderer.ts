import { PIXELS_PER_METER } from '../types.ts';
import type {
  ProjectileEntity,
  Vec2,
  VerletChain,
  WeaponEntity,
} from '../types.ts';
import type { KnightRagdoll, LimbBody } from '../physics/ragdoll.ts';

const INK = '#141118';
const OUTLINE_W = 2.1 / PIXELS_PER_METER;
const STEEL_LIGHT = '#CBD5E1';
const STEEL_SPECULAR = '#F8FAFC';
const STEEL_SHADOW = '#64748B';
const STEEL_DARK = '#475569';
const GOLD = '#FBBF24';
const GOLD_DARK = '#B45309';
const GOLD_LIGHT = '#FEF3C7';
const WOOD = '#78350F';
const WOOD_LIGHT = '#A16207';

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function shadeHex(hex: string, factor: number): string {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = Math.max(0, Math.min(255, Math.round(((num >> 16) & 0xff) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((num >> 8) & 0xff) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((num & 0xff) * factor)));
  return `rgb(${r}, ${g}, ${b})`;
}

function drawRivet(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color = STEEL_SPECULAR): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W * 0.45;
  ctx.stroke();
}

function drawStarPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  points: number,
  rotation = -Math.PI / 2,
): void {
  ctx.beginPath();
  const step = Math.PI / points;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rotation + i * step;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function traceChainRibbon(
  ctx: CanvasRenderingContext2D,
  nodes: Vec2[],
  widthStart: number,
  widthEnd: number,
): { left: Vec2[]; right: Vec2[] } {
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  const count = nodes.length;

  for (let i = 0; i < count; i++) {
    const prev = nodes[Math.max(0, i - 1)];
    const next = nodes[Math.min(count - 1, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty);
    if (len < 0.0001) {
      tx = 0;
      ty = 1;
    } else {
      tx /= len;
      ty /= len;
    }
    const nx = -ty;
    const ny = tx;
    const t = count > 1 ? i / (count - 1) : 0;
    const halfW = (widthStart + (widthEnd - widthStart) * t) * 0.5;
    left.push({ x: nodes[i].x + nx * halfW, y: nodes[i].y + ny * halfW });
    right.push({ x: nodes[i].x - nx * halfW, y: nodes[i].y - ny * halfW });
  }

  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < count - 1; i++) {
    const mx = (left[i].x + left[i + 1].x) * 0.5;
    const my = (left[i].y + left[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(left[i].x, left[i].y, mx, my);
  }
  ctx.lineTo(left[count - 1].x, left[count - 1].y);

  // Softly curved cloth tail end
  const tailMidX = (left[count - 1].x + right[count - 1].x) * 0.5;
  const tailMidY = (left[count - 1].y + right[count - 1].y) * 0.5;
  const tailDirX = nodes[count - 1].x - nodes[count - 2].x;
  const tailDirY = nodes[count - 1].y - nodes[count - 2].y;
  const tailLen = Math.hypot(tailDirX, tailDirY) || 1;
  const tipBoost = Math.min(0.06, Math.max(widthStart, widthEnd) * 0.28);
  ctx.quadraticCurveTo(
    tailMidX + (tailDirX / tailLen) * tipBoost,
    tailMidY + (tailDirY / tailLen) * tipBoost,
    right[count - 1].x,
    right[count - 1].y,
  );

  for (let i = count - 2; i >= 1; i--) {
    const mx = (right[i].x + right[i - 1].x) * 0.5;
    const my = (right[i].y + right[i - 1].y) * 0.5;
    ctx.quadraticCurveTo(right[i].x, right[i].y, mx, my);
  }
  ctx.lineTo(right[0].x, right[0].y);
  ctx.closePath();

  return { left, right };
}

/**
 * Draws a tapered, smooth cloth/plume Verlet ribbon with a crisp dark ink outline.
 */
export function drawVerletChain(ctx: CanvasRenderingContext2D, chain: VerletChain): void {
  if (chain.nodes.length < 2) return;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const { left } = traceChainRibbon(ctx, chain.nodes, chain.widthStart, chain.widthEnd);
  ctx.fillStyle = chain.color;
  ctx.fill();

  // Subtle folded cloth shadow/highlight seam for illustrated depth
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < left.length; i++) {
    ctx.lineTo(left[i].x, left[i].y);
  }
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = Math.max(OUTLINE_W * 1.4, (chain.widthStart + chain.widthEnd) * 0.14);
  ctx.stroke();

  // Shadow crease along the spine
  ctx.beginPath();
  ctx.moveTo(chain.nodes[0].x, chain.nodes[0].y);
  for (let i = 1; i < chain.nodes.length; i++) {
    ctx.lineTo(chain.nodes[i].x, chain.nodes[i].y);
  }
  ctx.strokeStyle = 'rgba(20, 17, 24, 0.16)';
  ctx.lineWidth = Math.max(OUTLINE_W * 0.9, chain.widthStart * 0.16);
  ctx.stroke();
  ctx.restore();

  traceChainRibbon(ctx, chain.nodes, chain.widthStart, chain.widthEnd);
  ctx.strokeStyle = chain.outlineColor || INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
  ctx.restore();
}

function drawSwingTrail(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const trail = weapon.swingTrail;
  if (trail.length < 2) return;

  const isGolden = weapon.kind === 'tower_mace' || weapon.kind === 'greatsword';
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 1; i < trail.length; i++) {
    const a = trail[i - 1];
    const b = trail[i];
    const progress = i / (trail.length - 1);
    const alpha = Math.max(0, Math.min(1, b.alpha * progress));
    if (alpha <= 0.02) continue;

    // Outer translucent slash ribbon
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = isGolden
      ? `rgba(251, 191, 36, ${alpha * 0.48})`
      : `rgba(203, 213, 225, ${alpha * 0.45})`;
    ctx.lineWidth = (0.04 + progress * 0.14) * (isGolden ? 1.2 : 1.0);
    ctx.stroke();

    // Inner gleaming white-hot edge
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = isGolden
      ? `rgba(254, 243, 199, ${alpha * 0.72})`
      : `rgba(248, 250, 252, ${alpha * 0.7})`;
    ctx.lineWidth = 0.018 + progress * 0.045;
    ctx.stroke();
  }

  ctx.restore();
}

function drawDagger(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const hiltX = spec.gripOffset;
  const guardX = hiltX + 0.085;
  const tipX = spec.tipOffset;

  // Handle
  roundedRectPath(ctx, hiltX - 0.08, -0.024, 0.165, 0.048, 0.016);
  ctx.fillStyle = spec.hiltColor;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Pommel
  ctx.beginPath();
  ctx.arc(hiltX - 0.085, 0, 0.033, 0, Math.PI * 2);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();

  // Leaf-shaped blade
  ctx.beginPath();
  ctx.moveTo(guardX, -0.042);
  ctx.quadraticCurveTo(guardX + 0.12, -0.06, tipX, 0);
  ctx.quadraticCurveTo(guardX + 0.12, 0.06, guardX, 0.042);
  ctx.closePath();
  ctx.fillStyle = spec.bladeColor;
  ctx.fill();
  ctx.stroke();

  // Top specular bevel & bottom shadow bevel
  ctx.beginPath();
  ctx.moveTo(guardX + 0.01, -0.002);
  ctx.lineTo(tipX - 0.02, 0);
  ctx.lineTo(guardX + 0.08, -0.04);
  ctx.lineTo(guardX + 0.01, -0.032);
  ctx.closePath();
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(guardX + 0.01, 0.003);
  ctx.lineTo(tipX - 0.02, 0);
  ctx.lineTo(guardX + 0.08, 0.04);
  ctx.lineTo(guardX + 0.01, 0.032);
  ctx.closePath();
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();

  // Guard
  roundedRectPath(ctx, guardX - 0.022, -0.095, 0.044, 0.19, 0.015);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
}

function drawShortsword(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const hiltX = spec.gripOffset;
  const guardX = hiltX + 0.135;
  const tipX = spec.tipOffset;

  // Leather grip
  roundedRectPath(ctx, hiltX - 0.1, -0.027, 0.24, 0.054, 0.018);
  ctx.fillStyle = spec.hiltColor;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Grip leather wraps
  ctx.strokeStyle = '#451A03';
  ctx.lineWidth = OUTLINE_W * 0.55;
  for (let i = 0; i < 3; i++) {
    const wx = hiltX - 0.045 + i * 0.06;
    ctx.beginPath();
    ctx.moveTo(wx, -0.025);
    ctx.lineTo(wx + 0.015, 0.025);
    ctx.stroke();
  }

  // Faceted pommel
  ctx.beginPath();
  ctx.arc(hiltX - 0.115, 0, 0.044, 0, Math.PI * 2);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
  drawRivet(ctx, hiltX - 0.115, 0, 0.016, GOLD_LIGHT);

  // Broad arming blade
  ctx.beginPath();
  ctx.moveTo(guardX, -0.056);
  ctx.lineTo(tipX - 0.14, -0.044);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(tipX - 0.14, 0.044);
  ctx.lineTo(guardX, 0.056);
  ctx.closePath();
  ctx.fillStyle = spec.bladeColor;
  ctx.fill();

  // Top highlight facet
  ctx.beginPath();
  ctx.moveTo(guardX, -0.052);
  ctx.lineTo(tipX - 0.14, -0.042);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(guardX, 0);
  ctx.closePath();
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  // Lower shadow facet
  ctx.beginPath();
  ctx.moveTo(guardX, 0);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(tipX - 0.14, 0.042);
  ctx.lineTo(guardX, 0.052);
  ctx.closePath();
  ctx.fillStyle = 'rgba(100, 116, 139, 0.48)';
  ctx.fill();

  // Fuller line
  ctx.beginPath();
  ctx.moveTo(guardX + 0.04, 0);
  ctx.lineTo(tipX - 0.24, 0);
  ctx.strokeStyle = STEEL_SHADOW;
  ctx.lineWidth = 0.018;
  ctx.stroke();

  // Blade outline
  ctx.beginPath();
  ctx.moveTo(guardX, -0.056);
  ctx.lineTo(tipX - 0.14, -0.044);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(tipX - 0.14, 0.044);
  ctx.lineTo(guardX, 0.056);
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Flared crossguard
  ctx.beginPath();
  ctx.moveTo(guardX - 0.028, -0.14);
  ctx.lineTo(guardX + 0.028, -0.155);
  ctx.lineTo(guardX + 0.036, 0);
  ctx.lineTo(guardX + 0.028, 0.155);
  ctx.lineTo(guardX - 0.028, 0.14);
  ctx.lineTo(guardX - 0.018, 0);
  ctx.closePath();
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();
  ctx.stroke();
}

function drawGreatsword(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const hiltX = spec.gripOffset;
  const guardX = hiltX + 0.24;
  const tipX = spec.tipOffset;

  // Two-handed grip
  roundedRectPath(ctx, hiltX - 0.17, -0.034, 0.42, 0.068, 0.02);
  ctx.fillStyle = '#451A03';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Gold grip rings
  for (let i = 0; i < 3; i++) {
    roundedRectPath(ctx, hiltX - 0.09 + i * 0.13, -0.04, 0.03, 0.08, 0.01);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.stroke();
  }

  // Heavy diamond pommel
  ctx.beginPath();
  ctx.moveTo(hiltX - 0.26, 0);
  ctx.lineTo(hiltX - 0.185, -0.065);
  ctx.lineTo(hiltX - 0.125, 0);
  ctx.lineTo(hiltX - 0.185, 0.065);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();

  // Massive claymore blade
  ctx.beginPath();
  ctx.moveTo(guardX, -0.084);
  ctx.lineTo(guardX + 0.18, -0.092);
  ctx.lineTo(tipX - 0.2, -0.072);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(tipX - 0.2, 0.072);
  ctx.lineTo(guardX + 0.18, 0.092);
  ctx.lineTo(guardX, 0.084);
  ctx.closePath();
  ctx.fillStyle = spec.bladeColor;
  ctx.fill();

  // Bright upper bevel
  ctx.beginPath();
  ctx.moveTo(guardX, -0.084);
  ctx.lineTo(guardX + 0.18, -0.092);
  ctx.lineTo(tipX - 0.2, -0.072);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(guardX, 0);
  ctx.closePath();
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  // Lower shadow bevel
  ctx.beginPath();
  ctx.moveTo(guardX, 0);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(tipX - 0.2, 0.072);
  ctx.lineTo(guardX + 0.18, 0.092);
  ctx.lineTo(guardX, 0.084);
  ctx.closePath();
  ctx.fillStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.fill();

  // Ricasso fuller & gold inlay
  roundedRectPath(ctx, guardX + 0.02, -0.022, tipX - guardX - 0.36, 0.044, 0.014);
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(guardX + 0.05, 0);
  ctx.lineTo(guardX + 0.42, 0);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 0.016;
  ctx.stroke();

  // Crisp blade outline
  ctx.beginPath();
  ctx.moveTo(guardX, -0.084);
  ctx.lineTo(guardX + 0.18, -0.092);
  ctx.lineTo(tipX - 0.2, -0.072);
  ctx.lineTo(tipX, 0);
  ctx.lineTo(tipX - 0.2, 0.072);
  ctx.lineTo(guardX + 0.18, 0.092);
  ctx.lineTo(guardX, 0.084);
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Sweeping claymore quillons with round finials
  ctx.beginPath();
  ctx.moveTo(guardX - 0.045, -0.025);
  ctx.lineTo(guardX + 0.11, -0.255);
  ctx.lineTo(guardX + 0.14, -0.22);
  ctx.lineTo(guardX + 0.035, -0.025);
  ctx.lineTo(guardX + 0.035, 0.025);
  ctx.lineTo(guardX + 0.14, 0.22);
  ctx.lineTo(guardX + 0.11, 0.255);
  ctx.lineTo(guardX - 0.045, 0.025);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();

  drawRivet(ctx, guardX + 0.125, -0.238, 0.03, GOLD_LIGHT);
  drawRivet(ctx, guardX + 0.125, 0.238, 0.03, GOLD_LIGHT);
}

function drawHalberd(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const buttX = -spec.length * 0.5;
  const headX = spec.tipOffset - 0.42;
  const tipX = spec.tipOffset;

  // Long oak shaft
  roundedRectPath(ctx, buttX, -0.032, headX - buttX + 0.08, 0.064, 0.02);
  ctx.fillStyle = WOOD;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Wood highlight strip
  ctx.beginPath();
  ctx.moveTo(buttX + 0.04, -0.014);
  ctx.lineTo(headX + 0.02, -0.014);
  ctx.strokeStyle = WOOD_LIGHT;
  ctx.lineWidth = 0.014;
  ctx.stroke();

  // Iron butt cap & grip bands
  roundedRectPath(ctx, buttX - 0.025, -0.042, 0.085, 0.084, 0.018);
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  for (const bx of [spec.gripOffset - 0.08, spec.gripOffset + 0.22, headX - 0.22]) {
    roundedRectPath(ctx, bx, -0.04, 0.036, 0.08, 0.01);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.stroke();
  }

  // Wicked rear fluke spike (-Y side)
  ctx.beginPath();
  ctx.moveTo(headX - 0.02, -0.03);
  ctx.lineTo(headX + 0.06, -0.22);
  ctx.lineTo(headX - 0.14, -0.26);
  ctx.quadraticCurveTo(headX - 0.06, -0.14, headX - 0.09, -0.03);
  ctx.closePath();
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();
  ctx.stroke();

  // Crescent axe blade (+Y side)
  ctx.beginPath();
  ctx.moveTo(headX - 0.08, 0.03);
  ctx.quadraticCurveTo(headX - 0.12, 0.21, headX - 0.18, 0.27);
  ctx.quadraticCurveTo(headX + 0.05, 0.36, headX + 0.24, 0.22);
  ctx.quadraticCurveTo(headX + 0.12, 0.15, headX + 0.08, 0.03);
  ctx.closePath();
  ctx.fillStyle = spec.bladeColor;
  ctx.fill();

  // Gleaming axe edge highlight
  ctx.beginPath();
  ctx.moveTo(headX - 0.14, 0.24);
  ctx.quadraticCurveTo(headX + 0.05, 0.33, headX + 0.21, 0.2);
  ctx.quadraticCurveTo(headX + 0.06, 0.26, headX - 0.11, 0.19);
  ctx.closePath();
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(headX - 0.08, 0.03);
  ctx.quadraticCurveTo(headX - 0.12, 0.21, headX - 0.18, 0.27);
  ctx.quadraticCurveTo(headX + 0.05, 0.36, headX + 0.24, 0.22);
  ctx.quadraticCurveTo(headX + 0.12, 0.15, headX + 0.08, 0.03);
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Long diamond spear tip
  ctx.beginPath();
  ctx.moveTo(headX + 0.02, -0.048);
  ctx.lineTo(headX + 0.14, -0.062);
  ctx.lineTo(tipX + 0.02, 0);
  ctx.lineTo(headX + 0.14, 0.062);
  ctx.lineTo(headX + 0.02, 0.048);
  ctx.closePath();
  ctx.fillStyle = spec.bladeColor;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(headX + 0.02, -0.048);
  ctx.lineTo(headX + 0.14, -0.062);
  ctx.lineTo(tipX + 0.02, 0);
  ctx.lineTo(headX + 0.02, 0);
  ctx.closePath();
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(headX + 0.02, -0.048);
  ctx.lineTo(headX + 0.14, -0.062);
  ctx.lineTo(tipX + 0.02, 0);
  ctx.lineTo(headX + 0.14, 0.062);
  ctx.lineTo(headX + 0.02, 0.048);
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Iron socket collar & rivets
  roundedRectPath(ctx, headX - 0.1, -0.056, 0.18, 0.112, 0.02);
  ctx.fillStyle = STEEL_DARK;
  ctx.fill();
  ctx.stroke();
  drawRivet(ctx, headX - 0.04, 0, 0.017, GOLD);
  drawRivet(ctx, headX + 0.04, 0, 0.017, GOLD);
}

function drawMace(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const buttX = -spec.length * 0.5;
  const headX = spec.tipOffset - 0.14;

  // Haft
  roundedRectPath(ctx, buttX, -0.032, headX - buttX, 0.064, 0.018);
  ctx.fillStyle = spec.hiltColor;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Steel grip wrap
  roundedRectPath(ctx, spec.gripOffset - 0.09, -0.038, 0.2, 0.076, 0.02);
  ctx.fillStyle = '#451A03';
  ctx.fill();
  ctx.stroke();

  // Pommel cap
  ctx.beginPath();
  ctx.arc(buttX, 0, 0.048, 0, Math.PI * 2);
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();
  ctx.stroke();

  // Neck collar
  roundedRectPath(ctx, headX - 0.12, -0.058, 0.075, 0.116, 0.018);
  ctx.fillStyle = STEEL_DARK;
  ctx.fill();
  ctx.stroke();

  // Flanged mace head
  const flanges = [
    { y: -0.155, w: 0.16, h: 0.07 },
    { y: -0.08, w: 0.24, h: 0.07 },
    { y: 0.08, w: 0.24, h: 0.07 },
    { y: 0.155, w: 0.16, h: 0.07 },
  ];
  for (const f of flanges) {
    ctx.beginPath();
    ctx.moveTo(headX - f.w * 0.45, f.y * 0.3);
    ctx.lineTo(headX - f.w * 0.25, f.y);
    ctx.lineTo(headX + f.w * 0.25, f.y);
    ctx.lineTo(headX + f.w * 0.55, f.y * 0.25);
    ctx.closePath();
    ctx.fillStyle = f.y < 0 ? STEEL_LIGHT : STEEL_SHADOW;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W;
    ctx.stroke();
  }

  // Central head core
  ctx.beginPath();
  ctx.ellipse(headX, 0, 0.14, 0.115, 0, 0, Math.PI * 2);
  ctx.fillStyle = spec.bladeColor;
  ctx.fill();
  ctx.stroke();

  // Specular highlight band
  ctx.beginPath();
  ctx.ellipse(headX - 0.015, -0.04, 0.095, 0.036, -0.12, 0, Math.PI * 2);
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  // Crown spike
  ctx.beginPath();
  ctx.moveTo(headX + 0.11, -0.036);
  ctx.lineTo(spec.tipOffset + 0.075, 0);
  ctx.lineTo(headX + 0.11, 0.036);
  ctx.closePath();
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
}

function drawTowerMace(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const buttX = -spec.length * 0.5;
  const headX = spec.tipOffset - 0.32;

  // Massive iron-banded haft
  roundedRectPath(ctx, buttX, -0.056, headX - buttX + 0.04, 0.112, 0.025);
  ctx.fillStyle = spec.hiltColor;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W * 1.15;
  ctx.stroke();

  // Gold binding bands
  for (const bx of [spec.gripOffset - 0.08, spec.gripOffset + 0.24, headX - 0.56, headX - 0.3]) {
    roundedRectPath(ctx, bx, -0.07, 0.06, 0.14, 0.016);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.stroke();
  }

  // Heavy counterweight pommel
  ctx.beginPath();
  ctx.arc(buttX, 0, 0.095, 0, Math.PI * 2);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();
  drawRivet(ctx, buttX, 0, 0.038, GOLD_DARK);

  // Brutal radial spikes around colossal head
  const spikeAngles = [-Math.PI * 0.72, -Math.PI * 0.45, -Math.PI * 0.2, 0, Math.PI * 0.2, Math.PI * 0.45, Math.PI * 0.72];
  for (const ang of spikeAngles) {
    const baseR = 0.22;
    const tipR = ang === 0 ? 0.44 : 0.38;
    const spread = 0.22;
    ctx.beginPath();
    ctx.moveTo(headX + Math.cos(ang - spread) * baseR, Math.sin(ang - spread) * baseR);
    ctx.lineTo(headX + Math.cos(ang) * tipR, Math.sin(ang) * tipR);
    ctx.lineTo(headX + Math.cos(ang + spread) * baseR, Math.sin(ang + spread) * baseR);
    ctx.closePath();
    ctx.fillStyle = Math.sin(ang) <= 0 ? GOLD_LIGHT : GOLD_DARK;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 1.05;
    ctx.stroke();
  }

  // Colossal octagonal iron-and-gold warhead
  ctx.beginPath();
  const r = 0.265;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const px = headX + Math.cos(a) * r * 1.08;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = '#334155';
  ctx.fill();
  ctx.stroke();

  // Ornate gilded flange crossplate
  roundedRectPath(ctx, headX - 0.08, -0.22, 0.16, 0.44, 0.04);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();

  roundedRectPath(ctx, headX - 0.21, -0.08, 0.42, 0.16, 0.04);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();

  // Highlight facet & royal boss gem
  ctx.beginPath();
  ctx.arc(headX, 0, 0.08, 0, Math.PI * 2);
  ctx.fillStyle = '#DC2626';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(headX - 0.024, -0.024, 0.025, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fill();
}

function drawCrossbow(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const loaded = weapon.reloadTimer <= 0;
  const stockStart = -0.34;
  const prodX = 0.24;

  // Wooden stock/tiller
  ctx.beginPath();
  ctx.moveTo(stockStart, -0.03);
  ctx.lineTo(prodX + 0.08, -0.048);
  ctx.lineTo(prodX + 0.08, 0.042);
  ctx.lineTo(-0.08, 0.055);
  ctx.lineTo(stockStart + 0.02, 0.095);
  ctx.lineTo(stockStart, 0.055);
  ctx.closePath();
  ctx.fillStyle = WOOD;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Stock highlight
  ctx.beginPath();
  ctx.moveTo(stockStart + 0.05, -0.015);
  ctx.lineTo(prodX + 0.05, -0.025);
  ctx.strokeStyle = WOOD_LIGHT;
  ctx.lineWidth = 0.016;
  ctx.stroke();

  // Iron stirrup loop at front
  ctx.beginPath();
  ctx.arc(prodX + 0.1, 0, 0.055, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.strokeStyle = STEEL_SHADOW;
  ctx.lineWidth = OUTLINE_W * 1.15;
  ctx.stroke();

  // Steel curved bow prod
  ctx.beginPath();
  ctx.moveTo(prodX - 0.06, -0.27);
  ctx.quadraticCurveTo(prodX + 0.08, -0.08, prodX + 0.06, 0);
  ctx.quadraticCurveTo(prodX + 0.08, 0.08, prodX - 0.06, 0.27);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.072;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.strokeStyle = STEEL_LIGHT;
  ctx.lineWidth = 0.036;
  ctx.stroke();

  // Bowstring (pulled taut back when loaded!)
  const stringMidX = loaded ? -0.08 : prodX - 0.04;
  ctx.beginPath();
  ctx.moveTo(prodX - 0.06, -0.26);
  ctx.lineTo(stringMidX, 0);
  ctx.lineTo(prodX - 0.06, 0.26);
  ctx.strokeStyle = '#FEF3C7';
  ctx.lineWidth = OUTLINE_W * 0.55;
  ctx.stroke();

  // Trigger lever
  ctx.beginPath();
  ctx.moveTo(-0.08, 0.04);
  ctx.lineTo(-0.18, 0.12);
  ctx.strokeStyle = STEEL_SHADOW;
  ctx.lineWidth = OUTLINE_W * 0.9;
  ctx.stroke();

  // Loaded bolt resting on rail
  if (loaded) {
    ctx.beginPath();
    ctx.moveTo(-0.08, -0.01);
    ctx.lineTo(prodX + 0.14, -0.01);
    ctx.strokeStyle = WOOD_LIGHT;
    ctx.lineWidth = 0.022;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(prodX + 0.12, -0.04);
    ctx.lineTo(prodX + 0.22, -0.01);
    ctx.lineTo(prodX + 0.12, 0.02);
    ctx.closePath();
    ctx.fillStyle = STEEL_SPECULAR;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.65;
    ctx.stroke();
  }
}

function drawBuckler(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  const { spec } = weapon;
  const halfH = spec.length * 0.5;
  const halfT = spec.thickness * 0.5;

  // Back grip strap
  roundedRectPath(ctx, -halfT - 0.055, -0.06, 0.06, 0.12, 0.018);
  ctx.fillStyle = '#451A03';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W * 0.85;
  ctx.stroke();

  // Heavy bossed curved buckler body (oriented vertically to match collider!)
  roundedRectPath(ctx, -halfT, -halfH, spec.thickness, spec.length, halfT * 0.85);
  ctx.fillStyle = STEEL_SHADOW;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Inner wood/steel plate band
  roundedRectPath(ctx, -halfT * 0.52, -halfH + 0.045, halfT * 1.15, spec.length - 0.09, halfT * 0.45);
  ctx.fillStyle = WOOD;
  ctx.fill();

  // Bright iron rim highlight
  roundedRectPath(ctx, halfT * 0.12, -halfH + 0.025, halfT * 0.68, spec.length - 0.05, halfT * 0.3);
  ctx.fillStyle = STEEL_SPECULAR;
  ctx.fill();

  // Central dome boss
  ctx.beginPath();
  ctx.arc(halfT * 0.65, 0, 0.072, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.closePath();
  ctx.fillStyle = STEEL_LIGHT;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Rim rivets
  for (const ry of [-halfH + 0.055, -halfH + 0.145, halfH - 0.145, halfH - 0.055]) {
    drawRivet(ctx, 0, ry, 0.016, GOLD);
  }
}

/**
 * Draws a weapon's swing trail and its bespoke illustrated silhouette.
 */
export function drawWeapon(ctx: CanvasRenderingContext2D, weapon: WeaponEntity): void {
  drawSwingTrail(ctx, weapon);

  const pos = weapon.body.translation();
  const angle = weapon.body.rotation();

  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(angle);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (weapon.kind) {
    case 'dagger':
      drawDagger(ctx, weapon);
      break;
    case 'shortsword':
      drawShortsword(ctx, weapon);
      break;
    case 'greatsword':
      drawGreatsword(ctx, weapon);
      break;
    case 'halberd':
      drawHalberd(ctx, weapon);
      break;
    case 'mace':
      drawMace(ctx, weapon);
      break;
    case 'tower_mace':
      drawTowerMace(ctx, weapon);
      break;
    case 'crossbow':
      drawCrossbow(ctx, weapon);
      break;
    case 'buckler':
      drawBuckler(ctx, weapon);
      break;
  }

  ctx.restore();
}

/**
 * Draws a flying crossbow bolt with broadhead, shaft, fletching, and glowing streak when parried.
 */
export function drawProjectile(ctx: CanvasRenderingContext2D, proj: ProjectileEntity): void {
  if (!proj.active) return;

  const pos = proj.body.translation();
  const angle = proj.body.rotation();
  const vel = proj.body.linvel();
  const speed = Math.hypot(vel.x, vel.y);

  // Motion streak in world space
  if (speed > 2.0) {
    const streakLen = proj.parried ? Math.min(1.15, speed * 0.052) : Math.min(0.65, speed * 0.026);
    const nx = vel.x / speed;
    const ny = vel.y / speed;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pos.x - nx * streakLen, pos.y - ny * streakLen);
    ctx.lineTo(pos.x, pos.y);
    if (proj.parried) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
      ctx.lineWidth = 0.095;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(254, 249, 195, 0.92)';
      ctx.lineWidth = 0.036;
      ctx.stroke();
    } else {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
      ctx.lineWidth = 0.03;
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.rotate(angle);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (proj.parried) {
    ctx.beginPath();
    ctx.arc(0.08, 0, 0.14, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
    ctx.fill();
  }

  // Fletching feathers at tail (-X)
  ctx.fillStyle = proj.parried ? GOLD : '#EF4444';
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W * 0.72;
  ctx.beginPath();
  ctx.moveTo(-0.27, -0.02);
  ctx.lineTo(-0.14, -0.082);
  ctx.lineTo(-0.1, -0.02);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-0.27, 0.02);
  ctx.lineTo(-0.14, 0.082);
  ctx.lineTo(-0.1, 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Wooden shaft
  roundedRectPath(ctx, -0.26, -0.02, 0.44, 0.04, 0.01);
  ctx.fillStyle = WOOD_LIGHT;
  ctx.fill();
  ctx.stroke();

  // Iron broadhead (+X)
  ctx.beginPath();
  ctx.moveTo(0.14, -0.068);
  ctx.lineTo(0.32, 0);
  ctx.lineTo(0.14, 0.068);
  ctx.lineTo(0.17, 0);
  ctx.closePath();
  ctx.fillStyle = proj.parried ? GOLD_LIGHT : STEEL_SPECULAR;
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawLegLimbs(
  ctx: CanvasRenderingContext2D,
  upper: LimbBody,
  lower: LimbBody,
  facing: 1 | -1,
  baseColor: string,
  highlightColor: string,
  shadowColor: string,
  isFlash: boolean,
  isKing: boolean,
): void {
  const fill = isFlash ? '#FFF7ED' : baseColor;
  const hi = isFlash ? '#FFFFFF' : highlightColor;
  const sh = isFlash ? '#FEF3C7' : shadowColor;

  // Upper leg (tasset/cuisses)
  const uPos = upper.body.translation();
  const uAng = upper.body.rotation();
  ctx.save();
  ctx.translate(uPos.x, uPos.y);
  ctx.rotate(uAng);
  roundedRectPath(ctx, -upper.width * 0.56, -upper.height * 0.52, upper.width * 1.12, upper.height * 1.04, upper.width * 0.42);
  ctx.fillStyle = fill;
  ctx.fill();
  roundedRectPath(ctx, -upper.width * 0.34, -upper.height * 0.42, upper.width * 0.3, upper.height * 0.72, upper.width * 0.14);
  ctx.fillStyle = hi;
  ctx.fill();
  roundedRectPath(ctx, -upper.width * 0.56, -upper.height * 0.52, upper.width * 1.12, upper.height * 1.04, upper.width * 0.42);
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
  ctx.restore();

  // Lower leg (greave + chunky sabaton boot)
  const lPos = lower.body.translation();
  const lAng = lower.body.rotation();
  ctx.save();
  ctx.translate(lPos.x, lPos.y);
  ctx.rotate(lAng);
  const gw = lower.width * 1.08;
  const gh = lower.height * 0.86;
  roundedRectPath(ctx, -gw * 0.5, -lower.height * 0.5, gw, gh, gw * 0.38);
  ctx.fillStyle = fill;
  ctx.fill();
  roundedRectPath(ctx, -gw * 0.32, -lower.height * 0.4, gw * 0.28, gh * 0.68, gw * 0.14);
  ctx.fillStyle = hi;
  ctx.fill();
  roundedRectPath(ctx, -gw * 0.5, -lower.height * 0.5, gw, gh, gw * 0.38);
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Sabaton boot
  const toeLen = lower.width * 1.05;
  const bootY = lower.height * 0.2;
  const bootH = lower.height * 0.32;
  ctx.beginPath();
  ctx.moveTo(-facing * gw * 0.46, bootY);
  ctx.lineTo(facing * (gw * 0.38 + toeLen * 0.6), bootY + bootH * 0.08);
  ctx.quadraticCurveTo(
    facing * (gw * 0.5 + toeLen),
    bootY + bootH * 0.45,
    facing * (gw * 0.4 + toeLen * 0.65),
    bootY + bootH,
  );
  ctx.lineTo(-facing * gw * 0.48, bootY + bootH);
  ctx.closePath();
  ctx.fillStyle = isKing && !isFlash ? GOLD_DARK : sh;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Knee cop plate
  ctx.beginPath();
  ctx.arc(facing * gw * 0.14, -lower.height * 0.44, gw * 0.56, 0, Math.PI * 2);
  ctx.fillStyle = isKing && !isFlash ? GOLD : fill;
  ctx.fill();
  ctx.stroke();
  drawRivet(ctx, facing * gw * 0.2, -lower.height * 0.44, gw * 0.13, isKing ? GOLD_LIGHT : STEEL_SPECULAR);

  ctx.restore();
}

function drawArmLimbs(
  ctx: CanvasRenderingContext2D,
  upper: LimbBody,
  lower: LimbBody,
  baseColor: string,
  highlightColor: string,
  trimColor: string,
  isFlash: boolean,
  isFront: boolean,
): void {
  const fill = isFlash ? '#FFF7ED' : baseColor;
  const hi = isFlash ? '#FFFFFF' : highlightColor;

  // Upper arm + chunky pauldron
  const uPos = upper.body.translation();
  const uAng = upper.body.rotation();
  ctx.save();
  ctx.translate(uPos.x, uPos.y);
  ctx.rotate(uAng);
  const uw = upper.width * 1.12;
  const uh = upper.height * 1.02;
  roundedRectPath(ctx, -uw * 0.5, -uh * 0.5, uw, uh, uw * 0.4);
  ctx.fillStyle = fill;
  ctx.fill();
  roundedRectPath(ctx, -uw * 0.3, -uh * 0.38, uw * 0.28, uh * 0.62, uw * 0.14);
  ctx.fillStyle = hi;
  ctx.fill();
  roundedRectPath(ctx, -uw * 0.5, -uh * 0.5, uw, uh, uw * 0.4);
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Pauldron cap
  ctx.beginPath();
  ctx.arc(0, -upper.height * 0.34, uw * 0.78, Math.PI * 0.9, Math.PI * 2.1);
  ctx.quadraticCurveTo(0, -upper.height * 0.08, -uw * 0.74, -upper.height * 0.34);
  ctx.closePath();
  ctx.fillStyle = isFront && !isFlash ? trimColor : fill;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
  drawRivet(ctx, 0, -upper.height * 0.46, uw * 0.14, isFlash ? '#FFFFFF' : STEEL_SPECULAR);
  ctx.restore();

  // Forearm vambrace + chunky gauntlet fist
  const lPos = lower.body.translation();
  const lAng = lower.body.rotation();
  ctx.save();
  ctx.translate(lPos.x, lPos.y);
  ctx.rotate(lAng);
  const lw = lower.width * 1.14;
  const lh = lower.height * 0.94;
  roundedRectPath(ctx, -lw * 0.5, -lower.height * 0.48, lw, lh, lw * 0.38);
  ctx.fillStyle = fill;
  ctx.fill();
  roundedRectPath(ctx, -lw * 0.3, -lower.height * 0.36, lw * 0.26, lh * 0.62, lw * 0.12);
  ctx.fillStyle = hi;
  ctx.fill();
  roundedRectPath(ctx, -lw * 0.5, -lower.height * 0.48, lw, lh, lw * 0.38);
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Gauntlet fist
  ctx.beginPath();
  ctx.arc(0, lower.height * 0.36, lw * 0.56, 0, Math.PI * 2);
  ctx.fillStyle = isFlash ? '#FFFFFF' : isFront ? STEEL_SHADOW : STEEL_DARK;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPelvisAndTorso(ctx: CanvasRenderingContext2D, knight: KnightRagdoll): void {
  const isFlash = knight.hitFlashTimer > 0;
  const isKing = knight.archetype === 'giant_king';
  const s = knight.scale;

  // Pelvis + layered tassets + hanging tabard
  const pelvis = knight.limbs.pelvis;
  const pPos = pelvis.body.translation();
  const pAng = pelvis.body.rotation();
  ctx.save();
  ctx.translate(pPos.x, pPos.y);
  ctx.rotate(pAng);
  const pw = pelvis.width * 1.12;
  const ph = pelvis.height * 1.18;

  // Skirt tassets left/right
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * pw * 0.18, -ph * 0.25);
    ctx.lineTo(side * pw * 0.58, -ph * 0.25);
    ctx.lineTo(side * pw * 0.65, ph * 0.72);
    ctx.lineTo(side * pw * 0.15, ph * 0.58);
    ctx.closePath();
    ctx.fillStyle = isFlash ? '#FFF7ED' : knight.armorColor;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W;
    ctx.stroke();
  }

  // Central heraldic tabard flap
  ctx.beginPath();
  ctx.moveTo(-pw * 0.22, -ph * 0.28);
  ctx.lineTo(pw * 0.22, -ph * 0.28);
  ctx.lineTo(pw * 0.27, ph * 0.92);
  ctx.lineTo(0, ph * 1.12);
  ctx.lineTo(-pw * 0.27, ph * 0.92);
  ctx.closePath();
  ctx.fillStyle = isFlash ? '#FFF7ED' : knight.primaryColor;
  ctx.fill();
  ctx.strokeStyle = isKing && !isFlash ? GOLD : INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
  if (isKing && !isFlash) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.75;
    ctx.stroke();
  }

  // Leather belt & buckle
  roundedRectPath(ctx, -pw * 0.54, -ph * 0.48, pw * 1.08, ph * 0.46, 0.025 * s);
  ctx.fillStyle = isFlash ? '#FEF3C7' : '#451A03';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();
  roundedRectPath(ctx, -0.055 * s, -ph * 0.5, 0.11 * s, ph * 0.5, 0.015 * s);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Torso armored cuirass
  const torso = knight.limbs.torso;
  const tPos = torso.body.translation();
  const tAng = torso.body.rotation();
  ctx.save();
  ctx.translate(tPos.x, tPos.y);
  ctx.rotate(tAng);
  const tw = torso.width * 1.12;
  const th = torso.height * 1.06;

  // Tapered heroic breastplate shape
  ctx.beginPath();
  ctx.moveTo(-tw * 0.52, -th * 0.46);
  ctx.quadraticCurveTo(0, -th * 0.56, tw * 0.52, -th * 0.46);
  ctx.lineTo(tw * 0.44, th * 0.48);
  ctx.quadraticCurveTo(0, th * 0.58, -tw * 0.44, th * 0.48);
  ctx.closePath();
  ctx.fillStyle = isFlash ? '#FFF7ED' : knight.armorColor;
  ctx.fill();

  // Specular top-left bevel & darker lower bevel
  if (!isFlash) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(248, 250, 252, 0.55)';
    ctx.fillRect(-tw * 0.55, -th * 0.58, tw * 0.42, th * 0.72);
    ctx.fillStyle = 'rgba(100, 116, 139, 0.35)';
    ctx.fillRect(tw * 0.18, -th * 0.58, tw * 0.45, th * 1.2);

    // Heraldic surcoat stripe
    const stripeW = tw * 0.38;
    ctx.fillStyle = knight.primaryColor;
    ctx.fillRect(-stripeW * 0.5, -th * 0.56, stripeW, th * 1.14);

    // Gold trim lines for Giant King (subtle trim on others)
    ctx.fillStyle = isKing ? GOLD : knight.accentColor;
    const trimW = isKing ? 0.032 * s : 0.014 * s;
    ctx.fillRect(-stripeW * 0.5 - trimW * 0.5, -th * 0.56, trimW, th * 1.14);
    ctx.fillRect(stripeW * 0.5 - trimW * 0.5, -th * 0.56, trimW, th * 1.14);

    // Center metallic glint line
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(-stripeW * 0.18, -th * 0.5, stripeW * 0.14, th * 0.9);
    ctx.restore();
  }

  // Breastplate outline
  ctx.beginPath();
  ctx.moveTo(-tw * 0.52, -th * 0.46);
  ctx.quadraticCurveTo(0, -th * 0.56, tw * 0.52, -th * 0.46);
  ctx.lineTo(tw * 0.44, th * 0.48);
  ctx.quadraticCurveTo(0, th * 0.58, -tw * 0.44, th * 0.48);
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W;
  ctx.stroke();

  // Collar gorget & rivets
  roundedRectPath(ctx, -tw * 0.34, -th * 0.55, tw * 0.68, 0.07 * s, 0.025 * s);
  ctx.fillStyle = isFlash ? '#FFFFFF' : isKing ? GOLD : STEEL_SHADOW;
  ctx.fill();
  ctx.stroke();

  const rCol = isKing ? GOLD_LIGHT : STEEL_SPECULAR;
  drawRivet(ctx, -tw * 0.34, -th * 0.32, 0.02 * s, rCol);
  drawRivet(ctx, tw * 0.34, -th * 0.32, 0.02 * s, rCol);
  drawRivet(ctx, -tw * 0.3, th * 0.32, 0.018 * s, rCol);
  drawRivet(ctx, tw * 0.3, th * 0.32, 0.018 * s, rCol);

  ctx.restore();
}

function drawVisorEyes(
  ctx: CanvasRenderingContext2D,
  knight: KnightRagdoll,
  r: number,
  isHelmeted: boolean,
  simTime: number,
): void {
  const f = knight.facing;
  const eyeCenterX = f * r * 0.32;
  const eyeY = isHelmeted ? -r * 0.02 : -r * 0.04;
  const eyeSep = r * 0.25;

  const isKO = knight.state === 'KO';
  const isStagger = knight.state === 'STAGGERED';
  const isPanic = knight.aiBehavior === 'DISARMED_PANIC' || knight.state === 'LEDGE_CLING';
  const isFierce = knight.aiBehavior === 'WINDUP' || knight.aiBehavior === 'ATTACK';

  if (isHelmeted) {
    // Dark recessed visor slit
    roundedRectPath(ctx, eyeCenterX - r * 0.44, eyeY - r * 0.16, r * 0.88, r * 0.32, r * 0.1);
    ctx.fillStyle = '#0F172A';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.65;
    ctx.stroke();
  }

  if (isKO || isStagger) {
    // Spinning X eyes!
    const spin = isStagger ? simTime * 7.5 : 0;
    const xColor = isHelmeted ? '#FEF3C7' : INK;
    const sz = r * 0.12;
    for (const dx of [-eyeSep * 0.65, eyeSep * 0.65]) {
      ctx.save();
      ctx.translate(eyeCenterX + dx, eyeY);
      ctx.rotate(spin);
      ctx.strokeStyle = xColor;
      ctx.lineWidth = Math.max(OUTLINE_W * 0.78, r * 0.075);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-sz, -sz);
      ctx.lineTo(sz, sz);
      ctx.moveTo(sz, -sz);
      ctx.lineTo(-sz, sz);
      ctx.stroke();
      ctx.restore();
    }
    return;
  }

  if (isPanic) {
    // Wide bright panicked eyes with jittering pupils
    const jitterX = Math.sin(simTime * 22) * r * 0.03;
    for (const dx of [-eyeSep * 0.62, eyeSep * 0.62]) {
      ctx.beginPath();
      ctx.arc(eyeCenterX + dx, eyeY, r * 0.155, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W * 0.45;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(eyeCenterX + dx + f * r * 0.04 + jitterX, eyeY, r * 0.06, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }
    return;
  }

  if (isFierce) {
    // Angled fierce glowing eyes
    const glow = knight.isPlayer ? '#38BDF8' : '#FDE047';
    ctx.fillStyle = isHelmeted ? glow : INK;
    for (const sign of [-1, 1]) {
      ctx.save();
      ctx.translate(eyeCenterX + sign * eyeSep * 0.6, eyeY);
      ctx.rotate(sign * f * 0.32);
      roundedRectPath(ctx, -r * 0.14, -r * 0.06, r * 0.28, r * 0.12, r * 0.05);
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  // Normal determined visor slit glints or comic knight eyes
  if (isHelmeted) {
    ctx.fillStyle = knight.isPlayer ? '#7DD3FC' : '#FEF3C7';
    for (const dx of [-eyeSep * 0.56, eyeSep * 0.56]) {
      roundedRectPath(ctx, eyeCenterX + dx - r * 0.085, eyeY - r * 0.055, r * 0.17, r * 0.11, r * 0.04);
      ctx.fill();
    }
  } else {
    for (const dx of [-eyeSep * 0.58, eyeSep * 0.58]) {
      ctx.beginPath();
      ctx.ellipse(eyeCenterX + dx, eyeY, r * 0.11, r * 0.135, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W * 0.45;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(eyeCenterX + dx + f * r * 0.035, eyeY, r * 0.055, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }
  }
}

function drawHead(ctx: CanvasRenderingContext2D, knight: KnightRagdoll, simTime: number): void {
  const head = knight.limbs.head;
  const hPos = head.body.translation();
  const hAng = head.body.rotation();
  const r = (head.radius ?? head.width * 0.5) * 1.12;
  const f = knight.facing;
  const isFlash = knight.hitFlashTimer > 0;
  const helmFill = isFlash ? '#FFF7ED' : knight.armorColor;

  ctx.save();
  ctx.translate(hPos.x, hPos.y);
  ctx.rotate(hAng);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (!knight.hasHelmet) {
    // Exposed messy-haired comic tiny knight head!
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
    ctx.fillStyle = isFlash ? '#FFF7ED' : '#FDBA74';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W;
    ctx.stroke();

    // Rosy cheek blush
    ctx.beginPath();
    ctx.ellipse(f * r * 0.56, r * 0.24, r * 0.18, r * 0.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(248, 113, 113, 0.55)';
    ctx.fill();

    // Messy ruffled hair tufts
    ctx.beginPath();
    ctx.arc(0, -r * 0.14, r * 0.96, Math.PI * 0.82, Math.PI * 2.18);
    ctx.lineTo(f * r * 0.55, -r * 0.28);
    ctx.lineTo(f * r * 0.25, -r * 0.55);
    ctx.lineTo(-f * r * 0.15, -r * 0.25);
    ctx.lineTo(-f * r * 0.65, -r * 0.52);
    ctx.lineTo(-f * r * 0.95, r * 0.12);
    ctx.closePath();
    ctx.fillStyle = isFlash ? '#FEF3C7' : '#78350F';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W;
    ctx.stroke();

    // Small comic hair cowlick
    ctx.beginPath();
    ctx.moveTo(-f * r * 0.15, -r * 0.95);
    ctx.quadraticCurveTo(-f * r * 0.4, -r * 1.4, -f * r * 0.72, -r * 1.18);
    ctx.quadraticCurveTo(-f * r * 0.3, -r * 1.08, -f * r * 0.02, -r * 0.94);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tiny panicked open mouth when exposed
    if (knight.state !== 'KO') {
      ctx.beginPath();
      ctx.ellipse(f * r * 0.34, r * 0.4, r * 0.16, r * 0.12, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#7F1D1D';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W * 0.5;
      ctx.stroke();
    }

    drawVisorEyes(ctx, knight, r, false, simTime);
    ctx.restore();
    return;
  }

  // Distinct helmet silhouette per archetype!
  switch (knight.archetype) {
    case 'player': {
      // Classic sallet / barbute helm with sleek curved tail
      ctx.beginPath();
      ctx.moveTo(-f * r * 1.28, r * 0.62);
      ctx.quadraticCurveTo(-f * r * 1.06, -r * 0.32, -f * r * 0.88, -r * 0.66);
      ctx.quadraticCurveTo(0, -r * 1.24, f * r * 0.86, -r * 0.66);
      ctx.quadraticCurveTo(f * r * 1.12, -r * 0.12, f * r * 0.95, r * 0.72);
      ctx.quadraticCurveTo(f * r * 0.1, r * 1.02, -f * r * 1.28, r * 0.62);
      ctx.closePath();
      ctx.fillStyle = helmFill;
      ctx.fill();
      if (!isFlash) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = STEEL_SPECULAR;
        ctx.beginPath();
        ctx.ellipse(-f * r * 0.2, -r * 0.58, r * 0.65, r * 0.3, -f * 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(100, 116, 139, 0.38)';
        ctx.fillRect(-r * 1.4, r * 0.32, r * 2.8, r * 0.8);
        ctx.restore();
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Plume holder crest stud
      drawRivet(ctx, 0, -r * 1.02, r * 0.18, knight.primaryColor);
      break;
    }
    case 'footman': {
      // Rounded kettle/great helm with riveted brow band
      roundedRectPath(ctx, -r * 0.96, -r * 0.98, r * 1.92, r * 1.84, r * 0.72);
      ctx.fillStyle = helmFill;
      ctx.fill();
      if (!isFlash) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = STEEL_SPECULAR;
        ctx.fillRect(-r * 0.75, -r * 0.95, r * 0.55, r * 1.9);
        ctx.fillStyle = STEEL_SHADOW;
        ctx.fillRect(-r * 1.05, r * 0.48, r * 2.1, r * 0.42);
        ctx.restore();
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Crimson brow stripe
      roundedRectPath(ctx, -r * 0.96, -r * 0.46, r * 1.92, r * 0.22, r * 0.08);
      ctx.fillStyle = isFlash ? '#FEF3C7' : knight.primaryColor;
      ctx.fill();
      ctx.stroke();
      drawRivet(ctx, -r * 0.62, -r * 0.35, r * 0.075, GOLD);
      drawRivet(ctx, r * 0.62, -r * 0.35, r * 0.075, GOLD);
      break;
    }
    case 'brute': {
      // Horned heavy iron great helm!
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * r * 0.66, -r * 0.45);
        ctx.quadraticCurveTo(side * r * 1.55, -r * 0.78, side * r * 1.48, -r * 1.48);
        ctx.quadraticCurveTo(side * r * 1.1, -r * 1.02, side * r * 0.55, -r * 0.76);
        ctx.closePath();
        ctx.fillStyle = isFlash ? '#FFF7ED' : '#E7E5E4';
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = OUTLINE_W;
        ctx.stroke();
      }

      // Brutal squared heavy helm
      roundedRectPath(ctx, -r * 1.05, -r * 1.04, r * 2.1, r * 1.94, r * 0.38);
      ctx.fillStyle = helmFill;
      ctx.fill();
      if (!isFlash) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = 'rgba(248, 250, 252, 0.26)';
        ctx.fillRect(-r * 0.85, -r * 1.02, r * 0.5, r * 1.9);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
        ctx.fillRect(r * 0.35, -r * 1.02, r * 0.8, r * 1.9);
        ctx.restore();
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Reinforced vertical nose bridge & brow band
      roundedRectPath(ctx, -r * 1.06, -r * 0.4, r * 2.12, r * 0.22, r * 0.05);
      ctx.fillStyle = isFlash ? '#FFFFFF' : STEEL_DARK;
      ctx.fill();
      ctx.stroke();
      drawRivet(ctx, -r * 0.72, -r * 0.29, r * 0.08, STEEL_SPECULAR);
      drawRivet(ctx, r * 0.72, -r * 0.29, r * 0.08, STEEL_SPECULAR);
      break;
    }
    case 'crossbowman': {
      // Brimmed archer morion / kettle hat
      ctx.beginPath();
      ctx.arc(0, -r * 0.14, r * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = helmFill;
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Swept kettle hat dome & wide brim
      ctx.beginPath();
      ctx.moveTo(-r * 1.38, -r * 0.22);
      ctx.quadraticCurveTo(-r * 0.92, -r * 0.42, -r * 0.84, -r * 0.76);
      ctx.quadraticCurveTo(0, -r * 1.48, r * 0.84, -r * 0.76);
      ctx.quadraticCurveTo(r * 0.92, -r * 0.42, r * 1.38, -r * 0.22);
      ctx.quadraticCurveTo(0, -r * 0.08, -r * 1.38, -r * 0.22);
      ctx.closePath();
      ctx.fillStyle = helmFill;
      ctx.fill();
      if (!isFlash) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = STEEL_SPECULAR;
        ctx.beginPath();
        ctx.ellipse(-r * 0.2, -r * 0.84, r * 0.65, r * 0.24, -0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Crimson hat band
      ctx.beginPath();
      ctx.moveTo(-r * 0.88, -r * 0.42);
      ctx.quadraticCurveTo(0, -r * 0.3, r * 0.88, -r * 0.42);
      ctx.strokeStyle = knight.primaryColor;
      ctx.lineWidth = r * 0.16;
      ctx.stroke();
      break;
    }
    case 'halberdier': {
      // Crested royal burgonet helm with tall curved comb ridge
      ctx.beginPath();
      ctx.moveTo(-r * 0.36, -r * 0.8);
      ctx.quadraticCurveTo(0, -r * 1.62, f * r * 0.68, -r * 0.92);
      ctx.lineTo(f * r * 0.45, -r * 0.65);
      ctx.lineTo(-r * 0.36, -r * 0.8);
      ctx.closePath();
      ctx.fillStyle = isFlash ? '#FEF3C7' : GOLD;
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();

      // Burgonet dome with visor peak
      ctx.beginPath();
      ctx.moveTo(-f * r * 1.05, r * 0.56);
      ctx.quadraticCurveTo(-f * r * 1.0, -r * 0.96, 0, -r * 1.08);
      ctx.quadraticCurveTo(f * r * 0.9, -r * 0.94, f * r * 1.24, -r * 0.28);
      ctx.lineTo(f * r * 0.95, r * 0.68);
      ctx.quadraticCurveTo(0, r * 0.96, -f * r * 1.05, r * 0.56);
      ctx.closePath();
      ctx.fillStyle = helmFill;
      ctx.fill();
      if (!isFlash) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = STEEL_SPECULAR;
        ctx.beginPath();
        ctx.ellipse(-f * r * 0.22, -r * 0.56, r * 0.6, r * 0.26, -f * 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W;
      ctx.stroke();
      break;
    }
    case 'giant_king': {
      // Massive ornate great helm
      roundedRectPath(ctx, -r * 1.04, -r * 0.98, r * 2.08, r * 1.92, r * 0.48);
      ctx.fillStyle = helmFill;
      ctx.fill();
      if (!isFlash) {
        ctx.save();
        ctx.clip();
        ctx.fillStyle = GOLD_LIGHT;
        ctx.fillRect(-r * 0.85, -r * 0.98, r * 0.56, r * 1.95);
        ctx.fillStyle = 'rgba(180, 83, 9, 0.35)';
        ctx.fillRect(r * 0.3, -r * 0.98, r * 0.8, r * 1.95);
        ctx.restore();
      }
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W * 1.1;
      ctx.stroke();

      // Ornate gold brow crossband
      roundedRectPath(ctx, -r * 1.06, -r * 0.46, r * 2.12, r * 0.24, r * 0.08);
      ctx.fillStyle = isFlash ? '#FFFFFF' : GOLD;
      ctx.fill();
      ctx.stroke();

      // Gleaming golden royal crown atop the great helm!
      ctx.beginPath();
      ctx.moveTo(-r * 0.96, -r * 0.84);
      ctx.lineTo(-r * 1.08, -r * 1.66);
      ctx.lineTo(-r * 0.44, -r * 1.24);
      ctx.lineTo(0, -r * 1.88);
      ctx.lineTo(r * 0.44, -r * 1.24);
      ctx.lineTo(r * 1.08, -r * 1.66);
      ctx.lineTo(r * 0.96, -r * 0.84);
      ctx.closePath();
      ctx.fillStyle = isFlash ? '#FEF3C7' : GOLD;
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = OUTLINE_W * 1.05;
      ctx.stroke();

      // Crown jewels & pearl tips
      drawRivet(ctx, -r * 1.08, -r * 1.66, r * 0.12, GOLD_LIGHT);
      drawRivet(ctx, 0, -r * 1.88, r * 0.15, GOLD_LIGHT);
      drawRivet(ctx, r * 1.08, -r * 1.66, r * 0.12, GOLD_LIGHT);
      drawRivet(ctx, 0, -r * 1.04, r * 0.14, '#DC2626');
      drawRivet(ctx, -r * 0.56, -r * 1.04, r * 0.11, '#0EA5E9');
      drawRivet(ctx, r * 0.56, -r * 1.04, r * 0.11, '#0EA5E9');
      break;
    }
  }

  drawVisorEyes(ctx, knight, r, true, simTime);
  ctx.restore();
}

function drawDizzyRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  simTime: number,
): void {
  const rx = 0.34 * scale;
  const ry = 0.1 * scale;
  const wobble = Math.sin(simTime * 5.2) * 0.14;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(wobble);

  // Wobbling halo ring
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
  ctx.lineWidth = OUTLINE_W * 0.9;
  ctx.stroke();

  // 3 orbiting golden stars
  for (let i = 0; i < 3; i++) {
    const a = simTime * 4.8 + (i * Math.PI * 2) / 3;
    const sx = Math.cos(a) * rx;
    const sy = Math.sin(a) * ry;
    const size = (0.072 + Math.sin(a) * 0.015) * scale;
    drawStarPath(ctx, sx, sy, size, size * 0.44, 5, simTime * 2.5 + i);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.6;
    ctx.stroke();
  }

  ctx.restore();
}

function drawEmoticon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  emoticon: NonNullable<KnightRagdoll['emoticon']>,
  scale: number,
  simTime: number,
): void {
  const pop = 1 + Math.sin(simTime * 14) * 0.06;
  const r = 0.2 * scale * pop;

  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Crisp comic speech-pop badge
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFBEB';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W * 0.85;
  ctx.stroke();

  // Small tail tick
  ctx.beginPath();
  ctx.moveTo(-r * 0.28, r * 0.86);
  ctx.lineTo(-r * 0.52, r * 1.32);
  ctx.lineTo(r * 0.14, r * 0.94);
  ctx.closePath();
  ctx.fillStyle = '#FFFBEB';
  ctx.fill();
  ctx.stroke();

  if (emoticon === '!') {
    // Bright amber/red exclamation mark
    roundedRectPath(ctx, -r * 0.19, -r * 0.6, r * 0.38, r * 0.72, r * 0.14);
    ctx.fillStyle = '#DC2626';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.48;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, r * 0.44, r * 0.2, 0, Math.PI * 2);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.stroke();
  } else if (emoticon === '?') {
    ctx.font = `900 ${r * 1.48}px "Georgia", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = OUTLINE_W * 0.9;
    ctx.strokeStyle = INK;
    ctx.strokeText('?', 0, r * 0.08);
    ctx.fillStyle = GOLD;
    ctx.fillText('?', 0, r * 0.08);
  } else if (emoticon === 'sweat') {
    // Crisp blue comic teardrop
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.62);
    ctx.quadraticCurveTo(r * 0.56, r * 0.05, r * 0.36, r * 0.44);
    ctx.quadraticCurveTo(0, r * 0.72, -r * 0.36, r * 0.44);
    ctx.quadraticCurveTo(-r * 0.56, r * 0.05, 0, -r * 0.62);
    ctx.closePath();
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.55;
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(-r * 0.12, r * 0.04, r * 0.09, r * 0.16, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();
  } else if (emoticon === 'star') {
    drawStarPath(ctx, 0, 0, r * 0.68, r * 0.24, 4, simTime * 4);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.55;
    ctx.stroke();
  }

  ctx.restore();
}

function drawEnemyHealthBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  knight: KnightRagdoll,
): void {
  const isKing = knight.archetype === 'giant_king';
  const hpRatio = Math.max(0, Math.min(1, knight.hp / knight.maxHp));
  const poiseRatio = Math.max(0, Math.min(1, knight.poise / knight.maxPoise));

  const w = isKing ? 1.38 : 0.72;
  const h = isKing ? 0.125 : 0.072;
  const poiseH = isKing ? 0.045 : 0.028;

  ctx.save();
  ctx.translate(x, y);

  // Outer gilded frame for the Giant King boss
  if (isKing) {
    roundedRectPath(ctx, -w * 0.5 - 0.045, -0.04, w + 0.09, h + poiseH + 0.09, 0.04);
    ctx.fillStyle = GOLD_DARK;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.8;
    ctx.stroke();
  }

  // Dark backing
  roundedRectPath(ctx, -w * 0.5, 0, w, h, h * 0.45);
  ctx.fillStyle = '#1E1B24';
  ctx.fill();

  // Crimson HP fill
  if (hpRatio > 0) {
    roundedRectPath(ctx, -w * 0.5 + 0.008, 0.008, Math.max(0.02, (w - 0.016) * hpRatio), h - 0.016, h * 0.35);
    ctx.fillStyle = '#DC2626';
    ctx.fill();
    // Bright top sheen
    ctx.fillStyle = 'rgba(252, 165, 165, 0.55)';
    ctx.fillRect(-w * 0.5 + 0.012, 0.014, Math.max(0.01, (w - 0.024) * hpRatio), (h - 0.024) * 0.36);
  }

  roundedRectPath(ctx, -w * 0.5, 0, w, h, h * 0.45);
  ctx.strokeStyle = isKing ? GOLD : INK;
  ctx.lineWidth = OUTLINE_W * (isKing ? 0.72 : 0.65);
  ctx.stroke();

  // Tiny gold poise tick bar directly underneath
  const py = h + 0.018;
  roundedRectPath(ctx, -w * 0.42, py, w * 0.84, poiseH, poiseH * 0.5);
  ctx.fillStyle = '#1E1B24';
  ctx.fill();
  if (poiseRatio > 0) {
    roundedRectPath(ctx, -w * 0.42, py, Math.max(0.015, w * 0.84 * poiseRatio), poiseH, poiseH * 0.5);
    ctx.fillStyle = GOLD;
    ctx.fill();
  }
  roundedRectPath(ctx, -w * 0.42, py, w * 0.84, poiseH, poiseH * 0.5);
  ctx.strokeStyle = INK;
  ctx.lineWidth = OUTLINE_W * 0.45;
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws an articulated active-ragdoll knight back-to-front in world space (meters, Y-down).
 */
export function drawKnight(ctx: CanvasRenderingContext2D, knight: KnightRagdoll, simTime: number): void {
  const isFlash = knight.hitFlashTimer > 0;
  const isKing = knight.archetype === 'giant_king';

  // Slightly darkened steel palette for back limbs to give crisp figure-ground separation
  const backArmor = shadeHex(knight.armorColor, 0.72);
  const backHighlight = shadeHex(STEEL_LIGHT, 0.78);
  const backShadow = STEEL_DARK;

  // 1. Flowing Verlet cape (with gold trim ribbon for the Giant King!)
  drawVerletChain(ctx, knight.capeChain);
  if (isKing && knight.capeChain.nodes.length >= 2) {
    const nodes = knight.capeChain.nodes;
    const tail = nodes[nodes.length - 1];
    const prev = nodes[nodes.length - 2];
    const ang = Math.atan2(tail.y - prev.y, tail.x - prev.x);
    ctx.save();
    ctx.translate(tail.x, tail.y);
    ctx.rotate(ang + Math.PI * 0.5);
    roundedRectPath(ctx, -knight.capeChain.widthEnd * 0.48, -0.025, knight.capeChain.widthEnd * 0.96, 0.055, 0.02);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = OUTLINE_W * 0.8;
    ctx.stroke();
    ctx.restore();
  }

  // 2. Back arm & back leg (darker steel shade)
  drawLegLimbs(
    ctx,
    knight.limbs.upperLegL,
    knight.limbs.lowerLegL,
    knight.facing,
    backArmor,
    backHighlight,
    backShadow,
    isFlash,
    isKing,
  );
  drawArmLimbs(
    ctx,
    knight.limbs.upperArmL,
    knight.limbs.lowerArmL,
    backArmor,
    backHighlight,
    backArmor,
    isFlash,
    false,
  );

  // 3. Pelvis skirt/tassets & torso breastplate
  drawPelvisAndTorso(ctx, knight);

  // 4. Front leg & front arm (bright burnished steel)
  drawLegLimbs(
    ctx,
    knight.limbs.upperLegR,
    knight.limbs.lowerLegR,
    knight.facing,
    knight.armorColor,
    STEEL_SPECULAR,
    STEEL_SHADOW,
    isFlash,
    isKing,
  );
  drawArmLimbs(
    ctx,
    knight.limbs.upperArmR,
    knight.limbs.lowerArmR,
    knight.armorColor,
    STEEL_SPECULAR,
    isKing ? GOLD : knight.primaryColor,
    isFlash,
    true,
  );

  // 5. Helmet Verlet plume (drawn right behind the helmet so it attaches cleanly)
  const hasPlume =
    knight.hasHelmet &&
    (knight.archetype === 'player' ||
      knight.archetype === 'footman' ||
      knight.archetype === 'halberdier');
  if (hasPlume) {
    drawVerletChain(ctx, knight.plumeChain);
  }

  // Head & expressive visor slit
  drawHead(ctx, knight, simTime);

  // 6. Diegetic Indicators above Head
  const headPos = knight.getHeadPos();
  const s = knight.scale;
  const baseIndicatorY = headPos.y - (isKing ? 0.62 : 0.44) * s;

  // Stagger / Dizzy Ring
  if (knight.state === 'STAGGERED' || knight.state === 'RECOVERING') {
    drawDizzyRing(ctx, headPos.x, baseIndicatorY + 0.04 * s, s, simTime);
  }

  // Comic Emoticon speech-pop badge
  if (knight.emoticon) {
    const emoY =
      knight.state === 'STAGGERED' || knight.state === 'RECOVERING'
        ? baseIndicatorY - 0.28 * s
        : baseIndicatorY - 0.14 * s;
    drawEmoticon(ctx, headPos.x + knight.facing * 0.28 * s, emoY, knight.emoticon, s, simTime);
  }

  // Subtle Enemy Poise/HP Micro-Bar (ONLY shown for injured living enemies)
  if (!knight.isPlayer && knight.hp < knight.maxHp && knight.isAlive()) {
    const barY = baseIndicatorY - (isKing ? 0.42 : 0.22) * s;
    drawEnemyHealthBar(ctx, headPos.x, barY, knight);
  }
}
