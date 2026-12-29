import type RAPIER from '@dimforge/rapier2d-compat';

/**
 * Coordinate convention:
 * - World units are METERS.
 * - +X is right, +Y is DOWN (matches Canvas 2D directly: positive angles are clockwise).
 * - Fixed physics step is 120 Hz (dt = 1/120s), 2 substeps per 60 FPS frame.
 */
export const FIXED_DT = 1 / 120;
export const GRAVITY_Y = 24.0;
export const PIXELS_PER_METER = 62;

// Collision Group Bits (16-bit membership + 16-bit filter)
export const CG_WORLD = 0x0001;
export const CG_PROP = 0x0002;
export const CG_WEAPON = 0x0004;
export const CG_PROJECTILE = 0x0008;
export const CG_ALL = 0xffff;

export const MAX_KNIGHT_SLOTS = 12;

export function knightSlotBit(slot: number): number {
  const clamped = ((slot % MAX_KNIGHT_SLOTS) + MAX_KNIGHT_SLOTS) % MAX_KNIGHT_SLOTS;
  return 1 << (4 + clamped);
}

export function makeCollisionGroups(membership: number, filter: number): number {
  return (((membership & 0xffff) << 16) | (filter & 0xffff)) >>> 0;
}

export interface Vec2 {
  x: number;
  y: number;
}

export type LimbName =
  | 'head'
  | 'torso'
  | 'pelvis'
  | 'upperArmL'
  | 'lowerArmL'
  | 'upperArmR'
  | 'lowerArmR'
  | 'upperLegL'
  | 'lowerLegL'
  | 'upperLegR'
  | 'lowerLegR';

export type KnightPhysicalState =
  | 'STANDING'
  | 'WALKING'
  | 'AIRBORNE'
  | 'CROUCHING'
  | 'STAGGERED'
  | 'RECOVERING'
  | 'LEDGE_CLING'
  | 'KO';

export type GuardArchetype =
  | 'player'
  | 'footman'
  | 'brute'
  | 'crossbowman'
  | 'halberdier'
  | 'giant_king';

export type GuardAIBehavior =
  | 'PATROL'
  | 'APPROACH'
  | 'ATTACK'
  | 'WINDUP'
  | 'BRACE'
  | 'RELOAD'
  | 'DISARMED_PANIC'
  | 'RECOVER'
  | 'LEDGE_CLING'
  | 'FLEE';

export type EmoticonKind = '!' | '?' | 'sweat' | 'star' | null;

export type WeaponKind =
  | 'dagger'
  | 'shortsword'
  | 'greatsword'
  | 'halberd'
  | 'mace'
  | 'tower_mace'
  | 'crossbow'
  | 'buckler';

export type SurfaceMaterial = 'stone' | 'wood' | 'metal' | 'gear' | 'train' | 'tunnel';

export type ColliderMeta =
  | { kind: 'world'; material: SurfaceMaterial; lethal?: boolean; isTunnelBeam?: boolean }
  | { kind: 'knightLimb'; knightId: string; part: LimbName }
  | { kind: 'weapon'; weaponId: string }
  | { kind: 'prop'; propId: string; propKind: PropKind }
  | { kind: 'ropeLink'; propId: string; linkIndex: number }
  | { kind: 'loot'; lootId: string }
  | { kind: 'projectile'; projectileId: string }
  | { kind: 'oil'; zoneId: string };

export interface KnightInput {
  moveX: number; // -1..1
  jump: boolean;
  jumpPressed: boolean;
  crouch: boolean;
  aimWorldX: number;
  aimWorldY: number;
  primaryHold: boolean;
  grabPressed: boolean;
  grabHeld: boolean;
  kickPressed: boolean;
}

export function createEmptyInput(): KnightInput {
  return {
    moveX: 0,
    jump: false,
    jumpPressed: false,
    crouch: false,
    aimWorldX: 0,
    aimWorldY: 0,
    primaryHold: false,
    grabPressed: false,
    grabHeld: false,
    kickPressed: false,
  };
}

export interface VerletNode {
  x: number;
  y: number;
  oldX: number;
  oldY: number;
}

export interface VerletChain {
  nodes: VerletNode[];
  segmentLength: number;
  color: string;
  outlineColor: string;
  widthStart: number;
  widthEnd: number;
}

export interface WeaponSpec {
  kind: WeaponKind;
  label: string;
  length: number; // meters
  thickness: number; // meters
  mass: number; // kg
  gripOffset: number; // distance from center to grip handle (negative = near hilt)
  tipOffset: number; // distance from center to striking tip
  maxAimForce: number; // N
  maxAimTorque: number; // Nm
  damageScale: number;
  staggerScale: number;
  isShield?: boolean;
  isRanged?: boolean;
  bladeColor: string;
  hiltColor: string;
}

export interface WeaponEntity {
  id: string;
  kind: WeaponKind;
  spec: WeaponSpec;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  holderKnightId: string | null;
  holderSlot: number | null;
  handJoint: RAPIER.ImpulseJoint | null;
  isOffHandShield: boolean;
  lastHitTime: number;
  whooshCooldown: number;
  reloadTimer: number;
  swingTrail: Array<{ x: number; y: number; alpha: number }>;
}

export interface ProjectileEntity {
  id: string;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  shooterKnightId: string;
  shooterSlot: number;
  age: number;
  maxAge: number;
  parried: boolean;
  active: boolean;
}

export type PropKind =
  | 'crate'
  | 'barrel'
  | 'chandelier'
  | 'bridgePlank'
  | 'gear'
  | 'pendulumBell'
  | 'seesaw'
  | 'drawbridge'
  | 'lever'
  | 'helmet'
  | 'trainCar'
  | 'tunnelSign'
  | 'table';

export interface PropEntity {
  id: string;
  kind: PropKind;
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[];
  width: number;
  height: number;
  radius?: number;
  hp: number;
  maxHp: number;
  broken: boolean;
  material: SurfaceMaterial;
  // Optional setpiece-specific data
  ropeBodies?: RAPIER.RigidBody[];
  ropeJoints?: RAPIER.ImpulseJoint[];
  ropeSevered?: boolean;
  anchorPos?: Vec2;
  angularSpeed?: number; // for gears
  gearTeeth?: number;
  bellPivot?: Vec2;
  bellLength?: number;
  pendulumPhase?: number;
  pendulumAmp?: number;
  drawbridgeJoint?: RAPIER.ImpulseJoint | null;
  drawbridgeDropped?: boolean;
  linkedPropId?: string; // lever -> drawbridge
  leverTriggered?: boolean;
  // Train car bounce
  basePos?: Vec2;
  carIndex?: number;
  // Helmet cosmetics
  color?: string;
  plumeColor?: string;
  // Tunnel beam state
  speedX?: number;
  warningIssued?: boolean;
}

export interface OilZone {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LedgePoint {
  x: number;
  y: number;
  side: 'left' | 'right'; // edge faces left or right
}

export interface LootEntity {
  id: string;
  label: string;
  kind: 'roast_crown' | 'gold_anvil' | 'chronometer' | 'duke_safe' | 'imperial_chest';
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  width: number;
  height: number;
  mass: number;
  integrity: number; // 0..100
  carrierKnightId: string | null;
  extracted: boolean;
  spawnPos: Vec2;
}

export interface ExtractionZone {
  x: number;
  y: number;
  width: number;
  height: number;
  kind: 'balloon' | 'cart' | 'heli_balloon';
  label: string;
}

export interface TorchLight {
  x: number;
  y: number;
  radius: number;
  phase: number;
}

export interface PlatformDef {
  x: number; // center x
  y: number; // center y
  w: number;
  h: number;
  material: SurfaceMaterial;
  angle?: number;
  ledges?: Array<'left' | 'right'>;
}

export interface StageGuardSpawn {
  x: number;
  y: number;
  archetype: Exclude<GuardArchetype, 'player'>;
  weapon: WeaponKind;
  offHandShield?: boolean;
  patrolMinX?: number;
  patrolMaxX?: number;
  facing?: 1 | -1;
}

export interface StagePropSpawn {
  kind:
    | 'crate'
    | 'barrel'
    | 'chandelier'
    | 'bridge'
    | 'gear'
    | 'pendulumBell'
    | 'seesaw'
    | 'drawbridge'
    | 'table';
  x: number;
  y: number;
  w?: number;
  h?: number;
  radius?: number;
  planks?: number;
  endX?: number;
  endY?: number;
  ropeLength?: number;
  angularSpeed?: number;
  teeth?: number;
  pendulumAmp?: number;
  pendulumPhase?: number;
  leverX?: number;
  leverY?: number;
}

export interface StageWeaponSpawn {
  x: number;
  y: number;
  kind: WeaponKind;
}

export type StageTheme = 'banquet' | 'gorge' | 'belfry' | 'train' | 'vault';

export interface StageDef {
  id: string;
  index: number;
  name: string;
  subtitle: string;
  theme: StageTheme;
  isEndless?: boolean;
  parTimeSeconds: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; killY: number };
  windBase: number;
  windGust: number;
  trainSpeed?: number;
  playerSpawn: Vec2;
  playerWeapon: WeaponKind;
  loot: {
    label: string;
    kind: LootEntity['kind'];
    x: number;
    y: number;
    width: number;
    height: number;
    mass: number;
  };
  extraction: ExtractionZone;
  platforms: PlatformDef[];
  oilZones: Array<{ x: number; y: number; width: number; height: number }>;
  props: StagePropSpawn[];
  weapons: StageWeaponSpawn[];
  guards: StageGuardSpawn[];
  torches: Array<{ x: number; y: number; radius?: number }>;
  banners?: Array<{ x: number; y: number; color: string; length?: number }>;
  hintText: string;
}

export interface StyleEvent {
  id: number;
  label: string;
  points: number;
  time: number;
  color: string;
}

export interface GameEvent {
  type:
    | 'clash'
    | 'hit'
    | 'disarm'
    | 'headshot'
    | 'ko'
    | 'ringout'
    | 'ropeSnap'
    | 'crateBreak'
    | 'chandelierDrop'
    | 'lootGrab'
    | 'lootDrop'
    | 'footstep'
    | 'clatter'
    | 'whoosh'
    | 'kick'
    | 'boltFire'
    | 'boltParry'
    | 'tunnelWarn'
    | 'drawbridgeTrip'
    | 'friendlyFire'
    | 'stageClear';
  x: number;
  y: number;
  intensity: number; // 0..1+
  label?: string;
  points?: number;
  material?: SurfaceMaterial;
  knightId?: string;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  kind: 'spark' | 'dust' | 'wood' | 'gold' | 'blood_spark' | 'oil' | 'ring';
  angle?: number;
  vAngle?: number;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetZoom: number;
  trauma: number;
  shakeX: number;
  shakeY: number;
  shakeAngle: number;
  lookAheadX: number;
  lookAheadY: number;
}

export interface HeistScore {
  stageId: string;
  stageName: string;
  elapsedSeconds: number;
  parTimeSeconds: number;
  timeScore: number;
  styleScore: number;
  lootIntegrity: number;
  integrityScore: number;
  totalScore: number;
  grade: 'S' | 'A' | 'B' | 'C';
  styleBreakdown: Array<{ label: string; count: number; points: number }>;
  kos: number;
  disarms: number;
  parries: number;
  isEndless?: boolean;
  wavesCleared?: number;
}

export type WeightCategory = 'LIGHT' | 'HEAVY' | 'OVERBURDENED';

export interface HudSnapshot {
  mode: 'title' | 'playing' | 'paused' | 'debrief' | 'gameover';
  stageIndex: number;
  stageId: string;
  stageName: string;
  stageSubtitle: string;
  isEndless: boolean;
  waveNumber: number;
  endlessScore: number;
  endlessBest: number;
  playerHp: number;
  playerMaxHp: number;
  playerPoise: number;
  playerMaxPoise: number;
  playerStaggered: boolean;
  weightCategory: WeightCategory;
  heldMassKg: number;
  weaponLabel: string;
  carryingLoot: boolean;
  lootLabel: string;
  lootIntegrity: number;
  objectiveText: string;
  elapsedSeconds: number;
  styleFeed: StyleEvent[];
  styleTotal: number;
  hintText: string;
  tunnelWarning: boolean;
  muted: boolean;
  debrief: HeistScore | null;
  fps: number;
}
