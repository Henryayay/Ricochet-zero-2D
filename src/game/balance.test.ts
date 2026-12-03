import { describe, expect, it } from 'vitest';
import {
  BOSS_BALANCE,
  calcBossScaledHp,
  calcEffectiveDrag,
  calcEnemyCooldownMul,
  calcEnemyScaledHp,
  calcEnemyBulletSpeedMul,
  calcKineticBonus,
  calcMaxLaunchSpeed,
  calcOrdnanceBonus,
  calcOverheatTimings,
  calcRoomEnemyCount,
  calcWallRestitution,
  COMBAT,
  DRAFT_BALANCE,
  ENEMY_BALANCE,
  getBossEscortKinds,
  getEnemyKindPool,
  getMaxSpecialEnemies,
  MASTERY_RANKS_BY_RARITY,
  OVERHEAT,
  PHYSICS,
  RARITY_META,
  RARITY_ORDER,
  rollDraftRarity,
  WEAPON_BALANCE,
  type BalanceRarityId,
} from './balance';
import { ARENA } from './constants';
import { GameEngine } from './engine';
import type { Enemy, EnemyKind, WeaponId } from './entities';

interface WeaponDamageSnapshot {
  weapon: WeaponId;
  soloRawNormal: number;
  soloRawPointBlank: number;
  soloBossNormal: number;
  soloBossPointBlank: number;
  crowd3Target: number;
}

/**
 * Estimates expected Tier-2 Brake & Fire damage for each weapon using the exact
 * formulas in `src/game/weapons.ts` & `src/game/engine.ts` alongside `WEAPON_BALANCE`.
 */
function calcTier2WeaponDamage(weapon: WeaponId, withDamageMod: boolean): WeaponDamageSnapshot {
  const modMult = withDamageMod ? RARITY_META.common.multiplier : 0;
  const tier = 2;

  switch (weapon) {
    case 'railgun': {
      const cfg = WEAPON_BALANCE.railgun;
      const singleHit = cfg.baseDamage + tier * cfg.damagePerTier + Math.round(modMult);
      const bossHit =
        singleHit + (singleHit >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE ? COMBAT.BOSS_WEAKSPOT_CRIT_BONUS : 0);
      return {
        weapon,
        soloRawNormal: singleHit,
        soloRawPointBlank: singleHit,
        soloBossNormal: bossHit,
        soloBossPointBlank: bossHit,
        crowd3Target: singleHit * 3,
      };
    }
    case 'shotgun': {
      const cfg = WEAPON_BALANCE.shotgun;
      const pellets = cfg.basePellets + tier * cfg.pelletsPerTier; // 7 pellets at T2
      const tierBonus = tier >= cfg.tier2MinTier ? cfg.tier2BonusDamage : 0;
      const pelletDmg = cfg.baseDamage + tierBonus + (withDamageMod ? modMult * cfg.caliberBonusPerPellet : 0);
      // At ~120px normal engagement range, 22 deg spread hits ~6 pellets on a 20px-radius boss
      const normalHitPellets = 6;
      const rearCritPerPellet =
        pelletDmg >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE ? COMBAT.BOSS_WEAKSPOT_CRIT_BONUS : 0;
      const soloRawNormal = normalHitPellets * pelletDmg;
      const soloBossNormal = normalHitPellets * (pelletDmg + rearCritPerPellet);
      // Point-blank (< pointBlankWindowSec * pelletSpeed = 36.8px travel) adds +1 per pellet
      const pbPelletDmg = pelletDmg + cfg.pointBlankBonus;
      const pbRearCrit =
        pbPelletDmg >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE ? COMBAT.BOSS_WEAKSPOT_CRIT_BONUS : 0;
      const soloRawPointBlank = pellets * pbPelletDmg;
      const soloBossPointBlank = pellets * (pbPelletDmg + pbRearCrit);
      // 3-target crowd: Tier 2 pierces 1 enemy behind; ~8 effective pellet hits across 3 targets
      const crowd3Target = 8 * pelletDmg;
      return {
        weapon,
        soloRawNormal,
        soloRawPointBlank,
        soloBossNormal,
        soloBossPointBlank,
        crowd3Target,
      };
    }
    case 'sawblade': {
      const cfg = WEAPON_BALANCE.sawblade;
      const tickDmg = cfg.baseDamage + tier * cfg.damagePerTier + Math.round(modMult);
      const bossTickDmg =
        tickDmg + (tickDmg >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE ? COMBAT.BOSS_WEAKSPOT_CRIT_BONUS : 0);
      // With hitCooldownSec = 0.28s and 4 bounces across 270x480 arena, a single blade averages ~2 ticks
      const expectedTicksSolo = 2;
      const expectedHitsCrowd = 4;
      return {
        weapon,
        soloRawNormal: tickDmg * expectedTicksSolo,
        soloRawPointBlank: tickDmg * expectedTicksSolo,
        soloBossNormal: bossTickDmg * expectedTicksSolo,
        soloBossPointBlank: bossTickDmg * expectedTicksSolo,
        crowd3Target: tickDmg * expectedHitsCrowd,
      };
    }
    case 'arccoil': {
      const cfg = WEAPON_BALANCE.arccoil;
      const primaryDmg = cfg.basePrimaryDamage + tier * cfg.damagePerTier + Math.round(modMult);
      const bossPrimaryDmg =
        primaryDmg + (primaryDmg >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE ? COMBAT.BOSS_WEAKSPOT_CRIT_BONUS : 0);
      const chainDmg = cfg.baseChainDamage + tier * cfg.damagePerTier + Math.round(modMult);
      return {
        weapon,
        soloRawNormal: primaryDmg,
        soloRawPointBlank: primaryDmg,
        soloBossNormal: bossPrimaryDmg,
        soloBossPointBlank: bossPrimaryDmg,
        crowd3Target: primaryDmg + chainDmg * 2,
      };
    }
  }
}

/**
 * Computes the exact expected rarity multiplier / mastery rank gain at a given room
 * by evaluating the probability distribution of `rollDraftRarity`.
 */
function expectedRarityGain(roomNumber: number, flowMultiplier = 2.0): {
  avgMasteryRanks: number;
  avgRarityMultiplier: number;
} {
  const roomFactor = Math.max(0, roomNumber - 1);
  const flowFactor = Math.max(0, flowMultiplier - 1);

  const weights: Record<BalanceRarityId, number> = {
    common: Math.max(8, 66 - roomFactor * 1.9 - flowFactor * 5),
    rare: 24 + Math.min(20, roomFactor * 0.7),
    epic: Math.max(0, 6 + roomFactor * 0.95 + flowFactor * 3),
    heroic: roomNumber >= 6 ? Math.max(0, 1 + (roomFactor - 5) * 0.65 + flowFactor * 2.5) : 0,
    mythic: roomNumber >= 12 ? Math.max(0, (roomFactor - 10) * 0.45 + flowFactor * 1.8) : 0,
  };

  let total = 0;
  for (const r of RARITY_ORDER) total += weights[r];

  let avgMasteryRanks = 0;
  let avgRarityMultiplier = 0;
  for (const r of RARITY_ORDER) {
    const p = weights[r] / total;
    avgMasteryRanks += p * MASTERY_RANKS_BY_RARITY[r];
    avgRarityMultiplier += p * RARITY_META[r].multiplier;
  }
  return { avgMasteryRanks, avgRarityMultiplier };
}

/**
 * Simulates a median player's endless progression across Rooms 1..60
 * and returns the per-room threat-to-player-DPS ratio and the Kill-Wall room.
 */
export function simulateEndlessRun(): {
  killWallRoom: number | null;
  snapshots: Array<{
    room: number;
    enemyCount: number;
    totalRoomHp: number;
    playerDps: number;
    threatToDpsRatio: number;
  }>;
} {
  let ordnanceRanks = 0;
  let modDmgBonus = 0;
  let perkBonusDmg = 0;
  let killWallRoom: number | null = null;
  const snapshots: Array<{
    room: number;
    enemyCount: number;
    totalRoomHp: number;
    playerDps: number;
    threatToDpsRatio: number;
  }> = [];

  for (let room = 1; room <= 60; room++) {
    const isBoss = room % BOSS_BALANCE.roomInterval === 0;
    let totalRoomHp = 0;
    let enemyCount = 0;

    if (isBoss) {
      const bossTier = Math.floor(room / BOSS_BALANCE.roomInterval);
      const escorts = getBossEscortKinds(bossTier);
      enemyCount = 1 + escorts.length;
      totalRoomHp = calcBossScaledHp(bossTier, 'standard');
      for (const escort of escorts) {
        if (escort !== 'boss') {
          totalRoomHp += calcEnemyScaledHp(escort, room, 'standard');
        }
      }
    } else {
      enemyCount = calcRoomEnemyCount(room);
      const pool = getEnemyKindPool(room, 1, 1, 1);
      const avgPoolHp =
        pool.reduce(
          (sum, kind) =>
            sum + calcEnemyScaledHp(kind as Exclude<EnemyKind, 'boss'>, room, 'standard'),
          0,
        ) / pool.length;
      totalRoomHp = avgPoolHp * enemyCount;
    }

    // Median player DPS model:
    // - 1.6s average Brake & Fire cadence at Charge Tier 2 (~1.4 targets hit per shot)
    // - Baseline weapon T2 dmg (6.25 avg across all 4 weapons) + core mod + perk bonus + ordnance
    const baseT2WeaponDmg = 6.25;
    const avgTargetsPerShot = isBoss ? 1.0 : 1.4;
    const shotDmg =
      baseT2WeaponDmg + modDmgBonus + perkBonusDmg + calcOrdnanceBonus(ordnanceRanks);
    const volleySec = 1.6;
    const playerDps = (shotDmg * avgTargetsPerShot) / volleySec;

    // Room threat scales with total HP and enemy bullet speed / fire-rate compression
    const speedPressure =
      calcEnemyBulletSpeedMul(room, 'standard') / calcEnemyBulletSpeedMul(1, 'standard');
    const cooldownPressure =
      calcEnemyCooldownMul(1, 'standard') / calcEnemyCooldownMul(room, 'standard');
    const enemyPressure = speedPressure * cooldownPressure;
    const overheat = calcOverheatTimings(enemyCount, isBoss);
    const effectiveClearBudgetSec = (isBoss ? overheat.overheatStartSec * 0.65 : overheat.overheatStartSec) / enemyPressure;
    const expectedClearTimeSec = totalRoomHp / playerDps;
    const threatToDpsRatio = expectedClearTimeSec / effectiveClearBudgetSec;

    if (killWallRoom === null && threatToDpsRatio >= 1.0) {
      killWallRoom = room;
    }

    snapshots.push({
      room,
      enemyCount,
      totalRoomHp: Math.round(totalRoomHp),
      playerDps: Number(playerDps.toFixed(2)),
      threatToDpsRatio: Number(threatToDpsRatio.toFixed(3)),
    });

    // Post-room Draft step (median build):
    // - Rooms 1..8: acquires 1 core damage mod (+1) and ~1.5 average tactical perk bonus
    // - Rooms 9..20: rarity upgrades damage mod toward Heroic/Mythic (+2) & begins mixing Mastery
    // - Rooms 21+: ~38% of drafts select ordnance_caliber (per slotB/slotC late mastery weights)
    const flow = Math.min(3.5, 1.0 + room * 0.12);
    const { avgMasteryRanks, avgRarityMultiplier } = expectedRarityGain(room, flow);
    if (room === 3) modDmgBonus = 1;
    if (room === 7 || room === 13) perkBonusDmg += 0.75;
    if (room >= 12) {
      modDmgBonus = Math.max(modDmgBonus, Math.round(avgRarityMultiplier));
    }
    const ordnancePickRate =
      room >= DRAFT_BALANCE.slotCMasteryLateRoom ? 0.38 : room >= 12 ? 0.18 : 0.05;
    ordnanceRanks += ordnancePickRate * avgMasteryRanks;
  }

  return { killWallRoom, snapshots };
}

describe('Ricochet Zero Rebalance & Endless Verification', () => {
  it('1. Weapon Tier-2 Parity & Shotgun Room 15 Boss Check', () => {
    const weapons: WeaponId[] = ['railgun', 'shotgun', 'sawblade', 'arccoil'];
    const unmodded = weapons.map((w) => calcTier2WeaponDamage(w, false));
    const modded = weapons.map((w) => calcTier2WeaponDamage(w, true));

    // Verify procCoeff exports
    expect(WEAPON_BALANCE.railgun.procCoeff).toBe(1.0);
    expect(WEAPON_BALANCE.arccoil.procCoeff).toBe(0.6);
    expect(WEAPON_BALANCE.sawblade.procCoeff).toBe(0.4);
    expect(WEAPON_BALANCE.shotgun.procCoeff).toBe(0.2);

    // No weapon exceeds 1.5x the weakest weapon on normal-range solo boss (unmodded T2)
    const rawNormalDamages = unmodded.map((s) => s.soloRawNormal);
    const bossNormalDamages = unmodded.map((s) => s.soloBossNormal);
    expect(Math.max(...rawNormalDamages) / Math.min(...rawNormalDamages)).toBeLessThanOrEqual(1.5);
    expect(Math.max(...bossNormalDamages) / Math.min(...bossNormalDamages)).toBeLessThanOrEqual(1.5);

    // Every weapon produces meaningful 3-target crowd & point-blank output
    for (const snap of modded) {
      expect(snap.soloBossNormal).toBeGreaterThan(0);
      expect(snap.soloBossPointBlank).toBeGreaterThanOrEqual(snap.soloBossNormal);
      expect(snap.crowd3Target).toBeGreaterThan(snap.soloRawNormal);
    }

    // Shotgun Tier 2 (unmodded normal/point-blank flank & modded normal) cannot 2-shot a Room 15 Standard Boss
    const room15BossHp = calcBossScaledHp(3, 'standard'); // Math.round(48 * 0.88) = 42
    const shotgunUnmodded = unmodded.find((s) => s.weapon === 'shotgun')!;
    const shotgunModded = modded.find((s) => s.weapon === 'shotgun')!;
    expect(shotgunUnmodded.soloBossNormal * 2).toBeLessThan(room15BossHp);
    expect(shotgunUnmodded.soloRawPointBlank * 2).toBeLessThan(room15BossHp);
    expect(shotgunModded.soloBossNormal * 2).toBeLessThan(room15BossHp);
  });

  it('2. Eliminates Mid-Game HP Plateau & Scales Continuously Past Room 20', () => {
    expect(ENEMY_BALANCE.roomScaleStartRoom).toBe(6);
    expect(ENEMY_BALANCE.bulletSpeedRoomScalePerRoom).toBe(0.012);
    expect(ENEMY_BALANCE.cooldownRoomCompressPerRoom).toBe(0.01);

    // Increases at least once every 4 rooms across Rooms 1..20
    for (let r = 1; r <= 16; r++) {
      const hpNow = calcEnemyScaledHp('slime', r, 'standard');
      const hpPlus4 = calcEnemyScaledHp('slime', r + 4, 'standard');
      expect(hpPlus4).toBeGreaterThan(hpNow);
    }

    // Monotonically non-decreasing & strictly growing past Room 20
    for (let r = 20; r < 60; r++) {
      expect(calcEnemyScaledHp('slime', r + 1, 'standard')).toBeGreaterThanOrEqual(
        calcEnemyScaledHp('slime', r, 'standard'),
      );
    }
    expect(calcEnemyScaledHp('slime', 30, 'standard')).toBeGreaterThan(
      calcEnemyScaledHp('slime', 20, 'standard'),
    );
    expect(calcEnemyScaledHp('slime', 40, 'standard')).toBeGreaterThan(
      calcEnemyScaledHp('slime', 30, 'standard'),
    );
    expect(calcEnemyScaledHp('slime', 50, 'standard')).toBeGreaterThan(
      calcEnemyScaledHp('slime', 40, 'standard'),
    );

    // Role weights keep sniper/bomb_bot/drone ~10-15% lighter than slime
    const slimeR20 = calcEnemyScaledHp('slime', 20, 'standard');
    expect(calcEnemyScaledHp('sniper', 20, 'standard')).toBeLessThan(slimeR20);
    expect(calcEnemyScaledHp('bomb_bot', 20, 'standard')).toBeLessThan(slimeR20);
    expect(calcEnemyScaledHp('drone', 20, 'standard')).toBeLessThan(slimeR20);

    // Endless boss curve stays synchronized with 1.06^5 room scaling
    expect(calcBossScaledHp(1, 'standard')).toBe(Math.round(18 * 0.88));
    expect(calcBossScaledHp(4, 'standard')).toBe(Math.round(68 * 0.88));
    expect(calcBossScaledHp(6, 'standard')).toBeGreaterThan(calcBossScaledHp(5, 'standard'));
  });

  it('3. Endless Escalation, Zone-Opener Breathers & Kill-Wall Between Rooms 32 and 55', () => {
    // Zone-opener rooms (6, 11, 16, 21) have strictly fewer enemies than (4, 9, 14, 19)
    expect(calcRoomEnemyCount(6)).toBeLessThan(calcRoomEnemyCount(4));
    expect(calcRoomEnemyCount(11)).toBeLessThan(calcRoomEnemyCount(9));
    expect(calcRoomEnemyCount(16)).toBeLessThan(calcRoomEnemyCount(14));
    expect(calcRoomEnemyCount(21)).toBeLessThan(calcRoomEnemyCount(19));

    // Portrait hard cap of 11 through Room 60
    for (let r = 1; r <= 60; r++) {
      expect(calcRoomEnemyCount(r)).toBeLessThanOrEqual(11);
      expect(calcRoomEnemyCount(r)).toBeGreaterThanOrEqual(3);
    }

    // Endless composition escalation
    expect(getMaxSpecialEnemies(14)).toBe(2);
    expect(getMaxSpecialEnemies(15)).toBe(3);
    expect(getMaxSpecialEnemies(25)).toBe(4);
    expect(getMaxSpecialEnemies(35)).toBe(5);
    expect(getEnemyKindPool(29, 0, 0, 0)).toContain('slime');
    expect(getEnemyKindPool(30, 0, 0, 0)).not.toContain('slime');
    expect(getEnemyKindPool(30, 5, 5, 5)).toContain('spike_slime');

    // Kill-wall simulation across Rooms 1..60
    const sim = simulateEndlessRun();
    expect(sim.killWallRoom).not.toBeNull();
    expect(sim.killWallRoom!).toBeGreaterThanOrEqual(32);
    expect(sim.killWallRoom!).toBeLessThanOrEqual(55);

    const room25 = sim.snapshots.find((s) => s.room === 25)!;
    const room60 = sim.snapshots.find((s) => s.room === 60)!;
    expect(room25.threatToDpsRatio).toBeLessThan(1.0);
    expect(room60.threatToDpsRatio).toBeGreaterThan(1.2);
  });

  it('4. Enforces Physics Caps, Rarity Thresholds, Mastery Rank-1 Value & Overheat Scaling', () => {
    expect(calcWallRestitution(10)).toBeLessThanOrEqual(0.99);
    expect(calcEffectiveDrag(10)).toBeGreaterThanOrEqual(0.45);
    expect(calcMaxLaunchSpeed(10, 99)).toBeLessThanOrEqual(PHYSICS.MAX_LAUNCH_SPEED * 1.45);

    expect(calcKineticBonus(1)).toBeGreaterThan(0);
    expect(calcOrdnanceBonus(1)).toBeGreaterThan(0);

    // Rarity multipliers tightened
    expect(RARITY_META.common.multiplier).toBe(1.0);
    expect(RARITY_META.rare.multiplier).toBe(1.25);
    expect(RARITY_META.epic.multiplier).toBe(1.5);
    expect(RARITY_META.heroic.multiplier).toBe(1.8);
    expect(RARITY_META.mythic.multiplier).toBe(2.1);

    // Heroic unlocks >= Room 6, Mythic unlocks >= Room 12
    for (let i = 0; i < 60; i++) {
      const r5 = rollDraftRarity(5, 2.0);
      expect(['common', 'rare', 'epic']).toContain(r5);
      const r11 = rollDraftRarity(11, 2.0);
      expect(r11).not.toBe('mythic');
    }

    // Overheat helper scales by enemyCount and preserves backwards-compatible OVERHEAT exports
    expect(OVERHEAT.WARNING_START_SEC).toBe(20);
    expect(OVERHEAT.OVERHEAT_START_SEC).toBe(23);
    const combatOh = calcOverheatTimings(5, false);
    expect(combatOh.warningStartSec).toBe(24);
    expect(combatOh.overheatStartSec).toBe(27);
    expect(combatOh.disabled).toBe(false);

    const bossOh = calcOverheatTimings(5, true);
    expect(bossOh.warningStartSec).toBe(48);
    expect(bossOh.overheatStartSec).toBe(54);
    expect(bossOh.disabled).toBe(true);
  });
});

describe('Engine Balance Guardrails (Fixes #1-#4)', () => {
  it('1. Focus Energy Pool starves 0.35s/0.60s stutter-stalling over 30s while sustaining aggressive kinetic play', () => {
    const keepDummyEnemy = (): Enemy => ({
      id: 90001,
      kind: 'sniper',
      x: 220,
      y: 80,
      vx: 0,
      vy: 0,
      radius: 10,
      hp: 999,
      maxHp: 999,
      hitFlash: 0,
      slammedTimer: 0,
      angle: 0,
      sniperState: 'cooldown',
      stateTimer: 999,
      canShoot: false,
      stationary: true,
    });

    // Stutter-staller: taps Focus for 0.35s every 0.60s for 30s with no bounces/kills
    const stallEngine = new GameEngine();
    stallEngine.startNewRun('railgun');
    stallEngine.hazards = [];
    stallEngine.enemies = [keepDummyEnemy()];

    let stallSlowMoSec = 0;
    let deniedSeen = false;
    const step = 0.05;
    for (let cycle = 0; cycle < 50; cycle++) {
      stallEngine.handlePointerDown(135, 300, 1, cycle * 600);
      stallEngine.handlePointerMove(135, 330, 1);
      if (!stallEngine.getRenderState().aim.slowMoActive) {
        deniedSeen = true;
      }
      for (let i = 0; i < 7; i++) {
        if (stallEngine.getRenderState().aim.slowMoActive) {
          stallSlowMoSec += step;
        }
        stallEngine.update(step);
      }
      // Cancel / release back at start without launching
      stallEngine.handlePointerUp(135, 300, 1, cycle * 600 + 350);
      for (let i = 0; i < 5; i++) {
        stallEngine.update(step);
      }
    }

    // Aggressive kinetic player: aims 0.45s, launches into wall bounces & kills over 30s
    const aggroEngine = new GameEngine();
    aggroEngine.startNewRun('railgun');
    aggroEngine.hazards = [];
    let nextId = 91000;
    const spawnKillableAndAnchor = () => {
      aggroEngine.enemies = [
        keepDummyEnemy(),
        {
          id: ++nextId,
          kind: 'slime',
          x: 135,
          y: 240,
          vx: 0,
          vy: 0,
          radius: 10,
          hp: 1,
          maxHp: 1,
          hitFlash: 0,
          slammedTimer: 0,
          angle: 0,
          stateTimer: 999,
          canShoot: false,
        },
      ];
    };
    spawnKillableAndAnchor();

    let aggroSlowMoSec = 0;
    for (let cycle = 0; cycle < 20; cycle++) {
      aggroEngine.player.x = 135;
      aggroEngine.player.y = 320;
      aggroEngine.player.vx = 0;
      aggroEngine.player.vy = 0;
      aggroEngine.handlePointerDown(135, 320, 1, cycle * 1500);
      aggroEngine.handlePointerMove(135, 360, 1);
      for (let i = 0; i < 9; i++) {
        if (aggroEngine.getRenderState().aim.slowMoActive) {
          aggroSlowMoSec += step;
        }
        aggroEngine.update(step);
      }
      aggroEngine.handlePointerUp(135, 360, 1, cycle * 1500 + 450);

      // Simulate flight: bounce off side wall and ram killable slime
      aggroEngine.player.x = ARENA.left + aggroEngine.player.radius + 1;
      aggroEngine.player.vx = -360;
      aggroEngine.player.vy = 0;
      aggroEngine.stepSimulation(PHYSICS.FIXED_DT);

      const target = aggroEngine.enemies.find((e) => e.id !== 90001);
      if (target) {
        aggroEngine.player.x = target.x;
        aggroEngine.player.y = target.y;
        aggroEngine.player.vx = 0;
        aggroEngine.player.vy = -300;
        aggroEngine.player.armored = true;
        aggroEngine.stepSimulation(PHYSICS.FIXED_DT);
      }
      spawnKillableAndAnchor();

      for (let i = 0; i < 21; i++) {
        aggroEngine.update(step);
      }
    }

    expect(deniedSeen).toBe(true);
    expect(stallSlowMoSec).toBeLessThan(2.5);
    expect(aggroSlowMoSec).toBeGreaterThan(7.0);
    expect(stallSlowMoSec).toBeLessThan(aggroSlowMoSec * 0.35);

    // Launching below FOCUS_MIN_ENTER_SEC still launches cleanly without slow-mo
    stallEngine.player.vx = 0;
    stallEngine.player.vy = 0;
    stallEngine.handlePointerDown(135, 300, 2, 40000);
    stallEngine.handlePointerMove(135, 350, 2);
    expect(stallEngine.getRenderState().aim.slowMoActive).toBe(false);
    expect(stallEngine.floatingTexts.some((ft) => ft.text === 'LOW FOCUS')).toBe(true);
    stallEngine.handlePointerUp(135, 350, 2, 40150);
    expect(stallEngine.player.vy).toBeLessThan(-PHYSICS.ARMORED_SPEED_THRESHOLD);
  });

  it('2. Sawblade ctx.bonusDamage triggers once on blade 0 first hit, and ordnance_caliber scales by procCoeff', () => {
    const engine = new GameEngine();
    engine.startNewRun('sawblade');
    engine.hazards = [];
    engine.player.perks.momentum_edge = 1;
    engine.player.perks.ricochet_crit = 1;
    engine.player.perks.perfect_brake = 1;
    engine.player.perks.ordnance_caliber = 2; // calcOrdnanceBonus(2) = 1.0

    const dummy: Enemy = {
      id: 92001,
      kind: 'slime',
      x: 135,
      y: 220,
      vx: 0,
      vy: 0,
      radius: 10,
      hp: 50,
      maxHp: 50,
      hitFlash: 0,
      slammedTimer: 0,
      angle: 0,
      stateTimer: 999,
      canShoot: false,
    };
    engine.enemies = [dummy];

    // Trigger wall bounce so perfect_brake window is active, then Brake & Fire
    engine.player.x = ARENA.left + engine.player.radius + 1;
    engine.player.y = 280;
    engine.player.vx = -350;
    engine.player.vy = 0;
    engine.player.armored = true;
    engine.player.chargeTier = 1;
    engine.stepSimulation(PHYSICS.FIXED_DT); // bounces -> chargeTier = 2

    engine.player.x = 135;
    engine.player.y = 260;
    engine.player.vx = 0;
    engine.player.vy = -320;
    engine.player.aimDirX = 0;
    engine.player.aimDirY = -1;
    engine.player.armored = true;

    engine.handlePointerDown(135, 260, 1, 1000);
    engine.handlePointerUp(135, 260, 1, 1050);

    expect(engine.sawblades).toHaveLength(1);
    const blade = engine.sawblades[0];
    // Tier 2 sawblade = 2 + 2*0.5 + 1.0*0.4 (ordnance procCoeff) = 3.4; bonusDamage = 3
    expect(blade.damage).toBeCloseTo(3.4, 5);
    expect(blade.bonusDamage).toBe(3);

    // 1st tick hits dummy -> consumes bonusDamage once (6.4 dmg)
    blade.x = dummy.x;
    blade.y = dummy.y;
    engine.stepSimulation(PHYSICS.FIXED_DT);
    expect(50 - dummy.hp).toBeCloseTo(6.4, 5);
    expect(blade.bonusDamage).toBe(0);

    // Wait past hitCooldownSec and hit dummy a 2nd time -> only base blade.damage (3.4)
    const cdSteps = Math.ceil((WEAPON_BALANCE.sawblade.hitCooldownSec + 0.02) / PHYSICS.FIXED_DT);
    for (let i = 0; i < cdSteps; i++) {
      blade.x = 50;
      blade.y = 400;
      engine.stepSimulation(PHYSICS.FIXED_DT);
    }
    blade.x = dummy.x;
    blade.y = dummy.y;
    const hpBeforeSecond = dummy.hp;
    engine.stepSimulation(PHYSICS.FIXED_DT);
    expect(hpBeforeSecond - dummy.hp).toBeCloseTo(3.4, 5);

    // Shotgun ordnance_caliber scales by WEAPON_BALANCE.shotgun.procCoeff (0.2)
    const shotEngine = new GameEngine();
    shotEngine.startNewRun('shotgun');
    shotEngine.hazards = [];
    shotEngine.enemies = [];
    shotEngine.player.perks.ordnance_caliber = 2; // +1.0 raw
    shotEngine.player.weaponMods.shot_caliber = 1; // +0.4 per pellet
    shotEngine.player.x = 135;
    shotEngine.player.y = 260;
    shotEngine.player.vx = 0;
    shotEngine.player.vy = -260;
    shotEngine.player.aimDirX = 0;
    shotEngine.player.aimDirY = -1;
    shotEngine.player.armored = true;
      // Test 1-hit at T1: shotgun requires chargeTier >= 1 to fire
    shotEngine.player.chargeTier = 1;
    shotEngine.handlePointerDown(135, 260, 1, 1000);
    shotEngine.handlePointerUp(135, 260, 1, 1040);
    expect(shotEngine.projectiles.length).toBeGreaterThan(0);
    expect(shotEngine.projectiles[0].damage).toBeCloseTo(
      WEAPON_BALANCE.shotgun.baseDamage +
        WEAPON_BALANCE.shotgun.caliberBonusPerPellet +
        1.0 * WEAPON_BALANCE.shotgun.procCoeff,
      5,
    );

    // Arc Coil primary uses 1.0x ordnance_caliber; chain jump uses 0.6x procCoeff (at tier 1)
    const arcEngine = new GameEngine();
    arcEngine.startNewRun('arccoil');
    arcEngine.hazards = [];
    arcEngine.player.perks.ordnance_caliber = 2; // +1.0 raw
    const arcT1: Enemy = {
      id: 92101,
      kind: 'slime',
      x: 135,
      y: 220,
      vx: 0,
      vy: 0,
      radius: 10,
      hp: 20,
      maxHp: 20,
      hitFlash: 0,
      slammedTimer: 0,
      angle: 0,
      stateTimer: 999,
      canShoot: false,
    };
    const arcT2: Enemy = { ...arcT1, id: 92102, y: 170 };
    arcEngine.enemies = [arcT1, arcT2];
    arcEngine.player.x = 135;
    arcEngine.player.y = 260;
    arcEngine.player.vx = 0;
    arcEngine.player.vy = -260;
    arcEngine.player.aimDirX = 0;
    arcEngine.player.aimDirY = -1;
    arcEngine.player.armored = true;
    arcEngine.player.chargeTier = 1;
    arcEngine.handlePointerDown(135, 260, 1, 1000);
    arcEngine.handlePointerUp(135, 260, 1, 1040);
    expect(20 - arcT1.hp).toBeCloseTo(
      WEAPON_BALANCE.arccoil.basePrimaryDamage + WEAPON_BALANCE.arccoil.damagePerTier + 1.0,
      5,
    );
    expect(20 - arcT2.hp).toBeCloseTo(
      WEAPON_BALANCE.arccoil.baseChainDamage +
        WEAPON_BALANCE.arccoil.damagePerTier +
        1.0 * WEAPON_BALANCE.arccoil.procCoeff,
      5,
    );

    // arc_fork applies ctx.bonusDamage ONLY once (fork 0), never doubling on fork 1
    const forkBonusEngine = new GameEngine();
    forkBonusEngine.startNewRun('arccoil');
    forkBonusEngine.hazards = [];
    forkBonusEngine.player.weaponMods.arc_fork = 1;
    forkBonusEngine.player.perks.momentum_edge = 1;
    const forkA: Enemy = { ...arcT1, id: 92201, x: 125, y: 205, hp: 20, maxHp: 20 };
    const forkB: Enemy = { ...arcT1, id: 92202, x: 145, y: 298, hp: 20, maxHp: 20 };
    forkBonusEngine.enemies = [forkA, forkB];
    forkBonusEngine.player.x = 135;
    forkBonusEngine.player.y = 330;
    forkBonusEngine.player.vx = 0;
    forkBonusEngine.player.vy = -310; // triggers momentum_edge (+1)
    forkBonusEngine.player.aimDirX = 0;
    forkBonusEngine.player.aimDirY = -1;
    forkBonusEngine.player.armored = true;
    forkBonusEngine.player.chargeTier = 1;
    forkBonusEngine.handlePointerDown(135, 330, 1, 1000);
    forkBonusEngine.handlePointerUp(135, 330, 1, 1040);
    const baseT1Primary = WEAPON_BALANCE.arccoil.basePrimaryDamage + WEAPON_BALANCE.arccoil.damagePerTier;
    const totalDmgAcrossBoth = (20 - forkA.hp) + (20 - forkB.hp);
    expect(totalDmgAcrossBoth).toBeCloseTo(baseT1Primary * 2 + 1, 5);
  });

  it('3. Overheat is disabled in Boss rooms (no warning at 20s or wall damage at 23s+) and keeps initialRoomEnemyCount fixed', () => {
    const engine = new GameEngine();
    engine.startNewRun('railgun');
    (engine as unknown as { loadRoom: (n: number) => void }).loadRoom(5);
    expect(engine.isBossRoom).toBe(true);
    expect(engine.player.shield).toBe(1);
    expect(engine.player.hp).toBe(3);

    // Advance past 20s, 23s, and 54s -> no warning or OVERHEAT! text
    for (const t of [20.5, 23.5, 55]) {
      engine.roomTimer = t;
      engine.stepSimulation(PHYSICS.FIXED_DT);
      expect(engine.floatingTexts.some((ft) => ft.text === 'OVERHEAT!')).toBe(false);
    }

    // Bounce off wall at 25s and 55s -> 0 damage, normal charge gain
    engine.roomTimer = 25;
    engine.player.x = ARENA.left + engine.player.radius + 1;
    engine.player.y = 350;
    engine.player.vx = -320;
    engine.player.vy = 0;
    engine.player.armored = true;
    engine.player.chargeTier = 0;
    engine.stepSimulation(PHYSICS.FIXED_DT);

    expect(engine.player.shield).toBe(1);
    expect(engine.player.hp).toBe(3);
    expect(engine.player.chargeTier).toBe(1);

    // Normal room uses initialRoomEnemyCount even after enemies are killed mid-room
    (engine as unknown as { loadRoom: (n: number) => void }).loadRoom(4); // 5 enemies -> overheatStartSec = 27
    expect(engine.isBossRoom).toBe(false);
    expect(engine.initialRoomEnemyCount).toBe(5);
    engine.enemies = [engine.enemies[0]]; // 4 enemies killed -> live count is 1 (would be 22.2s if live)
    engine.roomTimer = 23.5; // past 22.2s, before 27s
    engine.player.x = ARENA.left + engine.player.radius + 1;
    engine.player.y = 350;
    engine.player.vx = -320;
    engine.player.vy = 0;
    engine.player.armored = true;
    engine.player.chargeTier = 0;
    engine.stepSimulation(PHYSICS.FIXED_DT);
    expect(engine.player.shield).toBe(1);
    expect(engine.player.chargeTier).toBe(1);
  });

  it('4. Tier-3 Railgun & Arc Coil pierce/bleed Boss frontal shield while lower tiers deflect', () => {
    const makeBoss = (hp = 40): Enemy => ({
      id: 93001,
      kind: 'boss',
      x: 135,
      y: 160,
      vx: 0,
      vy: 0,
      radius: 20,
      hp,
      maxHp: hp,
      hitFlash: 0,
      slammedTimer: 0,
      angle: Math.PI / 2, // faces +y (downward toward player)
      stateTimer: 999,
      bossPhase: 0,
    });

    // Railgun T2 deflects frontally; T3 pierces at railgunMaxChargeShieldPierceRatio
    const railEngine = new GameEngine();
    railEngine.startNewRun('railgun');
    railEngine.hazards = [];
    const bossR = makeBoss(40);
    railEngine.enemies = [bossR];

    railEngine.player.x = 135;
    railEngine.player.y = 260;
    railEngine.player.vx = 0;
    railEngine.player.vy = -300;
    railEngine.player.aimDirX = 0;
    railEngine.player.aimDirY = -1;
    railEngine.player.armored = true;
    railEngine.player.chargeTier = 2;
    railEngine.handlePointerDown(135, 260, 1, 1000);
    railEngine.handlePointerUp(135, 260, 1, 1040);
    expect(bossR.hp).toBe(40);
    expect(railEngine.floatingTexts.some((ft) => ft.text === 'DEFLECT!')).toBe(true);

    railEngine.floatingTexts = [];
    // Advance past anti-macro fire cycle cooldown (0.24s)
    for (let i = 0; i < 32; i++) {
      railEngine.stepSimulation(PHYSICS.FIXED_DT);
    }
    railEngine.player.x = 135;
    railEngine.player.y = 260;
    railEngine.player.vx = 0;
    railEngine.player.vy = -300;
    railEngine.player.armored = true;
    railEngine.player.chargeTier = COMBAT.MAX_CHARGE_TIER;
    railEngine.handlePointerDown(135, 260, 2, 1200);
    railEngine.handlePointerUp(135, 260, 2, 1240);
    const expectedRailPierce = (3 + 3 * 2) * BOSS_BALANCE.railgunMaxChargeShieldPierceRatio; // 4.5
    expect(40 - bossR.hp).toBeCloseTo(expectedRailPierce, 5);
    expect(railEngine.floatingTexts.some((ft) => ft.text === 'SHIELD CRACK!')).toBe(true);

    // Arc Coil T2 deflects frontally; T3 primary bleeds at arccoilMaxChargeShieldBleedRatio
    const arcEngine = new GameEngine();
    arcEngine.startNewRun('arccoil');
    arcEngine.hazards = [];
    const bossA = makeBoss(40);
    arcEngine.enemies = [bossA];

    arcEngine.player.x = 135;
    arcEngine.player.y = 260;
    arcEngine.player.vx = 0;
    arcEngine.player.vy = -300;
    arcEngine.player.aimDirX = 0;
    arcEngine.player.aimDirY = -1;
    arcEngine.player.armored = true;
    arcEngine.player.chargeTier = 2;
    arcEngine.handlePointerDown(135, 260, 1, 1000);
    arcEngine.handlePointerUp(135, 260, 1, 1040);
    expect(bossA.hp).toBe(40);

    arcEngine.floatingTexts = [];
    for (let i = 0; i < 32; i++) {
      arcEngine.stepSimulation(PHYSICS.FIXED_DT);
    }
    arcEngine.player.x = 135;
    arcEngine.player.y = 260;
    arcEngine.player.vx = 0;
    arcEngine.player.vy = -300;
    arcEngine.player.armored = true;
    arcEngine.player.chargeTier = COMBAT.MAX_CHARGE_TIER;
    arcEngine.handlePointerDown(135, 260, 2, 1200);
    arcEngine.handlePointerUp(135, 260, 2, 1240);
    const expectedArcBleed = (3 + 3 * 1) * BOSS_BALANCE.arccoilMaxChargeShieldBleedRatio; // 2.7
    expect(40 - bossA.hp).toBeCloseTo(expectedArcBleed, 5);
    expect(arcEngine.floatingTexts.some((ft) => ft.text === 'SHIELD CRACK!')).toBe(true);

    // Escort-chain bypass behind Boss still deals full chain damage + weakspot crit
    const escortEngine = new GameEngine();
    escortEngine.startNewRun('arccoil');
    escortEngine.hazards = [];
    const bossE = makeBoss(40); // faces +y
    const escort: Enemy = {
      id: 93002,
      kind: 'drone',
      x: 135,
      y: 110, // behind boss (y < 160)
      vx: 0,
      vy: 0,
      radius: 10,
      hp: 20,
      maxHp: 20,
      hitFlash: 0,
      slammedTimer: 0,
      angle: 0,
      stateTimer: 999,
      canShoot: false,
    };
    escortEngine.enemies = [escort, bossE];
    escortEngine.player.x = 135;
    escortEngine.player.y = 60;
    escortEngine.player.vx = 0;
    escortEngine.player.vy = 260;
    escortEngine.player.aimDirX = 0;
    escortEngine.player.aimDirY = 1;
    escortEngine.player.armored = true;
    escortEngine.player.chargeTier = 1;
    escortEngine.handlePointerDown(135, 60, 1, 1000);
    escortEngine.handlePointerUp(135, 60, 1, 1040);
    // Primary hits escort, chains to unshielded rear of boss for full T1 chain dmg (2) + weakspot crit (+1) = 3
    expect(40 - bossE.hp).toBe(2 + COMBAT.BOSS_WEAKSPOT_CRIT_BONUS);
  });
});
