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
import type { EnemyKind, WeaponId } from './entities';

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
      const pelletDmg = cfg.baseDamage + tierBonus + Math.round(modMult);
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
    expect(WEAPON_BALANCE.shotgun.procCoeff).toBe(0.25);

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
