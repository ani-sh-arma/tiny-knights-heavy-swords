import type RAPIER from '@dimforge/rapier2d-compat';
import {
  CG_ALL,
  CG_PROP,
  CG_WORLD,
  FIXED_DT,
  GRAVITY_Y,
  knightSlotBit,
  makeCollisionGroups,
  type EmoticonKind,
  type GameEvent,
  type GuardAIBehavior,
  type GuardArchetype,
  type KnightInput,
  type KnightPhysicalState,
  type LimbName,
  type Vec2,
  type VerletChain,
  type WeaponEntity,
  type WeightCategory,
} from '../types.ts';
import type { PhysicsWorld } from './world.ts';
import { getBodyPointWorld } from './weapons.ts';

export interface KnightBuildOptions {
  id: string;
  slot: number;
  x: number;
  y: number;
  archetype: GuardArchetype;
  facing?: 1 | -1;
  scale?: number;
  maxHp?: number;
  maxPoise?: number;
  primaryColor?: string;
  accentColor?: string;
  armorColor?: string;
}

export interface LimbBody {
  name: LimbName;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  width: number;
  height: number;
  radius?: number;
}

export interface GrabbedHandle {
  kind: 'loot' | 'prop' | 'knightLimb';
  refId: string;
  body: RAPIER.RigidBody;
  joint: RAPIER.ImpulseJoint;
  mass: number;
  originalGroups?: number;
  collider?: RAPIER.Collider;
}

interface JointSet {
  pelvisTorso: RAPIER.RevoluteImpulseJoint;
  torsoHead: RAPIER.RevoluteImpulseJoint;
  hipL: RAPIER.RevoluteImpulseJoint;
  kneeL: RAPIER.RevoluteImpulseJoint;
  hipR: RAPIER.RevoluteImpulseJoint;
  kneeR: RAPIER.RevoluteImpulseJoint;
  shoulderL: RAPIER.RevoluteImpulseJoint;
  elbowL: RAPIER.RevoluteImpulseJoint;
  shoulderR: RAPIER.RevoluteImpulseJoint;
  elbowR: RAPIER.RevoluteImpulseJoint;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function applyStepForce(body: RAPIER.RigidBody, fx: number, fy: number): void {
  body.applyImpulse({ x: fx * FIXED_DT, y: fy * FIXED_DT }, true);
}

function applyStepTorque(body: RAPIER.RigidBody, torque: number): void {
  body.applyTorqueImpulse(torque * FIXED_DT, true);
}

function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function createVerletChain(
  x: number,
  y: number,
  nodeCount: number,
  segmentLength: number,
  color: string,
  outlineColor: string,
  widthStart: number,
  widthEnd: number,
): VerletChain {
  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    nodes.push({
      x: x - i * segmentLength * 0.5,
      y: y + i * segmentLength * 0.5,
      oldX: x - i * segmentLength * 0.5,
      oldY: y + i * segmentLength * 0.5,
    });
  }
  return { nodes, segmentLength, color, outlineColor, widthStart, widthEnd };
}

function stepVerletChain(chain: VerletChain, anchor: Vec2, windX: number, gravityY: number, dt: number): void {
  const nodes = chain.nodes;
  if (nodes.length === 0) return;

  nodes[0].x = anchor.x;
  nodes[0].y = anchor.y;
  nodes[0].oldX = anchor.x;
  nodes[0].oldY = anchor.y;

  const damping = 0.965;
  const dt2 = dt * dt;
  for (let i = 1; i < nodes.length; i++) {
    const n = nodes[i];
    const vx = (n.x - n.oldX) * damping;
    const vy = (n.y - n.oldY) * damping;
    n.oldX = n.x;
    n.oldY = n.y;
    n.x += vx + windX * dt2 * 0.9;
    n.y += vy + gravityY * dt2 * 0.55;
  }

  for (let iter = 0; iter < 5; iter++) {
    nodes[0].x = anchor.x;
    nodes[0].y = anchor.y;
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.0001;
      const diff = (dist - chain.segmentLength) / dist;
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

export class KnightRagdoll {
  public readonly id: string;
  public readonly slot: number;
  public readonly archetype: GuardArchetype;
  public readonly isPlayer: boolean;
  public readonly scale: number;
  public readonly physics: PhysicsWorld;

  public readonly limbs: Record<LimbName, LimbBody>;
  public readonly joints: JointSet;
  public readonly totalMass: number;

  // Cosmetic colors & secondary motion
  public readonly primaryColor: string;
  public readonly accentColor: string;
  public readonly armorColor: string;
  public hasHelmet = true;
  public readonly plumeChain: VerletChain;
  public readonly capeChain: VerletChain;

  // Combat & physical state
  public hp: number;
  public maxHp: number;
  public poise: number;
  public maxPoise: number;
  public state: KnightPhysicalState = 'STANDING';
  public aiBehavior: GuardAIBehavior = 'PATROL';
  public emoticon: EmoticonKind = null;
  public emoticonTimer = 0;

  public facing: 1 | -1;
  public stiffness = 1.0;
  public staggerTimer = 0;
  public recoverTimer = 0;
  public hitFlashTimer = 0;
  public invulnTimer = 0;

  // Locomotion & balance
  public grounded = false;
  public groundY = 0;
  public groundSlope = 0;
  public inOil = false;
  public coyoteTimer = 0;
  public jumpCooldown = 0;
  public walkPhase = 0;
  public footstepSide: 0 | 1 = 0;
  public kickTimer = 0;
  public kickCooldown = 0;
  public bracing = false;

  // Ledge cling
  public ledgeJoint: RAPIER.ImpulseJoint | null = null;
  public ledgeAnchorBody: RAPIER.RigidBody | null = null;
  public ledgeSide: 'left' | 'right' = 'left';
  public ledgeTimer = 0;
  public ledgeCooldown = 0;

  // Equipment & off-hand grab
  public weapon: WeaponEntity | null = null;
  public offHandShield: WeaponEntity | null = null;
  public grabbed: GrabbedHandle | null = null;
  public lastAttackerId: string | null = null;
  public ringOutCounted = false;
  public koCounted = false;

  // Guard patrol metadata
  public patrolMinX: number;
  public patrolMaxX: number;

  // Internal aim smoothing for throwing velocity
  private prevHandWorld: Vec2 = { x: 0, y: 0 };
  public handVelocity: Vec2 = { x: 0, y: 0 };

  constructor(physics: PhysicsWorld, opts: KnightBuildOptions) {
    this.physics = physics;
    this.id = opts.id;
    this.slot = opts.slot;
    this.archetype = opts.archetype;
    this.isPlayer = opts.archetype === 'player';
    this.scale = opts.scale ?? (opts.archetype === 'giant_king' ? 1.58 : opts.archetype === 'brute' ? 1.18 : 1.0);
    this.facing = opts.facing ?? 1;

    this.maxHp = opts.maxHp ?? this.defaultHp(opts.archetype);
    this.hp = this.maxHp;
    this.maxPoise = opts.maxPoise ?? this.defaultPoise(opts.archetype);
    this.poise = this.maxPoise;

    this.primaryColor =
      opts.primaryColor ??
      (this.isPlayer
        ? '#0EA5E9'
        : opts.archetype === 'giant_king'
          ? '#F59E0B'
          : opts.archetype === 'brute'
            ? '#991B1B'
            : '#DC2626');
    this.accentColor = opts.accentColor ?? (this.isPlayer ? '#38BDF8' : '#FBBF24');
    this.armorColor =
      opts.armorColor ?? (opts.archetype === 'giant_king' ? '#FDE68A' : opts.archetype === 'brute' ? '#64748B' : '#CBD5E1');

    this.patrolMinX = opts.x - 4;
    this.patrolMaxX = opts.x + 4;

    const { limbs, joints } = this.buildRagdoll(opts.x, opts.y);
    this.limbs = limbs;
    this.joints = joints;
    let massSum = 0;
    for (const limb of Object.values(limbs)) {
      massSum += limb.body.mass();
    }
    this.totalMass = massSum;

    const s = this.scale;
    this.plumeChain = createVerletChain(
      opts.x,
      opts.y - 0.9 * s,
      6,
      0.085 * s,
      this.primaryColor,
      '#141118',
      0.11 * s,
      0.03 * s,
    );
    this.capeChain = createVerletChain(
      opts.x,
      opts.y - 0.45 * s,
      6,
      0.125 * s,
      this.primaryColor,
      '#141118',
      0.2 * s,
      0.34 * s,
    );
    this.prevHandWorld = this.getOffHandWorldPos();
  }

  private defaultHp(archetype: GuardArchetype): number {
    switch (archetype) {
      case 'player':
        return 100;
      case 'footman':
        return 58;
      case 'crossbowman':
        return 42;
      case 'halberdier':
        return 66;
      case 'brute':
        return 95;
      case 'giant_king':
        return 210;
    }
  }

  private defaultPoise(archetype: GuardArchetype): number {
    switch (archetype) {
      case 'player':
        return 100;
      case 'footman':
        return 55;
      case 'crossbowman':
        return 38;
      case 'halberdier':
        return 62;
      case 'brute':
        return 95;
      case 'giant_king':
        return 145;
    }
  }

  private buildRagdoll(cx: number, cy: number): { limbs: Record<LimbName, LimbBody>; joints: JointSet } {
    const R = this.physics.rapier;
    const w = this.physics.world;
    const s = this.scale;
    const selfBit = knightSlotBit(this.slot);
    const groups = makeCollisionGroups(selfBit, CG_ALL & ~selfBit);
    const densityMult = this.archetype === 'giant_king' ? 1.5 : this.archetype === 'brute' ? 1.25 : 1.0;

    const makeBox = (
      name: LimbName,
      x: number,
      y: number,
      width: number,
      height: number,
      density: number,
      friction = 0.6,
    ): LimbBody => {
      const body = w.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(x, y)
          .setLinearDamping(0.35)
          .setAngularDamping(1.1),
      );
      const col = w.createCollider(
        R.ColliderDesc.cuboid(width * 0.5, height * 0.5)
          .setDensity(density * densityMult)
          .setFriction(friction)
          .setRestitution(0.08)
          .setCollisionGroups(groups)
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(10.0),
        body,
      );
      this.physics.registerCollider(col, { kind: 'knightLimb', knightId: this.id, part: name });
      return { name, body, collider: col, width, height };
    };

    const makeCircle = (name: LimbName, x: number, y: number, radius: number, density: number): LimbBody => {
      const body = w.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(x, y)
          .setLinearDamping(0.35)
          .setAngularDamping(1.2),
      );
      const col = w.createCollider(
        R.ColliderDesc.ball(radius)
          .setDensity(density * densityMult)
          .setFriction(0.5)
          .setRestitution(0.15)
          .setCollisionGroups(groups)
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(8.0),
        body,
      );
      this.physics.registerCollider(col, { kind: 'knightLimb', knightId: this.id, part: name });
      return { name, body, collider: col, width: radius * 2, height: radius * 2, radius };
    };

    // Proportions in meters (Y-down; pelvis at cy, head above at cy - 0.72*s, feet bottom around cy + 0.74*s)
    const pelvis = makeBox('pelvis', cx, cy, 0.34 * s, 0.2 * s, 26, 0.65);
    const torso = makeBox('torso', cx, cy - 0.32 * s, 0.42 * s, 0.44 * s, 22, 0.55);
    const head = makeCircle('head', cx, cy - 0.72 * s, 0.2 * s, 14);

    const upperLegL = makeBox('upperLegL', cx - 0.08 * s, cy + 0.26 * s, 0.14 * s, 0.34 * s, 16, 0.6);
    const lowerLegL = makeBox('lowerLegL', cx - 0.08 * s, cy + 0.58 * s, 0.13 * s, 0.36 * s, 16, 1.15);

    const upperLegR = makeBox('upperLegR', cx + 0.08 * s, cy + 0.26 * s, 0.14 * s, 0.34 * s, 16, 0.6);
    const lowerLegR = makeBox('lowerLegR', cx + 0.08 * s, cy + 0.58 * s, 0.13 * s, 0.36 * s, 16, 1.15);

    const upperArmL = makeBox('upperArmL', cx - 0.14 * s, cy - 0.3 * s, 0.12 * s, 0.28 * s, 12, 0.5);
    const lowerArmL = makeBox('lowerArmL', cx - 0.14 * s, cy - 0.04 * s, 0.11 * s, 0.28 * s, 10, 0.5);

    const upperArmR = makeBox('upperArmR', cx + 0.14 * s, cy - 0.3 * s, 0.12 * s, 0.28 * s, 12, 0.5);
    const lowerArmR = makeBox('lowerArmR', cx + 0.14 * s, cy - 0.04 * s, 0.11 * s, 0.28 * s, 10, 0.5);

    const makeRevolute = (
      a: LimbBody,
      b: LimbBody,
      anchorA: Vec2,
      anchorB: Vec2,
      minLim: number,
      maxLim: number,
    ): RAPIER.RevoluteImpulseJoint => {
      const jd = R.JointData.revolute(anchorA, anchorB);
      const j = w.createImpulseJoint(jd, a.body, b.body, true) as RAPIER.RevoluteImpulseJoint;
      j.setLimits(minLim, maxLim);
      j.configureMotorModel(R.MotorModel.AccelerationBased);
      return j;
    };

    const pelvisTorso = makeRevolute(
      pelvis,
      torso,
      { x: 0, y: -0.1 * s },
      { x: 0, y: 0.22 * s },
      -0.45,
      0.45,
    );
    const torsoHead = makeRevolute(
      torso,
      head,
      { x: 0, y: -0.22 * s },
      { x: 0, y: 0.18 * s },
      -0.55,
      0.55,
    );

    const hipL = makeRevolute(
      pelvis,
      upperLegL,
      { x: -0.07 * s, y: 0.08 * s },
      { x: 0, y: -0.15 * s },
      -1.55,
      1.55,
    );
    const kneeL = makeRevolute(
      upperLegL,
      lowerLegL,
      { x: 0, y: 0.16 * s },
      { x: 0, y: -0.16 * s },
      -1.65,
      1.65,
    );

    const hipR = makeRevolute(
      pelvis,
      upperLegR,
      { x: 0.07 * s, y: 0.08 * s },
      { x: 0, y: -0.15 * s },
      -1.55,
      1.55,
    );
    const kneeR = makeRevolute(
      upperLegR,
      lowerLegR,
      { x: 0, y: 0.16 * s },
      { x: 0, y: -0.16 * s },
      -1.65,
      1.65,
    );

    const shoulderL = makeRevolute(
      torso,
      upperArmL,
      { x: -0.1 * s, y: -0.14 * s },
      { x: 0, y: -0.12 * s },
      -2.8,
      2.8,
    );
    const elbowL = makeRevolute(
      upperArmL,
      lowerArmL,
      { x: 0, y: 0.13 * s },
      { x: 0, y: -0.12 * s },
      -2.2,
      2.2,
    );

    const shoulderR = makeRevolute(
      torso,
      upperArmR,
      { x: 0.1 * s, y: -0.14 * s },
      { x: 0, y: -0.12 * s },
      -2.9,
      2.9,
    );
    const elbowR = makeRevolute(
      upperArmR,
      lowerArmR,
      { x: 0, y: 0.13 * s },
      { x: 0, y: -0.12 * s },
      -2.2,
      2.2,
    );

    return {
      limbs: {
        head,
        torso,
        pelvis,
        upperArmL,
        lowerArmL,
        upperArmR,
        lowerArmR,
        upperLegL,
        lowerLegL,
        upperLegR,
        lowerLegR,
      },
      joints: {
        pelvisTorso,
        torsoHead,
        hipL,
        kneeL,
        hipR,
        kneeR,
        shoulderL,
        elbowL,
        shoulderR,
        elbowR,
      },
    };
  }

  public getPosition(): Vec2 {
    const p = this.limbs.pelvis.body.translation();
    return { x: p.x, y: p.y };
  }

  public getTorsoPos(): Vec2 {
    const p = this.limbs.torso.body.translation();
    return { x: p.x, y: p.y };
  }

  public getHeadPos(): Vec2 {
    const p = this.limbs.head.body.translation();
    return { x: p.x, y: p.y };
  }

  public getWeaponHandAnchor(): Vec2 {
    return { x: 0, y: 0.13 * this.scale };
  }

  public getOffHandAnchor(): Vec2 {
    return { x: 0, y: 0.13 * this.scale };
  }

  public getOffHandWorldPos(): Vec2 {
    return getBodyPointWorld(this.limbs.lowerArmL.body, this.getOffHandAnchor());
  }

  public getWeaponHandWorldPos(): Vec2 {
    return getBodyPointWorld(this.limbs.lowerArmR.body, this.getWeaponHandAnchor());
  }

  public getHeldMassKg(): number {
    let total = 0;
    if (this.weapon) total += this.weapon.spec.mass;
    if (this.offHandShield) total += this.offHandShield.spec.mass;
    if (this.grabbed) total += this.grabbed.mass;
    return total;
  }

  public getWeightCategory(): WeightCategory {
    const m = this.getHeldMassKg();
    if (m >= 10.5) return 'OVERBURDENED';
    if (m >= 4.2) return 'HEAVY';
    return 'LIGHT';
  }

  public isAlive(): boolean {
    return this.state !== 'KO' && this.hp > 0;
  }

  public setEmoticon(kind: EmoticonKind, duration = 1.2): void {
    this.emoticon = kind;
    this.emoticonTimer = duration;
  }

  /**
   * Inflicts physical damage, poise loss, optional stagger drop, and knockback impulse.
   */
  public applyHit(
    damage: number,
    poiseDamage: number,
    staggerDuration: number,
    impulse: Vec2,
    hitPart: LimbName,
    attackerId?: string,
  ): { koTriggered: boolean; staggerTriggered: boolean; helmetPopped: boolean } {
    if (this.state === 'KO') {
      return { koTriggered: false, staggerTriggered: false, helmetPopped: false };
    }
    if (this.invulnTimer > 0) {
      return { koTriggered: false, staggerTriggered: false, helmetPopped: false };
    }

    const braceMult = this.bracing ? 0.52 : 1.0;
    const finalDmg = damage * braceMult;
    const finalPoise = poiseDamage * braceMult;

    this.hp = Math.max(0, this.hp - finalDmg);
    this.poise = Math.max(0, this.poise - finalPoise);
    this.hitFlashTimer = 0.14;
    if (attackerId) this.lastAttackerId = attackerId;

    // Apply physical knockback impulse to hit limb & torso
    const limb = this.limbs[hitPart] ?? this.limbs.torso;
    limb.body.applyImpulse({ x: impulse.x * 0.65, y: impulse.y * 0.65 }, true);
    this.limbs.torso.body.applyImpulse({ x: impulse.x * 0.35, y: impulse.y * 0.35 }, true);

    let helmetPopped = false;
    if (hitPart === 'head' && this.hasHelmet && finalDmg >= 14) {
      this.hasHelmet = false;
      helmetPopped = true;
    }

    // Break ledge cling on any hit
    if (this.ledgeJoint) {
      this.releaseLedge();
    }

    let koTriggered = false;
    let staggerTriggered = false;

    if (this.hp <= 0) {
      this.state = 'KO';
      this.stiffness = 0.0;
      this.staggerTimer = 0;
      this.setEmoticon('star', 3.0);
      this.releaseGrab({ x: 0, y: 0 }, 0);
      koTriggered = true;
    } else if (this.poise <= 0 || staggerDuration > 0.25) {
      const dur = Math.max(staggerDuration, this.poise <= 0 ? 0.72 : 0.38);
      this.staggerTimer = Math.max(this.staggerTimer, dur);
      this.stiffness = 0.15;
      this.state = 'STAGGERED';
      this.poise = this.maxPoise * 0.6;
      this.setEmoticon('star', dur + 0.35);
      staggerTriggered = true;
    }

    return { koTriggered, staggerTriggered, helmetPopped };
  }

  /**
   * Attaches a dynamic rigid body (loot, crate, barrel, stunned enemy limb) to the off-hand.
   */
  public attachGrabbedBody(
    body: RAPIER.RigidBody,
    collider: RAPIER.Collider | undefined,
    mass: number,
    kind: GrabbedHandle['kind'],
    refId: string,
  ): void {
    if (this.grabbed) this.releaseGrab({ x: 0, y: 0 }, 0);

    const R = this.physics.rapier;
    const handBody = this.limbs.lowerArmL.body;
    const handAnchor = this.getOffHandAnchor();
    const handWorld = getBodyPointWorld(handBody, handAnchor);

    // Move gently near hand so joint doesn't snap violently
    const bPos = body.translation();
    const dx = bPos.x - handWorld.x;
    const dy = bPos.y - handWorld.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.75 * this.scale) {
      const pull = (dist - 0.55 * this.scale) / dist;
      body.setTranslation({ x: bPos.x - dx * pull, y: bPos.y - dy * pull }, true);
    }

    let originalGroups: number | undefined;
    if (collider && kind !== 'knightLimb') {
      originalGroups = collider.collisionGroups();
      const selfBit = knightSlotBit(this.slot);
      const membership = (originalGroups >>> 16) & 0xffff;
      const filter = (originalGroups & 0xffff) & ~selfBit;
      collider.setCollisionGroups(makeCollisionGroups(membership, filter));
    }

    const jd = R.JointData.revolute(handAnchor, { x: 0, y: 0 });
    const joint = this.physics.world.createImpulseJoint(jd, handBody, body, true);

    this.grabbed = {
      kind,
      refId,
      body,
      joint,
      mass,
      originalGroups,
      collider,
    };
  }

  public releaseGrab(aimDir: Vec2, throwBoost = 1.0): GrabbedHandle | null {
    if (!this.grabbed) return null;
    const g = this.grabbed;
    this.physics.removeJoint(g.joint);

    if (g.collider && g.originalGroups !== undefined) {
      g.collider.setCollisionGroups(g.originalGroups);
    }

    if (throwBoost > 0) {
      const len = Math.hypot(aimDir.x, aimDir.y) || 1;
      const dx = aimDir.x / len;
      const dy = aimDir.y / len;
      const bodyVel = this.limbs.torso.body.linvel();
      // Heavier objects throw slower, lighter objects whip across the room!
      const speedScale = clamp(12.5 / Math.pow(Math.max(1.0, g.mass), 0.42), 4.2, 16.0) * throwBoost;
      const vx = bodyVel.x * 0.65 + this.handVelocity.x * 0.35 + dx * speedScale;
      const vy = bodyVel.y * 0.55 + this.handVelocity.y * 0.25 + dy * speedScale - 2.6;
      g.body.setLinvel({ x: vx, y: vy }, true);
      g.body.setAngvel(this.facing * clamp(9.0 / Math.max(1, g.mass * 0.3), 2.5, 11), true);
    }

    this.grabbed = null;
    return g;
  }

  public grabLedge(anchorX: number, anchorY: number, side: 'left' | 'right'): void {
    if (this.ledgeJoint || this.state === 'KO') return;
    const R = this.physics.rapier;
    const anchorBody = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(anchorX, anchorY),
    );
    const handBody = this.limbs.lowerArmL.body;
    const jd = R.JointData.revolute({ x: 0, y: 0 }, this.getOffHandAnchor());
    const joint = this.physics.world.createImpulseJoint(jd, anchorBody, handBody, true);

    this.ledgeAnchorBody = anchorBody;
    this.ledgeJoint = joint;
    this.ledgeSide = side;
    this.ledgeTimer = 0;
    this.state = 'LEDGE_CLING';
    this.limbs.pelvis.body.setLinvel({ x: 0, y: 0 }, true);
    this.setEmoticon('sweat', 1.5);
  }

  public releaseLedge(): void {
    if (this.ledgeJoint) {
      this.physics.removeJoint(this.ledgeJoint);
      this.ledgeJoint = null;
    }
    if (this.ledgeAnchorBody) {
      this.physics.removeBody(this.ledgeAnchorBody);
      this.ledgeAnchorBody = null;
    }
    this.ledgeCooldown = 0.42;
    if (this.state === 'LEDGE_CLING') {
      this.state = 'AIRBORNE';
    }
  }

  /**
   * Main 120 Hz active-ragdoll simulation tick.
   */
  public step(
    input: KnightInput,
    windX: number,
    isInOil: (x: number, y: number) => boolean,
    emitEvent?: (ev: GameEvent) => void,
  ): void {
    const s = this.scale;
    const pelvis = this.limbs.pelvis.body;
    const torso = this.limbs.torso.body;
    const pPos = pelvis.translation();
    const pVel = pelvis.linvel();
    const torsoAngle = normalizeAngle(torso.rotation());

    // Track off-hand world velocity for throwing momentum
    const curOffHand = this.getOffHandWorldPos();
    this.handVelocity = {
      x: (curOffHand.x - this.prevHandWorld.x) / FIXED_DT,
      y: (curOffHand.y - this.prevHandWorld.y) / FIXED_DT,
    };
    this.prevHandWorld = curOffHand;

    // Timers
    if (this.hitFlashTimer > 0) this.hitFlashTimer = Math.max(0, this.hitFlashTimer - FIXED_DT);
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - FIXED_DT);
    if (this.jumpCooldown > 0) this.jumpCooldown = Math.max(0, this.jumpCooldown - FIXED_DT);
    if (this.kickCooldown > 0) this.kickCooldown = Math.max(0, this.kickCooldown - FIXED_DT);
    if (this.kickTimer > 0) this.kickTimer = Math.max(0, this.kickTimer - FIXED_DT);
    if (this.ledgeCooldown > 0) this.ledgeCooldown = Math.max(0, this.ledgeCooldown - FIXED_DT);
    if (this.emoticonTimer > 0) {
      this.emoticonTimer -= FIXED_DT;
      if (this.emoticonTimer <= 0) this.emoticon = null;
    }

    // Regenerate poise gently when not staggered
    if (this.state !== 'KO' && this.staggerTimer <= 0 && this.poise < this.maxPoise) {
      this.poise = Math.min(this.maxPoise, this.poise + FIXED_DT * 16);
    }

    // Update wind & secondary Verlet chains
    const headAnchor = getBodyPointWorld(this.limbs.head.body, { x: 0, y: -0.2 * s });
    const capeAnchor = getBodyPointWorld(torso, { x: -this.facing * 0.14 * s, y: -0.16 * s });
    stepVerletChain(this.plumeChain, headAnchor, windX * 1.4 - pVel.x * 0.35, GRAVITY_Y * 0.35, FIXED_DT);
    stepVerletChain(this.capeChain, capeAnchor, windX * 2.1 - pVel.x * 0.4, GRAVITY_Y * 0.85, FIXED_DT);

    // Apply stage wind force on airborne / exposed bodies
    if (Math.abs(windX) > 0.2) {
      applyStepForce(torso, windX * 0.75 * s, 0);
    }

    // KO state: full ragdoll limpness!
    if (this.state === 'KO') {
      this.applyJointMotors(0, input, 0);
      return;
    }

    // Update stagger timer & dynamic stiffness recovery
    if (this.staggerTimer > 0) {
      this.staggerTimer -= FIXED_DT;
      this.stiffness = 0.15;
      this.state = 'STAGGERED';
      if (this.staggerTimer <= 0) {
        this.staggerTimer = 0;
        this.stiffness = 0.5;
      }
    } else {
      this.stiffness = Math.min(1.0, this.stiffness + FIXED_DT * 3.2);
    }

    // Dual foot raycasts for ground & slope sensing
    const selfBit = knightSlotBit(this.slot);
    const groundFilter = makeCollisionGroups(selfBit, CG_WORLD | CG_PROP);
    const rayMax = 1.05 * s;
    const hitL = this.physics.castRay(
      { x: pPos.x - 0.12 * s, y: pPos.y + 0.05 * s },
      { x: 0, y: 1 },
      rayMax,
      groundFilter,
      pelvis,
    );
    const hitR = this.physics.castRay(
      { x: pPos.x + 0.12 * s, y: pPos.y + 0.05 * s },
      { x: 0, y: 1 },
      rayMax,
      groundFilter,
      pelvis,
    );

    const wasGrounded = this.grounded;
    if (hitL && hitR) {
      this.grounded = true;
      this.groundY = Math.min(hitL.point.y, hitR.point.y);
      this.groundSlope = clamp(Math.atan2(hitR.point.y - hitL.point.y, 0.24 * s), -0.5, 0.5);
    } else if (hitL || hitR) {
      const h = (hitL ?? hitR)!;
      this.grounded = true;
      this.groundY = h.point.y;
      this.groundSlope = 0;
    } else {
      this.grounded = false;
      this.groundSlope = 0;
    }

    if (this.grounded) {
      this.coyoteTimer = 0.1;
      if (!wasGrounded && pVel.y > 5.5) {
        emitEvent?.({
          type: 'footstep',
          x: pPos.x,
          y: this.groundY,
          intensity: clamp(pVel.y / 11, 0.35, 1.0),
          material: 'stone',
        });
      }
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - FIXED_DT);
    }

    // Oil slick check -> drop foot friction drastically!
    const footY = this.grounded ? this.groundY : pPos.y + 0.72 * s;
    this.inOil = isInOil(pPos.x, footY);
    const footFriction = this.inOil ? 0.06 : 1.15;
    this.limbs.lowerLegL.collider.setFriction(footFriction);
    this.limbs.lowerLegR.collider.setFriction(footFriction);

    // Facing direction from aim or horizontal move
    const aimDx = input.aimWorldX - pPos.x;
    if (Math.abs(aimDx) > 0.25) {
      this.facing = aimDx >= 0 ? 1 : -1;
    } else if (Math.abs(input.moveX) > 0.15) {
      this.facing = input.moveX >= 0 ? 1 : -1;
    }

    // Ledge cling behavior
    if (this.ledgeJoint) {
      this.ledgeTimer += FIXED_DT;
      this.state = 'LEDGE_CLING';
      if (input.jumpPressed && this.ledgeTimer > 0.08) {
        const sideDir = this.ledgeSide === 'left' ? 1 : -1;
        this.releaseLedge();
        pelvis.setLinvel({ x: sideDir * 4.4, y: -9.8 }, true);
        torso.setLinvel({ x: sideDir * 4.4, y: -9.8 }, true);
        this.jumpCooldown = 0.25;
      } else if (input.crouch) {
        this.releaseLedge();
      } else {
        // Kicking legs while clinging
        this.walkPhase += FIXED_DT * 11;
        this.applyJointMotors(this.stiffness * 0.65, input, 0);
        return;
      }
    }

    // Detect ledge grab while falling past platform edges
    if (
      !this.grounded &&
      !this.ledgeJoint &&
      this.ledgeCooldown <= 0 &&
      this.staggerTimer <= 0 &&
      pVel.y > 0.4 &&
      !input.crouch
    ) {
      const shoulderY = pPos.y - 0.35 * s;
      for (const ledge of this.physics.ledges) {
        const dx = ledge.x - pPos.x;
        const dy = ledge.y - shoulderY;
        const reachable = Math.abs(dx) < 0.72 * s && dy > -0.45 * s && dy < 0.48 * s;
        // Must be hanging off the open side of the ledge
        const onOpenSide = (ledge.side === 'left' && pPos.x < ledge.x + 0.15) || (ledge.side === 'right' && pPos.x > ledge.x - 0.15);
        if (reachable && onOpenSide) {
          this.grabLedge(ledge.x, ledge.y, ledge.side);
          return;
        }
      }
    }

    // Trigger kick/shove
    if (input.kickPressed && this.kickCooldown <= 0 && this.staggerTimer <= 0) {
      this.kickTimer = 0.2;
      this.kickCooldown = 0.52;
      const kickFoot = this.facing === 1 ? this.limbs.lowerLegR.body : this.limbs.lowerLegL.body;
      kickFoot.applyImpulse({ x: this.facing * 5.2 * s, y: -1.8 * s }, true);
      torso.applyImpulse({ x: -this.facing * 1.6 * s, y: 0 }, true);
      emitEvent?.({
        type: 'kick',
        x: pPos.x + this.facing * 0.45 * s,
        y: pPos.y + 0.25 * s,
        intensity: 0.7,
        knightId: this.id,
      });
    }

    // Self-righting check: if torso tilted > 50 deg while grounded & not staggered -> RECOVERING
    const tilted = Math.abs(torsoAngle) > 0.88;
    if (this.staggerTimer <= 0) {
      if (this.grounded && tilted) {
        this.state = 'RECOVERING';
        this.recoverTimer += FIXED_DT;
      } else {
        this.recoverTimer = 0;
        if (!this.grounded) {
          this.state = 'AIRBORNE';
        } else if (input.crouch) {
          this.state = 'CROUCHING';
        } else if (Math.abs(input.moveX) > 0.12) {
          this.state = 'WALKING';
        } else {
          this.state = 'STANDING';
        }
      }
    }

    // Compute encumbrance factors from held mass (loot + weapon)
    const heldMass = this.getHeldMassKg();
    const moveMassFactor = clamp(1.0 - Math.max(0, heldMass - 3.5) * 0.032, 0.48, 1.0);
    const jumpMassFactor = clamp(1.0 - Math.max(0, heldMass - 3.0) * 0.03, 0.58, 1.0);
    const speedBase =
      (this.archetype === 'giant_king'
        ? 4.0
        : this.archetype === 'brute'
          ? 4.3
          : this.isPlayer
            ? 6.1
            : 5.1) * moveMassFactor;

    const crouchSpeedMult = input.crouch ? 0.5 : 1.0;
    const targetVx = input.moveX * speedBase * crouchSpeedMult;

    // Grounded active-ragdoll balance & locomotion
    let targetLean = 0;
    if (this.stiffness > 0.35) {
      const standHeight = (input.crouch ? 0.45 : 0.73) * s - clamp((heldMass - 4) * 0.008, 0, 0.1);
      const bob = this.state === 'WALKING' ? Math.abs(Math.sin(this.walkPhase)) * 0.045 * s : 0;

      if (this.grounded) {
        // 1. Virtual leg spring supporting pelvis at standing/crouching height above ground
        const currentHeight = this.groundY - pPos.y;
        const heightError = standHeight + bob - currentHeight;
        const m = this.totalMass;
        const kpY = m * 62 * this.stiffness;
        const kdY = m * 12.5 * this.stiffness;
        const gravAssist = m * GRAVITY_Y * 0.78 * this.stiffness;
        const supportForceY = clamp(
          -gravAssist - heightError * kpY - pVel.y * kdY,
          -m * GRAVITY_Y * 2.2,
          m * GRAVITY_Y * 0.55,
        );
        applyStepForce(pelvis, 0, supportForceY);

        // 2. Horizontal movement drive (drastically reduced traction on oil slicks!)
        const oilTraction = this.inOil ? 0.13 : 1.0;
        const vxErr = targetVx - pVel.x;
        const driveForceX = clamp(vxErr * m * 8.5 * this.stiffness * oilTraction, -m * 24, m * 24);
        applyStepForce(pelvis, driveForceX, 0);
        // Mild slope climb assist
        if (Math.abs(input.moveX) > 0.1 && Math.abs(this.groundSlope) > 0.05) {
          applyStepForce(pelvis, 0, -Math.abs(this.groundSlope) * m * 5.0);
        }
      } else {
        // Air control
        const airErr = targetVx * 0.75 - pVel.x;
        applyStepForce(pelvis, clamp(airErr * this.totalMass * 2.2, -this.totalMass * 6.5, this.totalMass * 6.5), 0);
      }

      // 3. Jump (with 100ms coyote time)
      if (input.jumpPressed && this.coyoteTimer > 0 && this.jumpCooldown <= 0 && !tilted) {
        const jumpVy = -10.6 * jumpMassFactor * Math.sqrt(s);
        pelvis.setLinvel({ x: pVel.x, y: jumpVy }, true);
        torso.setLinvel({ x: torso.linvel().x, y: jumpVy * 0.96 }, true);
        this.grounded = false;
        this.coyoteTimer = 0;
        this.jumpCooldown = 0.24;
        emitEvent?.({
          type: 'footstep',
          x: pPos.x,
          y: this.groundY,
          intensity: 0.55,
          material: 'stone',
        });
      }
      // Variable jump height cut when releasing jump early
      if (!input.jump && !this.grounded && pVel.y < -3.5) {
        applyStepForce(pelvis, 0, 26 * s * s);
      }

      // 4. Upright PD balance controller on Pelvis & Torso
      targetLean =
        clamp(input.moveX * 0.17, -0.2, 0.2) +
        (input.crouch ? this.facing * 0.22 : 0) +
        (this.bracing ? this.facing * 0.18 : 0) +
        (input.primaryHold ? this.facing * 0.12 : 0);

      const uprightMult = this.grounded ? 1.0 : 0.45;
      const recoverBoost = this.state === 'RECOVERING' ? 1.4 : 1.0;
      const m = this.totalMass;

      const pAngle = normalizeAngle(pelvis.rotation());
      const pAngVel = pelvis.angvel();
      const pelvisTorque = clamp(
        ((targetLean * 0.6 - pAngle) * m * 8.5 - pAngVel * m * 1.6) * this.stiffness * uprightMult * recoverBoost,
        -m * 10.5,
        m * 10.5,
      );
      applyStepTorque(pelvis, pelvisTorque);

      const tAngVel = torso.angvel();
      const torsoTorque = clamp(
        ((targetLean - torsoAngle) * m * 12.5 - tAngVel * m * 2.2) * this.stiffness * uprightMult * recoverBoost,
        -m * 14.0,
        m * 14.0,
      );
      applyStepTorque(torso, torsoTorque);
    }

    // Advance walk cycle phase & trigger rhythmic footsteps
    if (this.grounded && Math.abs(pVel.x) > 0.45 && this.stiffness > 0.4) {
      const prevSin = Math.sin(this.walkPhase);
      this.walkPhase += Math.abs(pVel.x) * FIXED_DT * (3.8 / s);
      const nextSin = Math.sin(this.walkPhase);
      if ((prevSin <= 0 && nextSin > 0) || (prevSin >= 0 && nextSin < 0)) {
        this.footstepSide = this.footstepSide === 0 ? 1 : 0;
        emitEvent?.({
          type: 'footstep',
          x: pPos.x,
          y: this.groundY,
          intensity: clamp(Math.abs(pVel.x) / 7, 0.2, 0.55),
          material: this.inOil ? 'wood' : 'stone',
        });
      }
    } else if (!this.grounded) {
      this.walkPhase += FIXED_DT * 3.0;
    }

    // Drive all articulated revolute joints + weapon aim spring
    this.applyJointMotors(this.stiffness, input, targetLean);
    this.applyWeaponAimControl(input);
  }

  private applyJointMotors(stiff: number, input: KnightInput, targetLean: number): void {
    const j = this.joints;
    if (stiff <= 0.05) {
      // Completely limp KO ragdoll
      j.pelvisTorso.configureMotorPosition(0, 0, 0.5);
      j.torsoHead.configureMotorPosition(0, 0, 0.5);
      j.hipL.configureMotorPosition(0, 0, 0.5);
      j.kneeL.configureMotorPosition(0, 0, 0.5);
      j.hipR.configureMotorPosition(0, 0, 0.5);
      j.kneeR.configureMotorPosition(0, 0, 0.5);
      j.shoulderL.configureMotorPosition(0, 0, 0.5);
      j.elbowL.configureMotorPosition(0, 0, 0.5);
      j.shoulderR.configureMotorPosition(0, 0, 0.5);
      j.elbowR.configureMotorPosition(0, 0, 0.5);
      return;
    }

    const baseK = 140 * stiff;
    const baseD = 14 * Math.max(0.3, stiff);

    // Spine & Head
    j.pelvisTorso.configureMotorPosition(targetLean * 0.35, baseK * 1.4, baseD * 1.3);
    const headLook = clamp((input.aimWorldY - this.getHeadPos().y) * 0.08 * this.facing, -0.35, 0.35);
    j.torsoHead.configureMotorPosition(headLook, baseK * 1.1, baseD);

    // Legs Ghost Rig (balanced A-frame default stance)
    let hipLAngle = 0.16;
    let kneeLAngle = -0.14;
    let hipRAngle = -0.16;
    let kneeRAngle = 0.14;

    if (this.state === 'LEDGE_CLING') {
      hipLAngle = Math.sin(this.walkPhase) * 0.55;
      hipRAngle = -Math.sin(this.walkPhase) * 0.55;
      kneeLAngle = 0.65;
      kneeRAngle = 0.65;
    } else if (this.kickTimer > 0) {
      if (this.facing === 1) {
        hipRAngle = -1.25;
        kneeRAngle = 0.05;
        hipLAngle = 0.25;
        kneeLAngle = 0.25;
      } else {
        hipLAngle = 1.25;
        kneeLAngle = -0.05;
        hipRAngle = -0.25;
        kneeRAngle = -0.25;
      }
    } else if (input.crouch && this.grounded) {
      const f = this.facing;
      hipLAngle = -0.95 * f;
      kneeLAngle = 1.45 * f;
      hipRAngle = -0.65 * f;
      kneeRAngle = 1.35 * f;
    } else if (this.bracing && this.grounded) {
      hipLAngle = 0.38;
      kneeLAngle = -0.25;
      hipRAngle = -0.38;
      kneeRAngle = 0.25;
    } else if (this.state === 'WALKING') {
      const stride = Math.sin(this.walkPhase);
      const liftL = Math.max(0, Math.cos(this.walkPhase));
      const liftR = Math.max(0, -Math.cos(this.walkPhase));
      const f = this.facing;
      hipLAngle = stride * 0.64 * f;
      hipRAngle = -stride * 0.64 * f;
      kneeLAngle = (0.15 + liftL * 0.85) * f;
      kneeRAngle = (0.15 + liftR * 0.85) * f;
    } else if (!this.grounded) {
      const f = this.facing;
      hipLAngle = -0.38 * f;
      kneeLAngle = 0.75 * f;
      hipRAngle = 0.24 * f;
      kneeRAngle = 0.55 * f;
    }

    j.hipL.configureMotorPosition(hipLAngle, baseK * 1.15, baseD);
    j.kneeL.configureMotorPosition(kneeLAngle, baseK * 1.0, baseD);
    j.hipR.configureMotorPosition(hipRAngle, baseK * 1.15, baseD);
    j.kneeR.configureMotorPosition(kneeRAngle, baseK * 1.0, baseD);

    // Off-hand arm (left): holds shield / grabbed loot / counter-balance
    const torsoAngle = normalizeAngle(this.limbs.torso.body.rotation());
    if (this.state === 'LEDGE_CLING') {
      j.shoulderL.configureMotorPosition(-Math.PI * 0.88 * this.facing, baseK * 1.3, baseD);
      j.elbowL.configureMotorPosition(0.15, baseK, baseD);
    } else if (this.grabbed) {
      // Hold grabbed item forward & slightly lifted (still dragged down by real mass!)
      const holdAngle = this.facing === 1 ? -1.05 : 1.05;
      j.shoulderL.configureMotorPosition(holdAngle, baseK * 0.95, baseD);
      j.elbowL.configureMotorPosition(-0.45 * this.facing, baseK * 0.85, baseD);
    } else if (this.offHandShield) {
      const shieldAim = Math.atan2(input.aimWorldY - this.getTorsoPos().y, input.aimWorldX - this.getTorsoPos().x);
      const localShield = normalizeAngle(shieldAim - Math.PI * 0.5 - torsoAngle);
      j.shoulderL.configureMotorPosition(clamp(localShield, -2.2, 2.2), baseK * (this.bracing ? 1.5 : 1.0), baseD);
      j.elbowL.configureMotorPosition(-0.4 * this.facing, baseK, baseD);
    } else if (this.state === 'RECOVERING' || this.state === 'STAGGERED') {
      // Flail arms organically!
      const flail = Math.sin(this.physics.simTime * 16 + this.slot) * 1.2;
      j.shoulderL.configureMotorPosition(flail, baseK * 0.7, baseD * 0.8);
      j.elbowL.configureMotorPosition(-0.3, baseK * 0.6, baseD * 0.8);
    } else {
      const swing = this.state === 'WALKING' ? -Math.sin(this.walkPhase) * 0.45 : 0;
      j.shoulderL.configureMotorPosition(0.32 * this.facing + swing, baseK * 0.7, baseD);
      j.elbowL.configureMotorPosition(-0.55 * this.facing, baseK * 0.65, baseD);
    }

    // Weapon arm (right): direct aim toward cursor!
    const shoulderPos = getBodyPointWorld(this.limbs.torso.body, { x: 0.1 * this.scale, y: -0.14 * this.scale });
    const aimAngle = Math.atan2(input.aimWorldY - shoulderPos.y, input.aimWorldX - shoulderPos.x);
    // In our rig, upperArmR hangs along +Y when angle=0, so arm direction = bodyAngle + PI/2
    const desiredArmWorldAngle = aimAngle - Math.PI * 0.5;
    const localShoulderTarget = clamp(normalizeAngle(desiredArmWorldAngle - torsoAngle), -2.75, 2.75);
    const armBoost = input.primaryHold ? 1.38 : 1.0;

    j.shoulderR.configureMotorPosition(localShoulderTarget, baseK * 1.2 * armBoost, baseD * 1.05);
    j.elbowR.configureMotorPosition(input.primaryHold ? -0.12 * this.facing : -0.32 * this.facing, baseK * 1.0 * armBoost, baseD);
  }

  /**
   * Torque-capped spring-damped weapon control:
   * Heavy weapons (Greatsword, Tower Mace) visibly lag behind the mouse cursor and build
   * dramatic angular momentum when whipped, while Daggers snap instantaneously!
   */
  private applyWeaponAimControl(input: KnightInput): void {
    if (!this.weapon || this.stiffness < 0.35 || this.state === 'LEDGE_CLING') return;

    const w = this.weapon;
    const spec = w.spec;
    const wBody = w.body;
    const s = this.scale;

    const shoulderPos = getBodyPointWorld(this.limbs.torso.body, { x: 0.1 * s, y: -0.14 * s });
    const dx = input.aimWorldX - shoulderPos.x;
    const dy = input.aimWorldY - shoulderPos.y;
    const aimAngle = Math.atan2(dy, dx);

    const holdMult = input.primaryHold ? 1.48 : 1.0;
    const stiffnessScale = this.stiffness * holdMult * s;

    // Angular PD torque trying to align weapon blade with mouse aim vector
    const curAngle = normalizeAngle(wBody.rotation());
    const angleErr = normalizeAngle(aimAngle - curAngle);
    const angVel = wBody.angvel();

    const maxT = spec.maxAimTorque * stiffnessScale;
    const rawTorque = (angleErr * 44 - angVel * 5.2) * stiffnessScale;
    const appliedTorque = clamp(rawTorque, -maxT, maxT);
    applyStepTorque(wBody, appliedTorque);

    // Subtle tip pull along aim vector for crisp sweeping swings, capped by maxAimForce
    const reach = Math.min(Math.hypot(dx, dy), 0.72 * s + spec.length * 0.45);
    const targetTipX = shoulderPos.x + Math.cos(aimAngle) * reach;
    const targetTipY = shoulderPos.y + Math.sin(aimAngle) * reach;
    const wPos = wBody.translation();
    const wVel = wBody.linvel();
    const fx = clamp(((targetTipX - wPos.x) * 48 - wVel.x * 6.5) * stiffnessScale, -spec.maxAimForce * holdMult, spec.maxAimForce * holdMult);
    const fy = clamp(((targetTipY - wPos.y) * 48 - wVel.y * 6.5) * stiffnessScale, -spec.maxAimForce * holdMult, spec.maxAimForce * holdMult);
    applyStepForce(wBody, fx * 0.38, fy * 0.38);

    // Equal-and-opposite partial counter-torque on torso so heavy swings visibly pull the knight!
    const heavyRatio = clamp(spec.mass / 7.0, 0.08, 0.7);
    applyStepTorque(this.limbs.torso.body, -appliedTorque * heavyRatio * 0.32);
  }

  public dispose(): void {
    this.releaseLedge();
    this.releaseGrab({ x: 0, y: 0 }, 0);
    for (const limb of Object.values(this.limbs)) {
      this.physics.removeBody(limb.body);
    }
  }
}
