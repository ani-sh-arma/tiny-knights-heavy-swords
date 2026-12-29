import { createEmptyInput, type KnightInput, type Vec2, type WeaponEntity } from '../types.ts';
import type { KnightRagdoll } from '../physics/ragdoll.ts';
import { getBodyPointVelocity, getBodyPointWorld, type WeaponManager } from '../physics/weapons.ts';

export interface GuardAIContext {
  player: KnightRagdoll;
  allKnights: KnightRagdoll[];
  weapons: WeaponManager;
  throwableProps: Array<{ id: string; x: number; y: number; mass: number }>;
  tunnelWarningActive: boolean;
  simTime: number;
  dt: number;
  onFireCrossbow: (guard: KnightRagdoll, aimDir: Vec2) => void;
  onTryPickupWeapon: (guard: KnightRagdoll, weapon: WeaponEntity) => void;
  onTryGrabProp: (guard: KnightRagdoll, propId: string) => void;
  onReleaseThrow: (guard: KnightRagdoll, aimDir: Vec2) => void;
}

type SwingPhase = 'idle' | 'windup' | 'attack' | 'recover';

interface GuardMindState {
  swingPhase: SwingPhase;
  phaseTimer: number;
  attackCooldown: number;
  comboStep: number;
  patrolDir: 1 | -1;
  patrolPauseTimer: number;
  braceTimer: number;
  braceCooldown: number;
  kickCooldown: number;
  ledgeClimbTimer: number;
  panicThrowTimer: number;
  panicThrowCooldown: number;
  pickupCooldown: number;
  emoticonCooldown: number;
  tunnelReactTimer: number;
  tunnelDelay: number;
  tunnelDistracted: boolean;
  wasTunnelWarning: boolean;
  aimLockTimer: number;
  smoothedAimX: number;
  smoothedAimY: number;
  aimInitialized: boolean;
  panicEmoteToggle: boolean;
  lastThreatX: number;
  lastThreatY: number;
  lastThreatHeavy: boolean;
}

interface IncomingThreat {
  x: number;
  y: number;
  heavy: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalize(dx: number, dy: number): Vec2 {
  const len = Math.hypot(dx, dy);
  if (len < 1e-5) return { x: 1, y: 0 };
  return { x: dx / len, y: dy / len };
}

export class GuardBrain {
  private readonly minds = new Map<string, GuardMindState>();

  public reset(): void {
    this.minds.clear();
  }

  public computeInput(guard: KnightRagdoll, ctx: GuardAIContext): KnightInput {
    const dt = Math.max(0, ctx.dt);
    const mind = this.getOrCreateMind(guard);
    const input = createEmptyInput();
    const guardPos = guard.getPosition();

    // Keep neutral aim aligned with current facing so idle/staggered guards don't flip toward world x=0
    input.aimWorldX = guardPos.x + guard.facing * 2.0;
    input.aimWorldY = guardPos.y - 0.3 * guard.scale;

    // Tick cooldown timers
    mind.attackCooldown = Math.max(0, mind.attackCooldown - dt);
    mind.braceCooldown = Math.max(0, mind.braceCooldown - dt);
    mind.kickCooldown = Math.max(0, mind.kickCooldown - dt);
    mind.panicThrowCooldown = Math.max(0, mind.panicThrowCooldown - dt);
    mind.pickupCooldown = Math.max(0, mind.pickupCooldown - dt);
    mind.emoticonCooldown = Math.max(0, mind.emoticonCooldown - dt);

    // Track tunnel warning transitions for delayed ducking / occasional distracted guard
    if (ctx.tunnelWarningActive) {
      if (!mind.wasTunnelWarning) {
        mind.wasTunnelWarning = true;
        mind.tunnelReactTimer = 0;
        mind.tunnelDelay = 0.08 + Math.random() * 0.28;
        mind.tunnelDistracted = Math.random() < 0.14;
      }
      mind.tunnelReactTimer += dt;
    } else {
      mind.wasTunnelWarning = false;
      mind.tunnelReactTimer = 0;
      mind.tunnelDistracted = false;
    }

    // 1. KO / Staggered: go neutral and limp
    if (!guard.isAlive() || guard.state === 'KO' || guard.state === 'STAGGERED' || guard.staggerTimer > 0) {
      guard.aiBehavior = 'RECOVER';
      guard.bracing = false;
      mind.braceTimer = 0;
      mind.swingPhase = 'idle';
      mind.phaseTimer = 0;
      mind.aimLockTimer = 0;
      mind.ledgeClimbTimer = 0;
      return input;
    }

    // 2. Ledge Cling: kick legs for ~1.1s so the player can stomp or toss, then vault up
    if (guard.state === 'LEDGE_CLING') {
      guard.aiBehavior = 'LEDGE_CLING';
      guard.bracing = false;
      mind.swingPhase = 'idle';
      mind.aimLockTimer = 0;
      mind.ledgeClimbTimer = Math.max(mind.ledgeClimbTimer + dt, guard.ledgeTimer);
      if (!guard.emoticon && mind.emoticonCooldown <= 0) {
        guard.setEmoticon('sweat', 1.2);
        mind.emoticonCooldown = 1.4;
      }
      input.aimWorldX = guardPos.x + (guard.ledgeSide === 'left' ? 1.5 : -1.5);
      input.aimWorldY = guardPos.y - 1.2;
      if (mind.ledgeClimbTimer >= 1.1) {
        input.jumpPressed = true;
        input.jump = true;
      }
      return input;
    }
    mind.ledgeClimbTimer = 0;

    // 3. Recovering from steep tilt: flail arms and push upright
    if (guard.state === 'RECOVERING') {
      guard.aiBehavior = 'RECOVER';
      guard.bracing = false;
      mind.swingPhase = 'idle';
      mind.aimLockTimer = 0;
      const flail = Math.sin(ctx.simTime * 14 + guard.slot);
      input.aimWorldX = guardPos.x + flail * 1.4;
      input.aimWorldY = guardPos.y - 1.2 + Math.cos(ctx.simTime * 11 + guard.slot) * 0.45;
      const tilt = guard.limbs.torso.body.rotation();
      input.moveX = clamp(-Math.sin(tilt) * 0.45, -0.5, 0.5);
      if (!guard.emoticon && mind.emoticonCooldown <= 0) {
        guard.setEmoticon('sweat', 0.9);
        mind.emoticonCooldown = 1.5;
      }
      return input;
    }

    const playerPos = ctx.player.getPosition();
    const playerTorso = ctx.player.getTorsoPos();
    const dx = playerPos.x - guardPos.x;
    const dy = playerPos.y - guardPos.y;
    const absDx = Math.abs(dx);
    const dir: 1 | -1 = dx >= 0 ? 1 : -1;

    // 4. Disarmed Panic: seek dropped weapon, grab & throw nearby props, or flee
    if (!guard.weapon) {
      guard.bracing = false;
      mind.braceTimer = 0;
      mind.swingPhase = 'idle';
      mind.phaseTimer = 0;
      mind.aimLockTimer = 0;
      this.computeDisarmedPanic(guard, mind, guardPos, playerPos, playerTorso, dir, dt, ctx, input);
      this.applyTunnelDuck(guard, mind, ctx, input);
      return input;
    }

    // 5. Brace against fast incoming player blades or bolts
    if (this.canArchetypeBrace(guard)) {
      const threat = this.detectIncomingThreat(guard, ctx);
      if (threat && mind.braceCooldown <= 0 && mind.braceTimer <= 0) {
        mind.braceTimer = guard.offHandShield ? 0.48 : guard.archetype === 'halberdier' ? 0.42 : 0.36;
        mind.braceCooldown = guard.offHandShield ? 0.72 : 1.08;
        mind.lastThreatX = threat.x;
        mind.lastThreatY = threat.y;
        mind.lastThreatHeavy = threat.heavy;
        if (mind.swingPhase === 'windup' || mind.swingPhase === 'idle') {
          mind.swingPhase = 'idle';
          mind.phaseTimer = 0;
        }
      } else if (threat && mind.braceTimer > 0) {
        mind.lastThreatX = threat.x;
        mind.lastThreatY = threat.y;
        mind.lastThreatHeavy = threat.heavy;
      }

      if (mind.braceTimer > 0) {
        mind.braceTimer = Math.max(0, mind.braceTimer - dt);
        guard.aiBehavior = 'BRACE';
        guard.bracing = true;
        input.crouch = mind.lastThreatHeavy;
        input.aimWorldX = mind.lastThreatX;
        input.aimWorldY = mind.lastThreatY;
        // Tiny planted step back against aggressive pressure while staying on platform
        if (absDx < 1.55) {
          input.moveX = this.applyEdgeAwareness(guard, -dir * 0.25, false);
        }
        this.applyTunnelDuck(guard, mind, ctx, input);
        return input;
      }
    }
    guard.bracing = false;

    // 6. Patrol when player is KO'd or outside aggro range
    const aggroRangeX =
      guard.archetype === 'giant_king' ? 24.0 : guard.archetype === 'crossbowman' ? 19.0 : 16.0;
    if (!ctx.player.isAlive() || absDx > aggroRangeX || Math.abs(dy) > 8.5) {
      this.computePatrol(guard, mind, guardPos, dt, input);
      this.applyTunnelDuck(guard, mind, ctx, input);
      return input;
    }

    // 7. Archetype-specific combat tactics
    switch (guard.archetype) {
      case 'footman':
        this.computeFootman(guard, mind, guardPos, playerTorso, absDx, dir, dt, input);
        break;
      case 'brute':
        this.computeBrute(guard, mind, guardPos, playerPos, playerTorso, absDx, dir, dt, input);
        break;
      case 'crossbowman':
        this.computeCrossbowman(guard, mind, guardPos, playerTorso, absDx, dir, dt, ctx, input);
        break;
      case 'halberdier':
        this.computeHalberdier(guard, mind, guardPos, playerPos, playerTorso, absDx, dir, dt, input);
        break;
      case 'giant_king':
        this.computeGiantKing(guard, mind, guardPos, playerPos, playerTorso, absDx, dir, dt, input);
        break;
      case 'player':
        this.computePatrol(guard, mind, guardPos, dt, input);
        break;
    }

    // 8. Tunnel duck overlay (comically skipped occasionally by distracted guards)
    this.applyTunnelDuck(guard, mind, ctx, input);
    return input;
  }

  private getOrCreateMind(guard: KnightRagdoll): GuardMindState {
    let mind = this.minds.get(guard.id);
    if (!mind) {
      const pos = guard.getPosition();
      mind = {
        swingPhase: 'idle',
        phaseTimer: 0,
        attackCooldown: 0.25 + (guard.slot % 3) * 0.14,
        comboStep: 0,
        patrolDir: guard.facing,
        patrolPauseTimer: 0,
        braceTimer: 0,
        braceCooldown: 0,
        kickCooldown: 0.4,
        ledgeClimbTimer: 0,
        panicThrowTimer: 0,
        panicThrowCooldown: 0,
        pickupCooldown: 0,
        emoticonCooldown: 0,
        tunnelReactTimer: 0,
        tunnelDelay: 0.12,
        tunnelDistracted: false,
        wasTunnelWarning: false,
        aimLockTimer: 0,
        smoothedAimX: pos.x + guard.facing * 6,
        smoothedAimY: pos.y - 0.3,
        aimInitialized: false,
        panicEmoteToggle: guard.slot % 2 === 0,
        lastThreatX: pos.x + guard.facing * 1.5,
        lastThreatY: pos.y - 0.4,
        lastThreatHeavy: false,
      };
      this.minds.set(guard.id, mind);
    }
    return mind;
  }

  private applyTunnelDuck(
    guard: KnightRagdoll,
    mind: GuardMindState,
    ctx: GuardAIContext,
    input: KnightInput,
  ): void {
    if (!ctx.tunnelWarningActive || !guard.isAlive() || !guard.grounded) return;
    if (mind.tunnelDistracted || mind.tunnelReactTimer < mind.tunnelDelay) return;

    input.crouch = true;
    const guardPos = guard.getPosition();
    // Lower raised weapons slightly so they visually tuck beneath the tunnel beam
    if (input.aimWorldY < guardPos.y - 0.55) {
      input.aimWorldY = guardPos.y - 0.15;
    }
    if (!guard.emoticon && mind.emoticonCooldown <= 0) {
      guard.setEmoticon('!', 0.7);
      mind.emoticonCooldown = 1.6;
    }
  }

  private computeDisarmedPanic(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    playerPos: Vec2,
    playerTorso: Vec2,
    dirToPlayer: 1 | -1,
    dt: number,
    ctx: GuardAIContext,
    input: KnightInput,
  ): void {
    guard.aiBehavior = 'DISARMED_PANIC';
    if (!guard.emoticon && mind.emoticonCooldown <= 0) {
      guard.setEmoticon(mind.panicEmoteToggle ? '?' : 'sweat', 1.15);
      mind.panicEmoteToggle = !mind.panicEmoteToggle;
      mind.emoticonCooldown = 1.35;
    }

    // If holding a grabbed prop, hurl it at the player!
    if (guard.grabbed && guard.grabbed.kind === 'prop') {
      mind.panicThrowTimer += dt;
      const dist = Math.abs(playerPos.x - guardPos.x);
      const targetX = playerTorso.x;
      const targetY = playerTorso.y - clamp(dist * 0.12, 0.2, 1.35);
      input.aimWorldX = targetX;
      input.aimWorldY = targetY;
      input.grabHeld = true;
      input.moveX = this.applyEdgeAwareness(guard, -dirToPlayer * 0.35, false);

      if (mind.panicThrowTimer >= 0.35) {
        const aimDir = normalize(targetX - guardPos.x, targetY - guardPos.y);
        ctx.onReleaseThrow(guard, aimDir);
        mind.panicThrowTimer = 0;
        mind.panicThrowCooldown = 1.5;
        input.grabHeld = false;
      }
      return;
    }
    mind.panicThrowTimer = 0;

    // Priority 1: sprint to nearest dropped weapon within 9.5m
    const nearestWeapon = ctx.weapons.findNearestFreeWeapon(guardPos, 9.5);
    if (nearestWeapon) {
      const wp = nearestWeapon.body.translation();
      const wdx = wp.x - guardPos.x;
      const wdy = wp.y - guardPos.y;
      const dist = Math.hypot(wdx, wdy);

      // Visually look/reach toward the dropped weapon
      input.aimWorldX = wp.x;
      input.aimWorldY = wp.y;

      if (Math.abs(wdx) > 0.25) {
        const seekDir: 1 | -1 = wdx >= 0 ? 1 : -1;
        input.moveX = this.applyEdgeAwareness(guard, seekDir * 1.0, true);
      }
      if (wdy < -0.9 && Math.abs(wdx) < 2.2 && guard.grounded) {
        input.jumpPressed = true;
        input.jump = true;
      }
      if (dist <= 1.2 && mind.pickupCooldown <= 0) {
        ctx.onTryPickupWeapon(guard, nearestWeapon);
        mind.pickupCooldown = 0.25;
      }
      return;
    }

    // Priority 2: grab a nearby throwable crate/barrel and hurl it in desperation
    if (mind.panicThrowCooldown <= 0 && ctx.throwableProps.length > 0) {
      let bestProp: { id: string; x: number; y: number; mass: number } | null = null;
      let bestDistSq = 6.0 * 6.0;
      for (const prop of ctx.throwableProps) {
        if (prop.mass > 30) continue;
        const pdx = prop.x - guardPos.x;
        const pdy = prop.y - guardPos.y;
        const d2 = pdx * pdx + pdy * pdy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestProp = prop;
        }
      }
      if (bestProp) {
        const pdx = bestProp.x - guardPos.x;
        const dist = Math.sqrt(bestDistSq);
        input.aimWorldX = bestProp.x;
        input.aimWorldY = bestProp.y;
        if (Math.abs(pdx) > 0.2) {
          input.moveX = this.applyEdgeAwareness(guard, (pdx >= 0 ? 1 : -1) * 0.95, true);
        }
        if (dist <= 1.35) {
          ctx.onTryGrabProp(guard, bestProp.id);
          mind.panicThrowTimer = 0;
          mind.panicThrowCooldown = 1.6;
        }
        return;
      }
    }

    // Priority 3: panic and flee away from the player
    guard.aiBehavior = 'FLEE';
    const fleeDir = -dirToPlayer;
    input.moveX = this.applyEdgeAwareness(guard, fleeDir * 0.95, false);
    input.aimWorldX = guardPos.x + fleeDir * 2.2;
    input.aimWorldY = guardPos.y - 0.95 + Math.sin(ctx.simTime * 15 + guard.slot) * 0.35;
  }

  private canArchetypeBrace(guard: KnightRagdoll): boolean {
    if (!guard.weapon || guard.weapon.spec.isRanged) return false;
    return (
      guard.archetype === 'footman' ||
      guard.archetype === 'halberdier' ||
      guard.archetype === 'giant_king'
    );
  }

  private detectIncomingThreat(guard: KnightRagdoll, ctx: GuardAIContext): IncomingThreat | null {
    const torsoPos = guard.getTorsoPos();

    // Check fast incoming player weapon tip within 3.2m moving toward this guard (> 7.0 m/s)
    const playerWeapon = ctx.player.weapon;
    if (
      ctx.player.isAlive() &&
      playerWeapon &&
      !playerWeapon.spec.isShield &&
      !playerWeapon.spec.isRanged
    ) {
      const tipPos = getBodyPointWorld(playerWeapon.body, { x: playerWeapon.spec.tipOffset, y: 0 });
      const tipVel = getBodyPointVelocity(playerWeapon.body, { x: playerWeapon.spec.tipOffset, y: 0 });
      const speed = Math.hypot(tipVel.x, tipVel.y);
      const toGuardX = torsoPos.x - tipPos.x;
      const toGuardY = torsoPos.y - tipPos.y;
      const dist = Math.hypot(toGuardX, toGuardY);

      if (dist < 3.2 && speed > 7.0) {
        const towardDot = toGuardX * tipVel.x + toGuardY * tipVel.y;
        if (towardDot > dist * speed * 0.12) {
          return {
            x: tipPos.x + tipVel.x * 0.04,
            y: tipPos.y + tipVel.y * 0.04,
            heavy: playerWeapon.spec.mass >= 4.0 || speed > 11.5,
          };
        }
      }
    }

    // Check active parried or enemy crossbow bolts approaching this guard
    for (const proj of ctx.weapons.projectiles) {
      if (!proj.active) continue;
      if (!proj.parried && proj.shooterKnightId === guard.id) continue;
      const bp = proj.body.translation();
      const bv = proj.body.linvel();
      const speed = Math.hypot(bv.x, bv.y);
      const toGuardX = torsoPos.x - bp.x;
      const toGuardY = torsoPos.y - bp.y;
      const dist = Math.hypot(toGuardX, toGuardY);

      if (dist < 5.0 && speed > 6.0) {
        const towardDot = toGuardX * bv.x + toGuardY * bv.y;
        if (towardDot > dist * speed * 0.25) {
          return { x: bp.x, y: bp.y, heavy: true };
        }
      }
    }

    return null;
  }

  private computePatrol(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    dt: number,
    input: KnightInput,
  ): void {
    guard.aiBehavior = 'PATROL';
    mind.swingPhase = 'idle';
    mind.phaseTimer = 0;
    mind.aimLockTimer = 0;

    if (mind.patrolPauseTimer > 0) {
      mind.patrolPauseTimer -= dt;
      input.moveX = 0;
    } else {
      if (guardPos.x <= guard.patrolMinX + 0.35 && mind.patrolDir === -1) {
        mind.patrolDir = 1;
        mind.patrolPauseTimer = 0.55;
      } else if (guardPos.x >= guard.patrolMaxX - 0.35 && mind.patrolDir === 1) {
        mind.patrolDir = -1;
        mind.patrolPauseTimer = 0.55;
      } else {
        const safeMove = this.applyEdgeAwareness(guard, mind.patrolDir * 0.42, false);
        if (safeMove === 0) {
          mind.patrolDir = mind.patrolDir === 1 ? -1 : 1;
          mind.patrolPauseTimer = 0.65;
        }
        input.moveX = safeMove;
      }
    }

    input.aimWorldX = guardPos.x + mind.patrolDir * 2.2;
    input.aimWorldY = guardPos.y - 0.45 * guard.scale;
  }

  private computeFootman(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    playerTorso: Vec2,
    absDx: number,
    dir: 1 | -1,
    dt: number,
    input: KnightInput,
  ): void {
    // Opportunistic kick when player crowds inside buckler range
    if (absDx < 1.05 && mind.kickCooldown <= 0 && mind.swingPhase !== 'attack') {
      input.kickPressed = true;
      mind.kickCooldown = 1.85;
    }

    // Balanced spacing: 1.4 - 2.1m
    let desiredMove = 0;
    if (absDx > 2.1) {
      desiredMove = dir * 0.85;
    } else if (absDx < 1.35) {
      desiredMove = -dir * 0.45;
    }

    if (mind.swingPhase === 'idle') {
      guard.aiBehavior = 'APPROACH';
      input.moveX = this.applyEdgeAwareness(guard, desiredMove, absDx > 4.0);
      // Defensive forward guard angle (keeps buckler raised toward player torso)
      input.aimWorldX = playerTorso.x;
      input.aimWorldY = guard.offHandShield ? playerTorso.y - 0.12 : playerTorso.y;

      if (absDx <= 2.35 && mind.attackCooldown <= 0) {
        mind.swingPhase = 'windup';
        mind.phaseTimer = 0.24;
      }
      return;
    }

    mind.phaseTimer -= dt;
    if (mind.swingPhase === 'windup') {
      guard.aiBehavior = 'WINDUP';
      // Diagonal high windup behind weapon shoulder
      input.aimWorldX = guardPos.x - dir * 0.55;
      input.aimWorldY = guardPos.y - 1.55;
      input.moveX = this.applyEdgeAwareness(guard, desiredMove * 0.5, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'attack';
        mind.phaseTimer = 0.28;
      }
    } else if (mind.swingPhase === 'attack') {
      guard.aiBehavior = 'ATTACK';
      input.primaryHold = true;
      // Rhythmic diagonal slash across player torso
      const slashAlt = mind.comboStep % 2 === 0 ? 0.18 : -0.35;
      input.aimWorldX = playerTorso.x + dir * 0.5;
      input.aimWorldY = playerTorso.y + slashAlt;
      input.moveX = this.applyEdgeAwareness(guard, dir * 0.32, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'idle';
        mind.comboStep++;
        mind.attackCooldown = 0.55 + (guard.slot % 3) * 0.1;
      }
    } else {
      mind.swingPhase = 'idle';
    }
  }

  private computeBrute(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    playerPos: Vec2,
    playerTorso: Vec2,
    absDx: number,
    dir: 1 | -1,
    dt: number,
    input: KnightInput,
  ): void {
    if (mind.swingPhase === 'idle') {
      guard.aiBehavior = 'APPROACH';
      if (absDx > 2.2) {
        input.moveX = this.applyEdgeAwareness(guard, dir * 0.82, true);
      } else if (absDx < 1.35) {
        input.moveX = this.applyEdgeAwareness(guard, -dir * 0.32, false);
      }
      input.aimWorldX = guardPos.x + dir * 1.4;
      input.aimWorldY = playerTorso.y - 0.3;

      if (absDx <= 2.65 && mind.attackCooldown <= 0) {
        mind.swingPhase = 'windup';
        mind.phaseTimer = 0.55;
        guard.setEmoticon('!', 0.65);
      }
      return;
    }

    mind.phaseTimer -= dt;
    if (mind.swingPhase === 'windup') {
      // Telegraphed overhead claymore windup
      guard.aiBehavior = 'WINDUP';
      input.aimWorldX = guardPos.x - dir * 0.72;
      input.aimWorldY = guardPos.y - 2.35;
      input.moveX = this.applyEdgeAwareness(guard, dir * 0.12, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'attack';
        mind.phaseTimer = 0.36;
      }
    } else if (mind.swingPhase === 'attack') {
      // Massive downward cleave carrying real claymore momentum
      guard.aiBehavior = 'ATTACK';
      input.primaryHold = true;
      input.aimWorldX = playerPos.x + dir * 0.75;
      input.aimWorldY = playerPos.y + 0.95;
      input.moveX = this.applyEdgeAwareness(guard, dir * 0.5, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'recover';
        mind.phaseTimer = 0.65;
      }
    } else {
      // Recovery pause where whiffed momentum drags the brute forward-down
      guard.aiBehavior = 'RECOVER';
      input.aimWorldX = guardPos.x + dir * 1.45;
      input.aimWorldY = guardPos.y + 0.85;
      input.moveX = 0;
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'idle';
        mind.attackCooldown = 0.35;
        mind.comboStep++;
      }
    }
  }

  private computeCrossbowman(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    playerTorso: Vec2,
    absDx: number,
    dir: 1 | -1,
    dt: number,
    ctx: GuardAIContext,
    input: KnightInput,
  ): void {
    const weapon = guard.weapon!;
    const reloading = weapon.reloadTimer > 0.2;

    // Slight ballistic drop compensation (bolt speed 23 m/s, gravityScale 0.28)
    const dropComp = clamp(absDx * absDx * 0.0085, 0, 1.2);
    const targetX = playerTorso.x;
    const targetY = playerTorso.y - dropComp;

    if (!mind.aimInitialized) {
      mind.smoothedAimX = targetX;
      mind.smoothedAimY = targetY;
      mind.aimInitialized = true;
    } else {
      const alpha = 1 - Math.exp(-dt * 9.0);
      mind.smoothedAimX += (targetX - mind.smoothedAimX) * alpha;
      mind.smoothedAimY += (targetY - mind.smoothedAimY) * alpha;
    }

    // Immediate close-range melee panic!
    if (absDx < 3.0) {
      guard.aiBehavior = 'FLEE';
      mind.aimLockTimer = 0;
      if (!guard.emoticon && mind.emoticonCooldown <= 0) {
        guard.setEmoticon('sweat', 1.0);
        mind.emoticonCooldown = 1.25;
      }
      input.moveX = this.applyEdgeAwareness(guard, -dir * 0.95, false);
      input.aimWorldX = mind.smoothedAimX;
      input.aimWorldY = mind.smoothedAimY;
      if (reloading) {
        input.crouch = true;
      }
      return;
    }

    // Reloading state: crouch low while cranking crossbow
    if (reloading) {
      guard.aiBehavior = 'RELOAD';
      mind.aimLockTimer = 0;
      input.crouch = true;
      input.aimWorldX = guardPos.x + dir * 1.45;
      input.aimWorldY = guardPos.y + 0.15;
      if (absDx < 5.5) {
        input.moveX = this.applyEdgeAwareness(guard, -dir * 0.55, false);
      }
      return;
    }

    // Maintain ideal ranged spacing: 5.5 - 10.5m
    if (absDx < 5.5) {
      input.moveX = this.applyEdgeAwareness(guard, -dir * 0.72, false);
    } else if (absDx > 10.5) {
      input.moveX = this.applyEdgeAwareness(guard, dir * 0.72, false);
    }

    input.aimWorldX = mind.smoothedAimX;
    input.aimWorldY = mind.smoothedAimY;

    if (absDx <= 13.5) {
      if (mind.aimLockTimer <= 0) {
        guard.setEmoticon('!', 0.45);
      }
      mind.aimLockTimer += dt;
      guard.aiBehavior = 'WINDUP';

      if (mind.aimLockTimer >= 0.42) {
        const torsoPos = guard.getTorsoPos();
        const aimDir = normalize(mind.smoothedAimX - torsoPos.x, mind.smoothedAimY - torsoPos.y);
        ctx.onFireCrossbow(guard, aimDir);
        mind.aimLockTimer = 0;
        guard.aiBehavior = 'ATTACK';
      }
    } else {
      mind.aimLockTimer = 0;
      guard.aiBehavior = 'APPROACH';
    }
  }

  private computeHalberdier(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    playerPos: Vec2,
    playerTorso: Vec2,
    absDx: number,
    dir: 1 | -1,
    dt: number,
    input: KnightInput,
  ): void {
    // Long polearm spacing: 2.1 - 3.2m
    let desiredMove = 0;
    if (absDx > 3.2) {
      desiredMove = dir * 0.84;
    } else if (absDx < 2.05) {
      desiredMove = -dir * 0.55;
    }

    const isLegSweep = mind.comboStep % 2 === 1;

    if (mind.swingPhase === 'idle') {
      guard.aiBehavior = 'APPROACH';
      input.moveX = this.applyEdgeAwareness(guard, desiredMove, absDx > 5.0);
      input.aimWorldX = playerTorso.x;
      input.aimWorldY = isLegSweep ? playerPos.y + 0.45 : playerTorso.y - 0.1;

      if (absDx <= 3.55 && mind.attackCooldown <= 0) {
        mind.swingPhase = 'windup';
        mind.phaseTimer = 0.28;
      }
      return;
    }

    mind.phaseTimer -= dt;
    if (mind.swingPhase === 'windup') {
      guard.aiBehavior = 'WINDUP';
      // Draw polearm back (low rear for leg sweep, chest level for mid thrust)
      input.aimWorldX = guardPos.x - dir * 0.55;
      input.aimWorldY = isLegSweep ? guardPos.y + 0.55 : guardPos.y - 0.72;
      input.moveX = this.applyEdgeAwareness(guard, desiredMove * 0.4, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'attack';
        mind.phaseTimer = 0.3;
      }
    } else if (mind.swingPhase === 'attack') {
      guard.aiBehavior = 'ATTACK';
      input.primaryHold = true;
      // Alternate mid-level thrusts with low leg-sweeping pokes to trip player
      input.aimWorldX = playerPos.x + dir * 0.85;
      input.aimWorldY = isLegSweep ? playerPos.y + 0.52 : playerTorso.y - 0.08;
      input.moveX = this.applyEdgeAwareness(guard, dir * 0.38, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'idle';
        mind.comboStep++;
        mind.attackCooldown = 0.6;
      }
    } else {
      mind.swingPhase = 'idle';
    }
  }

  private computeGiantKing(
    guard: KnightRagdoll,
    mind: GuardMindState,
    guardPos: Vec2,
    playerPos: Vec2,
    playerTorso: Vec2,
    absDx: number,
    dir: 1 | -1,
    dt: number,
    input: KnightInput,
  ): void {
    // Boss resists flinching while pressing attacks
    if (mind.swingPhase === 'windup' || mind.swingPhase === 'attack') {
      guard.poise = Math.min(guard.maxPoise, guard.poise + dt * 12);
    }

    // Boot away players who crowd directly under the Giant King's feet
    if (absDx < 1.8 && mind.kickCooldown <= 0 && mind.swingPhase !== 'attack') {
      input.kickPressed = true;
      mind.kickCooldown = 2.05;
    }

    const isOverheadSlam = mind.comboStep % 2 === 0;

    if (mind.swingPhase === 'idle') {
      guard.aiBehavior = 'APPROACH';
      if (absDx > 2.8) {
        input.moveX = this.applyEdgeAwareness(guard, dir * 0.62, true);
      } else if (absDx < 1.85) {
        input.moveX = this.applyEdgeAwareness(guard, -dir * 0.2, false);
      }
      input.aimWorldX = guardPos.x + dir * 1.9;
      input.aimWorldY = guardPos.y - 0.8;

      if (absDx <= 3.7 && mind.attackCooldown <= 0) {
        mind.swingPhase = 'windup';
        mind.phaseTimer = isOverheadSlam ? 0.66 : 0.48;
        guard.setEmoticon('!', 0.72);
      }
      return;
    }

    mind.phaseTimer -= dt;
    if (mind.swingPhase === 'windup') {
      guard.aiBehavior = 'WINDUP';
      if (isOverheadSlam) {
        // Colossal overhead tower-mace windup
        input.aimWorldX = guardPos.x - dir * 0.9;
        input.aimWorldY = guardPos.y - 3.1;
      } else {
        // Wide sweeping cleave windup
        input.aimWorldX = guardPos.x - dir * 1.65;
        input.aimWorldY = guardPos.y + 0.35;
      }
      input.moveX = this.applyEdgeAwareness(guard, dir * 0.12, false);
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'attack';
        mind.phaseTimer = isOverheadSlam ? 0.42 : 0.38;
      }
    } else if (mind.swingPhase === 'attack') {
      guard.aiBehavior = 'ATTACK';
      input.primaryHold = true;
      if (isOverheadSlam) {
        input.aimWorldX = playerPos.x + dir * 0.85;
        input.aimWorldY = playerPos.y + 1.15;
        input.moveX = this.applyEdgeAwareness(guard, dir * 0.42, false);
      } else {
        input.aimWorldX = playerPos.x + dir * 1.4;
        input.aimWorldY = playerTorso.y - 0.25;
        input.moveX = this.applyEdgeAwareness(guard, dir * 0.32, false);
      }
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'recover';
        mind.phaseTimer = isOverheadSlam ? 0.55 : 0.46;
      }
    } else {
      guard.aiBehavior = 'RECOVER';
      input.aimWorldX = guardPos.x + dir * 1.85;
      input.aimWorldY = guardPos.y + 0.75;
      input.moveX = 0;
      if (mind.phaseTimer <= 0) {
        mind.swingPhase = 'idle';
        mind.comboStep++;
        mind.attackCooldown = 0.42;
      }
    }
  }

  private applyEdgeAwareness(guard: KnightRagdoll, moveX: number, chasingHard: boolean): number {
    if (Math.abs(moveX) < 0.01) return 0;

    const pos = guard.getPosition();
    const s = guard.scale;

    // Respect patrol bounds during calm movement / patrolling
    if (!chasingHard) {
      if (moveX < 0 && pos.x <= guard.patrolMinX + 0.35) return 0;
      if (moveX > 0 && pos.x >= guard.patrolMaxX - 0.35) return 0;
    }

    // Check nearby platform ledges so guards don't casually walk into chasms
    for (const ledge of guard.physics.ledges) {
      const footY = pos.y + 0.72 * s;
      if (Math.abs(ledge.y - footY) > 0.85 * s) continue;

      if (moveX < 0 && ledge.side === 'left') {
        const distToEdge = pos.x - ledge.x;
        if (distToEdge > -0.15 && distToEdge < (chasingHard ? 0.35 : 0.85)) {
          return 0;
        }
      } else if (moveX > 0 && ledge.side === 'right') {
        const distToEdge = ledge.x - pos.x;
        if (distToEdge > -0.15 && distToEdge < (chasingHard ? 0.35 : 0.85)) {
          return 0;
        }
      }
    }

    return moveX;
  }
}
