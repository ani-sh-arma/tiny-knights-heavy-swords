import type RAPIER from '@dimforge/rapier2d-compat';
import {
  CG_ALL,
  CG_PROJECTILE,
  CG_PROP,
  CG_WEAPON,
  CG_WORLD,
  makeCollisionGroups,
  type ExtractionZone,
  type GameEvent,
  type LootEntity,
  type OilZone,
  type PropEntity,
  type StageDef,
} from '../types.ts';
import type { PhysicsWorld } from './world.ts';

const TUNNEL_INTERVAL = 14.0;
const TUNNEL_WARN_LEAD = 2.4;
const TUNNEL_BEAM_Y = -1.65;
const TUNNEL_BEAM_WIDTH = 3.2;
const TUNNEL_BEAM_HEIGHT = 1.2; // bottom sits at -1.05m so crouching clears cleanly

export class PropManager {
  public props: PropEntity[] = [];
  public oilZones: OilZone[] = [];
  public loot: LootEntity | null = null;
  public extraction: ExtractionZone | null = null;
  public tunnelWarningActive = false;
  public tunnelWarningTimer = 0;

  private readonly physics: PhysicsWorld;
  private readonly propById = new Map<string, PropEntity>();
  private readonly propByBodyHandle = new Map<number, PropEntity>();
  private readonly auxBodies: RAPIER.RigidBody[] = [];
  private nextId = 1;
  private nextTunnelTime = TUNNEL_INTERVAL;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
  }

  private allocId(prefix: string): string {
    const id = `${prefix}_${this.nextId}`;
    this.nextId += 1;
    return id;
  }

  private registerProp(prop: PropEntity): PropEntity {
    this.props.push(prop);
    this.propById.set(prop.id, prop);
    this.propByBodyHandle.set(prop.body.handle, prop);
    return prop;
  }

  private clear(): void {
    for (const prop of this.props) {
      if (prop.ropeBodies) {
        for (const rb of prop.ropeBodies) {
          this.physics.removeBody(rb);
        }
      }
      this.physics.removeBody(prop.body);
    }
    for (const aux of this.auxBodies) {
      this.physics.removeBody(aux);
    }
    if (this.loot) {
      this.physics.removeBody(this.loot.body);
    }

    this.props = [];
    this.oilZones = [];
    this.loot = null;
    this.extraction = null;
    this.tunnelWarningActive = false;
    this.tunnelWarningTimer = 0;
    this.nextTunnelTime = TUNNEL_INTERVAL;
    this.propById.clear();
    this.propByBodyHandle.clear();
    this.auxBodies.length = 0;
  }

  public loadFromStage(stage: StageDef): void {
    this.clear();

    for (const p of stage.props) {
      switch (p.kind) {
        case 'crate':
          this.spawnCrate(p.x, p.y, p.w, p.h);
          break;
        case 'barrel':
          this.spawnBarrel(p.x, p.y, p.radius);
          break;
        case 'table':
          this.spawnTable(p.x, p.y, p.w, p.h);
          break;
        case 'chandelier':
          this.spawnChandelier(p.x, p.y, p.ropeLength);
          break;
        case 'bridge':
          this.spawnSuspensionBridge(
            p.x,
            p.y,
            p.endX ?? p.x + 8,
            p.endY ?? p.y,
            p.planks,
          );
          break;
        case 'gear':
          this.spawnClockworkGear(p.x, p.y, p.radius, p.angularSpeed, p.teeth);
          break;
        case 'pendulumBell':
          this.spawnPendulumBell(p.x, p.y, p.ropeLength, p.pendulumAmp, p.pendulumPhase);
          break;
        case 'seesaw':
          this.spawnSeesaw(p.x, p.y, p.w);
          break;
        case 'drawbridge':
          this.spawnDrawbridge(p.x, p.y, p.w, p.leverX, p.leverY);
          break;
      }
    }

    for (const z of stage.oilZones) {
      this.oilZones.push({
        id: this.allocId('oil'),
        x: z.x,
        y: z.y,
        width: z.width,
        height: z.height,
      });
    }

    this.spawnLoot(stage.loot);
    this.extraction = stage.extraction;
    this.nextTunnelTime = this.physics.simTime + TUNNEL_INTERVAL;
  }

  public spawnCrate(x: number, y: number, w = 0.85, h = 0.85): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('crate');
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y)
        .setLinearDamping(0.25)
        .setAngularDamping(0.4),
    );
    const mass = Math.max(3, w * h * 8);
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(w * 0.5, h * 0.5)
        .setMass(mass)
        .setFriction(0.78)
        .setRestitution(0.12)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(18.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'crate' });

    return this.registerProp({
      id,
      kind: 'crate',
      body,
      colliders: [col],
      width: w,
      height: h,
      hp: 45,
      maxHp: 45,
      broken: false,
      material: 'wood',
    });
  }

  public spawnBarrel(x: number, y: number, radius = 0.48): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('barrel');
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y)
        .setLinearDamping(0.05)
        .setAngularDamping(0.08),
    );
    const mass = Math.max(6, Math.PI * radius * radius * 16);
    const col = this.physics.world.createCollider(
      R.ColliderDesc.ball(radius)
        .setMass(mass)
        .setFriction(0.62)
        .setRestitution(0.18)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(20.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'barrel' });

    return this.registerProp({
      id,
      kind: 'barrel',
      body,
      colliders: [col],
      width: radius * 2,
      height: radius * 2,
      radius,
      hp: 75,
      maxHp: 75,
      broken: false,
      material: 'wood',
    });
  }

  public spawnTable(x: number, y: number, w = 2.6, h = 0.82): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('table');
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y)
        .setLinearDamping(0.25)
        .setAngularDamping(0.5),
    );
    const mass = Math.max(14, w * h * 11);
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(w * 0.5, h * 0.5)
        .setMass(mass)
        .setFriction(0.84)
        .setRestitution(0.06)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(24.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'table' });

    return this.registerProp({
      id,
      kind: 'table',
      body,
      colliders: [col],
      width: w,
      height: h,
      hp: 120,
      maxHp: 120,
      broken: false,
      material: 'wood',
    });
  }

  public spawnChandelier(anchorX: number, anchorY: number, ropeLength = 3.2): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('chandelier');
    const linkCount = Math.max(4, Math.min(6, Math.round(ropeLength / 0.6)));
    const segLen = ropeLength / linkCount;
    const linkRadius = 0.06;
    const linkHalfHeight = Math.max(0.08, segLen * 0.5 - linkRadius);

    const anchorBody = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(anchorX, anchorY),
    );
    this.auxBodies.push(anchorBody);

    const ropeBodies: RAPIER.RigidBody[] = [];
    const ropeJoints: RAPIER.ImpulseJoint[] = [];
    const ropeGroup = makeCollisionGroups(CG_PROP, CG_WEAPON | CG_PROJECTILE);

    for (let i = 0; i < linkCount; i++) {
      const linkY = anchorY + (i + 0.5) * segLen;
      const linkBody = this.physics.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(anchorX, linkY)
          .setLinearDamping(0.35)
          .setAngularDamping(0.6)
          .setAdditionalSolverIterations(4),
      );
      const linkCol = this.physics.world.createCollider(
        R.ColliderDesc.capsule(linkHalfHeight, linkRadius)
          .setMass(0.45)
          .setFriction(0.5)
          .setRestitution(0.05)
          .setCollisionGroups(ropeGroup)
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(2.0),
        linkBody,
      );
      this.physics.registerCollider(linkCol, { kind: 'ropeLink', propId: id, linkIndex: i });
      ropeBodies.push(linkBody);

      const prevBody = i === 0 ? anchorBody : ropeBodies[i - 1];
      const anchor1 = i === 0 ? { x: 0, y: 0 } : { x: 0, y: segLen * 0.5 };
      const joint = this.physics.world.createImpulseJoint(
        R.JointData.revolute(anchor1, { x: 0, y: -segLen * 0.5 }),
        prevBody,
        linkBody,
        true,
      );
      joint.setContactsEnabled(false);
      ropeJoints.push(joint);
    }

    const width = 2.6;
    const height = 0.65;
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(anchorX, anchorY + ropeLength + height * 0.5)
        .setLinearDamping(0.12)
        .setAngularDamping(0.25)
        .setCcdEnabled(true)
        .setAdditionalSolverIterations(4),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(width * 0.5, height * 0.5)
        .setMass(10.0)
        .setFriction(0.65)
        .setRestitution(0.15)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(12.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'chandelier' });

    const bottomJoint = this.physics.world.createImpulseJoint(
      R.JointData.revolute({ x: 0, y: segLen * 0.5 }, { x: 0, y: -height * 0.5 }),
      ropeBodies[linkCount - 1],
      body,
      true,
    );
    bottomJoint.setContactsEnabled(false);
    ropeJoints.push(bottomJoint);

    const prop: PropEntity = {
      id,
      kind: 'chandelier',
      body,
      colliders: [col],
      width,
      height,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'metal',
      ropeBodies,
      ropeJoints,
      ropeSevered: false,
      anchorPos: { x: anchorX, y: anchorY },
    };

    for (const rb of ropeBodies) {
      this.propByBodyHandle.set(rb.handle, prop);
    }
    return this.registerProp(prop);
  }

  public severRope(propId: string, linkIndex: number): GameEvent | null {
    const prop = this.propById.get(propId);
    if (
      !prop ||
      prop.kind !== 'chandelier' ||
      prop.ropeSevered ||
      !prop.ropeJoints ||
      prop.ropeJoints.length === 0
    ) {
      return null;
    }

    const idx = Math.max(0, Math.min(prop.ropeJoints.length - 1, linkIndex));
    const linkBody =
      prop.ropeBodies && prop.ropeBodies.length > 0
        ? prop.ropeBodies[Math.min(idx, prop.ropeBodies.length - 1)]
        : undefined;
    const snapPos = linkBody
      ? linkBody.translation()
      : (prop.anchorPos ?? prop.body.translation());

    this.physics.removeJoint(prop.ropeJoints[idx]);
    prop.ropeSevered = true;
    prop.body.wakeUp();
    if (prop.ropeBodies) {
      for (const rb of prop.ropeBodies) {
        rb.wakeUp();
      }
    }

    return {
      type: 'ropeSnap',
      x: snapPos.x,
      y: snapPos.y,
      intensity: 1.0,
      label: 'SNIP!',
      points: 150,
    };
  }

  public spawnSuspensionBridge(
    startX: number,
    startY: number,
    endX: number,
    endY: number,
    planks = 10,
  ): PropEntity[] {
    const R = this.physics.rapier;
    const dx = endX - startX;
    const dy = endY - startY;
    const totalLen = Math.max(1.0, Math.hypot(dx, dy));
    const angle = Math.atan2(dy, dx);
    const count = Math.max(2, planks);
    const plankLen = totalLen / count;
    const plankH = 0.24;

    const startPost = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(startX, startY),
    );
    const endPost = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(endX, endY),
    );
    this.auxBodies.push(startPost, endPost);

    const created: PropEntity[] = [];
    for (let i = 0; i < count; i++) {
      const id = this.allocId('bridgePlank');
      const t = (i + 0.5) / count;
      const px = startX + dx * t;
      const py = startY + dy * t;

      const body = this.physics.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(px, py)
          .setRotation(angle)
          .setLinearDamping(0.35)
          .setAngularDamping(1.2)
          .setAdditionalSolverIterations(4),
      );
      const col = this.physics.world.createCollider(
        R.ColliderDesc.cuboid(plankLen * 0.51, plankH * 0.5)
          .setMass(4.5)
          .setFriction(0.92)
          .setRestitution(0.04)
          .setCollisionGroups(makeCollisionGroups(CG_WORLD, CG_ALL))
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(20.0),
        body,
      );
      this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'bridgePlank' });

      const prop = this.registerProp({
        id,
        kind: 'bridgePlank',
        body,
        colliders: [col],
        width: plankLen,
        height: plankH,
        hp: 9999,
        maxHp: 9999,
        broken: false,
        material: 'wood',
      });
      created.push(prop);

      const prevBody = i === 0 ? startPost : created[i - 1].body;
      const anchor1 = i === 0 ? { x: 0, y: 0 } : { x: plankLen * 0.5, y: 0 };
      const joint = this.physics.world.createImpulseJoint(
        R.JointData.revolute(anchor1, { x: -plankLen * 0.5, y: 0 }),
        prevBody,
        body,
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      joint.setLimits(-0.45, 0.45);
      joint.setContactsEnabled(false);
    }

    const endJoint = this.physics.world.createImpulseJoint(
      R.JointData.revolute({ x: plankLen * 0.5, y: 0 }, { x: 0, y: 0 }),
      created[created.length - 1].body,
      endPost,
      true,
    ) as RAPIER.RevoluteImpulseJoint;
    endJoint.setLimits(-0.45, 0.45);
    endJoint.setContactsEnabled(false);

    return created;
  }

  public spawnClockworkGear(
    x: number,
    y: number,
    radius = 2.1,
    angularSpeed = 0.55,
    teeth = 10,
  ): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('gear');
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y),
    );
    const groups = makeCollisionGroups(CG_WORLD, CG_ALL);
    const colliders: RAPIER.Collider[] = [];

    const discRadius = radius * 0.86;
    const discCol = this.physics.world.createCollider(
      R.ColliderDesc.ball(discRadius)
        .setFriction(0.9)
        .setRestitution(0.08)
        .setCollisionGroups(groups)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(14.0),
      body,
    );
    this.physics.registerCollider(discCol, { kind: 'prop', propId: id, propKind: 'gear' });
    colliders.push(discCol);

    const toothCount = Math.max(4, teeth);
    const toothHalfRadial = radius * 0.2;
    const toothHalfTangential = Math.max(0.14, (Math.PI * 2 * radius) / (toothCount * 4.2));
    for (let i = 0; i < toothCount; i++) {
      const a = (i / toothCount) * Math.PI * 2;
      const toothCol = this.physics.world.createCollider(
        R.ColliderDesc.cuboid(toothHalfRadial, toothHalfTangential)
          .setTranslation(Math.cos(a) * discRadius, Math.sin(a) * discRadius)
          .setRotation(a)
          .setFriction(0.9)
          .setRestitution(0.08)
          .setCollisionGroups(groups)
          .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(14.0),
        body,
      );
      this.physics.registerCollider(toothCol, { kind: 'prop', propId: id, propKind: 'gear' });
      colliders.push(toothCol);
    }

    return this.registerProp({
      id,
      kind: 'gear',
      body,
      colliders,
      width: radius * 2,
      height: radius * 2,
      radius,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'gear',
      angularSpeed,
      gearTeeth: toothCount,
    });
  }

  public spawnPendulumBell(
    pivotX: number,
    pivotY: number,
    length = 4.2,
    amp = 0.62,
    phase = 0,
  ): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('bell');
    const initAngle = Math.sin(phase) * amp;
    const initX = pivotX + Math.sin(initAngle) * length;
    const initY = pivotY + Math.cos(initAngle) * length;

    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(initX, initY)
        .setRotation(-initAngle),
    );
    const groups = makeCollisionGroups(CG_PROP, CG_ALL);
    const width = 1.6;
    const height = 1.8;

    const domeCol = this.physics.world.createCollider(
      R.ColliderDesc.ball(0.66)
        .setTranslation(0, -0.2)
        .setFriction(0.4)
        .setRestitution(0.35)
        .setCollisionGroups(groups)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(8.0),
      body,
    );
    const rimCol = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(width * 0.5, 0.42)
        .setTranslation(0, 0.45)
        .setFriction(0.4)
        .setRestitution(0.35)
        .setCollisionGroups(groups)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(8.0),
      body,
    );
    this.physics.registerCollider(domeCol, { kind: 'prop', propId: id, propKind: 'pendulumBell' });
    this.physics.registerCollider(rimCol, { kind: 'prop', propId: id, propKind: 'pendulumBell' });

    return this.registerProp({
      id,
      kind: 'pendulumBell',
      body,
      colliders: [domeCol, rimCol],
      width,
      height,
      radius: 0.85,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'metal',
      bellPivot: { x: pivotX, y: pivotY },
      bellLength: length,
      pendulumAmp: amp,
      pendulumPhase: phase,
    });
  }

  public spawnSeesaw(x: number, y: number, w = 5.4): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('seesaw');
    const h = 0.28;

    const fulcrum = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(x, y),
    );
    this.auxBodies.push(fulcrum);

    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y)
        .setLinearDamping(0.2)
        .setAngularDamping(0.45)
        .setAdditionalSolverIterations(4),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(w * 0.5, h * 0.5)
        .setMass(18.0)
        .setFriction(0.88)
        .setRestitution(0.08)
        .setCollisionGroups(makeCollisionGroups(CG_WORLD, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(16.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'seesaw' });

    const joint = this.physics.world.createImpulseJoint(
      R.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: 0 }),
      fulcrum,
      body,
      true,
    ) as RAPIER.RevoluteImpulseJoint;
    joint.setLimits(-0.52, 0.52);
    joint.setContactsEnabled(false);

    return this.registerProp({
      id,
      kind: 'seesaw',
      body,
      colliders: [col],
      width: w,
      height: h,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'wood',
    });
  }

  public spawnDrawbridge(
    x: number,
    y: number,
    w = 4.6,
    leverX?: number,
    leverY?: number,
  ): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('drawbridge');
    const h = 0.34;

    const hingeAnchor = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(x - w * 0.5, y),
    );
    this.auxBodies.push(hingeAnchor);

    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y)
        .setLinearDamping(0.15)
        .setAngularDamping(0.35)
        .setAdditionalSolverIterations(4),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(w * 0.5, h * 0.5)
        .setMass(28.0)
        .setFriction(0.9)
        .setRestitution(0.06)
        .setCollisionGroups(makeCollisionGroups(CG_WORLD, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(16.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'drawbridge' });

    const hingeJoint = this.physics.world.createImpulseJoint(
      R.JointData.revolute({ x: 0, y: 0 }, { x: -w * 0.5, y: 0 }),
      hingeAnchor,
      body,
      true,
    ) as RAPIER.RevoluteImpulseJoint;
    hingeJoint.setLimits(-1.4, 1.4);
    hingeJoint.setContactsEnabled(false);

    const lockJoint = this.physics.world.createImpulseJoint(
      R.JointData.fixed({ x: w * 0.5, y: 0 }, 0, { x: 0, y: 0 }, 0),
      hingeAnchor,
      body,
      true,
    );
    lockJoint.setContactsEnabled(false);

    const bridge = this.registerProp({
      id,
      kind: 'drawbridge',
      body,
      colliders: [col],
      width: w,
      height: h,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'wood',
      drawbridgeJoint: lockJoint,
      drawbridgeDropped: false,
      anchorPos: { x: x - w * 0.5, y },
    });

    const lx = leverX ?? x - w * 0.5 - 1.2;
    const ly = leverY ?? y - 0.55;
    const leverId = this.allocId('lever');
    const leverBody = this.physics.world.createRigidBody(
      R.RigidBodyDesc.fixed().setTranslation(lx, ly),
    );
    const leverCol = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(0.35, 0.55)
        .setSensor(true)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS),
      leverBody,
    );
    this.physics.registerCollider(leverCol, { kind: 'prop', propId: leverId, propKind: 'lever' });

    this.registerProp({
      id: leverId,
      kind: 'lever',
      body: leverBody,
      colliders: [leverCol],
      width: 0.7,
      height: 1.1,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'metal',
      linkedPropId: bridge.id,
      leverTriggered: false,
    });

    return bridge;
  }

  public triggerLever(leverPropId: string): GameEvent | null {
    const lever = this.propById.get(leverPropId);
    if (!lever || lever.kind !== 'lever' || lever.leverTriggered || !lever.linkedPropId) {
      return null;
    }
    const bridge = this.propById.get(lever.linkedPropId);
    if (!bridge || bridge.kind !== 'drawbridge' || bridge.drawbridgeDropped) {
      return null;
    }

    lever.leverTriggered = true;
    bridge.drawbridgeDropped = true;
    if (bridge.drawbridgeJoint) {
      this.physics.removeJoint(bridge.drawbridgeJoint);
      bridge.drawbridgeJoint = null;
    }
    bridge.body.wakeUp();
    bridge.body.setAngvel(0.8, true);

    const pos = bridge.body.translation();
    return {
      type: 'drawbridgeTrip',
      x: pos.x,
      y: pos.y,
      intensity: 1.0,
      label: 'TRAP SPRUNG!',
      points: 250,
    };
  }

  public spawnHelmet(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    plumeColor: string,
  ): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('helmet');
    const radius = 0.2;
    const spinDir = Math.random() > 0.5 ? 1 : -1;
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(x, y)
        .setLinvel(vx, vy)
        .setAngvel(spinDir * (8 + Math.random() * 8))
        .setLinearDamping(0.08)
        .setAngularDamping(0.1),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.ball(radius)
        .setMass(0.7)
        .setFriction(0.55)
        .setRestitution(0.42)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_WORLD | CG_PROP)),
      body,
    );
    this.physics.registerCollider(col, { kind: 'prop', propId: id, propKind: 'helmet' });

    return this.registerProp({
      id,
      kind: 'helmet',
      body,
      colliders: [col],
      width: radius * 2,
      height: radius * 2,
      radius,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'metal',
      color,
      plumeColor,
    });
  }

  public spawnLoot(def: StageDef['loot']): LootEntity {
    const R = this.physics.rapier;
    const id = this.allocId('loot');
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(def.x, def.y)
        .setLinearDamping(0.22)
        .setAngularDamping(0.4)
        .setCcdEnabled(true),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(def.width * 0.5, def.height * 0.5)
        .setMass(def.mass)
        .setFriction(0.82)
        .setRestitution(0.12)
        .setCollisionGroups(makeCollisionGroups(CG_PROP, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(16.0),
      body,
    );
    this.physics.registerCollider(col, { kind: 'loot', lootId: id });

    const loot: LootEntity = {
      id,
      label: def.label,
      kind: def.kind,
      body,
      collider: col,
      width: def.width,
      height: def.height,
      mass: def.mass,
      integrity: 100,
      carrierKnightId: null,
      extracted: false,
      spawnPos: { x: def.x, y: def.y },
    };
    this.loot = loot;
    return loot;
  }

  private spawnTunnelBeam(stage: StageDef): PropEntity {
    const R = this.physics.rapier;
    const id = this.allocId('tunnel');
    const spawnX = stage.bounds.maxX + 6;
    const speedX = -Math.max(22, (stage.trainSpeed ?? 18) * 1.45);
    const body = this.physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(spawnX, TUNNEL_BEAM_Y),
    );
    const col = this.physics.world.createCollider(
      R.ColliderDesc.cuboid(TUNNEL_BEAM_WIDTH * 0.5, TUNNEL_BEAM_HEIGHT * 0.5)
        .setFriction(0.3)
        .setRestitution(0.35)
        .setCollisionGroups(makeCollisionGroups(CG_WORLD, CG_ALL))
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(10.0),
      body,
    );
    this.physics.registerCollider(col, {
      kind: 'world',
      material: 'tunnel',
      isTunnelBeam: true,
    });

    return this.registerProp({
      id,
      kind: 'tunnelSign',
      body,
      colliders: [col],
      width: TUNNEL_BEAM_WIDTH,
      height: TUNNEL_BEAM_HEIGHT,
      hp: 9999,
      maxHp: 9999,
      broken: false,
      material: 'tunnel',
      speedX,
      warningIssued: true,
    });
  }

  public damageProp(
    propId: string,
    damage: number,
    impactX: number,
    impactY: number,
  ): GameEvent | null {
    const prop = this.propById.get(propId);
    if (!prop || prop.broken) return null;

    if (prop.kind === 'lever') {
      return this.triggerLever(propId);
    }

    if (prop.kind !== 'crate' && prop.kind !== 'table' && prop.kind !== 'barrel') {
      return null;
    }

    prop.hp = Math.max(0, prop.hp - damage);
    if (prop.hp > 0) return null;

    prop.broken = true;
    this.propByBodyHandle.delete(prop.body.handle);
    this.physics.removeBody(prop.body);

    return {
      type: 'crateBreak',
      x: impactX,
      y: impactY,
      intensity: prop.kind === 'table' ? 1.0 : prop.kind === 'barrel' ? 0.9 : 0.75,
      label: prop.kind === 'table' ? 'SMASH!' : prop.kind === 'barrel' ? 'BURST!' : 'CRACK!',
      points: prop.kind === 'table' ? 120 : 60,
      material: prop.material,
    };
  }

  public damageLoot(amount: number): void {
    if (!this.loot) return;
    this.loot.integrity = Math.max(15, Math.min(100, this.loot.integrity - amount));
  }

  public isPointInOil(x: number, y: number): boolean {
    for (const z of this.oilZones) {
      if (Math.abs(x - z.x) <= z.width * 0.5 && Math.abs(y - z.y) <= z.height * 0.5) {
        return true;
      }
    }
    return false;
  }

  public isLootInExtraction(): boolean {
    if (!this.loot || !this.extraction) return false;
    if (!this.loot.body.isValid()) return false;
    const pos = this.loot.body.translation();
    const ext = this.extraction;
    return Math.abs(pos.x - ext.x) <= ext.width * 0.5 && Math.abs(pos.y - ext.y) <= ext.height * 0.5;
  }

  public update(
    dt: number,
    simTime: number,
    stage: StageDef,
    emitEvent: (ev: GameEvent) => void,
  ): void {
    const abyssY = stage.bounds.killY + 6;
    const removeIds = new Set<string>();

    for (const prop of this.props) {
      if (prop.broken) continue;

      if (prop.kind === 'gear') {
        const nextAngle = prop.body.rotation() + (prop.angularSpeed ?? 0) * dt;
        prop.body.setNextKinematicRotation(nextAngle);
        continue;
      }

      if (prop.kind === 'pendulumBell') {
        if (prop.bellPivot && prop.bellLength !== undefined) {
          const amp = prop.pendulumAmp ?? 0.62;
          const phase = prop.pendulumPhase ?? 0;
          const angle = Math.sin(simTime * 1.9 + phase) * amp;
          const bx = prop.bellPivot.x + Math.sin(angle) * prop.bellLength;
          const by = prop.bellPivot.y + Math.cos(angle) * prop.bellLength;
          prop.body.setNextKinematicTranslation({ x: bx, y: by });
          prop.body.setNextKinematicRotation(-angle);
        }
        continue;
      }

      if (prop.kind === 'tunnelSign') {
        const pos = prop.body.translation();
        const nextX = pos.x + (prop.speedX ?? -26) * dt;
        prop.body.setNextKinematicTranslation({ x: nextX, y: pos.y });
        if (nextX < stage.bounds.minX - 6) {
          prop.broken = true;
          this.propByBodyHandle.delete(prop.body.handle);
          this.physics.removeBody(prop.body);
          removeIds.add(prop.id);
        }
        continue;
      }

      if (prop.kind !== 'lever' && prop.body.isValid()) {
        if (prop.body.translation().y > abyssY) {
          prop.broken = true;
          this.propByBodyHandle.delete(prop.body.handle);
          if (prop.ropeBodies) {
            for (const rb of prop.ropeBodies) {
              this.propByBodyHandle.delete(rb.handle);
              this.physics.removeBody(rb);
            }
          }
          this.physics.removeBody(prop.body);
          removeIds.add(prop.id);
        }
      }
    }

    if (removeIds.size > 0) {
      this.props = this.props.filter((p) => !removeIds.has(p.id));
      for (const id of removeIds) {
        this.propById.delete(id);
      }
    }

    if (stage.trainSpeed && stage.trainSpeed > 0) {
      const timeUntilBeam = this.nextTunnelTime - simTime;
      if (timeUntilBeam <= TUNNEL_WARN_LEAD && timeUntilBeam > 0) {
        if (!this.tunnelWarningActive) {
          this.tunnelWarningActive = true;
          emitEvent({
            type: 'tunnelWarn',
            x: stage.bounds.maxX - 2,
            y: TUNNEL_BEAM_Y,
            intensity: 1.0,
            label: 'TUNNEL! DUCK!',
          });
        }
        this.tunnelWarningTimer = timeUntilBeam;
      } else if (timeUntilBeam <= 0) {
        this.spawnTunnelBeam(stage);
        this.tunnelWarningActive = false;
        this.tunnelWarningTimer = 0;
        this.nextTunnelTime = simTime + TUNNEL_INTERVAL;
      } else {
        this.tunnelWarningActive = false;
        this.tunnelWarningTimer = 0;
      }
    } else {
      this.tunnelWarningActive = false;
      this.tunnelWarningTimer = 0;
    }

    if (this.loot && !this.loot.extracted && this.loot.body.isValid()) {
      const lootPos = this.loot.body.translation();
      if (lootPos.y > abyssY) {
        this.damageLoot(15);
        this.loot.body.setTranslation(this.loot.spawnPos, true);
        this.loot.body.setLinvel({ x: 0, y: 0 }, true);
        this.loot.body.setAngvel(0, true);
        this.loot.body.setRotation(0, true);
        this.loot.carrierKnightId = null;
        emitEvent({
          type: 'lootDrop',
          x: this.loot.spawnPos.x,
          y: this.loot.spawnPos.y,
          intensity: 0.7,
          label: 'LOOT SAVED!',
        });
      }
    }
  }

  public getPropById(id: string): PropEntity | undefined {
    return this.propById.get(id);
  }

  public getPropByBodyHandle(handle: number): PropEntity | undefined {
    return this.propByBodyHandle.get(handle);
  }
}
