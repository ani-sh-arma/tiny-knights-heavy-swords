import RAPIER from '@dimforge/rapier2d-compat';
import {
  CG_ALL,
  CG_WORLD,
  FIXED_DT,
  GRAVITY_Y,
  makeCollisionGroups,
  type ColliderMeta,
  type PlatformDef,
  type LedgePoint,
  type Vec2,
} from '../types.ts';

let rapierInitialized = false;

export async function initRapier(): Promise<typeof RAPIER> {
  if (!rapierInitialized) {
    await RAPIER.init();
    rapierInitialized = true;
  }
  return RAPIER;
}

export interface ContactImpulseRecord {
  handle1: number;
  handle2: number;
  meta1: ColliderMeta | undefined;
  meta2: ColliderMeta | undefined;
  forceMagnitude: number;
  maxForceMagnitude: number;
  forceX: number;
  forceY: number;
  dirX: number;
  dirY: number;
}

export interface CollisionPairRecord {
  handle1: number;
  handle2: number;
  meta1: ColliderMeta | undefined;
  meta2: ColliderMeta | undefined;
  started: boolean;
}

export interface StaticPlatform {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  def: PlatformDef;
}

/**
 * Wrapper around Rapier2D World running at fixed 120 Hz with clean collider metadata,
 * collision/contact force draining, raycasting, and deterministic full disposal.
 */
export class PhysicsWorld {
  public readonly rapier: typeof RAPIER;
  public readonly world: RAPIER.World;
  public readonly eventQueue: RAPIER.EventQueue;
  public readonly colliderMeta = new Map<number, ColliderMeta>();
  public readonly platforms: StaticPlatform[] = [];
  public readonly ledges: LedgePoint[] = [];

  public simTime = 0;
  public stepCount = 0;
  private disposed = false;

  constructor(rapier: typeof RAPIER, gravityY = GRAVITY_Y) {
    this.rapier = rapier;
    this.world = new rapier.World({ x: 0, y: gravityY });
    this.world.timestep = FIXED_DT;
    // Extra solver iterations keep stacked bodies & heavy weapon revolute joints crisp
    this.world.numSolverIterations = 8;
    this.eventQueue = new rapier.EventQueue(true);
  }

  public registerCollider(collider: RAPIER.Collider, meta: ColliderMeta): void {
    this.colliderMeta.set(collider.handle, meta);
  }

  public unregisterCollider(handle: number): void {
    this.colliderMeta.delete(handle);
  }

  public getMeta(handle: number): ColliderMeta | undefined {
    return this.colliderMeta.get(handle);
  }

  public addStaticPlatform(def: PlatformDef): StaticPlatform {
    const R = this.rapier;
    const bodyDesc = R.RigidBodyDesc.fixed()
      .setTranslation(def.x, def.y)
      .setRotation(def.angle ?? 0);
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = R.ColliderDesc.cuboid(def.w * 0.5, def.h * 0.5)
      .setFriction(def.material === 'metal' ? 0.75 : 0.95)
      .setRestitution(0.08)
      .setCollisionGroups(makeCollisionGroups(CG_WORLD, CG_ALL))
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(12.0);
    const collider = this.world.createCollider(colDesc, body);
    this.registerCollider(collider, { kind: 'world', material: def.material });

    const platform: StaticPlatform = { body, collider, def };
    this.platforms.push(platform);

    if (def.ledges && (def.angle ?? 0) === 0) {
      for (const side of def.ledges) {
        this.ledges.push({
          x: side === 'left' ? def.x - def.w * 0.5 : def.x + def.w * 0.5,
          y: def.y - def.h * 0.5,
          side,
        });
      }
    }

    return platform;
  }

  /**
   * Advances physics by exactly one 120 Hz fixed step and drains events.
   */
  public step(
    onCollision?: (rec: CollisionPairRecord) => void,
    onContactForce?: (rec: ContactImpulseRecord) => void,
  ): void {
    if (this.disposed) return;

    this.world.step(this.eventQueue);
    this.simTime += FIXED_DT;
    this.stepCount += 1;

    this.eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (onCollision) {
        onCollision({
          handle1: h1,
          handle2: h2,
          meta1: this.colliderMeta.get(h1),
          meta2: this.colliderMeta.get(h2),
          started,
        });
      }
    });

    this.eventQueue.drainContactForceEvents((ev) => {
      if (onContactForce) {
        const h1 = ev.collider1();
        const h2 = ev.collider2();
        const total = ev.totalForce();
        const dir = ev.maxForceDirection();
        onContactForce({
          handle1: h1,
          handle2: h2,
          meta1: this.colliderMeta.get(h1),
          meta2: this.colliderMeta.get(h2),
          forceMagnitude: ev.totalForceMagnitude(),
          maxForceMagnitude: ev.maxForceMagnitude(),
          forceX: total.x,
          forceY: total.y,
          dirX: dir.x,
          dirY: dir.y,
        });
      }
    });
  }

  /**
   * Raycast against specified collision filter groups.
   */
  public castRay(
    origin: Vec2,
    dir: Vec2,
    maxDist: number,
    filterGroups: number,
    excludeBody?: RAPIER.RigidBody,
  ): { toi: number; point: Vec2; colliderHandle: number; meta: ColliderMeta | undefined } | null {
    if (this.disposed) return null;
    const R = this.rapier;
    const ray = new R.Ray(origin, dir);
    const hit = this.world.castRay(
      ray,
      maxDist,
      true,
      undefined,
      filterGroups,
      undefined,
      excludeBody,
    );
    if (!hit) return null;
    const toi = hit.timeOfImpact;
    return {
      toi,
      point: {
        x: origin.x + dir.x * toi,
        y: origin.y + dir.y * toi,
      },
      colliderHandle: hit.collider.handle,
      meta: this.colliderMeta.get(hit.collider.handle),
    };
  }

  public removeBody(body: RAPIER.RigidBody): void {
    if (this.disposed) return;
    if (!this.world.bodies.contains(body.handle)) return;
    const numCols = body.numColliders();
    for (let i = 0; i < numCols; i++) {
      const col = body.collider(i);
      this.colliderMeta.delete(col.handle);
    }
    this.world.removeRigidBody(body);
  }

  public removeJoint(joint: RAPIER.ImpulseJoint): void {
    if (this.disposed) return;
    if (!this.world.impulseJoints.contains(joint.handle)) return;
    this.world.removeImpulseJoint(joint, true);
  }

  public get bodyCount(): number {
    return this.disposed ? 0 : this.world.bodies.len();
  }

  public get colliderCount(): number {
    return this.disposed ? 0 : this.world.colliders.len();
  }

  public get jointCount(): number {
    return this.disposed ? 0 : this.world.impulseJoints.len();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.colliderMeta.clear();
    this.platforms.length = 0;
    this.ledges.length = 0;
    this.eventQueue.free();
    this.world.free();
  }
}
