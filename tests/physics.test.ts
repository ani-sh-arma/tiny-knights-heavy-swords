import { describe, expect, it, beforeAll } from 'vitest';
import type RAPIER from '@dimforge/rapier2d-compat';
import { initRapier, PhysicsWorld } from '../src/physics/world.ts';
import { KnightRagdoll } from '../src/physics/ragdoll.ts';
import { WeaponManager, computeKineticImpact } from '../src/physics/weapons.ts';
import { GuardBrain } from '../src/ai/guardBrain.ts';
import { GameSimulation } from '../src/game/simulation.ts';
import { STAGES } from '../src/levels/stages.ts';
import { createEmptyInput } from '../src/types.ts';

let rapier: typeof RAPIER;

beforeAll(async () => {
  rapier = await initRapier();
});

describe('Active-Ragdoll Physics & Stability', () => {
  it('stands upright stably over 300 ticks without jitter or collapse', () => {
    const physics = new PhysicsWorld(rapier);
    physics.addStaticPlatform({ x: 0, y: 0.5, w: 30, h: 1.0, material: 'stone' });

    const knight = new KnightRagdoll(physics, {
      id: 'test_stand',
      slot: 0,
      x: 0,
      y: -1.05,
      archetype: 'player',
      facing: 1,
    });

    const input = createEmptyInput();
    input.aimWorldX = 2.5;
    input.aimWorldY = -1.2;

    const pelvisYs: number[] = [];
    let maxTilt = 0;

    for (let tick = 0; tick < 300; tick++) {
      knight.step(input, 0, () => false);
      physics.step();
      if (tick >= 60) {
        const p = knight.getPosition();
        pelvisYs.push(p.y);
        const tilt = Math.abs(knight.limbs.torso.body.rotation());
        if (tilt > maxTilt) maxTilt = tilt;
      }
    }

    const minY = Math.min(...pelvisYs);
    const maxY = Math.max(...pelvisYs);

    expect(knight.grounded).toBe(true);
    expect(knight.state).toBe('STANDING');
    expect(maxTilt).toBeLessThan(0.42);
    // Settled standing pelvis height should stay smooth with minimal bounce
    expect(maxY - minY).toBeLessThan(0.28);
    expect(knight.getHeadPos().y).toBeLessThan(knight.getPosition().y - 0.45);

    physics.dispose();
  });

  it('walks smoothly forward while maintaining upright posture', () => {
    const physics = new PhysicsWorld(rapier);
    physics.addStaticPlatform({ x: 5, y: 0.5, w: 40, h: 1.0, material: 'stone' });

    const knight = new KnightRagdoll(physics, {
      id: 'test_walk',
      slot: 0,
      x: 0,
      y: -1.05,
      archetype: 'player',
      facing: 1,
    });

    const startX = knight.getPosition().x;
    for (let tick = 0; tick < 240; tick++) {
      const p = knight.getPosition();
      const input = createEmptyInput();
      input.moveX = 1;
      input.aimWorldX = p.x + 2.5;
      input.aimWorldY = p.y - 0.3;
      knight.step(input, 0, () => false);
      physics.step();
    }

    const endPos = knight.getPosition();
    expect(endPos.x - startX).toBeGreaterThan(4.0);
    expect(Math.abs(knight.limbs.torso.body.rotation())).toBeLessThan(0.6);
    expect(knight.grounded).toBe(true);

    physics.dispose();
  });
});

describe('Weapon Weight & Kinetic Combat', () => {
  it('makes a heavy Greatsword visibly lag behind a nimble Dagger during rapid aim whips', () => {
    const runSwingTest = (kind: 'dagger' | 'greatsword'): number => {
      const physics = new PhysicsWorld(rapier);
      physics.addStaticPlatform({ x: 0, y: 0.5, w: 20, h: 1.0, material: 'stone' });
      const wm = new WeaponManager(physics);
      const knight = new KnightRagdoll(physics, {
        id: `k_${kind}`,
        slot: 0,
        x: 0,
        y: -1.05,
        archetype: 'player',
        facing: 1,
      });
      const wpn = wm.spawnWeapon(kind, 0.5, -1.1, 0);
      knight.weapon = wpn;
      wm.equipWeapon(wpn, knight.id, knight.slot, knight.limbs.lowerArmR.body, knight.getWeaponHandAnchor(), false);

      // Let settle for 40 ticks pointing right (+X)
      for (let i = 0; i < 40; i++) {
        const input = createEmptyInput();
        input.aimWorldX = 4;
        input.aimWorldY = -1.1;
        knight.step(input, 0, () => false);
        physics.step();
      }
      const startAngle = wpn.body.rotation();

      // Whip aim abruptly straight up (-Y, angle = -PI/2) for 16 ticks
      for (let i = 0; i < 16; i++) {
        const input = createEmptyInput();
        input.aimWorldX = 0.2;
        input.aimWorldY = -5.0;
        knight.step(input, 0, () => false);
        physics.step();
      }
      const deltaAngle = Math.abs(wpn.body.rotation() - startAngle);
      physics.dispose();
      return deltaAngle;
    };

    const daggerDelta = runSwingTest('dagger');
    const greatswordDelta = runSwingTest('greatsword');

    expect(daggerDelta).toBeGreaterThan(greatswordDelta * 1.15);
  });

  it('scales kinetic damage and stagger cleanly with impact speed, mass, and headshots', () => {
    const glancingTap = computeKineticImpact(1.8, 2.0, 1.0, 1.0, false);
    expect(glancingTap.damage).toBe(0);
    expect(glancingTap.staggerDuration).toBe(0);

    const lightHit = computeKineticImpact(6.5, 0.65, 0.72, 0.55, false);
    const heavyCleave = computeKineticImpact(13.5, 5.4, 1.55, 1.65, false);
    const headshotCleave = computeKineticImpact(13.5, 5.4, 1.55, 1.65, true);

    expect(lightHit.damage).toBeGreaterThan(0);
    expect(heavyCleave.damage).toBeGreaterThan(lightHit.damage * 2.5);
    expect(heavyCleave.staggerDuration).toBeGreaterThan(0.35);
    expect(headshotCleave.damage).toBeGreaterThan(heavyCleave.damage);
  });

  it('triggers stagger stiffness drop, helmet pop, disarm panic, and ledge grab', () => {
    const physics = new PhysicsWorld(rapier);
    physics.addStaticPlatform({
      x: 0,
      y: 0.5,
      w: 10,
      h: 1.0,
      material: 'stone',
      ledges: ['left', 'right'],
    });
    const wm = new WeaponManager(physics);
    const brain = new GuardBrain();

    const player = new KnightRagdoll(physics, {
      id: 'player',
      slot: 0,
      x: -2,
      y: -1.05,
      archetype: 'player',
    });
    const guard = new KnightRagdoll(physics, {
      id: 'guard_1',
      slot: 1,
      x: 2,
      y: -1.05,
      archetype: 'footman',
    });
    const wpn = wm.spawnWeapon('shortsword', 2.4, -1.1);
    guard.weapon = wpn;
    wm.equipWeapon(wpn, guard.id, guard.slot, guard.limbs.lowerArmR.body, guard.getWeaponHandAnchor(), false);

    // Heavy headshot stagger + helmet pop
    const res = guard.applyHit(24, 65, 0.7, { x: 8, y: -2 }, 'head', player.id);
    expect(res.staggerTriggered).toBe(true);
    expect(res.helmetPopped).toBe(true);
    expect(guard.stiffness).toBeCloseTo(0.15, 2);
    expect(guard.state).toBe('STAGGERED');
    expect(guard.hasHelmet).toBe(false);

    // Disarm guard and confirm AI enters DISARMED_PANIC
    guard.staggerTimer = 0;
    guard.stiffness = 1.0;
    guard.state = 'STANDING';
    guard.weapon = null;
    wm.dropWeapon(wpn, { x: 3, y: -3 }, 8);

    brain.computeInput(guard, {
      player,
      allKnights: [player, guard],
      weapons: wm,
      throwableProps: [],
      tunnelWarningActive: false,
      simTime: 1.0,
      dt: 1 / 120,
      onFireCrossbow: () => {},
      onTryPickupWeapon: () => {},
      onTryGrabProp: () => {},
      onReleaseThrow: () => {},
    });
    expect(guard.aiBehavior).toBe('DISARMED_PANIC');

    // Ledge grab check: place knight falling right beside the right edge (x = 5.0, y = 0.0)
    const climber = new KnightRagdoll(physics, {
      id: 'climber',
      slot: 2,
      x: 5.35,
      y: 0.25,
      archetype: 'player',
    });
    climber.limbs.pelvis.body.setLinvel({ x: 0, y: 2.5 }, true);
    climber.step(createEmptyInput(), 0, () => false);
    expect(climber.state).toBe('LEDGE_CLING');
    expect(climber.ledgeJoint).not.toBeNull();

    physics.dispose();
  });
});

describe('Heist Encumbrance, All Stages & Zero-Leak Reset', () => {
  it('encumbers player noticeably when carrying the Solid Gold Anvil', () => {
    const sim = new GameSimulation(rapier);
    sim.loadStage(1); // Gorge of the Wobbly Bridge (Solid Gold Anvil = 15.5 kg)

    expect(sim.player.getWeightCategory()).toBe('LIGHT');
    expect(sim.props.loot).not.toBeNull();
    const anvil = sim.props.loot!;

    // Attach anvil to player off-hand
    sim.player.attachGrabbedBody(anvil.body, anvil.collider, anvil.mass, 'loot', anvil.id);
    anvil.carrierKnightId = sim.player.id;

    expect(sim.player.getWeightCategory()).toBe('OVERBURDENED');
    expect(sim.player.getHeldMassKg()).toBeGreaterThanOrEqual(15.5);
    expect(sim.isCarryingLoot()).toBe(true);

    sim.disposeWorld();
  });

  it('loads and simulates all 5 heist stages + Endless Train Roof with zero NaNs and zero leaked Rapier bodies on reset', () => {
    const sim = new GameSimulation(rapier);
    expect(STAGES.length).toBe(6);

    for (let i = 0; i < STAGES.length; i++) {
      sim.loadStage(i);
      for (let tick = 0; tick < 60; tick++) {
        sim.stepFixed(createEmptyInput(), true);
      }
      const p = sim.player.getPosition();
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(sim.physics.bodyCount).toBeGreaterThan(10);
    }

    // Repeated reset leak check on Stage 0
    sim.loadStage(0);
    const baselineBodies = sim.physics.bodyCount;
    const baselineColliders = sim.physics.colliderCount;
    const baselineJoints = sim.physics.jointCount;

    for (let r = 0; r < 5; r++) {
      sim.loadStage(0);
      for (let t = 0; t < 20; t++) {
        sim.stepFixed(createEmptyInput(), true);
      }
    }
    sim.loadStage(0);
    expect(sim.physics.bodyCount).toBe(baselineBodies);
    expect(sim.physics.colliderCount).toBe(baselineColliders);
    expect(sim.physics.jointCount).toBe(baselineJoints);

    sim.disposeWorld();
    expect(sim.physics.bodyCount).toBe(0);
    expect(sim.physics.colliderCount).toBe(0);
    expect(sim.physics.jointCount).toBe(0);
  });

  it('severs chandelier ropes, springs drawbridge levers, and completes stage on loot extraction', () => {
    const sim = new GameSimulation(rapier);
    let clearedScore: number | null = null;
    sim.setCallbacks({
      onStageClear: (score) => {
        clearedScore = score.totalScore;
      },
    });

    // Stage 0: Banquet Hall chandelier drop
    sim.loadStage(0);
    const chandelier = sim.props.props.find((p) => p.kind === 'chandelier');
    expect(chandelier).toBeDefined();
    const initialY = chandelier!.body.translation().y;
    const snapEv = sim.props.severRope(chandelier!.id, 0);
    expect(snapEv?.type).toBe('ropeSnap');
    for (let t = 0; t < 60; t++) {
      sim.stepFixed(createEmptyInput(), true);
    }
    expect(chandelier!.body.translation().y).toBeGreaterThan(initialY + 1.0);

    // Move loot into extraction zone -> stage clear!
    const loot = sim.props.loot!;
    const ext = sim.props.extraction!;
    loot.body.setTranslation({ x: ext.x, y: ext.y }, true);
    sim.stepFixed(createEmptyInput(), true);
    expect(sim.stageCleared).toBe(true);
    expect(clearedScore).toBeGreaterThan(1000);

    // Stage 4: Throne Room Vault drawbridge lever
    sim.loadStage(4);
    const lever = sim.props.props.find((p) => p.kind === 'lever');
    const drawbridge = sim.props.props.find((p) => p.kind === 'drawbridge');
    expect(lever).toBeDefined();
    expect(drawbridge).toBeDefined();
    const tripEv = sim.props.triggerLever(lever!.id);
    expect(tripEv?.type).toBe('drawbridgeTrip');
    expect(drawbridge!.drawbridgeDropped).toBe(true);

    sim.disposeWorld();
  });
});
