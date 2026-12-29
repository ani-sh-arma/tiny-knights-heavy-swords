import type {
  PlatformDef,
  StageDef,
  StageGuardSpawn,
  StageWeaponSpawn,
  SurfaceMaterial,
  WeaponKind,
} from '../types';

/**
 * Helper to define a platform from human-readable surface edges instead of box center.
 * World convention: +X right, +Y DOWN. Top surface sits at `topY`; box center is `topY + h / 2`.
 */
function plat(
  left: number,
  right: number,
  topY: number,
  h: number,
  material: SurfaceMaterial,
  ledges?: Array<'left' | 'right'>,
  angle?: number,
): PlatformDef {
  const def: PlatformDef = {
    x: (left + right) / 2,
    y: topY + h / 2,
    w: right - left,
    h,
    material,
  };
  if (ledges && ledges.length > 0) {
    def.ledges = ledges;
  }
  if (angle !== undefined) {
    def.angle = angle;
  }
  return def;
}

const KNIGHT_SPAWN_CLEARANCE = 1.05;
const BRUTE_SPAWN_CLEARANCE = 1.15;
const BOSS_SPAWN_CLEARANCE = 1.45;

export const STAGES: StageDef[] = [
  // =========================================================================
  // STAGE 0 — THE BANQUET HALL (Tutorial Heist)
  // =========================================================================
  {
    id: 'banquet',
    index: 0,
    name: 'The Banquet Hall',
    subtitle: 'Cut the chandeliers. Steal the Royal Roast.',
    theme: 'banquet',
    parTimeSeconds: 75,
    bounds: { minX: -9, maxX: 37, minY: -12, maxY: 16, killY: 14 },
    windBase: 0.2,
    windGust: 0.6,
    playerSpawn: { x: -0.5, y: -KNIGHT_SPAWN_CLEARANCE },
    playerWeapon: 'dagger',
    loot: {
      label: 'The Royal Roast & Crown',
      kind: 'roast_crown',
      x: 28.6,
      y: -1.57, // dais topY (-1.1) - height/2 (0.39) - drop margin (0.08)
      width: 1.15,
      height: 0.78,
      mass: 6.5,
    },
    extraction: {
      x: -3.5,
      y: -1.6,
      width: 3.0,
      height: 3.2,
      kind: 'balloon',
      label: 'ESCAPE BALLOON',
    },
    platforms: [
      // Main stone hall floor: x = -6..34, top surface y = 0
      plat(-6, 34, 0, 1.4, 'stone', ['left', 'right']),
      // Step leading up to the royal banquet dais (top y = -0.55)
      plat(23.2, 25.5, -0.55, 0.55, 'stone'),
      // Elevated royal dais on the right (top y = -1.1)
      plat(25.5, 33.2, -1.1, 1.1, 'stone', ['left']),
    ],
    oilZones: [],
    props: [
      // Long banquet tables
      { kind: 'table', x: 9.0, y: -0.45, w: 3.8, h: 0.85 },
      { kind: 'table', x: 18.0, y: -0.45, w: 3.8, h: 0.85 },
      // Two swinging chandeliers positioned directly above guard patrol lanes
      { kind: 'chandelier', x: 11.2, y: -7.0, ropeLength: 3.0, w: 2.3, h: 0.55 },
      { kind: 'chandelier', x: 20.2, y: -7.0, ropeLength: 3.1, w: 2.3, h: 0.55 },
      // Wine barrels
      { kind: 'barrel', x: 3.5, y: -0.48, radius: 0.42 },
      { kind: 'barrel', x: 13.0, y: -0.48, radius: 0.42 },
      { kind: 'barrel', x: 13.9, y: -0.48, radius: 0.42 },
      { kind: 'barrel', x: 31.6, y: -1.58, radius: 0.42 },
      // Breakable wooden crates
      { kind: 'crate', x: 4.5, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'crate', x: 12.1, y: -0.48, w: 0.85, h: 0.85 },
      { kind: 'crate', x: 24.4, y: -1.03, w: 0.85, h: 0.85 },
    ],
    weapons: [
      // Spare shortsword near the entrance
      { x: 2.2, y: -0.65, kind: 'shortsword' },
      // Heavy greatsword resting between the banquet tables
      { x: 14.3, y: -0.8, kind: 'greatsword' },
      // Mace near the dais edge
      { x: 26.8, y: -1.75, kind: 'mace' },
    ],
    guards: [
      {
        x: 11.0,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 7.0,
        patrolMaxX: 14.0,
        facing: -1,
      },
      {
        x: 20.0,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 16.5,
        patrolMaxX: 22.8,
        facing: -1,
      },
      {
        x: 27.2,
        y: -1.1 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 25.8,
        patrolMaxX: 32.0,
        facing: -1,
      },
    ],
    torches: [
      { x: -1.0, y: -3.2, radius: 4.5 },
      { x: 5.0, y: -3.2, radius: 4.5 },
      { x: 11.2, y: -3.2, radius: 4.8 },
      { x: 17.2, y: -3.2, radius: 4.5 },
      { x: 23.0, y: -3.2, radius: 4.5 },
      { x: 29.0, y: -3.8, radius: 5.0 },
    ],
    banners: [
      { x: 2.0, y: -6.2, color: '#DC2626', length: 2.6 },
      { x: 8.4, y: -6.2, color: '#B91C1C', length: 2.8 },
      { x: 14.8, y: -6.2, color: '#DC2626', length: 2.6 },
      { x: 21.8, y: -6.2, color: '#B91C1C', length: 2.8 },
      { x: 28.6, y: -6.4, color: '#991B1B', length: 3.0 },
    ],
    hintText:
      'A/D Move • W/Space Jump • Mouse Aim & LMB Swing • E/RMB Grab & Throw • Cut the chandelier ropes!',
  },

  // =========================================================================
  // STAGE 1 — GORGE OF THE WOBBLY BRIDGE
  // =========================================================================
  {
    id: 'gorge',
    index: 1,
    name: 'Gorge of the Wobbly Bridge',
    subtitle: 'Gusting winds, swaying planks, and a ridiculously heavy anvil.',
    theme: 'gorge',
    parTimeSeconds: 90,
    bounds: { minX: -11, maxX: 41, minY: -12, maxY: 16, killY: 14 },
    windBase: 2.2,
    windGust: 4.5,
    playerSpawn: { x: 0.0, y: -KNIGHT_SPAWN_CLEARANCE },
    playerWeapon: 'shortsword',
    loot: {
      label: 'The Solid Gold Anvil',
      kind: 'gold_anvil',
      x: 32.0,
      y: -1.41, // pedestal topY (-0.9) - height/2 (0.425) - drop margin (0.08)
      width: 1.05,
      height: 0.85,
      mass: 15.5,
    },
    extraction: {
      x: -4.0,
      y: -1.4,
      width: 3.0,
      height: 2.8,
      kind: 'cart',
      label: 'EXTRACTION CART',
    },
    platforms: [
      // Left cliff: x = -8..5, top y = 0
      plat(-8, 5, 0, 4.0, 'stone', ['right']),
      // Right cliff: x = 23..38, top y = 0
      plat(23, 38, 0, 4.0, 'stone', ['left', 'right']),
      // Stepping platform up to the sniper perch (1.5m jump from ground)
      plat(24.0, 26.2, -1.5, 0.45, 'wood', ['left', 'right']),
      // Elevated Crossbowman sniper perch (1.6m jump from step)
      plat(26.2, 31.2, -3.1, 0.5, 'wood', ['left', 'right']),
      // Right cliff anvil pedestal (0.9m step — navigable even while carrying 15.5kg anvil)
      plat(30.5, 35.0, -0.9, 0.9, 'stone', ['left']),
    ],
    oilZones: [],
    props: [
      // Giant 12-plank swaying suspension bridge spanning x = 5..23
      { kind: 'bridge', x: 5, y: 0, endX: 23, endY: 0, planks: 12, h: 0.35 },
      // Barrels & cover crates
      { kind: 'barrel', x: 2.6, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 3.6, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'crate', x: 28.0, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 29.1, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 27.0, y: -3.58, w: 0.86, h: 0.86 },
      { kind: 'barrel', x: 35.8, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 36.8, y: -0.48, w: 0.88, h: 0.88 },
    ],
    weapons: [
      { x: -1.4, y: -0.6, kind: 'buckler' },
      { x: 1.8, y: -0.8, kind: 'greatsword' },
      { x: 29.0, y: -0.8, kind: 'halberd' },
      { x: 35.0, y: -0.7, kind: 'mace' },
    ],
    guards: [
      {
        x: 19.5,
        y: -1.25,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 11.0,
        patrolMaxX: 22.0,
        facing: -1,
      },
      {
        x: 24.2,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'halberdier',
        weapon: 'halberd',
        patrolMinX: 23.2,
        patrolMaxX: 28.0,
        facing: -1,
      },
      {
        x: 28.8,
        y: -3.1 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'crossbowman',
        weapon: 'crossbow',
        patrolMinX: 27.6,
        patrolMaxX: 30.6,
        facing: -1,
      },
      {
        x: 33.8,
        y: -0.9 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'halberdier',
        weapon: 'halberd',
        patrolMinX: 31.0,
        patrolMaxX: 34.6,
        facing: -1,
      },
    ],
    torches: [
      { x: -1.5, y: -2.6, radius: 4.5 },
      { x: 4.5, y: -2.8, radius: 4.8 },
      { x: 23.5, y: -2.8, radius: 4.8 },
      { x: 31.2, y: -3.2, radius: 4.5 },
      { x: 35.6, y: -2.6, radius: 4.5 },
    ],
    banners: [
      { x: 4.8, y: -5.2, color: '#DC2626', length: 3.0 },
      { x: 23.2, y: -5.2, color: '#DC2626', length: 3.0 },
      { x: 32.0, y: -5.0, color: '#D97706', length: 2.5 },
    ],
    hintText:
      'Use a buckler or swing to parry crossbow bolts! Toss guards into the gorge with Shift/Q Kick.',
  },

  // =========================================================================
  // STAGE 2 — THE CLOCKWORK BELFRY
  // =========================================================================
  {
    id: 'belfry',
    index: 2,
    name: 'The Clockwork Belfry',
    subtitle: 'Ascend rotating gears and dodge sweeping iron bells.',
    theme: 'belfry',
    parTimeSeconds: 105,
    bounds: { minX: -8, maxX: 34, minY: -17, maxY: 16, killY: 14 },
    windBase: 0.8,
    windGust: 1.8,
    playerSpawn: { x: 0.2, y: -KNIGHT_SPAWN_CLEARANCE },
    playerWeapon: 'shortsword',
    loot: {
      label: 'The Grand Chronometer',
      kind: 'chronometer',
      x: 19.5,
      y: -10.23, // Tier 3 topY (-9.6) - height/2 (0.55) - drop margin (0.08)
      width: 1.1,
      height: 1.1,
      mass: 10.0,
    },
    extraction: {
      x: -3.2,
      y: -1.6,
      width: 3.0,
      height: 3.2,
      kind: 'balloon',
      label: 'ESCAPE BALLOON',
    },
    platforms: [
      // Base floor (top y = 0)
      plat(-6, 28, 0, 1.4, 'stone', ['left', 'right']),
      // Stepping decks: Base -> Tier 1
      plat(-1.0, 2.0, -1.6, 0.45, 'wood', ['left', 'right']),
      plat(26.0, 29.5, -1.6, 0.45, 'wood', ['left', 'right']),
      // Tier 1 (top y = -3.2)
      plat(2.0, 11.0, -3.2, 0.6, 'wood', ['left', 'right']),
      plat(17.0, 26.0, -3.2, 0.6, 'wood', ['left', 'right']),
      // Stepping deck: Tier 1 -> Tier 2 (right side)
      plat(25.5, 29.0, -4.8, 0.45, 'wood', ['left', 'right']),
      // Tier 2 (top y = -6.4)
      plat(0.0, 11.0, -6.4, 0.6, 'metal', ['left', 'right']),
      plat(18.0, 28.0, -6.4, 0.6, 'metal', ['left', 'right']),
      // Stepping decks: Tier 2 -> Tier 3
      plat(2.0, 5.2, -8.0, 0.45, 'wood', ['left', 'right']),
      plat(23.8, 27.0, -8.0, 0.45, 'wood', ['left', 'right']),
      // Tier 3 top belfry crown (top y = -9.6)
      plat(5.0, 24.0, -9.6, 0.7, 'stone', ['left', 'right']),
    ],
    oilZones: [],
    props: [
      // 3 giant rotating clockwork gears bridging tiers
      { kind: 'gear', x: 14.0, y: -1.5, radius: 2.2, angularSpeed: 0.65, teeth: 10 },
      { kind: 'gear', x: -1.5, y: -4.2, radius: 2.0, angularSpeed: -0.7, teeth: 9 },
      { kind: 'gear', x: 14.5, y: -5.4, radius: 2.3, angularSpeed: 0.55, teeth: 12 },
      // 2 sweeping heavy pendulum bells
      {
        kind: 'pendulumBell',
        x: 7.5,
        y: -9.0,
        ropeLength: 1.4,
        radius: 0.75,
        pendulumAmp: 0.85,
        pendulumPhase: 0,
      },
      {
        kind: 'pendulumBell',
        x: 14.5,
        y: -14.8,
        ropeLength: 3.1,
        radius: 1.1,
        pendulumAmp: 0.62,
        pendulumPhase: 1.7,
      },
      // Crates & barrels across tiers
      { kind: 'barrel', x: 5.5, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 6.5, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 22.5, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 4.0, y: -3.68, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 23.0, y: -3.68, radius: 0.42 },
      { kind: 'crate', x: 2.5, y: -6.88, w: 0.88, h: 0.88 },
      { kind: 'crate', x: 7.5, y: -10.08, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 22.2, y: -10.08, radius: 0.42 },
    ],
    weapons: [
      { x: 3.2, y: -0.68, kind: 'mace' },
      { x: 20.5, y: -3.95, kind: 'halberd' },
      { x: 4.5, y: -7.15, kind: 'greatsword' },
      { x: 10.5, y: -10.28, kind: 'mace' },
    ],
    guards: [
      {
        x: 19.5,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 16.5,
        patrolMaxX: 24.5,
        facing: -1,
      },
      {
        x: 7.8,
        y: -3.2 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 3.2,
        patrolMaxX: 10.2,
        facing: -1,
      },
      {
        x: 22.5,
        y: -6.4 - BRUTE_SPAWN_CLEARANCE,
        archetype: 'brute',
        weapon: 'greatsword',
        patrolMinX: 18.8,
        patrolMaxX: 26.8,
        facing: -1,
      },
      {
        x: 8.8,
        y: -9.6 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 5.8,
        patrolMaxX: 12.0,
        facing: 1,
      },
      {
        x: 16.2,
        y: -9.6 - BRUTE_SPAWN_CLEARANCE,
        archetype: 'brute',
        weapon: 'greatsword',
        patrolMinX: 11.2,
        patrolMaxX: 21.5,
        facing: -1,
      },
    ],
    torches: [
      { x: 2.0, y: -2.6, radius: 4.6 },
      { x: 24.0, y: -2.6, radius: 4.6 },
      { x: 6.0, y: -5.8, radius: 4.6 },
      { x: 22.0, y: -5.8, radius: 4.6 },
      { x: 4.5, y: -9.0, radius: 4.6 },
      { x: 24.0, y: -9.0, radius: 4.6 },
      { x: 10.0, y: -12.2, radius: 5.0 },
      { x: 19.5, y: -12.2, radius: 5.0 },
    ],
    banners: [
      { x: 6.5, y: -13.2, color: '#D97706', length: 2.6 },
      { x: 22.5, y: -13.2, color: '#DC2626', length: 2.6 },
      { x: 14.5, y: -8.8, color: '#991B1B', length: 2.2 },
    ],
    hintText:
      'Ride the spinning clockwork gears up to the top! Shove Brutes into the swinging bells.',
  },

  // =========================================================================
  // STAGE 3 — THE ROYAL EXPRESS
  // =========================================================================
  {
    id: 'express',
    index: 3,
    name: 'The Royal Express',
    subtitle: 'Full-steam rooftop heist. Duck low tunnel signs!',
    theme: 'train',
    parTimeSeconds: 95,
    bounds: { minX: -5, maxX: 44, minY: -12, maxY: 14, killY: 11 },
    windBase: -5.5,
    windGust: 2.5,
    trainSpeed: 22,
    playerSpawn: { x: 4.5, y: -KNIGHT_SPAWN_CLEARANCE },
    playerWeapon: 'shortsword',
    loot: {
      label: "The Duke's Iron Safe",
      kind: 'duke_safe',
      x: 36.0,
      y: -0.66, // car deck topY (0) - height/2 (0.575) - drop margin (0.085)
      width: 1.15,
      height: 1.15,
      mass: 13.5,
    },
    extraction: {
      x: 2.0,
      y: -2.0,
      width: 3.2,
      height: 3.6,
      kind: 'heli_balloon',
      label: 'HELI-BALLOON',
    },
    platforms: [
      // 4 coupled rocking train car decks separated by 1.2m gaps
      plat(0.0, 9.0, 0, 1.8, 'train', ['left', 'right']),
      plat(10.2, 19.2, 0, 1.8, 'train', ['left', 'right']),
      plat(20.4, 29.4, 0, 1.8, 'train', ['left', 'right']),
      plat(30.6, 39.6, 0, 1.8, 'train', ['left', 'right']),
      // Elevated roof deck on Car 2 (2.05m clearance underneath for knights)
      plat(11.8, 17.6, -2.4, 0.35, 'train', ['left', 'right']),
    ],
    oilZones: [],
    props: [
      // Car 1 cover
      { kind: 'crate', x: 6.8, y: -0.48, w: 0.88, h: 0.88 },
      // Car 2 cover
      { kind: 'crate', x: 11.4, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 14.6, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 18.0, y: -0.48, w: 0.88, h: 0.88 },
      // Car 3 cover
      { kind: 'crate', x: 22.8, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 24.0, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 27.6, y: -0.48, w: 0.88, h: 0.88 },
      // Car 4 cover
      { kind: 'barrel', x: 32.2, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 38.0, y: -0.48, w: 0.88, h: 0.88 },
    ],
    weapons: [
      { x: 6.0, y: -0.55, kind: 'dagger' },
      { x: 14.7, y: -3.15, kind: 'halberd' },
      { x: 25.8, y: -0.8, kind: 'greatsword' },
      { x: 33.4, y: -0.7, kind: 'mace' },
    ],
    guards: [
      {
        x: 13.2,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 10.8,
        patrolMaxX: 18.2,
        facing: -1,
      },
      {
        x: 16.0,
        y: -2.4 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'crossbowman',
        weapon: 'crossbow',
        patrolMinX: 12.6,
        patrolMaxX: 17.2,
        facing: -1,
      },
      {
        x: 23.8,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'crossbowman',
        weapon: 'crossbow',
        patrolMinX: 21.2,
        patrolMaxX: 27.0,
        facing: -1,
      },
      {
        x: 26.8,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 21.2,
        patrolMaxX: 28.6,
        facing: -1,
      },
      {
        x: 34.0,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'halberdier',
        weapon: 'halberd',
        patrolMinX: 31.4,
        patrolMaxX: 37.8,
        facing: -1,
      },
    ],
    torches: [
      { x: 0.6, y: -1.8, radius: 4.0 },
      { x: 8.4, y: -1.8, radius: 4.0 },
      { x: 10.8, y: -1.8, radius: 4.0 },
      { x: 18.6, y: -1.8, radius: 4.0 },
      { x: 21.0, y: -1.8, radius: 4.0 },
      { x: 28.8, y: -1.8, radius: 4.0 },
      { x: 31.2, y: -1.8, radius: 4.0 },
      { x: 39.0, y: -1.8, radius: 4.2 },
    ],
    banners: [
      { x: 0.5, y: -3.8, color: '#DC2626', length: 2.4 },
      { x: 39.0, y: -3.8, color: '#D97706', length: 2.4 },
    ],
    hintText:
      'Hold S to duck oncoming tunnel signs! Kick guards between train cars for easy ring-outs.',
  },

  // =========================================================================
  // STAGE 4 — THE THRONE ROOM VAULT (Boss Finale)
  // =========================================================================
  {
    id: 'vault',
    index: 4,
    name: 'The Throne Room Vault',
    subtitle: 'Drop the drawbridge, ride the seesaw, and topple the Giant King.',
    theme: 'vault',
    parTimeSeconds: 120,
    bounds: { minX: -9, maxX: 40, minY: -14, maxY: 16, killY: 14 },
    windBase: 0.0,
    windGust: 0.3,
    playerSpawn: { x: 1.5, y: -KNIGHT_SPAWN_CLEARANCE },
    playerWeapon: 'shortsword',
    loot: {
      label: 'The Imperial Treasury Chest',
      kind: 'imperial_chest',
      x: 32.2,
      y: -1.53, // dais topY (-1.0) - height/2 (0.45) - drop margin (0.08)
      width: 1.3,
      height: 0.9,
      mass: 12.5,
    },
    extraction: {
      x: -3.5,
      y: -1.6,
      width: 3.2,
      height: 3.2,
      kind: 'balloon',
      label: 'ESCAPE BALLOON',
    },
    platforms: [
      // Left extraction balcony / lever side (top y = 0)
      plat(-6, 8, 0, 1.8, 'stone', ['left', 'right']),
      // Central moat gap spans x = 8..14 (bridged by lever-triggered drawbridge)
      // Main marble throne hall floor (top y = 0)
      plat(14, 36, 0, 1.8, 'stone', ['left', 'right']),
      // Step up to throne dais (top y = -0.5)
      plat(24, 26, -0.5, 0.5, 'stone'),
      // Royal throne dais (top y = -1.0)
      plat(26, 35, -1.0, 1.0, 'stone', ['left']),
      // Step linking dais to upper gallery (1.2m jump)
      plat(25.5, 27.5, -2.2, 0.45, 'wood', ['left', 'right']),
      // Upper gallery tier (reachable via seesaw catapult OR dais step)
      plat(17.5, 24.5, -3.4, 0.55, 'wood', ['left', 'right']),
    ],
    oilZones: [
      // Slippery oil puddles on the marble floor and dais
      { x: 20.5, y: -0.04, width: 3.4, height: 0.08 },
      { x: 27.2, y: -1.04, width: 2.2, height: 0.08 },
    ],
    props: [
      // Lever-triggered drawbridge spanning the central moat (x = 8..14)
      {
        kind: 'drawbridge',
        x: 8.0,
        y: 0.0,
        endX: 14.0,
        endY: 0.0,
        w: 6.2,
        h: 0.38,
        leverX: 6.6,
        leverY: -0.5,
      },
      // Seesaw catapult to launch barrels, guards, or loot onto the upper tier
      { kind: 'seesaw', x: 16.2, y: -0.65, w: 3.2, h: 0.28 },
      // Massive chandelier directly above the Giant King's throne dais
      { kind: 'chandelier', x: 29.5, y: -7.8, ropeLength: 3.2, w: 3.4, h: 0.72 },
      // Props for improvisation & upper-tier bombardment
      { kind: 'barrel', x: 4.5, y: -0.48, radius: 0.42 },
      { kind: 'barrel', x: 15.2, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 19.0, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 19.2, y: -3.88, radius: 0.42 },
      { kind: 'crate', x: 21.8, y: -3.88, w: 0.88, h: 0.88 },
      { kind: 'crate', x: 23.0, y: -3.88, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 34.4, y: -1.48, radius: 0.42 },
    ],
    weapons: [
      { x: 0.2, y: -0.6, kind: 'buckler' },
      { x: 5.5, y: -0.8, kind: 'greatsword' },
      { x: 20.5, y: -4.15, kind: 'halberd' },
      { x: 22.8, y: -0.7, kind: 'mace' },
    ],
    guards: [
      {
        x: 18.8,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 15.0,
        patrolMaxX: 22.5,
        facing: -1,
      },
      {
        x: 21.2,
        y: -3.4 - KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: 18.2,
        patrolMaxX: 23.8,
        facing: -1,
      },
      {
        x: 23.0,
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'halberdier',
        weapon: 'halberd',
        patrolMinX: 19.8,
        patrolMaxX: 25.0,
        facing: -1,
      },
      {
        x: 29.5,
        y: -1.0 - BOSS_SPAWN_CLEARANCE,
        archetype: 'giant_king',
        weapon: 'tower_mace',
        patrolMinX: 26.4,
        patrolMaxX: 33.8,
        facing: -1,
      },
    ],
    torches: [
      { x: -1.0, y: -3.2, radius: 4.8 },
      { x: 6.2, y: -3.2, radius: 4.8 },
      { x: 16.0, y: -3.2, radius: 4.8 },
      { x: 20.5, y: -5.8, radius: 4.8 },
      { x: 25.0, y: -3.4, radius: 5.0 },
      { x: 29.5, y: -4.2, radius: 5.8 },
      { x: 34.0, y: -3.8, radius: 5.0 },
    ],
    banners: [
      { x: -1.5, y: -6.5, color: '#991B1B', length: 3.0 },
      { x: 6.2, y: -6.5, color: '#D97706', length: 2.8 },
      { x: 16.5, y: -6.8, color: '#DC2626', length: 3.0 },
      { x: 22.0, y: -6.8, color: '#D97706', length: 2.8 },
      { x: 27.5, y: -7.2, color: '#991B1B', length: 3.4 },
      { x: 33.2, y: -7.2, color: '#D97706', length: 3.4 },
    ],
    hintText:
      'Strike the moat lever to drop the drawbridge! Lure the Giant King onto the oil beneath the chandelier.',
  },

  // =========================================================================
  // STAGE 5 — ENDLESS TRAIN ROOF
  // =========================================================================
  {
    id: 'endless',
    index: 5,
    name: 'Endless Train Roof',
    subtitle: 'Survive escalating boarding waves. Ring-outs rule!',
    theme: 'train',
    isEndless: true,
    parTimeSeconds: 180,
    bounds: { minX: -7, maxX: 34, minY: -12, maxY: 14, killY: 11 },
    windBase: -6.0,
    windGust: 3.0,
    trainSpeed: 25,
    playerSpawn: { x: 13.0, y: -KNIGHT_SPAWN_CLEARANCE },
    playerWeapon: 'shortsword',
    loot: {
      label: 'The Royal Coffer',
      kind: 'duke_safe',
      x: 13.0,
      y: -0.62,
      width: 1.0,
      height: 0.9,
      mass: 12.0,
    },
    extraction: {
      // Positioned out of play so Endless mode runs until player falls
      x: -14,
      y: -2.0,
      width: 2.0,
      height: 2.0,
      kind: 'heli_balloon',
      label: 'NO ESCAPE',
    },
    platforms: [
      // 3 wide seamlessly connected train car roofs (x = -2..28) with open ring-out ledges on both ends
      plat(-2, 8, 0, 1.8, 'train', ['left']),
      plat(8, 18, 0, 1.8, 'train'),
      plat(18, 28, 0, 1.8, 'train', ['right']),
    ],
    oilZones: [],
    props: [
      { kind: 'crate', x: 3.5, y: -0.48, w: 0.88, h: 0.88 },
      { kind: 'barrel', x: 9.0, y: -0.48, radius: 0.42 },
      { kind: 'barrel', x: 17.0, y: -0.48, radius: 0.42 },
      { kind: 'crate', x: 22.5, y: -0.48, w: 0.88, h: 0.88 },
    ],
    weapons: [
      { x: 7.2, y: -0.8, kind: 'greatsword' },
      { x: 11.4, y: -0.6, kind: 'buckler' },
      { x: 19.2, y: -0.8, kind: 'halberd' },
    ],
    // Waves are spawned dynamically via generateEndlessWave()
    guards: [],
    torches: [
      { x: -1.0, y: -1.8, radius: 4.2 },
      { x: 8.0, y: -1.8, radius: 4.2 },
      { x: 18.0, y: -1.8, radius: 4.2 },
      { x: 27.0, y: -1.8, radius: 4.2 },
    ],
    banners: [
      { x: -1.5, y: -3.8, color: '#DC2626', length: 2.5 },
      { x: 27.5, y: -3.8, color: '#D97706', length: 2.5 },
    ],
    hintText: 'Toss boarding guards off either end for ring-outs! Duck oncoming tunnel signs with S.',
  },
];

export function getStageById(id: string): StageDef {
  return STAGES.find((stage) => stage.id === id) ?? STAGES[0];
}

const ENDLESS_WEAPON_POOL: WeaponKind[] = [
  'shortsword',
  'mace',
  'greatsword',
  'halberd',
  'buckler',
  'dagger',
];

const LEFT_SPAWN_X = [1.0, 3.2, 5.4];
const RIGHT_SPAWN_X = [25.0, 22.8, 20.6];

export function generateEndlessWave(waveNumber: number): {
  guards: StageGuardSpawn[];
  weapons: StageWeaponSpawn[];
  crates: Array<{ x: number; y: number }>;
} {
  const wave = Math.max(1, Math.floor(waveNumber));
  const guards: StageGuardSpawn[] = [];
  const isBossWave = wave % 5 === 0;

  if (wave === 1) {
    // Opening wave: 2 Footmen closing in from opposite ends
    guards.push(
      {
        x: LEFT_SPAWN_X[0],
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: -1.0,
        patrolMaxX: 26.5,
        facing: 1,
      },
      {
        x: RIGHT_SPAWN_X[0],
        y: -KNIGHT_SPAWN_CLEARANCE,
        archetype: 'footman',
        weapon: 'shortsword',
        offHandShield: true,
        patrolMinX: -1.0,
        patrolMaxX: 26.5,
        facing: -1,
      },
    );
  } else {
    let leftIdx = 0;
    let rightIdx = 0;
    const nextSlot = (preferRight: boolean): { x: number; facing: 1 | -1 } => {
      if (preferRight) {
        const x = RIGHT_SPAWN_X[rightIdx % RIGHT_SPAWN_X.length];
        rightIdx += 1;
        return { x, facing: -1 };
      }
      const x = LEFT_SPAWN_X[leftIdx % LEFT_SPAWN_X.length];
      leftIdx += 1;
      return { x, facing: 1 };
    };

    if (isBossWave) {
      const bossSlot = nextSlot(wave % 2 === 0);
      guards.push({
        x: bossSlot.x,
        y: -BOSS_SPAWN_CLEARANCE,
        archetype: 'giant_king',
        weapon: 'tower_mace',
        patrolMinX: -1.0,
        patrolMaxX: 26.5,
        facing: bossSlot.facing,
      });
    }

    // Total guard count scales steadily, capped to preserve frame budget & ragdoll readability
    const maxTotal = isBossWave ? 4 : 6;
    const targetTotal = Math.min(maxTotal, isBossWave ? 2 + Math.floor(wave / 5) : 2 + Math.floor(wave * 0.65));

    while (guards.length < targetTotal) {
      const slotIdx = guards.length;
      const pos = nextSlot(slotIdx % 2 === 1);

      let archetype: Exclude<StageGuardSpawn['archetype'], 'giant_king'> = 'footman';
      let weapon: WeaponKind = 'shortsword';
      let offHandShield = true;
      let spawnY = -KNIGHT_SPAWN_CLEARANCE;

      const roll = (wave * 7 + slotIdx * 5) % 10;

      if (wave >= 4 && roll >= 8) {
        archetype = 'brute';
        weapon = 'greatsword';
        offHandShield = false;
        spawnY = -BRUTE_SPAWN_CLEARANCE;
      } else if (wave >= 3 && roll >= 5) {
        archetype = 'halberdier';
        weapon = 'halberd';
        offHandShield = false;
      } else if (wave >= 2 && roll >= 3) {
        archetype = 'crossbowman';
        weapon = 'crossbow';
        offHandShield = false;
      }

      guards.push({
        x: pos.x,
        y: spawnY,
        archetype,
        weapon,
        offHandShield,
        patrolMinX: -1.0,
        patrolMaxX: 26.5,
        facing: pos.facing,
      });
    }
  }

  const weaponCount = wave >= 4 ? 2 : 1;
  const weapons: StageWeaponSpawn[] = [];
  for (let i = 0; i < weaponCount; i += 1) {
    const kind = ENDLESS_WEAPON_POOL[(wave + i * 2) % ENDLESS_WEAPON_POOL.length];
    const x = i === 0 ? 8.5 + ((wave * 3) % 9) : 4.0 + ((wave * 5) % 20);
    weapons.push({ x, y: -0.8, kind });
  }

  const crates: Array<{ x: number; y: number }> = [
    { x: 5.5 + ((wave * 4) % 17), y: -0.48 },
  ];
  if (wave % 2 === 0) {
    crates.push({ x: 3.0 + ((wave * 7) % 21), y: -0.48 });
  }

  return { guards, weapons, crates };
}
