# Ricochet Zero — Balance Audit Report

Source configuration: `src/game/balance.ts`

---

## 1. Per-Pellet / Per-Tick Perk Scaling

- **Per-shot bonus calculation:** `executeBrakeAndFire` (`src/game/engine.ts:1032-1046`) sums `momentum_edge`, `ricochet_crit`, and `perfect_brake` into `bonusDamage` and passes it as `ctx.bonusDamage` to `fireActiveWeapon` (`src/game/engine.ts:1119`). `ordnance_caliber` is read via `getOrdnanceBonus` (`src/game/weapons.ts:107-109` -> `calcOrdnanceBonus` in `src/game/balance.ts:397-399`).
- **Shotgun (`fireShotgun`, `src/game/weapons.ts:329-388`):**
  - `shot_caliber`: `Math.round(caliberPotency)` is added to `dmg` (`L338, L346-350`) and applied to **every pellet** (`L374`).
  - `ordnance_caliber`: Split via `Math.floor(ordnanceBonus * 0.5)` into `dmg` for **every pellet** (`L350`) and the remainder `(ordnanceBonus - Math.floor(ordnanceBonus * 0.5))` into `bonus` (`L345`) for the **center pellet only** (`i === centerPelletIdx`, `L374`). At `ordnanceBonus >= 2`, every pellet scales.
  - `momentum_edge` / `ricochet_crit` / `perfect_brake` (`ctx.bonusDamage`): Added only to `bonus` (`L345`), applied **once** to the center pellet (`L374`).
- **Sawblade (`fireSawblade`, `src/game/weapons.ts:437-493` & `updateSawblades`, `src/game/engine.ts:1447-1507`):**
  - `ordnance_caliber`: Added to `baseDamage` (`src/game/weapons.ts:453`), applied to **every blade** (`L481`) and dealt on **every hit tick** (`src/game/engine.ts:1490`, every `0.16s` per `WEAPON_BALANCE.sawblade.hitCooldownSec` at `src/game/balance.ts:459`).
  - `ctx.bonusDamage` (`momentum_edge`, `ricochet_crit`, `perfect_brake`): Applied only to blade `i === 0` (`src/game/weapons.ts:481`), but baked directly into `s.damage`, so it triggers on **every hit tick** of that blade rather than once per shot.
- **Arc Coil (`fireArcCoil`, `src/game/weapons.ts:563-809`):**
  - `ordnance_caliber`: Full `ordnanceBonus` is added to `primaryDmg` (`L580-581`) and `Math.floor(ordnanceBonus * 0.5)` is added to `chainDmg` (`L582-586`), scaling every primary strike and (for `ordnanceBonus >= 2`) every chain jump.
  - `ctx.bonusDamage`: Added to `primaryDmg` (`L581`) and omitted from `chainDmg` (`L582-586`). With `arc_fork`, `forkCount = 1 + forkRank` (`L587`), so each fork's primary hit (`jumpsUsed === 0`, `L658-659`) carries `primaryDmg` (same-target repeat hits scale by `multiForkHitDamageRatio = 0.5`, `L660-662`).
- **Railgun (`fireRailgun`, `src/game/weapons.ts:189-327`):** Both `getOrdnanceBonus` and `ctx.bonusDamage` are added to `dmg` (`L204-209`) for all beams on first hit per enemy (`repeatHitDmg` uses `0.4` ratio on subsequent hits, `L210, L270`).

**Gap Confirmed: Yes** — `shot_caliber` and `ordnance_caliber` (>=2 bonus) scale per-pellet/per-tick/per-chain, and `ctx.bonusDamage` (`momentum_edge`, `ricochet_crit`, `perfect_brake`) repeats on every `0.16s` Sawblade tick and applies to each `arc_fork` primary arc rather than strictly once per Brake & Fire shot.

---

## 2. Fractional vs. Integer HP/Damage

- **Mastery truncation vs. UI copy:** `calcKineticBonus` (`src/game/balance.ts:393-395`) and `calcOrdnanceBonus` (`src/game/balance.ts:397-399`) both compute `Math.floor(ranks * 0.5)` (`PERK_TUNING.kineticMasteryDamagePerRank = 0.5`, `ordnanceCaliberDamagePerRank = 0.5` at `L288-289`). Because Common rarity grants `1` rank (`MASTERY_RANKS_BY_RARITY.common = 1` at `L148`), Common rank 1 yields `0` damage while `formatMasteryPerkDescription` (`L965-970`) advertises `+0.5` damage.
- **Enemy & Boss HP / Damage arithmetic:**
  - Spawn HP is integer-rounded (`calcEnemyScaledHp` at `src/game/balance.ts:679`; `calcBossScaledHp` at `L692`).
  - `damageEnemy` (`src/game/engine.ts:2287-2344`) performs direct floating-point subtraction (`enemy.hp -= totalDmg`, `L2314`) and checks `enemy.hp <= 0` (`L2337`; `cleanupDeadAndCheckClear` checks `e.hp > 0` at `L2494`). Weakspot threshold `dmg >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE` (`2`, `L2312`) also works with floats. (Only Railgun `repeatHitDmg` at `src/game/weapons.ts:210` and Arc Coil `multiForkHitDamageRatio` at `L661, L763` apply `Math.floor`.)
- **UI & Popups:**
  - Enemy HP bars (`src/game/renderer.ts:1187-1198`) and Boss HP bars (`src/game/renderer.ts:1500, 1519`) use normalized ratios (`enemy.hp / enemy.maxHp`), handling fractional HP cleanly.
  - Floating damage text (`src/game/engine.ts:2319-2325`) formats `-${totalDmg}` / `CRIT -${totalDmg}!`. `PIXEL_FONT` (`src/game/renderer.ts:76-131`) includes `'.'` at `L118`, so `.5` values (exact in IEEE-754 binary float, e.g., `-1.5`) render cleanly—though `totalDmg` is not formatted with rounding/precision clamping if non-binary decimals were ever introduced.
  - Player HP (`src/game/renderer.ts:2168-2182`) renders discrete heart sprites (`i < player.hp`) and only receives integer damage (`1`).

**Gap Confirmed: Yes** — Enemy/Boss HP, kill checks, HP bars, and `PIXEL_FONT['.']` already support `.5` fractional damage cleanly, making the `Math.floor(ranks * 0.5)` truncation in `calcKineticBonus`/`calcOrdnanceBonus` an unnecessary bug that zeroes out Common rank 1.

---

## 3. Focus Ring Stutter-Stall Check

- **Immediate full reset on release & re-pull:** `focusRemainingSec` (`CONTROLS.AIM_MAX_DURATION_SEC = 2.5s`, `src/game/balance.ts:45`) is initialized at `src/game/engine.ts:208` and reset to `this.getMaxFocusDuration()` in three places:
  1. `handlePointerMove` (`src/game/engine.ts:907-908`) when drag distance exceeds `DRAG_THRESHOLD_PX` (`6px`) and `!this.slowMoActive`.
  2. `clearPointerState` (`src/game/engine.ts:992-993`) on every `handlePointerUp` (`L970`), `handlePointerCancel` (`L975`), and `cancelActiveInput` (`L980`).
  3. Hold-to-Focus in `update` (`src/game/engine.ts:1179-1181`) after holding `>= CONTROLS.HOLD_SLOWMO_DELAY_MS` (`90ms`).
- **No energy pool, cooldown, or cost:** `update` (`src/game/engine.ts:1194-1208`) only decrements `focusRemainingSec -= rawDt` while `slowMoActive` is true and sets `slowMoActive = false` at `<= 0`. Releasing (even cancelling by dragging back `< 6px` before pointerup, which skips launch at `L933` and still calls `clearPointerState` at `L970`) and immediately re-dragging grants a fresh full `2.5s+` slow-mo window.
- **Secondary effect:** Because `roomTimer` advances by `simDt = rawDt * timeScale` (`src/game/engine.ts:1224-1225, 1245`) and `AIM_TIME_SCALE = 0.12` (`src/game/balance.ts:44`), repeated slow-mo stutter-tapping also slows the Overheat timer by 88% in real time.

**Gap Confirmed: Yes** — `focusRemainingSec` resets immediately to full capacity on every drag/hold and release (`src/game/engine.ts:908, 993, 1180`) with no energy pool, recharge rate, cooldown, or activation cost.

---

## 4. Boss Frontal Shield Interactions

- **Core shield check:** `isBossFrontShieldHit(boss, attackOriginX, attackOriginY)` (`src/game/physics.ts:45-52`) compares `Math.abs(angleDiff(incomingAngle, boss.angle)) <= COMBAT.BOSS_SHIELD_HALF_ANGLE_RAD` (`(48 * Math.PI) / 180` = ±48°, `src/game/balance.ts:68`). `damageEnemy` (`src/game/engine.ts:2306-2309`) deflects any hit with `!ignoreShield` originating inside that frontal cone.
- **Per-weapon & ram behavior:**
  - **Railgun (`fireRailgun`, `src/game/weapons.ts:270-281`):** Passes `segStart.x, segStart.y` as `sourceX, sourceY`. Frontal shots from inside ±48° are deflected at `src/game/engine.ts:2306`. At `src/game/weapons.ts:279`, deflected hits skip `hitEnemies.add(enemy.id)` so a bounced segment (`rail_bounce`) can still hit the flank for full `dmg`. **Cannot** bypass or punish the shield without `rail_bounce` or physically flanking.
  - **Shotgun (`fireShotgun` + `updateProjectiles`, `src/game/engine.ts:1552-1568`):** Passes `pr.x - dir.x * 8, pr.y - dir.y * 8`. Blocked by `damageEnemy` (`L2306`) from the front (and pellets are consumed/pierce rather than bouncing off the shield); `shot_bounce` allows wall banks behind/beside the boss.
  - **Sawblade (`updateSawblades`, `src/game/engine.ts:1476-1491`):** Explicitly checks `isBossFrontShieldHit(e, s.x - s.vx * 0.03, s.y - s.vy * 0.03)` (`L1476`); frontal hits reflect the sawblade off the boss (`L1477-1485`, consuming 1 bounce and applying `hitCooldownSec`), while flank/rear hits deal `s.damage` (`L1490`).
  - **Arc Coil (`fireArcCoil`, `src/game/weapons.ts:699-706, 773-780`):** Passes `prevX, prevY` (`anchorX, anchorY`). Direct frontal primary arcs (`anchor = player`) are deflected at `src/game/engine.ts:2306`. However, because `anchorX, anchorY` updates to each struck target (`L647-648, L696-697, L770-771`), in Tier 2+ boss rooms that spawn escorts (`getBossEscortKinds`, `src/game/balance.ts:771-778`), an unmodded Arc Coil can zap an escort positioned behind/beside the boss and chain onto the boss's unshielded arc from `prevX, prevY` (`chainRange = 105px`). Neither Railgun nor Arc Coil has any innate shield-pierce or shield-punish mechanic.
  - **Kinetic Rams & Wall Slams (`updateEnemies`, `src/game/engine.ts:1942-2032`):** Armored frontal rams within ±48° deflect elastically with 0 damage (`L1979-1983`). Flank/rear rams deal `ramDmg` and set `e.slammedTimer` (`L2003-2032`); resulting Wall Slams (`L1942-1951`) and AoE explosions (`explodeAt` at `L2217-2226`, `triggerExplosiveSlam` at `L2273-2282`) pass `ignoreShield = true` to `damageEnemy`.

**Gap Confirmed: No** — `BOSS_SHIELD_HALF_ANGLE_RAD` consistently blocks frontal hits across all 4 weapons and kinetic rams without granting Railgun or Arc Coil free shield-bypass/punish mechanics (aside from situational Tier 2+ escort chains on Arc Coil).

---

## 5. Overheat Timer Consumption

- **Simulation & damage callers:**
  - `checkOverheatWarning` (`src/game/engine.ts:1345-1362`, called every `stepSimulation` at `L1250`) reads `OVERHEAT.WARNING_START_SEC + delay` (`20s`, `src/game/balance.ts:128`) and `OVERHEAT.OVERHEAT_START_SEC + delay` (`23s`, `src/game/balance.ts:130`), playing warning audio and spawning `'OVERHEAT!'` text.
  - `updatePlayer` (`src/game/engine.ts:1419-1425`) checks `this.roomTimer >= OVERHEAT.OVERHEAT_START_SEC + this.getOverheatDelaySec()` on wall bounces (`wallRes.hitWall`) and inflicts `OVERHEAT.WALL_DAMAGE` (`1`, `src/game/balance.ts:131`) via `damagePlayer` instead of granting Charge.
- **Renderer callers (`src/game/renderer.ts`):** `getEffectiveOverheatTimer` (`L751-754`) computes `state.roomTimer - (state.overheatDelaySec ?? 0)` (returning `0` only if `state.tutorial?.active`), and `OVERHEAT.WARNING_START_SEC` / `OVERHEAT.OVERHEAT_START_SEC` are read in `drawDungeonFloor` (`L741`), `drawDungeonWalls` (`L763, L767`), and `drawOverheatOverlay` (`L834, L846, L849`).
- **Boss room behavior:** `isBossRoom` is set in `loadRoom` (`src/game/engine.ts:673`) alongside `this.roomTimer = 0` (`L682`), and is only read for music intensity/tracks and room banner text (`L651, L662, L696, L702-703`). Neither `checkOverheatWarning` (`L1346`), `updatePlayer` (`L1420`), `stepSimulation` (`L1245`), nor `renderer.ts` (`L751-754`) checks `isBossRoom`—only `tutorialActive` is exempted. Overheat therefore triggers in every Boss room (`roomNumber % 5 === 0`) on the same 20s/23s timer as normal rooms.

**Gap Confirmed: Yes** — Only `tutorialActive` is exempted from `OVERHEAT.WARNING_START_SEC` and `OVERHEAT.OVERHEAT_START_SEC`, so Overheat actively triggers during Boss rooms despite higher Boss HP pools and escorts.
