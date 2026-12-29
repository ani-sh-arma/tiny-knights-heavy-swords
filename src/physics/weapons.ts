import type RAPIER from '@dimforge/rapier2d-compat';
import {
  CG_ALL,
  CG_PROJECTILE,
  CG_PROP,
  CG_WEAPON,
  FIXED_DT,
  knightSlotBit,
  makeCollisionGroups,
  type GameEvent,
  type ProjectileEntity,
  type Vec2,
  type WeaponEntity,
  type WeaponKind,
  type WeaponSpec,
} from '../types.ts';
import type { PhysicsWorld } from './world.ts';

export const WEAPON_SPECS: Record<WeaponKind, WeaponSpec> = {
  dagger: {
    kind: 'dagger',
    label: 'Steel Dagger',
    length: 0.56,
    thickness: 0.08,
    mass: 0.65,
    gripOffset: -0.2,
    tipOffset: 0.28,
    maxAimForce: 155,
    maxAimTorque: 34,
    damageScale: 0.72,
    staggerScale: 0.55,
    bladeColor: '#E2E8F0',
    hiltColor: '#92400E',
  },
  shortsword: {
    kind: 'shortsword',
    label: 'Arming Sword',
    length: 0.98,
    thickness: 0.1,
    mass: 1.75,
    gripOffset: -0.38,
    tipOffset: 0.49,
    maxAimForce: 185,
    maxAimTorque: 48,
    damageScale: 1.0,
    staggerScale: 0.95,
    bladeColor: '#CBD5E1',
    hiltColor: '#B45309',
  },
  greatsword: {
    kind: 'greatsword',
    label: 'Royal Claymore',
    length: 1.72,
    thickness: 0.13,
    mass: 5.4,
    gripOffset: -0.68,
    tipOffset: 0.86,
    maxAimForce: 205,
    maxAimTorque: 56,
    damageScale: 1.55,
    staggerScale: 1.65,
    bladeColor: '#E2E8F0',
    hiltColor: '#F59E0B',
  },
  halberd: {
    kind: 'halberd',
    label: 'Royal Halberd',
    length: 1.98,
    thickness: 0.1,
    mass: 4.1,
    gripOffset: -0.78,
    tipOffset: 0.96,
    maxAimForce: 195,
    maxAimTorque: 50,
    damageScale: 1.32,
    staggerScale: 1.35,
    bladeColor: '#CBD5E1',
    hiltColor: '#78350F',
  },
  mace: {
    kind: 'mace',
    label: 'Flanged Mace',
    length: 1.06,
    thickness: 0.15,
    mass: 3.6,
    gripOffset: -0.4,
    tipOffset: 0.5,
    maxAimForce: 195,
    maxAimTorque: 52,
    damageScale: 1.25,
    staggerScale: 1.75,
    bladeColor: '#94A3B8',
    hiltColor: '#78350F',
  },
  tower_mace: {
    kind: 'tower_mace',
    label: 'King’s Tower Mace',
    length: 2.25,
    thickness: 0.24,
    mass: 8.8,
    gripOffset: -0.88,
    tipOffset: 1.08,
    maxAimForce: 330,
    maxAimTorque: 105,
    damageScale: 1.85,
    staggerScale: 2.1,
    bladeColor: '#FBBF24',
    hiltColor: '#7C2D12',
  },
  crossbow: {
    kind: 'crossbow',
    label: 'Heavy Crossbow',
    length: 0.72,
    thickness: 0.14,
    mass: 2.4,
    gripOffset: -0.22,
    tipOffset: 0.36,
    maxAimForce: 160,
    maxAimTorque: 40,
    damageScale: 0.65,
    staggerScale: 0.7,
    isRanged: true,
    bladeColor: '#94A3B8',
    hiltColor: '#78350F',
  },
  buckler: {
    kind: 'buckler',
    label: 'Iron Buckler',
    length: 0.56,
    thickness: 0.12,
    mass: 2.1,
    gripOffset: 0,
    tipOffset: 0.24,
    maxAimForce: 170,
    maxAimTorque: 42,
    damageScale: 0.45,
    staggerScale: 1.1,
    isShield: true,
    bladeColor: '#94A3B8',
    hiltColor: '#B45309',
  },
};

export interface KineticHitResult {
  damage: number;
  poiseDamage: number;
  staggerDuration: number;
  relativeSpeed: number;
  isHeavy: boolean;
  isCritical: boolean;
}

/**
 * Computes kinetic combat damage & stagger purely from relative collision velocity
 * and effective mass of the striking weapon or prop.
 */
export function computeKineticImpact(
  relativeSpeed: number,
  strikerMass: number,
  damageScale = 1.0,
  staggerScale = 1.0,
  isHeadshot = false,
): KineticHitResult {
  // Effective momentum proxy: heavier weapons deal dramatically more damage at the same speed,
  // while grazing low-speed taps (< 2.4 m/s) spark harmlessly.
  const minSpeed = 2.4;
  if (relativeSpeed < minSpeed) {
    return {
      damage: 0,
      poiseDamage: 0,
      staggerDuration: 0,
      relativeSpeed,
      isHeavy: false,
      isCritical: false,
    };
  }

  const effectiveSpeed = relativeSpeed - minSpeed;
  const massFactor = Math.pow(Math.max(0.5, strikerMass), 0.58);
  const kineticEnergyProxy = effectiveSpeed * (1 + effectiveSpeed * 0.09) * massFactor;

  const headMult = isHeadshot ? 1.45 : 1.0;
  const maxDmg = isHeadshot ? 98 : 72;
  const damage = Math.min(maxDmg, kineticEnergyProxy * 2.0 * damageScale * headMult);
  const poiseDamage = Math.min(100, kineticEnergyProxy * 3.1 * staggerScale * (isHeadshot ? 1.35 : 1.0));

  const isHeavy = kineticEnergyProxy >= 10.5 || damage >= 22;
  const isCritical = kineticEnergyProxy >= 18.0 || (isHeadshot && damage >= 16);

  let staggerDuration = 0;
  if (poiseDamage >= 24) {
    staggerDuration = Math.min(1.2, 0.32 + (poiseDamage - 24) * 0.012);
  }

  return {
    damage,
    poiseDamage,
    staggerDuration,
    relativeSpeed,
    isHeavy,
    isCritical,
  };
}

/**
 * Computes world-space tip velocity of a rigid body (v + omega x r).
 */
export function getBodyPointVelocity(body: RAPIER.RigidBody, localOffset: Vec2): Vec2 {
  const lv = body.linvel();
  const av = body.angvel();
  const angle = body.rotation();
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rx = localOffset.x * cos - localOffset.y * sin;
  const ry = localOffset.x * sin + localOffset.y * cos;
  return {
    x: lv.x - av * ry,
    y: lv.y + av * rx,
  };
}

export function getBodyPointWorld(body: RAPIER.RigidBody, localOffset: Vec2): Vec2 {
  const p = body.translation();
  const angle = body.rotation();
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: p.x + localOffset.x * cos - localOffset.y * sin,
    y: p.y + localOffset.x * sin + localOffset.y * cos,
  };
}

export class WeaponManager {
  public readonly physics: PhysicsWorld;
  public readonly weapons: WeaponEntity[] = [];
  public readonly projectiles: ProjectileEntity[] = [];
  private nextId = 1;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
  }

  public spawnWeapon(kind: WeaponKind, x: number, y: number, angle = 0): WeaponEntity {
    const R = this.physics.rapier;
    const spec = WEAPON_SPECS[kind];
    const id = `wpn_${this.nextId++}`;

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(x, y)
      .setRotation(angle)
      .setLinearDamping(0.35)
      .setAngularDamping(0.5)
      .setCcdEnabled(true);
    const body = this.physics.world.createRigidBody(bodyDesc);

    const area = Math.max(0.03, spec.length * spec.thickness);
    const density = spec.mass / area;

    const colDesc = spec.isShield
      ? R.ColliderDesc.cuboid(spec.thickness * 0.5, spec.length * 0.5)
      : R.ColliderDesc.cuboid(spec.length * 0.5, spec.thickness * 0.5);

    colDesc
      .setDensity(density)
      .setFriction(0.55)
      .setRestitution(spec.isShield ? 0.25 : 0.35)
      .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(8.0);

    const collider = this.physics.world.createCollider(colDesc, body);
    this.physics.registerCollider(collider, { kind: 'weapon', weaponId: id });

    const weapon: WeaponEntity = {
      id,
      kind,
      spec,
      body,
      collider,
      holderKnightId: null,
      holderSlot: null,
      handJoint: null,
      isOffHandShield: false,
      lastHitTime: -10,
      whooshCooldown: 0,
      reloadTimer: 0,
      swingTrail: [],
    };
    this.weapons.push(weapon);
    return weapon;
  }

  /**
   * Attaches a weapon to a knight's forearm via a revolute joint at the grip handle
   * and updates collision filtering so the weapon never collides with its wielder's limbs.
   */
  public equipWeapon(
    weapon: WeaponEntity,
    knightId: string,
    knightSlot: number,
    handBody: RAPIER.RigidBody,
    handAnchor: Vec2,
    isOffHandShield = false,
  ): void {
    if (weapon.handJoint) {
      this.physics.removeJoint(weapon.handJoint);
      weapon.handJoint = null;
    }

    const R = this.physics.rapier;
    const handWorld = getBodyPointWorld(handBody, handAnchor);
    const gripLocal = weapon.spec.isShield
      ? { x: 0, y: 0 }
      : { x: weapon.spec.gripOffset, y: 0 };

    // Position weapon cleanly at the hand grip
    weapon.body.setTranslation(
      {
        x: handWorld.x - gripLocal.x,
        y: handWorld.y - gripLocal.y,
      },
      true,
    );
    weapon.body.setLinvel(handBody.linvel(), true);
    weapon.body.setAngvel(0, true);

    const selfBit = knightSlotBit(knightSlot);
    weapon.collider.setCollisionGroups(makeCollisionGroups(CG_WEAPON, CG_ALL & ~selfBit));

    const jointData = R.JointData.revolute(handAnchor, gripLocal);
    const joint = this.physics.world.createImpulseJoint(jointData, handBody, weapon.body, true);

    // Give wrist a mild angular motor; main aiming torque is applied directly to the weapon body
    const rev = joint as RAPIER.RevoluteImpulseJoint;
    rev.configureMotorModel(R.MotorModel.AccelerationBased);
    rev.configureMotorPosition(0, 18, 4);

    weapon.holderKnightId = knightId;
    weapon.holderSlot = knightSlot;
    weapon.handJoint = joint;
    weapon.isOffHandShield = isOffHandShield;
  }

  /**
   * Detaches a weapon from its holder (drop or physical disarm!) and optionally flings it.
   */
  public dropWeapon(weapon: WeaponEntity, flingVel?: Vec2, spinVel?: number): void {
    if (weapon.handJoint) {
      this.physics.removeJoint(weapon.handJoint);
      weapon.handJoint = null;
    }
    weapon.holderKnightId = null;
    weapon.holderSlot = null;
    weapon.isOffHandShield = false;
    weapon.collider.setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL));

    if (flingVel) {
      weapon.body.setLinvel(flingVel, true);
    }
    if (spinVel !== undefined) {
      weapon.body.setAngvel(spinVel, true);
    }
  }

  /**
   * Fires a physical crossbow bolt from a held crossbow toward aimDir.
   */
  public fireBolt(
    weapon: WeaponEntity,
    shooterKnightId: string,
    shooterSlot: number,
    aimDir: Vec2,
    emitEvent?: (ev: GameEvent) => void,
  ): ProjectileEntity | null {
    if (!weapon.spec.isRanged || weapon.reloadTimer > 0) return null;

    const R = this.physics.rapier;
    const len = Math.hypot(aimDir.x, aimDir.y) || 1;
    const dx = aimDir.x / len;
    const dy = aimDir.y / len;
    const angle = Math.atan2(dy, dx);

    const tip = getBodyPointWorld(weapon.body, { x: weapon.spec.tipOffset + 0.18, y: 0 });
    const speed = 23.0;
    const id = `bolt_${this.nextId++}`;

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(tip.x, tip.y)
      .setRotation(angle)
      .setLinvel(dx * speed, dy * speed)
      .setGravityScale(0.28)
      .setCcdEnabled(true);
    const body = this.physics.world.createRigidBody(bodyDesc);

    const selfBit = knightSlotBit(shooterSlot);
    const colDesc = R.ColliderDesc.cuboid(0.28, 0.04)
      .setDensity(10.0)
      .setRestitution(0.45)
      .setFriction(0.2)
      .setCollisionGroups(makeCollisionGroups(CG_PROJECTILE, CG_ALL & ~selfBit))
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(2.0);
    const collider = this.physics.world.createCollider(colDesc, body);
    this.physics.registerCollider(collider, { kind: 'projectile', projectileId: id });

    // Recoil kick on the crossbow itself
    weapon.body.applyImpulse({ x: -dx * 2.5, y: -dy * 2.5 }, true);
    weapon.reloadTimer = 1.85;

    const proj: ProjectileEntity = {
      id,
      body,
      collider,
      shooterKnightId,
      shooterSlot,
      age: 0,
      maxAge: 3.5,
      parried: false,
      active: true,
    };
    this.projectiles.push(proj);

    emitEvent?.({
      type: 'boltFire',
      x: tip.x,
      y: tip.y,
      intensity: 0.85,
      knightId: shooterKnightId,
    });

    return proj;
  }

  public parryProjectile(proj: ProjectileEntity, weapon: WeaponEntity, emitEvent?: (ev: GameEvent) => void): void {
    if (!proj.active || proj.parried) return;
    proj.parried = true;
    const lv = proj.body.linvel();
    const deflectX = -lv.x * 0.95 + (Math.random() - 0.5) * 3;
    const deflectY = -lv.y * 0.7 - 4.5;
    proj.body.setLinvel({ x: deflectX, y: deflectY }, true);
    proj.body.setAngvel((Math.random() > 0.5 ? 1 : -1) * 18, true);
    // Parried bolts can now strike their original shooter too!
    proj.collider.setCollisionGroups(makeCollisionGroups(CG_PROJECTILE, CG_ALL));

    const pos = proj.body.translation();
    emitEvent?.({
      type: 'boltParry',
      x: pos.x,
      y: pos.y,
      intensity: 1.0,
      label: 'MID-AIR PARRY',
      points: 300,
      knightId: weapon.holderKnightId ?? undefined,
    });
  }

  public getWeaponById(id: string): WeaponEntity | undefined {
    return this.weapons.find((w) => w.id === id);
  }

  public getProjectileById(id: string): ProjectileEntity | undefined {
    return this.projectiles.find((p) => p.id === id);
  }

  public findNearestFreeWeapon(pos: Vec2, maxDist: number, excludeShields = true): WeaponEntity | null {
    let best: WeaponEntity | null = null;
    let bestDistSq = maxDist * maxDist;
    for (const w of this.weapons) {
      if (w.holderKnightId !== null) continue;
      if (excludeShields && w.spec.isShield) continue;
      const wp = w.body.translation();
      const dx = wp.x - pos.x;
      const dy = wp.y - pos.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = w;
      }
    }
    return best;
  }

  public update(killY: number, emitEvent?: (ev: GameEvent) => void): void {
    for (const w of this.weapons) {
      if (w.reloadTimer > 0) {
        w.reloadTimer = Math.max(0, w.reloadTimer - FIXED_DT);
      }
      if (w.whooshCooldown > 0) {
        w.whooshCooldown = Math.max(0, w.whooshCooldown - FIXED_DT);
      }

      // Update swing trail & emit whoosh for fast weapon tips
      if (w.holderKnightId && !w.spec.isShield) {
        const tipVel = getBodyPointVelocity(w.body, { x: w.spec.tipOffset, y: 0 });
        const tipSpeed = Math.hypot(tipVel.x, tipVel.y);
        if (tipSpeed > 7.5) {
          const tipPos = getBodyPointWorld(w.body, { x: w.spec.tipOffset, y: 0 });
          w.swingTrail.push({ x: tipPos.x, y: tipPos.y, alpha: Math.min(1, (tipSpeed - 6.5) / 10) });
          if (w.swingTrail.length > 9) {
            w.swingTrail.shift();
          }
          if (tipSpeed > 10.5 && w.whooshCooldown <= 0) {
            w.whooshCooldown = 0.26;
            emitEvent?.({
              type: 'whoosh',
              x: tipPos.x,
              y: tipPos.y,
              intensity: Math.min(1.2, (tipSpeed - 9) / 10 + w.spec.mass * 0.08),
            });
          }
        }
      }

      // Fade swing trail
      for (let i = w.swingTrail.length - 1; i >= 0; i--) {
        w.swingTrail[i].alpha -= FIXED_DT * 7.5;
        if (w.swingTrail[i].alpha <= 0) {
          w.swingTrail.splice(i, 1);
        }
      }
    }

    // Update projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += FIXED_DT;
      const pos = p.body.translation();
      const lv = p.body.linvel();
      if (!p.parried && Math.hypot(lv.x, lv.y) > 2.5) {
        p.body.setRotation(Math.atan2(lv.y, lv.x), true);
      }
      if (!p.active || p.age >= p.maxAge || pos.y > killY + 5) {
        this.physics.removeBody(p.body);
        this.projectiles.splice(i, 1);
      }
    }
  }
}
