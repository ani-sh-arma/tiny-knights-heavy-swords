# TINY KNIGHTS, HEAVY SWORDS — Active-Ragdoll 2D Physics Brawler & Heist

> **Category:** 2D Physics Action / Procedural Character-Behavior Brawler-Heist  
> **Platform:** Modern Desktop Browsers (60 FPS, Canvas 2D + Rapier2D WASM)  
> **Target Session:** 2–4 minutes per heist stage (5 escalating stages + Endless Train Arena)

---

## 1. High Concept & Core Fantasy

You are a miniature armored knight trying to steal absurdly heavy royal treasure from moving castles, swaying rope bridges, and speeding armored trains—**where every single character is a physically simulated active ragdoll, and every weapon, shield, and loot chest has real, treacherous mass.**

Instead of canned sprite animations, knights stand upright using **spring-PID balance controllers**, lean into heavy sword swings, physically stagger when parried, grab ledges to keep from falling into chasms, and send guards tumbling like dominoes by kicking a chandelier or throwing a heavy halberd across the room.

---

## 2. Core Gameplay Loop

1. **Infiltrate & Improvise:** Enter a physics-rich side-scrolling heist stage (vault, suspension bridge, moving royal train) carrying a light dagger or bare hands.
2. **Physics Combat & Momentum:** Pick up oversized swords, maces, shields, crates, or chandeliers. Swing using your mouse/aim vector—your knight's torso twists, feet plant for leverage, and heavy weapons carry real angular momentum.
3. **Read Expressive Guard Behaviors:** Enemy knights aren't mindless HP sponges. They dynamically **brace** against heavy swings, **stumble** backwards when off-balance, **scramble to grab ledges** when knocked off platforms, **panic & flee** if disarmed, or pick up dropped weapons from the floor.
4. **Haul the Heavy Loot:** Grab the stage's Crown / Gold Chest (which physically drags down your arm and shifts your center of mass!), fight or parkour back to the extraction balloon/cart while encumbered, and fling the loot into the extraction zone.
5. **Score & Mastery:** Rated on **Time**, **Style (Environmental KOs, Disarms, Mid-Air Parries)**, and **Loot Integrity**.

---

## 3. Signature Mechanics & Systems

### 3.1 Active-Ragdoll "Ghost Rig + PID" Character Architecture
Each knight consists of **9 articulated rigid bodies** connected by revolute joints with angular limits:
- `Head`, `Torso`, `Pelvis`
- `UpperArmL`, `LowerArmL`, `UpperArmR`, `LowerArmR`
- `UpperLegL`, `LowerLegL`, `UpperLegR`, `LowerLegR`
- **Procedural Balance & Walk Cycle:**
  - A kinematic "Ghost Pose" computes target joint angles based on horizontal velocity, ground slope (via dual foot raycasts), and leaning angle.
  - Each joint runs a tuned **PD (Proportional-Derivative) torque motor** trying to match the ghost pose.
  - **Dynamic Stiffness (Stagger & Knockout):** When struck by a high-impulse blow, joint stiffness temporarily drops (`1.0 → 0.15`) for `0.35s–1.2s`, causing the character to organically crumple, tumble, and scramble back onto their feet.
  - **Self-Righting & Ledge Grab:** If a character's torso tilts $>50^\circ$ while grounded, they transition to `RECOVERING` (pushing off with arms). If falling past a ledge within arm reach, a short raycast triggers `LEDGE_GRAB`, pinning one hand with a distance/revolute joint while legs dangle physically.

### 3.2 Weight-Driven Weapons & Combat Physics
- **Direct Arm-Aim Swing:** Your weapon hand tracks the mouse cursor via a spring-damped IK target, capped by a realistic maximum torque so **heavy weapons lag slightly behind your cursor** and build terrifying momentum when whipped in wide arcs.
- **Kinetic Damage Formula:** Damage and knockback are derived from **actual relative collision impulse** at the blade/head tip (not a flat hitbox!). A glancing tap sparks harmlessly; a full-body leaping overhead cleave shatters shields and launches guards.
- **Physical Parries & Clashes:** Sword-on-sword collisions produce true rigid-body deflection, bright spark bursts, `45ms` hitstop, and metallic clang pitch-shifted by impact speed. Hitting an enemy's weapon near the hilt can **physically wrench it out of their grip (Disarm)**.
- **Throwing & Grabbing (`E` / Right-Click):** Grab any loose object, crate, barrel, loot chest, or stunned enemy limb with your off-hand and hurl it using torso spin momentum.

### 3.3 Expressive Guard AI (Utility + Physical State Machine)
Guards respond to the physical world—not just player distance:
- **Guard Archetypes:**
  1. *Footman (Shortsword + Buckler):* Balanced, tries to raise shield toward incoming blade velocity vector.
  2. *Greatsword Brute:* Huge mass & oversized claymore; slow wind-up that leaves him momentarily off-balance if he whiffs.
  3. *Crossbowman:* Keeps distance, reloads behind crates, panics immediately in melee.
  4. *Royal Halberdier:* Long reach; tries to poke and trip your legs rather than trading overhead blows.
- **Emergent Behaviors:**
  - `BRACE`: Detects high-speed weapon approaching → widens stance, leans forward, raises shield.
  - `STUMBLE / RECOVER`: Foot raycast loses ground or high angular momentum → waves arms wildly to regain balance.
  - `DISARMED_PANIC`: Loses weapon → visually looks around (head turns toward nearest dropped weapon!), sprints to pick it up, or throws nearby crates in desperation.
  - `LEDGE_CLING`: Hangs from cliff/train roof kicking legs—player can stomp their fingers or pull them up to toss them.
  - `FRIENDLY_CHAOS`: Knocking one guard into another trips both; chandeliers and swinging wrecking balls hurt everyone equally.

### 3.4 Interactive Environmental Physics Props
- **Swinging Chandeliers** (rope Verlet/revolute chain; sever the rope with a blade to drop it on guards below).
- **Swaying Suspension Bridges** (linked wooden planks; heavy combat makes the bridge buck violently).
- **Moving Armored Train** (carriages with rocking suspension, wind drag on the roof, low tunnel signs that duck-or-KO standing knights).
- **Seesaw Catapults, Rolling Wine Barrels, Breakable Crates, & Slippery Oil Puddles** (drastically lowers foot friction coefficient!).

---

## 4. Physics & Simulation Specification

- **Physics Engine:** **Rapier2D (WASM)** (`@dimforge/rapier2d-compat`) running at a fixed `120 Hz` sub-step (`dt = 1/120s`, 2 substeps per 60 FPS frame) for rock-solid joint stability under heavy weapons and stacked bodies.
- **Collision Filtering Groups:**
  - Character limbs within the same knight do not self-collide (prevents leg-entanglement jitter).
  - Weapons collide with enemy bodies, enemy weapons, and environment—never the wielder's own limbs.
- **Soft-Body / Cosmetic Secondary Motion:**
  - Lightweight 6-node **Verlet chains** for knight plumes, capes, banners, and dangling ropes—purely visual (plus wind forces) to make every lunge and stumble read with dramatic clarity.

---

## 5. Controls & Feel (Game Juice)

- **Move:** `A / D` (lean + stride)
- **Jump / Vault:** `W` or `Space` (variable height; coyote time `100ms`; kick off walls)
- **Crouch / Duck / Slide:** `S` (lowers center of gravity to brace against heavy hits or duck tunnel signs)
- **Aim & Swing Weapon:** Mouse cursor guides weapon hand; hold **Left Click** for tighter grip / charged overhead strike
- **Off-Hand Grab / Throw / Pick Up:** **Right Click** or `E` (grab loot, ledges, barrels, or stunned foes; release while whipping mouse to throw)
- **Kick / Shove:** `Shift` or `Q` (fast low-mass leg thrust great for tipping off-balance guards or knocking loose props)
- **Game Juice:**
  - `35–60ms` impact **hitstop** on heavy blade clashes and KOs.
  - Directional camera look-ahead toward mouse + velocity-scaled trauma shake.
  - Expressive minimalist **eyes/visor slit** & tiny comic emoticons (`!`, `?`, `💧`) that pop above guards during panic/disarm/stumble.
  - Crisp metallic sparks, dust puffs on hard landings, and floating armor pieces (helmets pop off on headshots!).

---

## 6. Visual Direction, UI & HUD

- **Aesthetic:** Tactile **Storybook Medieval Silhouettes & Warm Torchlight** (think *Nidhogg 2* clarity meets *Limbo/Rayman* layered parallax depth + chunky illustrated armor plates).
- **Palette:**
  - Warm parchment-gold highlights (`#FBBF24`), burnished steel (`#CBD5E1`), royal crimson (`#DC2626`) for enemies, cobalt-teal (`#0EA5E9`) for the player's plume and cape.
  - Rich warm twilight castles, flickering warm torch light halos, and crisp dark outlines (`2px`) around every physics body so silhouettes stay 100% readable mid-tumble.
- **HUD Layout (Diegetic First):**
  - **Top-Left:** Player poise/health pips + current held weight indicator (`LIGHT` / `HEAVY` / `OVERBURDENED`).
  - **Top-Center:** Stage objective (`STEAL THE GILDED CHALICE` → `REACH EXTRACTION BALLOON`) + live timer.
  - **Top-Right:** Style combo feed (`DISARM +200`, `CHANDELIER DROP +400`, `RING OUT +300`).
  - **Diegetic Indicators:** Sweating/stagger ring around dizzy knights; glowing golden arrow toward extraction when carrying loot.

---

## 7. Audio Design (Procedural WebAudio)

- **Steel-on-Steel Parry:** Inharmonic FM bell synthesis with impulse-scaled brightness and stereo pan.
- **Armor Clatter & Footsteps:** Filtered metallic/wood noise taps triggered by actual Rapier contact events (falling down stairs sounds like a bucket of pots and pans!).
- **Whoosh:** Velocity-driven bandpass noise on heavy sword swings.
- **Wood Shatter & Rope Snap:** Snappy transient crackle + low thud.
- **Music:** Energetic jaunty medieval percussion/lute loop (synthesized or sequencer-driven) that accelerates slightly once the player grabs the heist loot.

---

## 8. Content Plan (5 Heist Stages + Endless Arena)

1. **Stage 1 — *The Banquet Hall*:** Tutorial heist. Swinging chandeliers, long wooden tables, wine barrels, 3 Footmen. Target: *The Oversized Roast & Crown*.
2. **Stage 2 — *Gorge of the Wobbly Bridge*:** Giant multi-plank suspension bridge over an abyss, gusting wind, Crossbowmen & Halberdiers. Target: *Solid Gold Anvil* (comically heavy!).
3. **Stage 3 — *The Clockwork Belfry*:** Vertical tower climb with giant rotating gear wheels, pendulum bells that knock everyone flying, and Greatsword Brutes.
4. **Stage 4 — *The Royal Express*:** Fight across 4 rocking train cars at full speed, ducking low tunnel signs and tossing guards off the roof. Target: *The Duke's Safe*.
5. **Stage 5 — *The Throne Room Vault*:** Multi-tier grand chamber with oil slicks, drawbridge traps, and the Giant King (oversized active-ragdoll boss with a tower-sized mace).
- **Bonus Mode — *Endless Train Roof*:** Survive waves of boarding guards with escalating weapons and environmental hazards; local high-score board.

---

## 9. Technical Architecture & Browser Stack

- **Stack:** Vite + TypeScript + **Rapier2D (`@dimforge/rapier2d-compat`)** + HTML5 Canvas 2D + Web Audio API.
- **Recommended Directory Layout:**
  ```text
  src/
    physics/
      world.ts            # Rapier2D 120Hz fixed-step wrapper & collision groups
      ragdoll.ts          # 9-body knight builder, joint limits, PD balance/walk controller
      weapons.ts          # Weapon definitions (mass, length, inertia, grip torque) & clash handler
      props.ts            # Chandeliers, bridges, crates, oil slicks, moving train carriages
    ai/
      guardBrain.ts       # Utility AI (brace, attack, ledge-cling, disarm-panic, recover)
    levels/
      stages.ts           # 5 handcrafted heist definitions + Endless Train generator
    render/
      knightRenderer.ts   # Procedural articulated armor, Verlet capes/plumes, visor expressions
      sceneRenderer.ts    # Parallax backgrounds, dynamic torch glow, particles, hitstop camera
    audio/
      sfx.ts              # Impulse-driven procedural WebAudio foley & combat clangs
    ui/
      hud.ts              # Stage select, heist debrief scorecard, control hints
    main.ts
  ```
- **Performance Budget:** Locked 60 FPS with up to 10 simultaneous active-ragdoll knights + 60 dynamic props (<5ms Rapier2D WASM step, <4ms Canvas 2D draw).

---

## 10. Acceptance Criteria & Verification Checklist

- [ ] **Stable Standing & Walking:** Active-ragdoll knights stand upright without jitter, lean naturally when running, and climb mild slopes cleanly.
- [ ] **Tangible Weapon Weight:** Swinging a Greatsword visibly lags behind the mouse and carries momentum compared to a nimble Dagger.
- [ ] **Real Stagger, Disarm & Ledge Grab:** High-impulse hits drop joint stiffness cleanly; guards visibly grab ledges when knocked over edges and scramble for dropped weapons when disarmed.
- [ ] **Encumbered Loot Physics:** Picking up the Golden Anvil / Crown noticeably drags down the player's arm and shifts balance, making extraction a hilarious physics puzzle.
- [ ] **All 5 Stages Playable End-to-End:** Each stage has distinct physics setpieces (chandelier, suspension bridge, rotating gears, moving train, boss vault) and clean restart (`R`).
- [ ] **Automated Tests:** Headless physics unit tests verifying knight balance stability over 300 ticks, impulse damage scaling, and clean level reset with zero leaked Rapier bodies.
