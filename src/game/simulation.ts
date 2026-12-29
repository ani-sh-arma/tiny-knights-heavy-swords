import type RAPIER from '@dimforge/rapier2d-compat';
import {
  FIXED_DT,
  type GameEvent,
  type HeistScore,
  type KnightInput,
  type StageDef,
  type StyleEvent,
  type WeaponEntity,
  createEmptyInput,
} from '../types.ts';
import { PhysicsWorld, type ContactImpulseRecord } from '../physics/world.ts';
import {
  WeaponManager,
  computeKineticImpact,
  getBodyPointVelocity,
  getBodyPointWorld,
} from '../physics/weapons.ts';
import { KnightRagdoll } from '../physics/ragdoll.ts';
import { PropManager } from '../physics/props.ts';
import { GuardBrain } from '../ai/guardBrain.ts';
import { STAGES, generateEndlessWave } from '../levels/stages.ts';

export interface SimCallbacks {
  onEvent?: (ev: GameEvent) => void;
  onStyle?: (entry: StyleEvent) => void;
  onStageClear?: (score: HeistScore) => void;
  onPlayerDefeated?: (score: HeistScore | null) => void;
}

export class GameSimulation {
  private readonly rapier: typeof RAPIER;
  public physics!: PhysicsWorld;
  public weapons!: WeaponManager;
  public props!: PropManager;
  public readonly brain = new GuardBrain();

  public stage!: StageDef;
  public stageIndex = 0;
  public player!: KnightRagdoll;
  public guards: KnightRagdoll[] = [];

  public elapsedSeconds = 0;
  public stageCleared = false;
  public playerDefeated = false;
  public hitstopTimer = 0;

  // Endless mode state
  public waveNumber = 1;
  public waveClearDelay = 0;
  public endlessScore = 0;

  // Style & combat stats
  public styleFeed: StyleEvent[] = [];
  public styleTotal = 0;
  private nextStyleId = 1;
  private styleTallies = new Map<string, { count: number; points: number }>();
  public kos = 0;
  public disarms = 0;
  public parries = 0;

  // Per-pair contact cooldowns so single strikes don't multi-proc every 120Hz substep
  private hitCooldowns = new Map<string, number>();
  private clatterCooldowns = new Map<string, number>();
  private nextGuardId = 1;
  private callbacks: SimCallbacks;

  constructor(rapier: typeof RAPIER, callbacks: SimCallbacks = {}) {
    this.rapier = rapier;
    this.callbacks = callbacks;
  }

  public setCallbacks(callbacks: SimCallbacks): void {
    this.callbacks = callbacks;
  }

  public loadStage(stageIndex: number): void {
    const safeIdx = ((stageIndex % STAGES.length) + STAGES.length) % STAGES.length;
    this.stageIndex = safeIdx;
    const stageDef = STAGES[safeIdx];
    this.loadStageDef(stageDef);
  }

  public loadStageDef(stageDef: StageDef): void {
    // Cleanly dispose any previous Rapier2D world so zero WASM bodies/joints leak!
    this.disposeWorld();

    this.stage = stageDef;
    this.physics = new PhysicsWorld(this.rapier);
    this.weapons = new WeaponManager(this.physics);
    this.props = new PropManager(this.physics);
    this.brain.reset();

    this.guards = [];
    this.elapsedSeconds = 0;
    this.stageCleared = false;
    this.playerDefeated = false;
    this.hitstopTimer = 0;
    this.waveNumber = 1;
    this.waveClearDelay = 0;
    this.endlessScore = 0;

    this.styleFeed = [];
    this.styleTotal = 0;
    this.styleTallies.clear();
    this.hitCooldowns.clear();
    this.clatterCooldowns.clear();
    this.kos = 0;
    this.disarms = 0;
    this.parries = 0;
    this.nextGuardId = 1;

    // 1. Static platforms & ledges
    for (const plat of stageDef.platforms) {
      this.physics.addStaticPlatform(plat);
    }

    // 2. Props, bridges, chandeliers, gears, bells, oil zones, loot, extraction
    this.props.loadFromStage(stageDef);

    // 3. Loose floor weapons
    for (const wSpawn of stageDef.weapons) {
      this.weapons.spawnWeapon(wSpawn.kind, wSpawn.x, wSpawn.y, 0);
    }

    // 4. Player Knight (slot 0)
    this.player = new KnightRagdoll(this.physics, {
      id: 'player',
      slot: 0,
      x: stageDef.playerSpawn.x,
      y: stageDef.playerSpawn.y,
      archetype: 'player',
      facing: 1,
    });
    const starterWeapon = this.weapons.spawnWeapon(
      stageDef.playerWeapon,
      stageDef.playerSpawn.x + 0.5,
      stageDef.playerSpawn.y - 0.1,
    );
    this.equipKnightWeapon(this.player, starterWeapon, false);

    // 5. Initial Guards
    if (stageDef.isEndless) {
      this.spawnEndlessWave(1);
    } else {
      for (const gs of stageDef.guards) {
        this.spawnGuard(gs);
      }
    }
  }

  private findFreeKnightSlot(): number {
    const used = new Set<number>([0]);
    for (const g of this.guards) {
      if (g.isAlive()) used.add(g.slot);
    }
    for (let s = 1; s < 12; s++) {
      if (!used.has(s)) return s;
    }
    // Reuse a KO'd guard's slot if full
    return 1 + (this.nextGuardId % 11);
  }

  private spawnGuard(gs: StageDef['guards'][number]): KnightRagdoll {
    const slot = this.findFreeKnightSlot();
    const guard = new KnightRagdoll(this.physics, {
      id: `guard_${this.nextGuardId++}`,
      slot,
      x: gs.x,
      y: gs.y,
      archetype: gs.archetype,
      facing: gs.facing ?? -1,
    });
    if (gs.patrolMinX !== undefined) guard.patrolMinX = gs.patrolMinX;
    if (gs.patrolMaxX !== undefined) guard.patrolMaxX = gs.patrolMaxX;

    const wpn = this.weapons.spawnWeapon(gs.weapon, gs.x + guard.facing * 0.45, gs.y - 0.1);
    this.equipKnightWeapon(guard, wpn, false);

    if (gs.offHandShield) {
      const shield = this.weapons.spawnWeapon('buckler', gs.x - guard.facing * 0.35, gs.y - 0.1);
      this.equipKnightWeapon(guard, shield, true);
    }

    this.guards.push(guard);
    return guard;
  }

  private spawnEndlessWave(wave: number): void {
    const waveData = generateEndlessWave(wave);
    for (const gs of waveData.guards) {
      this.spawnGuard(gs);
    }
    for (const ws of waveData.weapons) {
      if (this.weapons.weapons.length < 18) {
        this.weapons.spawnWeapon(ws.kind, ws.x, ws.y);
      }
    }
    for (const c of waveData.crates) {
      if (this.props.props.length < 28) {
        this.props.spawnCrate(c.x, c.y);
      }
    }
  }

  public equipKnightWeapon(knight: KnightRagdoll, weapon: WeaponEntity, offHandShield: boolean): void {
    if (weapon.holderKnightId !== null) return;
    if (offHandShield) {
      if (knight.offHandShield) {
        this.weapons.dropWeapon(knight.offHandShield);
      }
      knight.offHandShield = weapon;
      this.weapons.equipWeapon(
        weapon,
        knight.id,
        knight.slot,
        knight.limbs.lowerArmL.body,
        knight.getOffHandAnchor(),
        true,
      );
    } else {
      if (knight.weapon) {
        const old = knight.weapon;
        knight.weapon = null;
        this.weapons.dropWeapon(old, { x: -knight.facing * 2.2, y: -3.2 }, knight.facing * 6);
      }
      knight.weapon = weapon;
      this.weapons.equipWeapon(
        weapon,
        knight.id,
        knight.slot,
        knight.limbs.lowerArmR.body,
        knight.getWeaponHandAnchor(),
        false,
      );
    }
  }

  public getAllKnights(): KnightRagdoll[] {
    return [this.player, ...this.guards];
  }

  public getKnightById(id: string): KnightRagdoll | undefined {
    if (this.player.id === id) return this.player;
    return this.guards.find((g) => g.id === id);
  }

  public getWindX(): number {
    const t = this.physics.simTime;
    return this.stage.windBase + Math.sin(t * 0.75) * this.stage.windGust * 0.65 + Math.sin(t * 2.1) * this.stage.windGust * 0.35;
  }

  public isCarryingLoot(): boolean {
    return this.props.loot !== null && this.props.loot.carrierKnightId === this.player.id;
  }

  /**
   * Handles player off-hand Grab / Pick Up / Throw / Lever Pull.
   */
  public handlePlayerGrabAction(input: KnightInput): void {
    if (!this.player.isAlive()) return;

    const pPos = this.player.getTorsoPos();
    const aimDir = { x: input.aimWorldX - pPos.x, y: input.aimWorldY - pPos.y };

    // 1. If already holding something in off-hand -> THROW it!
    if (this.player.grabbed) {
      const released = this.player.releaseGrab(aimDir, 1.0);
      if (released && released.kind === 'loot' && this.props.loot) {
        this.props.loot.carrierKnightId = null;
        this.emit({
          type: 'lootDrop',
          x: pPos.x,
          y: pPos.y,
          intensity: 0.7,
        });
      }
      return;
    }

    const handPos = this.player.getOffHandWorldPos();

    // 2. Check nearby lever to pull directly
    for (const prop of this.props.props) {
      if (prop.kind === 'lever' && !prop.leverTriggered) {
        const pos = prop.body.translation();
        if (Math.hypot(pos.x - pPos.x, pos.y - pPos.y) < 1.85) {
          const ev = this.props.triggerLever(prop.id);
          if (ev) this.emit(ev);
          return;
        }
      }
    }

    // 3. Check nearby Loot first (heist priority!)
    if (this.props.loot && !this.props.loot.extracted && this.props.loot.carrierKnightId === null) {
      const lp = this.props.loot.body.translation();
      const d = Math.min(Math.hypot(lp.x - handPos.x, lp.y - handPos.y), Math.hypot(lp.x - pPos.x, lp.y - pPos.y));
      if (d < 1.75) {
        // Drop off-hand shield if wearing one so off-hand can haul loot
        if (this.player.offHandShield) {
          this.weapons.dropWeapon(this.player.offHandShield);
          this.player.offHandShield = null;
        }
        this.player.attachGrabbedBody(
          this.props.loot.body,
          this.props.loot.collider,
          this.props.loot.mass,
          'loot',
          this.props.loot.id,
        );
        this.props.loot.carrierKnightId = this.player.id;
        this.emit({
          type: 'lootGrab',
          x: lp.x,
          y: lp.y,
          intensity: 1.0,
          label: `STOLE ${this.props.loot.label.toUpperCase()}!`,
        });
        return;
      }
    }

    // 4. Check nearby dropped Weapon / Shield to equip/swap
    let bestWeapon: WeaponEntity | null = null;
    let bestWDist = 1.55;
    for (const w of this.weapons.weapons) {
      if (w.holderKnightId !== null) continue;
      const wp = w.body.translation();
      const d = Math.hypot(wp.x - pPos.x, wp.y - pPos.y);
      if (d < bestWDist) {
        bestWDist = d;
        bestWeapon = w;
      }
    }
    if (bestWeapon) {
      this.equipKnightWeapon(this.player, bestWeapon, Boolean(bestWeapon.spec.isShield));
      this.emit({
        type: 'clatter',
        x: pPos.x,
        y: pPos.y,
        intensity: 0.45,
        material: 'metal',
      });
      return;
    }

    // 5. Check nearby throwable Prop (barrel, crate, helmet)
    let bestProp = null;
    let bestPDist = 1.6;
    for (const prop of this.props.props) {
      if (prop.broken) continue;
      if (prop.kind !== 'crate' && prop.kind !== 'barrel' && prop.kind !== 'helmet') continue;
      const pp = prop.body.translation();
      const d = Math.hypot(pp.x - pPos.x, pp.y - pPos.y);
      if (d < bestPDist) {
        bestPDist = d;
        bestProp = prop;
      }
    }
    if (bestProp) {
      const mass = Math.max(1.5, bestProp.body.mass());
      this.player.attachGrabbedBody(bestProp.body, bestProp.colliders[0], mass, 'prop', bestProp.id);
      return;
    }

    // 6. Check nearby Staggered / KO / Ledge-Clinging Enemy to grab & toss!
    for (const g of this.guards) {
      if (g.state !== 'STAGGERED' && g.state !== 'KO' && g.state !== 'LEDGE_CLING' && g.state !== 'RECOVERING') {
        continue;
      }
      const gp = g.getTorsoPos();
      if (Math.hypot(gp.x - pPos.x, gp.y - pPos.y) < 1.65) {
        if (g.ledgeJoint) g.releaseLedge();
        this.player.attachGrabbedBody(g.limbs.torso.body, undefined, 9.5, 'knightLimb', g.id);
        g.setEmoticon('sweat', 1.5);
        return;
      }
    }
  }

  /**
   * Advances simulation by exactly one fixed 120 Hz step (dt = 1/120s).
   * Returns true if physics stepped (false during hitstop freeze).
   */
  public stepFixed(playerInput: KnightInput, isPlaying = true): boolean {
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - FIXED_DT);
      return false;
    }

    if (isPlaying && !this.stageCleared && !this.playerDefeated) {
      this.elapsedSeconds += FIXED_DT;
    }

    const windX = this.getWindX();
    const isInOil = (x: number, y: number): boolean => this.props.isPointInOil(x, y);
    const emit = (ev: GameEvent) => this.emit(ev);

    // 1. Handle player grab press / crossbow fire
    if (isPlaying && playerInput.grabPressed) {
      this.handlePlayerGrabAction(playerInput);
    }
    if (
      isPlaying &&
      playerInput.primaryHold &&
      this.player.weapon &&
      this.player.weapon.spec.isRanged &&
      this.player.weapon.reloadTimer <= 0 &&
      this.player.isAlive()
    ) {
      const pPos = this.player.getTorsoPos();
      this.weapons.fireBolt(
        this.player.weapon,
        this.player.id,
        this.player.slot,
        { x: playerInput.aimWorldX - pPos.x, y: playerInput.aimWorldY - pPos.y },
        emit,
      );
    }

    // 2. Step Player Knight
    this.player.step(isPlaying ? playerInput : createEmptyInput(), windX, isInOil, emit);

    // 3. Step Guard AI & Guard Knights
    const throwableProps = this.props.props
      .filter((p) => !p.broken && (p.kind === 'crate' || p.kind === 'barrel'))
      .map((p) => {
        const pos = p.body.translation();
        return { id: p.id, x: pos.x, y: pos.y, mass: Math.max(1.5, p.body.mass()) };
      });

    const allKnights = this.getAllKnights();
    for (const guard of this.guards) {
      const gInput = isPlaying
        ? this.brain.computeInput(guard, {
            player: this.player,
            allKnights,
            weapons: this.weapons,
            throwableProps,
            tunnelWarningActive: this.props.tunnelWarningActive,
            simTime: this.physics.simTime,
            dt: FIXED_DT,
            onFireCrossbow: (g, aimDir) => {
              if (g.weapon && g.weapon.spec.isRanged) {
                this.weapons.fireBolt(g.weapon, g.id, g.slot, aimDir, emit);
              }
            },
            onTryPickupWeapon: (g, wpn) => {
              if (wpn.holderKnightId === null && g.isAlive()) {
                this.equipKnightWeapon(g, wpn, false);
                g.setEmoticon('!', 0.7);
              }
            },
            onTryGrabProp: (g, propId) => {
              if (g.grabbed || !g.isAlive()) return;
              const prop = this.props.getPropById(propId);
              if (prop && !prop.broken) {
                g.attachGrabbedBody(prop.body, prop.colliders[0], Math.max(2, prop.body.mass()), 'prop', prop.id);
              }
            },
            onReleaseThrow: (g, aimDir) => {
              g.releaseGrab(aimDir, 0.95);
            },
          })
        : createEmptyInput();

      guard.step(gInput, windX, isInOil, emit);
    }

    // 4. Update environmental props (gears, bells, train tunnel signs)
    this.props.update(FIXED_DT, this.physics.simTime, this.stage, emit);

    // 5. Step Rapier2D world & process kinetic collisions/contacts
    const contactBatch: ContactImpulseRecord[] = [];
    this.physics.step(
      (colRec) => this.handleCollisionEvent(colRec),
      (forceRec) => contactBatch.push(forceRec),
    );

    for (const rec of contactBatch) {
      this.handleContactForce(rec);
    }

    // 6. Update weapons & projectiles
    this.weapons.update(this.stage.bounds.killY, emit);

    // 7. Decay cooldown maps & style feed expiration
    this.tickCooldowns();

    // 8. Check ring-outs, loot extraction, player defeat, and Endless waves
    if (isPlaying && !this.stageCleared && !this.playerDefeated) {
      this.checkStageRules();
    }

    return true;
  }

  private handleCollisionEvent(rec: {
    meta1: ContactImpulseRecord['meta1'];
    meta2: ContactImpulseRecord['meta2'];
    started: boolean;
  }): void {
    if (!rec.started || !rec.meta1 || !rec.meta2) return;

    // Rope severing on fast weapon touch (even lighter blades slice chandelier ropes cleanly!)
    const a = rec.meta1;
    const b = rec.meta2;
    if (a.kind === 'weapon' && b.kind === 'ropeLink') {
      this.trySeverRope(a.weaponId, b.propId, b.linkIndex);
    } else if (b.kind === 'weapon' && a.kind === 'ropeLink') {
      this.trySeverRope(b.weaponId, a.propId, a.linkIndex);
    }

    // Projectile parries & hits on collision start so fast bolts register crisply
    if (a.kind === 'projectile' && b.kind === 'weapon') {
      const proj = this.weapons.getProjectileById(a.projectileId);
      const wpn = this.weapons.getWeaponById(b.weaponId);
      if (proj && wpn && wpn.holderKnightId) {
        this.weapons.parryProjectile(proj, wpn, (ev) => this.emit(ev));
        this.parries += 1;
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.045);
        this.awardStyle('MID-AIR PARRY', 300, '#38BDF8');
      }
    } else if (b.kind === 'projectile' && a.kind === 'weapon') {
      const proj = this.weapons.getProjectileById(b.projectileId);
      const wpn = this.weapons.getWeaponById(a.weaponId);
      if (proj && wpn && wpn.holderKnightId) {
        this.weapons.parryProjectile(proj, wpn, (ev) => this.emit(ev));
        this.parries += 1;
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.045);
        this.awardStyle('MID-AIR PARRY', 300, '#38BDF8');
      }
    }

    // Projectile vs Knight limb
    if (a.kind === 'projectile' && b.kind === 'knightLimb') {
      this.resolveProjectileHit(a.projectileId, b.knightId, b.part);
    } else if (b.kind === 'projectile' && a.kind === 'knightLimb') {
      this.resolveProjectileHit(b.projectileId, a.knightId, a.part);
    }

    // Lever activation by weapon or limb
    if (a.kind === 'prop' && a.propKind === 'lever' && (b.kind === 'weapon' || b.kind === 'knightLimb')) {
      const ev = this.props.triggerLever(a.propId);
      if (ev) {
        this.emit(ev);
        this.awardStyle('TRAP SPRUNG', 200, '#FBBF24');
      }
    } else if (b.kind === 'prop' && b.propKind === 'lever' && (a.kind === 'weapon' || a.kind === 'knightLimb')) {
      const ev = this.props.triggerLever(b.propId);
      if (ev) {
        this.emit(ev);
        this.awardStyle('TRAP SPRUNG', 200, '#FBBF24');
      }
    }
  }

  private trySeverRope(weaponId: string, propId: string, linkIndex: number): void {
    const wpn = this.weapons.getWeaponById(weaponId);
    if (!wpn) return;
    const tipVel = getBodyPointVelocity(wpn.body, { x: wpn.spec.tipOffset, y: 0 });
    if (Math.hypot(tipVel.x, tipVel.y) < 3.2) return;
    const ev = this.props.severRope(propId, linkIndex);
    if (ev) {
      this.emit(ev);
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.035);
    }
  }

  private resolveProjectileHit(projectileId: string, knightId: string, part: import('../types.ts').LimbName): void {
    const proj = this.weapons.getProjectileById(projectileId);
    const victim = this.getKnightById(knightId);
    if (!proj || !proj.active || !victim) return;

    const lv = proj.body.linvel();
    const speed = Math.hypot(lv.x, lv.y);
    if (speed < 4.5) return;

    proj.active = false;
    const isHead = part === 'head';
    const impact = computeKineticImpact(speed, 1.4, 0.95, 1.0, isHead);
    const pos = proj.body.translation();
    const res = victim.applyHit(
      Math.max(16, impact.damage),
      Math.max(22, impact.poiseDamage),
      Math.max(0.35, impact.staggerDuration),
      { x: lv.x * 0.45, y: lv.y * 0.35 - 1.5 },
      part,
      proj.parried ? this.player.id : proj.shooterKnightId,
    );

    if (res.helmetPopped) this.spawnPoppedHelmet(victim, lv.x * 0.35, -5.5);
    this.emit({
      type: isHead ? 'headshot' : 'hit',
      x: pos.x,
      y: pos.y,
      intensity: 0.9,
      knightId: victim.id,
    });
    if (res.koTriggered) {
      this.onKnightKO(victim, proj.parried ? this.player.id : proj.shooterKnightId, proj.parried ? 'PARRIED BOLT KO' : undefined);
    }
  }

  private handleContactForce(rec: ContactImpulseRecord): void {
    const a = rec.meta1;
    const b = rec.meta2;
    if (!a || !b) return;

    // 1. Weapon vs Weapon (Physical Parries, Clashes & Disarms!)
    if (a.kind === 'weapon' && b.kind === 'weapon') {
      this.resolveWeaponClash(a.weaponId, b.weaponId, rec);
      return;
    }

    // 2. Weapon vs Knight Limb
    if (a.kind === 'weapon' && b.kind === 'knightLimb') {
      this.resolveWeaponHitKnight(a.weaponId, b.knightId, b.part, rec);
      return;
    }
    if (b.kind === 'weapon' && a.kind === 'knightLimb') {
      this.resolveWeaponHitKnight(b.weaponId, a.knightId, a.part, rec);
      return;
    }

    // 3. Weapon vs Prop (Crates, Barrels, Tables, Levers)
    if (a.kind === 'weapon' && b.kind === 'prop') {
      this.resolveWeaponHitProp(a.weaponId, b.propId);
      return;
    }
    if (b.kind === 'weapon' && a.kind === 'prop') {
      this.resolveWeaponHitProp(b.weaponId, a.propId);
      return;
    }

    // 4. Prop vs Knight Limb (Chandelier drops, rolling barrels, thrown crates, pendulum bells, tunnel beams!)
    if (a.kind === 'prop' && b.kind === 'knightLimb') {
      this.resolvePropHitKnight(a.propId, b.knightId, b.part);
      return;
    }
    if (b.kind === 'prop' && a.kind === 'knightLimb') {
      this.resolvePropHitKnight(b.propId, a.knightId, a.part);
      return;
    }

    // 5. Knight vs Knight (Kick shoves & friendly-chaos domino collisions!)
    if (a.kind === 'knightLimb' && b.kind === 'knightLimb' && a.knightId !== b.knightId) {
      this.resolveKnightVsKnight(a.knightId, a.part, b.knightId, b.part);
      return;
    }

    // 6. Loot heavy slams reduce loot integrity slightly
    if (a.kind === 'loot' || b.kind === 'loot') {
      if (this.props.loot && rec.forceMagnitude > 480) {
        const key = `loot_slam`;
        if (!this.hitCooldowns.has(key)) {
          this.hitCooldowns.set(key, 0.45);
          this.props.damageLoot(Math.min(8, (rec.forceMagnitude - 480) * 0.008));
          const lp = this.props.loot.body.translation();
          this.emit({ type: 'lootDrop', x: lp.x, y: lp.y, intensity: 0.65 });
        }
      }
      return;
    }

    // 7. Knight vs World / Prop armor clatter foley!
    if ((a.kind === 'knightLimb' && b.kind === 'world') || (b.kind === 'knightLimb' && a.kind === 'world')) {
      const kMeta = a.kind === 'knightLimb' ? a : (b as Extract<typeof b, { kind: 'knightLimb' }>);
      const wMeta = a.kind === 'world' ? a : (b as Extract<typeof b, { kind: 'world' }>);
      if (rec.forceMagnitude > 140) {
        const cKey = `clatter_${kMeta.knightId}`;
        if (!this.clatterCooldowns.has(cKey)) {
          this.clatterCooldowns.set(cKey, 0.14);
          const knight = this.getKnightById(kMeta.knightId);
          if (knight) {
            const p = knight.limbs[kMeta.part].body.translation();
            this.emit({
              type: 'clatter',
              x: p.x,
              y: p.y,
              intensity: Math.min(1.0, rec.forceMagnitude / 650),
              material: wMeta.material,
            });
          }
        }
      }
    }
  }

  private resolveWeaponClash(wId1: string, wId2: string, rec: ContactImpulseRecord): void {
    const w1 = this.weapons.getWeaponById(wId1);
    const w2 = this.weapons.getWeaponById(wId2);
    if (!w1 || !w2) return;
    if (w1.holderKnightId && w1.holderKnightId === w2.holderKnightId) return;

    const pairKey = wId1 < wId2 ? `clash_${wId1}_${wId2}` : `clash_${wId2}_${wId1}`;
    if (this.hitCooldowns.has(pairKey)) return;

    const v1 = getBodyPointVelocity(w1.body, { x: w1.spec.tipOffset * 0.7, y: 0 });
    const v2 = getBodyPointVelocity(w2.body, { x: w2.spec.tipOffset * 0.7, y: 0 });
    const relSpeed = Math.hypot(v1.x - v2.x, v1.y - v2.y);
    if (relSpeed < 3.4 && rec.forceMagnitude < 160) return;

    this.hitCooldowns.set(pairKey, 0.18);

    const p1 = w1.body.translation();
    const p2 = w2.body.translation();
    const cx = (p1.x + p2.x) * 0.5;
    const cy = (p1.y + p2.y) * 0.5;
    const intensity = Math.min(1.3, relSpeed / 12 + rec.forceMagnitude / 700);

    // Physical deflection impulse
    const nx = p1.x - p2.x || 1;
    const ny = p1.y - p2.y || 0;
    const nLen = Math.hypot(nx, ny) || 1;
    const defl = Math.min(10, 3.2 + relSpeed * 0.4);
    w1.body.applyImpulse({ x: (nx / nLen) * defl, y: (ny / nLen) * defl - 1.0 }, true);
    w2.body.applyImpulse({ x: -(nx / nLen) * defl, y: -(ny / nLen) * defl - 1.0 }, true);

    this.hitstopTimer = Math.max(this.hitstopTimer, 0.045);
    this.emit({
      type: 'clash',
      x: cx,
      y: cy,
      intensity,
      label: intensity > 0.75 ? 'PARRY!' : undefined,
    });

    if (w1.holderKnightId === this.player.id || w2.holderKnightId === this.player.id) {
      this.parries += 1;
      if (intensity > 0.72) {
        this.awardStyle('STEEL CLASH', 100, '#FBBF24');
      }
    }

    // Check for PHYSICAL DISARM! (Heavy clash or striking near opponent's hilt!)
    const tryDisarm = (striker: WeaponEntity, defender: WeaponEntity): void => {
      if (!defender.holderKnightId || defender.isOffHandShield) return;
      const defKnight = this.getKnightById(defender.holderKnightId);
      if (!defKnight || defKnight.archetype === 'giant_king') return;
      // Don't trivially disarm player unless staggered & hit very hard
      if (defKnight.isPlayer && defKnight.staggerTimer <= 0) return;

      const hiltWorld = getBodyPointWorld(defender.body, { x: defender.spec.gripOffset, y: 0 });
      const strikerTip = getBodyPointWorld(striker.body, { x: striker.spec.tipOffset, y: 0 });
      const distToHilt = Math.hypot(strikerTip.x - hiltWorld.x, strikerTip.y - hiltWorld.y);
      const nearHilt = distToHilt < 0.58;

      const strikerMomentum = relSpeed * Math.pow(striker.spec.mass, 0.55);
      const disarmThreshold = nearHilt ? 9.5 : 15.8;

      if (strikerMomentum >= disarmThreshold || (defKnight.staggerTimer > 0 && strikerMomentum >= 7.2)) {
        defKnight.weapon = null;
        this.weapons.dropWeapon(
          defender,
          { x: (Math.random() > 0.5 ? 1 : -1) * 5.2, y: -7.4 },
          (Math.random() > 0.5 ? 1 : -1) * 16,
        );
        defKnight.setEmoticon('?', 2.0);
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.055);
        this.emit({
          type: 'disarm',
          x: hiltWorld.x,
          y: hiltWorld.y,
          intensity: 1.15,
          label: 'DISARM!',
          points: 200,
          knightId: defKnight.id,
        });
        if (striker.holderKnightId === this.player.id) {
          this.disarms += 1;
          this.awardStyle('DISARM', 200, '#FBBF24');
        }
      }
    };

    tryDisarm(w1, w2);
    tryDisarm(w2, w1);
  }

  private resolveWeaponHitKnight(
    weaponId: string,
    victimId: string,
    part: import('../types.ts').LimbName,
    rec: ContactImpulseRecord,
  ): void {
    const weapon = this.weapons.getWeaponById(weaponId);
    const victim = this.getKnightById(victimId);
    if (!weapon || !victim) return;
    if (weapon.holderKnightId === victim.id) return;

    const pairKey = `wh_${weaponId}_${victimId}`;
    if (this.hitCooldowns.has(pairKey)) return;

    const limbBody = victim.limbs[part].body;
    const tipVel = getBodyPointVelocity(weapon.body, { x: weapon.spec.tipOffset, y: 0 });
    const limbVel = limbBody.linvel();
    const relVx = tipVel.x - limbVel.x;
    const relVy = tipVel.y - limbVel.y;
    const relSpeed = Math.hypot(relVx, relVy);

    const isHead = part === 'head';
    const impact = computeKineticImpact(
      relSpeed,
      weapon.spec.mass,
      weapon.spec.damageScale,
      weapon.spec.staggerScale,
      isHead,
    );

    if (impact.damage < 4) return;

    this.hitCooldowns.set(pairKey, 0.22);

    const hitPos = limbBody.translation();
    const knockScale = Math.min(18, 2.5 + impact.damage * 0.24 * Math.pow(weapon.spec.mass, 0.32));
    const spd = relSpeed || 1;
    const impulse = {
      x: (relVx / spd) * knockScale,
      y: (relVy / spd) * knockScale * 0.5 - 2.2,
    };

    const res = victim.applyHit(
      impact.damage,
      impact.poiseDamage,
      impact.staggerDuration,
      impulse,
      part,
      weapon.holderKnightId ?? undefined,
    );

    if (res.helmetPopped) {
      this.spawnPoppedHelmet(victim, impulse.x * 0.7, -6.5);
      if (weapon.holderKnightId === this.player.id) {
        this.awardStyle('HELMET POP', 150, '#FBBF24');
      }
    }

    // Heavy blow while staggered can also disarm an enemy
    if (res.staggerTriggered && impact.isCritical && victim.weapon && !victim.isPlayer && victim.archetype !== 'giant_king') {
      const dropped = victim.weapon;
      victim.weapon = null;
      this.weapons.dropWeapon(dropped, { x: impulse.x * 0.7, y: -6.2 }, 14);
      if (weapon.holderKnightId === this.player.id) {
        this.disarms += 1;
        this.awardStyle('DISARM', 200, '#FBBF24');
      }
    }

    if (impact.isHeavy) {
      this.hitstopTimer = Math.max(this.hitstopTimer, impact.isCritical ? 0.058 : 0.038);
    }

    const friendlyFire = Boolean(weapon.holderKnightId && weapon.holderKnightId !== this.player.id && !victim.isPlayer);
    this.emit({
      type: friendlyFire ? 'friendlyFire' : isHead && impact.isHeavy ? 'headshot' : 'hit',
      x: hitPos.x,
      y: hitPos.y,
      intensity: Math.min(1.4, impact.damage / 34 + rec.forceMagnitude / 1200),
      label: isHead && impact.isHeavy ? 'HEADSHOT!' : impact.isCritical ? 'CRUSH!' : undefined,
      knightId: victim.id,
    });

    if (friendlyFire) {
      this.awardStyle('FRIENDLY CHAOS', 150, '#FB923C');
    }

    if (res.koTriggered) {
      this.onKnightKO(victim, weapon.holderKnightId ?? undefined);
    }
  }

  private resolveWeaponHitProp(weaponId: string, propId: string): void {
    const weapon = this.weapons.getWeaponById(weaponId);
    const prop = this.props.getPropById(propId);
    if (!weapon || !prop || prop.broken) return;

    const key = `wp_${weaponId}_${propId}`;
    if (this.hitCooldowns.has(key)) return;

    const tipVel = getBodyPointVelocity(weapon.body, { x: weapon.spec.tipOffset, y: 0 });
    const pVel = prop.body.linvel();
    const relSpeed = Math.hypot(tipVel.x - pVel.x, tipVel.y - pVel.y);
    if (relSpeed < 3.6) return;

    this.hitCooldowns.set(key, 0.22);
    const dmg = relSpeed * Math.pow(weapon.spec.mass, 0.5) * 4.5;
    const pos = prop.body.translation();
    const ev = this.props.damageProp(propId, dmg, pos.x, pos.y);
    if (ev) {
      this.emit(ev);
      if (ev.type === 'crateBreak') {
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.03);
      }
    }
  }

  private resolvePropHitKnight(
    propId: string,
    knightId: string,
    part: import('../types.ts').LimbName,
  ): void {
    const prop = this.props.getPropById(propId);
    const victim = this.getKnightById(knightId);
    if (!prop || prop.broken || !victim) return;
    if (prop.kind === 'bridgePlank' || prop.kind === 'gear' || prop.kind === 'seesaw' || prop.kind === 'drawbridge' || prop.kind === 'helmet') {
      return;
    }

    const key = `pk_${propId}_${knightId}`;
    if (this.hitCooldowns.has(key)) return;

    const limbBody = victim.limbs[part].body;
    const pVel = prop.kind === 'tunnelSign'
      ? { x: prop.speedX ?? -24, y: 0 }
      : prop.body.linvel();
    const kVel = limbBody.linvel();
    const relVx = pVel.x - kVel.x;
    const relVy = pVel.y - kVel.y;
    const relSpeed = Math.hypot(relVx, relVy);

    // Chandelier falling, swinging pendulum bell, or tunnel beam!
    const isTunnel = prop.kind === 'tunnelSign';
    const isBell = prop.kind === 'pendulumBell';
    const isChandelier = prop.kind === 'chandelier' && prop.ropeSevered;

    const minSpeed = isTunnel ? 5.0 : isBell ? 2.5 : isChandelier ? 3.2 : 4.6;
    if (relSpeed < minSpeed) return;

    this.hitCooldowns.set(key, 0.35);

    const effMass = isTunnel ? 18 : isBell ? 14 : isChandelier ? 12 : Math.max(2.5, prop.body.mass());
    const impact = computeKineticImpact(relSpeed, effMass, isTunnel ? 1.5 : 1.15, 1.5, part === 'head');
    if (impact.damage < 8) return;

    const spd = relSpeed || 1;
    const impulse = {
      x: (relVx / spd) * Math.min(22, 6 + effMass * 0.7),
      y: (relVy / spd) * Math.min(12, 3 + effMass * 0.4) - 3.0,
    };

    const res = victim.applyHit(
      impact.damage,
      impact.poiseDamage + 18,
      Math.max(0.65, impact.staggerDuration),
      impulse,
      part,
      this.player.id,
    );

    const pos = limbBody.translation();
    if (res.helmetPopped) this.spawnPoppedHelmet(victim, impulse.x * 0.6, -7.0);

    this.hitstopTimer = Math.max(this.hitstopTimer, 0.05);
    this.emit({
      type: isChandelier ? 'chandelierDrop' : 'hit',
      x: pos.x,
      y: pos.y,
      intensity: 1.25,
      label: isChandelier ? 'CHANDELIER CRUSH!' : isTunnel ? 'CLOTHESLINED!' : isBell ? 'DING DONG!' : 'BONK!',
      knightId: victim.id,
    });

    if (!victim.isPlayer) {
      if (isChandelier) {
        this.awardStyle('CHANDELIER DROP', 400, '#FBBF24');
      } else if (isTunnel) {
        this.awardStyle('TUNNEL KO', 250, '#F59E0B');
      } else if (prop.kind === 'crate' || prop.kind === 'barrel') {
        this.awardStyle('PROP SMASH', 200, '#FB923C');
      }
    }

    if (res.koTriggered) {
      this.onKnightKO(victim, this.player.id);
    }
  }

  private resolveKnightVsKnight(
    kId1: string,
    part1: import('../types.ts').LimbName,
    kId2: string,
    part2: import('../types.ts').LimbName,
  ): void {
    const k1 = this.getKnightById(kId1);
    const k2 = this.getKnightById(kId2);
    if (!k1 || !k2) return;

    const tryKick = (kicker: KnightRagdoll, kPart: import('../types.ts').LimbName, target: KnightRagdoll): void => {
      if (kicker.kickTimer <= 0) return;
      if (kPart !== 'lowerLegL' && kPart !== 'lowerLegR') return;
      const key = `kick_${kicker.id}_${target.id}`;
      if (this.hitCooldowns.has(key)) return;
      this.hitCooldowns.set(key, 0.35);

      const dir = kicker.facing;
      const res = target.applyHit(
        8,
        36,
        0.55,
        { x: dir * 11.5, y: -3.5 },
        'torso',
        kicker.id,
      );
      const pos = target.getTorsoPos();
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.032);
      this.emit({
        type: 'kick',
        x: pos.x,
        y: pos.y,
        intensity: 1.0,
        label: 'SHOVE!',
        knightId: target.id,
      });
      if (res.koTriggered) this.onKnightKO(target, kicker.id);
    };

    tryKick(k1, part1, k2);
    tryKick(k2, part2, k1);

    // Friendly Chaos: fast flying staggered/KO knight bowling into another guard trips them!
    const tryDomino = (flyer: KnightRagdoll, bystander: KnightRagdoll): void => {
      if (flyer.state !== 'STAGGERED' && flyer.state !== 'KO') return;
      if (bystander.state === 'KO' || bystander.state === 'STAGGERED') return;
      const fv = flyer.limbs.torso.body.linvel();
      const speed = Math.hypot(fv.x, fv.y);
      if (speed < 6.8) return;
      const key = `domino_${flyer.id}_${bystander.id}`;
      if (this.hitCooldowns.has(key)) return;
      this.hitCooldowns.set(key, 0.5);

      bystander.applyHit(10, 42, 0.55, { x: fv.x * 0.7, y: -2.2 }, 'torso', this.player.id);
      if (!flyer.isPlayer && !bystander.isPlayer) {
        this.awardStyle('DOMINO TRIP', 200, '#FB923C');
        const p = bystander.getTorsoPos();
        this.emit({ type: 'friendlyFire', x: p.x, y: p.y, intensity: 0.85, label: 'DOMINO!' });
      }
    };

    tryDomino(k1, k2);
    tryDomino(k2, k1);
  }

  private spawnPoppedHelmet(knight: KnightRagdoll, vx: number, vy: number): void {
    const hp = knight.getHeadPos();
    this.props.spawnHelmet(hp.x, hp.y - 0.15, vx, vy, knight.armorColor, knight.primaryColor);
  }

  private onKnightKO(knight: KnightRagdoll, attackerId?: string, customLabel?: string): void {
    if (knight.koCounted) return;
    knight.koCounted = true;

    // Drop weapon dramatically on KO
    if (knight.weapon) {
      const w = knight.weapon;
      knight.weapon = null;
      this.weapons.dropWeapon(w, { x: (Math.random() - 0.5) * 4, y: -4.5 }, 10);
    }

    const pos = knight.getTorsoPos();
    this.emit({
      type: 'ko',
      x: pos.x,
      y: pos.y,
      intensity: 1.2,
      label: customLabel ?? (knight.archetype === 'giant_king' ? 'KING DETHRONED!' : 'K.O.!'),
      knightId: knight.id,
    });

    if (!knight.isPlayer) {
      this.kos += 1;
      const pts = knight.archetype === 'giant_king' ? 1000 : knight.archetype === 'brute' ? 350 : 200;
      const lbl = customLabel ?? (knight.archetype === 'giant_king' ? 'KING DETHRONED' : 'KNIGHT KO');
      if (attackerId === this.player.id || !attackerId) {
        this.awardStyle(lbl, pts, '#FBBF24');
      }
      if (this.stage.isEndless) {
        this.endlessScore += pts;
      }
    }
  }

  private checkStageRules(): void {
    const killY = this.stage.bounds.killY;

    // 1. Check guard ring-outs
    for (const g of this.guards) {
      const pos = g.getPosition();
      if (pos.y > killY && !g.ringOutCounted) {
        g.ringOutCounted = true;
        if (g.isAlive()) {
          g.hp = 0;
          g.state = 'KO';
          g.stiffness = 0;
        }
        this.kos += 1;
        this.awardStyle('RING OUT', 300, '#38BDF8');
        if (this.stage.isEndless) {
          this.endlessScore += 300;
        }
        this.emit({
          type: 'ringout',
          x: pos.x,
          y: killY - 1.5,
          intensity: 1.15,
          label: 'RING OUT +300',
          points: 300,
          knightId: g.id,
        });
      }
    }

    // 2. Check player defeat (KO or fell into chasm)
    const playerPos = this.player.getPosition();
    if (!this.player.isAlive() || playerPos.y > killY) {
      this.playerDefeated = true;
      if (playerPos.y > killY) {
        this.player.hp = 0;
        this.player.state = 'KO';
      }
      const endScore = this.stage.isEndless ? this.buildHeistScore() : null;
      this.callbacks.onPlayerDefeated?.(endScore);
      return;
    }

    // 3. Endless Train Roof wave progression
    if (this.stage.isEndless) {
      const aliveGuards = this.guards.filter((g) => g.isAlive() && !g.ringOutCounted);
      if (aliveGuards.length === 0) {
        if (this.waveClearDelay <= 0) {
          this.waveClearDelay = 2.4;
          const bonus = 400 + this.waveNumber * 100;
          this.endlessScore += bonus;
          this.awardStyle(`WAVE ${this.waveNumber} CLEARED`, bonus, '#FBBF24');
          // Heal player slightly between waves
          this.player.hp = Math.min(this.player.maxHp, this.player.hp + 25);
        } else {
          this.waveClearDelay -= FIXED_DT;
          if (this.waveClearDelay <= 0) {
            // Clean up fallen KO'd guards before next wave to stay well under body budget
            for (let i = this.guards.length - 1; i >= 0; i--) {
              if (!this.guards[i].isAlive()) {
                this.guards[i].dispose();
                this.guards.splice(i, 1);
              }
            }
            this.waveNumber += 1;
            this.spawnEndlessWave(this.waveNumber);
          }
        }
      }
      return;
    }

    // 4. Heist Stage Extraction Check!
    if (this.props.isLootInExtraction()) {
      this.stageCleared = true;
      if (this.props.loot) {
        this.props.loot.extracted = true;
      }
      const lp = this.props.loot?.body.translation() ?? playerPos;
      this.emit({
        type: 'stageClear',
        x: lp.x,
        y: lp.y,
        intensity: 1.3,
        label: 'HEIST COMPLETE!',
      });
      this.callbacks.onStageClear?.(this.buildHeistScore());
    }
  }

  public buildHeistScore(): HeistScore {
    const par = this.stage.parTimeSeconds;
    const timeRatio = Math.max(0, Math.min(1.5, par / Math.max(10, this.elapsedSeconds)));
    const timeScore = this.stage.isEndless ? Math.round(this.elapsedSeconds * 15) : Math.round(1000 * timeRatio);
    const integrity = Math.round(this.props.loot?.integrity ?? 100);
    const integrityScore = this.stage.isEndless ? 0 : integrity * 10;
    const totalScore = this.stage.isEndless
      ? this.endlessScore + this.styleTotal + timeScore
      : timeScore + this.styleTotal + integrityScore;

    let grade: HeistScore['grade'] = 'C';
    if (totalScore >= 2800) grade = 'S';
    else if (totalScore >= 2100) grade = 'A';
    else if (totalScore >= 1400) grade = 'B';

    const styleBreakdown: HeistScore['styleBreakdown'] = [];
    for (const [label, data] of this.styleTallies.entries()) {
      styleBreakdown.push({ label, count: data.count, points: data.points });
    }
    styleBreakdown.sort((a, b) => b.points - a.points);

    return {
      stageId: this.stage.id,
      stageName: this.stage.name,
      elapsedSeconds: this.elapsedSeconds,
      parTimeSeconds: par,
      timeScore,
      styleScore: this.styleTotal,
      lootIntegrity: integrity,
      integrityScore,
      totalScore,
      grade,
      styleBreakdown,
      kos: this.kos,
      disarms: this.disarms,
      parries: this.parries,
      isEndless: this.stage.isEndless,
      wavesCleared: this.stage.isEndless ? Math.max(0, this.waveNumber - 1) : undefined,
    };
  }

  public awardStyle(label: string, points: number, color: string): void {
    this.styleTotal += points;
    const prev = this.styleTallies.get(label);
    if (prev) {
      prev.count += 1;
      prev.points += points;
    } else {
      this.styleTallies.set(label, { count: 1, points });
    }

    const entry: StyleEvent = {
      id: this.nextStyleId++,
      label,
      points,
      time: this.elapsedSeconds,
      color,
    };
    this.styleFeed.unshift(entry);
    if (this.styleFeed.length > 5) {
      this.styleFeed.pop();
    }
    this.callbacks.onStyle?.(entry);
  }

  private emit(ev: GameEvent): void {
    this.callbacks.onEvent?.(ev);
  }

  private tickCooldowns(): void {
    for (const [k, v] of this.hitCooldowns) {
      const nv = v - FIXED_DT;
      if (nv <= 0) this.hitCooldowns.delete(k);
      else this.hitCooldowns.set(k, nv);
    }
    for (const [k, v] of this.clatterCooldowns) {
      const nv = v - FIXED_DT;
      if (nv <= 0) this.clatterCooldowns.delete(k);
      else this.clatterCooldowns.set(k, nv);
    }
    // Prune old style feed items after 5.5s
    while (this.styleFeed.length > 0 && this.elapsedSeconds - this.styleFeed[this.styleFeed.length - 1].time > 5.5) {
      this.styleFeed.pop();
    }
  }

  public disposeWorld(): void {
    if (this.physics) {
      this.physics.dispose();
    }
    this.guards = [];
  }
}
