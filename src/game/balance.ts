import type { EnemyKind, PerkId, WeaponId, WeaponModId } from './entities';

// ============================================================================
// RICOCHET ZERO — CENTRALIZED BALANCE CONFIGURATION & SCALING CURVES
// Edit only this file for future gameplay balance patches.
// Non-balance constants (canvas dimensions, arena bounds, colors, storage keys,
// transition timings) live in src/game/constants.ts.
// ============================================================================

// ---- 1. Physics & Momentum ----

export const PHYSICS = {
  FIXED_DT: 1 / 120,
  MAX_FRAME_DT: 0.05,
  MAX_SUBSTEP_DIST: 2.5,
  PLAYER_RADIUS: 7,
  PLAYER_DRAG: 0.78, // Exponential velocity decay per second
  MIN_LAUNCH_SPEED: 95,
  MAX_LAUNCH_SPEED: 470,
  MIN_PULL_RATIO: 0.08,
  WALL_RESTITUTION: 0.94,
  MAX_WALL_RESTITUTION: 0.99,
  ARMORED_SPEED_THRESHOLD: 150,
  MIN_BANK_NORMAL_SPEED: 165,
  STOP_SPEED_THRESHOLD: 14,
  ENEMY_KNOCKBACK_DRAG: 4.5,
  ENEMY_WALL_RESTITUTION: 0.6,
  PLAYER_ENEMY_COLLISION_RESTITUTION: 0.95,
  PLAYER_VULN_COLLISION_RESTITUTION: 0.7,
  ENEMY_SEPARATION_RESTITUTION: 0.6,
  WALL_SLAM_SPEED_THRESHOLD: 135,
  BUMPER_BOUNCE_SPEED: 440,
  BARREL_ARMORED_MIN_ESCAPE_SPEED: 240,
} as const;

// ---- 2. Controls & Slow-Mo Focus ----

export const CONTROLS = {
  DRAG_THRESHOLD_PX: 13,
  HOLD_SLOWMO_DELAY_MS: 160,
  TAP_MAX_DURATION_MS: 170,
  WEAPON_FIRE_COOLDOWN_SEC: 0.24,
  SLINGSHOT_MAX_PULL_PX: 68,
  MIN_PULL_SENSITIVITY_PX: 44,
  MAX_PULL_SENSITIVITY_PX: 96,
  AIM_TIME_SCALE: 0.12,
  AIM_MAX_DURATION_SEC: 2.5,
  FOCUS_MIN_ENTER_SEC: 0.35,
  FOCUS_ACTIVATION_COST_SEC: 0.25,
  FOCUS_REGEN_DELAY_SEC: 0.45,
  FOCUS_PASSIVE_REGEN_PER_SEC: 0.75,
  FOCUS_REFUND_BOUNCE_SEC: 0.25,
  FOCUS_REFUND_RAM_OR_KILL_SEC: 0.5,
  FOCUS_RAMPOUT_SEC: 0.25,
  BASE_PREVIEW_BOUNCES: 1,
  POST_SLOWMO_LAUNCH_WINDOW_SEC: 1.8,
} as const;

// ---- 3. Combat, Survival & Hazards ----

export const COMBAT = {
  BASE_MAX_HP: 3,
  BASE_MAX_SHIELD: 1,
  HARD_MAX_HP: 4,
  HARD_MAX_SHIELD: 3,
  PLAYER_IFRAMES_SEC: 0.9,
  HITSTOP_HEAVY_SEC: 0.045,
  HITSTOP_LIGHT_SEC: 0.022,
  HITSTOP_ARC_UNCHARGED_SEC: 0.014,
  MAX_CHARGE_TIER: 3,
  MAX_WEAPON_UPGRADES: 3,
  MAX_WEAPON_MOD_RANK: 1,
  MOMENTUM_EDGE_MIN_SPEED: 290,
  PERFECT_BRAKE_WINDOW_SEC: 0.22,
  SKIP_DRAFT_BASE_BONUS: 150,
  BOSS_SHIELD_HALF_ANGLE_RAD: (48 * Math.PI) / 180,
  SHIELD_DEFLECT_COOLDOWN_SEC: 0.08,
  BOSS_WEAKSPOT_MIN_DAMAGE: 2,
  BOSS_WEAKSPOT_CRIT_BONUS: 1,
  RAM_BASE_DAMAGE: 1,
  RAM_CHARGED_TIER_MIN: 2,
  RAM_CHARGED_BONUS_DAMAGE: 1,
  RAM_BASE_KNOCKBACK: 290,
  RAM_KNOCKBACK_PER_TIER: 35,
  RAM_SLAM_TIMER_SEC: 0.8,
  WALL_SLAM_BONUS_DAMAGE: 2,
  BOMB_BLAST_RADIUS: 44,
  BOMB_DAMAGE: 3,
  BOMB_BLAST_KNOCKBACK: 200,
  BOMB_SHRAPNEL_COUNT: 6,
  BOMB_SHRAPNEL_SPEED: 130,
  BOMB_SHRAPNEL_RADIUS: 3.2,
  BOMB_SHRAPNEL_OFFSET: 8,
  BARREL_BLAST_RADIUS: 48,
  BARREL_DAMAGE: 4,
  BRAKE_SHOCKWAVE_RADIUS: 42,
  BRAKE_SHOCKWAVE_PUSH_SPEED: 250,
  EXPLOSIVE_SLAM_RADIUS: 36,
  EXPLOSIVE_SLAM_RADIUS_PER_STACK: 10,
  EXPLOSIVE_SLAM_BASE_DAMAGE: 2,
  EXPLOSIVE_SLAM_KNOCKBACK: 140,
} as const;

export const HAZARD_BALANCE = {
  barrel: {
    radius: 10,
    hp: 1,
  },
  bumper: {
    radius: 11,
    hp: 999,
  },
} as const;

// ---- 4. Flow & Score Economy ----

export const FLOW = {
  BASE_MAX: 5.0,
  SURGE_MAX_BONUS: 2.0,
  VELOCITY_TUNING_CAP_PER_STACK: 0.15,
  KILL_GAIN: 0.5,
  FOCUS_KILL_REFUND_GAIN: 0.5,
  NO_HIT_BASE_GAIN: 0.5,
  NO_HIT_SURGE_BONUS: 0.5,
  MULTIKILL_WINDOW_SEC: 0.6,
  MULTIKILL_FLOW_MIN_COUNT: 2,
  ENEMY_KILL_POINTS: 100,
  BOSS_KILL_POINTS: 500,
  ROOM_CLEAR_POINTS_PER_ROOM: 100,
  OVERCLOCK_SCORE_PER_STACK: 0.08,
} as const;

// ---- 5. Anti-Stall Arena Overheat ----

export const OVERHEAT = {
  WARNING_START_SEC: 20,
  WARNING_DURATION_SEC: 3,
  OVERHEAT_START_SEC: 23,
  WALL_DAMAGE: 1,
} as const;

export function calcOverheatTimings(
  enemyCount: number,
  isBossRoom: boolean,
): { warningStartSec: number; overheatStartSec: number; disabled: boolean } {
  const baseWarn = Number((18 + enemyCount * 1.2).toFixed(2));
  const baseOverheat = Number((baseWarn + OVERHEAT.WARNING_DURATION_SEC).toFixed(2));
  if (isBossRoom) {
    return {
      warningStartSec: Number((baseWarn * 2).toFixed(2)),
      overheatStartSec: Number((baseOverheat * 2).toFixed(2)),
      disabled: true,
    };
  }
  return {
    warningStartSec: baseWarn,
    overheatStartSec: baseOverheat,
    disabled: false,
  };
}

// ---- 6. Rarity & Difficulty Modes ----

export const RARITY_ORDER = ['common', 'rare', 'epic', 'heroic', 'mythic'] as const;
export type BalanceRarityId = (typeof RARITY_ORDER)[number];

export const RARITY_META = {
  common: { label: 'COMMON', color: '#9aa8cc', multiplier: 1.0 },
  rare: { label: 'RARE', color: '#2cf5ff', multiplier: 1.25 },
  epic: { label: 'EPIC', color: '#b967ff', multiplier: 1.5 },
  heroic: { label: 'HEROIC', color: '#ffd447', multiplier: 1.8 },
  mythic: { label: 'MYTHIC', color: '#ff2e88', multiplier: 2.1 },
} as const;

export const MASTERY_RANKS_BY_RARITY: Record<BalanceRarityId, number> = {
  common: 1,
  rare: 2,
  epic: 3,
  heroic: 4,
  mythic: 5,
};

export function getMasteryRankGain(rarity: BalanceRarityId): number {
  return MASTERY_RANKS_BY_RARITY[rarity];
}

export function getRarityMultiplier(rarity: BalanceRarityId = 'common'): number {
  return RARITY_META[rarity].multiplier;
}

export function getNextRarity(rarity: BalanceRarityId): BalanceRarityId | null {
  const idx = RARITY_ORDER.indexOf(rarity);
  if (idx < 0 || idx >= RARITY_ORDER.length - 1) return null;
  return RARITY_ORDER[idx + 1];
}

export function rollDraftRarity(
  roomNumber: number,
  flowMultiplier = 1.0,
  minRarity: BalanceRarityId = 'common',
): BalanceRarityId {
  const roomFactor = Math.max(0, roomNumber - 1);
  const flowFactor = Math.max(0, flowMultiplier - 1);

  const rawWeights: Record<BalanceRarityId, number> = {
    common: Math.max(8, 66 - roomFactor * 1.9 - flowFactor * 5),
    rare: 24 + Math.min(20, roomFactor * 0.7),
    epic: Math.max(0, 6 + roomFactor * 0.95 + flowFactor * 3),
    heroic: roomNumber >= 6 ? Math.max(0, 1 + (roomFactor - 5) * 0.65 + flowFactor * 2.5) : 0,
    mythic: roomNumber >= 12 ? Math.max(0, (roomFactor - 10) * 0.45 + flowFactor * 1.8) : 0,
  };

  const minIdx = RARITY_ORDER.indexOf(minRarity);
  let total = 0;
  for (let i = minIdx; i < RARITY_ORDER.length; i++) {
    total += rawWeights[RARITY_ORDER[i]];
  }
  if (total <= 0) return minRarity;

  let roll = Math.random() * total;
  for (let i = minIdx; i < RARITY_ORDER.length; i++) {
    const r = RARITY_ORDER[i];
    roll -= rawWeights[r];
    if (roll <= 0) return r;
  }
  return RARITY_ORDER[RARITY_ORDER.length - 1];
}

export const DIFFICULTY_ORDER = ['chill', 'standard', 'overdrive'] as const;
export type BalanceDifficultyId = (typeof DIFFICULTY_ORDER)[number];

const DIFFICULTY_PARAMS = {
  chill: {
    label: 'CHILL',
    enemyBulletSpeedMul: 0.72,
    enemyCooldownMul: 1.35,
    enemyHpMul: 0.75,
    bossHpMul: 0.75,
    focusBonusSec: 0.6,
    scoreMul: 0.8,
  },
  standard: {
    label: 'STANDARD',
    enemyBulletSpeedMul: 0.84,
    enemyCooldownMul: 1.18,
    enemyHpMul: 0.88,
    bossHpMul: 0.88,
    focusBonusSec: 0,
    scoreMul: 1.0,
  },
  overdrive: {
    label: 'OVERDRIVE',
    enemyBulletSpeedMul: 1.1,
    enemyCooldownMul: 0.88,
    enemyHpMul: 1.15,
    bossHpMul: 1.2,
    focusBonusSec: 0,
    scoreMul: 1.3,
  },
} as const;

export const DIFFICULTY_CONFIG = {
  chill: {
    ...DIFFICULTY_PARAMS.chill,
    desc: `Relaxed pacing: +${DIFFICULTY_PARAMS.chill.focusBonusSec}s Focus, slower shots, lighter HP.`,
  },
  standard: {
    ...DIFFICULTY_PARAMS.standard,
    desc: 'Balanced arcade pacing & classic skill challenge.',
  },
  overdrive: {
    ...DIFFICULTY_PARAMS.overdrive,
    desc: `Faster bullets, tougher bosses, ${DIFFICULTY_PARAMS.overdrive.scoreMul}x Score multiplier.`,
  },
} as const;

// ---- 7. Perks & Scaling Curves ----

export const PERK_MAX_RANKS: Record<PerkId, number> = {
  preview_bounce: 1,
  explosive_slam: 2,
  brake_shockwave: 1,
  longer_focus: 2,
  max_shield: 2,
  bounce_speed: 2,
  air_drag_tune: 2,
  heavy_ram: 2,
  quick_charge: 1,
  overheat_vent: 2,
  momentum_edge: 1,
  flow_surge: 1,
  vital_core: 1,
  field_repair: 99,
  ricochet_crit: 2,
  perfect_brake: 2,
  focus_kill_refund: 1,
  kinetic_mastery: 99,
  ordnance_caliber: 99,
  velocity_tuning: 99,
  overclock_score: 99,
} as const;

export const PERK_TUNING = {
  airDragDecayPerPower: 0.88,
  bounceSpeedLaunchPerPower: 0.12,
  bounceSpeedWallPerPower: 0.05,
  bounceSpeedBumperPerRank: 0.08,
  longerFocusSecPerPower: 0.4,
  overheatDelaySecPerPower: 4,
  heavyRamKnockbackPerPower: 45,
  brakeShockwaveRadiusGrowthPerPower: 0.4,
  quickChargeWallJumpFromTier: 1,
  quickChargeWallStep: 2,
  quickChargeBumperBonus: 1,
  ricochetCritMinChargeTier: 2,
  kineticMasteryDamagePerRank: 0.5,
  ordnanceCaliberDamagePerRank: 0.5,
  velocityTuningLaunchSpeedPerRank: 0.03,
} as const;

export const SCALABLE_PERKS: ReadonlySet<PerkId> = new Set([
  'explosive_slam',
  'brake_shockwave',
  'longer_focus',
  'bounce_speed',
  'air_drag_tune',
  'heavy_ram',
  'overheat_vent',
  'momentum_edge',
  'ricochet_crit',
  'perfect_brake',
]);

export const STANDARD_PERKS: readonly PerkId[] = [
  'preview_bounce',
  'explosive_slam',
  'brake_shockwave',
  'longer_focus',
  'max_shield',
  'bounce_speed',
  'air_drag_tune',
  'heavy_ram',
  'quick_charge',
  'overheat_vent',
  'momentum_edge',
  'flow_surge',
  'vital_core',
  'field_repair',
  'ricochet_crit',
  'perfect_brake',
  'focus_kill_refund',
];

export const MASTERY_PERKS: readonly PerkId[] = [
  'kinetic_mastery',
  'ordnance_caliber',
  'velocity_tuning',
  'overclock_score',
];

export function calcEffectiveDrag(airDragPower: number): number {
  return Math.max(
    0.45,
    PHYSICS.PLAYER_DRAG * Math.pow(PERK_TUNING.airDragDecayPerPower, airDragPower),
  );
}

export function calcMaxLaunchSpeed(bounceSpeedPower: number, velocityTuningRanks: number): number {
  const rawBonus =
    bounceSpeedPower * PERK_TUNING.bounceSpeedLaunchPerPower +
    velocityTuningRanks * PERK_TUNING.velocityTuningLaunchSpeedPerRank;
  return PHYSICS.MAX_LAUNCH_SPEED * (1 + (0.45 * rawBonus) / (rawBonus + 0.45));
}

export function calcWallRestitution(bounceSpeedPower: number): number {
  return Math.min(
    PHYSICS.MAX_WALL_RESTITUTION,
    PHYSICS.WALL_RESTITUTION * (1 + bounceSpeedPower * PERK_TUNING.bounceSpeedWallPerPower),
  );
}

export function calcBumperBounceSpeed(bounceSpeedRank: number): number {
  return PHYSICS.BUMPER_BOUNCE_SPEED * (1 + bounceSpeedRank * PERK_TUNING.bounceSpeedBumperPerRank);
}

export function calcMaxFocusDuration(
  longerFocusPower: number,
  difficulty: BalanceDifficultyId,
): number {
  return (
    CONTROLS.AIM_MAX_DURATION_SEC +
    longerFocusPower * PERK_TUNING.longerFocusSecPerPower +
    DIFFICULTY_CONFIG[difficulty].focusBonusSec
  );
}

export function calcOverheatDelaySec(overheatVentPower: number): number {
  return overheatVentPower * PERK_TUNING.overheatDelaySecPerPower;
}

export function calcMaxFlowMultiplier(
  flowSurgeRanks: number,
  velocityTuningRanks: number,
): number {
  return (
    FLOW.BASE_MAX +
    flowSurgeRanks * FLOW.SURGE_MAX_BONUS +
    velocityTuningRanks * FLOW.VELOCITY_TUNING_CAP_PER_STACK
  );
}

export function calcScoreMultiplier(
  difficulty: BalanceDifficultyId,
  overclockScoreRanks: number,
): number {
  return (
    DIFFICULTY_CONFIG[difficulty].scoreMul *
    (1 + overclockScoreRanks * FLOW.OVERCLOCK_SCORE_PER_STACK)
  );
}

export function calcKineticBonus(kineticMasteryRanks: number): number {
  return kineticMasteryRanks * PERK_TUNING.kineticMasteryDamagePerRank;
}

export function calcOrdnanceBonus(ordnanceCaliberRanks: number): number {
  return ordnanceCaliberRanks * PERK_TUNING.ordnanceCaliberDamagePerRank;
}

// ---- 8. Weapons & Weapon Mods ----

export const WEAPON_BALANCE = {
  railgun: {
    procCoeff: 1.0,
    spreadDegPerRank: 3.5,
    baseWidth: 2,
    widthPerTier: 1.5,
    widthPerPotency: 1.8,
    hitHalfWidthPad: 1.5,
    baseDamage: 3,
    damagePerTier: 2,
    tier0Damage: 1.5,
    tier0Width: 1.5,
    tier0KnockbackRatio: 0.5,
    repeatHitDamageRatio: 0.55,
    baseKnockback: 110,
    knockbackPerTier: 25,
    beamLifeBaseSec: 0.18,
    beamLifePerTierSec: 0.03,
    fallbackRayLength: 480,
  },
  shotgun: {
    procCoeff: 0.2,
    caliberBonusPerPellet: 0.4,
    basePellets: 5,
    pelletsPerTier: 1,
    pelletsPerRank: 2,
    tier0Pellets: 3,
    tier0Damage: 0.5,
    tier0RecoilSpeed: 125,
    baseSpreadDeg: 22,
    spreadTightenDegPerRank: 4,
    spreadJitterRad: 0.04,
    baseDamage: 1,
    tier2BonusDamage: 0,
    tier2MinTier: 2,
    baseKnockback: 250,
    knockbackPerTier: 35,
    knockbackPerPotency: 45,
    pelletSpeed: 460,
    baseLifeSec: 0.36,
    lifePerBounceRankSec: 0.16,
    piercesAtTier2: 1,
    pierceMinTier: 2,
    pelletRadiusCenter: 3,
    pelletRadiusOuter: 2.5,
    spawnOffsetPad: 3,
    slamTimerSec: 0.65,
    pointBlankBonus: 1,
    pointBlankWindowSec: 0.08,
    recoilSpeedBase: 245,
    recoilSpeedPerTier: 42,
  },
  sawblade: {
    procCoeff: 0.4,
    maxActiveBlades: 2,
    maxActiveBladesPerCountRank: 1,
    spreadDegPerRank: 8,
    baseSpeed: 340,
    speedPerTier: 30,
    speedBonusPerBounceRank: 0.12,
    baseBounces: 1,
    maxLifeSec: 2.2,
    tier0Damage: 1,
    tier0Bounces: 0,
    tier0MaxLifeSec: 1.2,
    baseDamage: 2,
    damagePerTier: 0.5,
    baseRadius: 7,
    tier2BonusRadius: 1,
    tier2MinTier: 2,
    radiusPerPotency: 1.6,
    maxBonusRadius: 5,
    hitCooldownSec: 0.34,
    knockback: 130,
    spawnOffsetPad: 2,
  },
  arccoil: {
    procCoeff: 0.6,
    baseRange: 100,
    rangePerTier: 16,
    rangePerPotency: 16,
    baseChainRange: 78,
    chainRangePerRank: 16,
    baseMaxJumps: 1,
    tier0PrimaryDamage: 1.5,
    tier0RangeRatio: 0.75,
    tier0MaxJumps: 1,
    basePrimaryDamage: 3,
    baseChainDamage: 1,
    damagePerTier: 1,
    multiForkHitDamageRatio: 0.7,
    primaryKnockbackBase: 105,
    primaryKnockbackPerTier: 20,
    chainKnockbackBase: 70,
    chainKnockbackPerTier: 15,
    forwardDotThreshold: 0.9,
    pointBlankMinDot: 0.5,
    pointBlankExtraDist: 2,
    alignPenaltyWeight: 0.45,
    emptyForkSpreadRad: 0.24,
    emptyForkReachRatio: 0.72,
  },
} as const;

export const SCALABLE_WEAPON_MODS: ReadonlySet<WeaponModId> = new Set([
  'rail_width',
  'shot_caliber',
  'saw_size',
  'arc_overload',
]);

// ---- 9. Enemies, Bosses & Escalation Curves ----

export const ENEMY_BALANCE = {
  bulletDefaultRadius: 3.5,
  bulletLifeSec: 3.6,
  roomScaleStartRoom: 6,
  bulletSpeedRoomScalePerRoom: 0.012,
  bulletSpeedRoomScaleMaxBonus: 0.45,
  cooldownRoomCompressPerRoom: 0.010,
  cooldownRoomCompressMaxBonus: 0.4,
  slime: {
    radius: 10,
    baseHp: 3,
    moveSpeed: 34,
    preFireMoveSpeed: 12,
    preFireWindupSec: 0.45,
    canShootMinRoom: 2,
    bulletSpeed: 115,
    bulletRadius: 3.2,
    cooldownBaseSec: 2.4,
    cooldownJitterSec: 0.8,
    initialStateTimerMin: 0.4,
    initialStateTimerMax: 1.1,
    initialFireTimerMin: 1.6,
    initialFireTimerMax: 2.5,
  },
  spike_slime: {
    radius: 11,
    baseHp: 4,
    calmMoveSpeed: 30,
    spikedMoveSpeed: 18,
    telegraphDurationSec: 0.75,
    telegraphMinCooldownMul: 0.75,
    spikedDurationSec: 1.25,
    calmDurationSec: 1.85,
    burstCount: 4,
    bulletSpeed: 122,
    bulletRadius: 3.2,
    initialStateTimerMin: 1.0,
    initialStateTimerMax: 2.2,
  },
  sniper: {
    radius: 10,
    baseHp: 3,
    fanShotMinRoom: 4,
    turnRateCooldown: 2.4,
    turnRateTracking: 2.0,
    trackingDurationSec: 0.92,
    trackingMinCooldownMul: 0.75,
    lockedDurationSec: 0.36,
    cooldownDurationSec: 1.05,
    burstBulletSpeed: 255,
    burstCooldownSec: 0.14,
    fanBulletSpeed: 245,
    fanSpreadDeg: 9,
    bulletRadius: 3.5,
    bulletOffset: 3,
    initialStateTimerMin: 0.8,
    initialStateTimerMax: 1.6,
  },
  bomb_bot: {
    radius: 10,
    baseHp: 3,
    moveSpeed: 46,
    initialStateTimerMin: 0.9,
    initialStateTimerMax: 1.8,
  },
  drone: {
    radius: 10,
    baseHp: 3,
    spinRate: 1.35,
    anchorAmplitudeX: 65,
    anchorAmplitudeY: 45,
    moveSpeed: 32,
    burstCount: 5,
    bulletSpeed: 118,
    bulletRadius: 3.2,
    cooldownBaseSec: 1.9,
    cooldownJitterSec: 0.5,
    initialStateTimerMin: 0.9,
    initialStateTimerMax: 1.5,
    initialFireTimerMin: 1.2,
    initialFireTimerMax: 1.9,
  },
} as const;

export const BOSS_BALANCE = {
  radius: 20,
  roomInterval: 5,
  phase2HpRatio: 0.5,
  railgunMaxChargeShieldPierceRatio: 0.5,
  arccoilMaxChargeShieldBleedRatio: 0.45,
  turnRateTier1Phase1: 0.78,
  turnRateTier1Phase2: 0.92,
  turnRateHighPhase1: 0.9,
  turnRateHighPhase2: 1.02,
  turnRatePerTierBonus: 0.09,
  turnRateMaxTierBonus: 0.45,
  driftSpeedTier1: 0.7,
  driftSpeedHighBase: 0.8,
  driftSpeedPerTierBonus: 0.08,
  driftSpeedMaxBonus: 0.4,
  driftAmpXTier1: 52,
  driftAmpXHigh: 60,
  driftAmpY: 28,
  moveSpeedBase: 26,
  moveSpeedPerTier: 3,
  moveSpeedMaxBonus: 18,
  radialBaseCount: 9,
  radialBaseSpeed: 132,
  radialSpeedPerTier: 10,
  radialSpeedMaxBonus: 48,
  fanHalfCountBase: 2,
  fanHalfCountTier4Plus: 3,
  fanSpanDeg: 26,
  fanBulletSpeed: 162,
  burstAimBulletSpeed: 185,
  spiralAimBulletSpeed: 195,
  burstCooldownPat0Sec: 0.34,
  burstCooldownPat0InitialSec: 0.32,
  burstCooldownPat2Sec: 0.15,
  burstCooldownPat3Sec: 0.24,
} as const;

export function calcEnemyBulletSpeedMul(
  roomNumber: number,
  difficulty: BalanceDifficultyId,
): number {
  const roomScale =
    1 +
    Math.min(
      ENEMY_BALANCE.bulletSpeedRoomScaleMaxBonus,
      Math.max(0, roomNumber - ENEMY_BALANCE.roomScaleStartRoom) *
        ENEMY_BALANCE.bulletSpeedRoomScalePerRoom,
    );
  return DIFFICULTY_CONFIG[difficulty].enemyBulletSpeedMul * roomScale;
}

export function calcEnemyCooldownMul(
  roomNumber: number,
  difficulty: BalanceDifficultyId,
): number {
  const roomCompress =
    1 +
    Math.min(
      ENEMY_BALANCE.cooldownRoomCompressMaxBonus,
      Math.max(0, roomNumber - ENEMY_BALANCE.roomScaleStartRoom) *
        ENEMY_BALANCE.cooldownRoomCompressPerRoom,
    );
  return DIFFICULTY_CONFIG[difficulty].enemyCooldownMul / roomCompress;
}

const ENEMY_HP_ROLE_WEIGHTS: Record<Exclude<EnemyKind, 'boss'>, number> = {
  slime: 1.0,
  spike_slime: 1.0,
  sniper: 0.88,
  bomb_bot: 0.88,
  drone: 0.88,
};

export function calcEnemyScaledHp(
  kind: Exclude<EnemyKind, 'boss'>,
  roomNumber: number,
  difficulty: BalanceDifficultyId,
): number {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const baseKindHp = ENEMY_BALANCE[kind].baseHp;
  const loopScale =
    roomNumber <= 20
      ? 1 + 0.1 * (roomNumber - 1)
      : (1 + 0.1 * 19) * Math.pow(1.06, roomNumber - 20);
  const scaled = baseKindHp * loopScale * ENEMY_HP_ROLE_WEIGHTS[kind];
  return Math.max(1, Math.round(scaled * diff.enemyHpMul));
}

export function calcBossScaledHp(bossTier: number, difficulty: BalanceDifficultyId): number {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const baseHp =
    bossTier === 1
      ? 18
      : bossTier === 2
        ? 32
        : bossTier === 3
          ? 48
          : bossTier === 4
            ? 68
            : Math.round(68 * Math.pow(1.32, bossTier - 4));
  return Math.max(10, Math.round(baseHp * diff.bossHpMul));
}

export function calcBossInitialIdleTimer(bossTier: number): number {
  return bossTier === 1 ? 1.55 : Math.max(0.95, 1.45 - (bossTier - 2) * 0.08);
}

export function calcBossTelegraphDuration(bossTier: number, isPhase2: boolean): number {
  if (bossTier === 1) {
    return isPhase2 ? 0.58 : 0.7;
  }
  return Math.max(0.34, (isPhase2 ? 0.48 : 0.58) - (bossTier - 2) * 0.03);
}

export function calcBossIdleDuration(
  bossTier: number,
  isPhase2: boolean,
  difficulty: BalanceDifficultyId,
): number {
  const rawIdle =
    bossTier === 1
      ? isPhase2
        ? 1.85
        : 2.35
      : Math.max(1.0, (isPhase2 ? 1.55 : 2.0) - (bossTier - 2) * 0.11);
  return rawIdle * DIFFICULTY_CONFIG[difficulty].enemyCooldownMul;
}

export function calcBossRadialCount(bossTier: number): number {
  return BOSS_BALANCE.radialBaseCount + bossTier;
}

export function calcBossRadialSpeed(bossTier: number): number {
  return (
    BOSS_BALANCE.radialBaseSpeed +
    Math.min(BOSS_BALANCE.radialSpeedMaxBonus, Math.max(0, bossTier - 1) * BOSS_BALANCE.radialSpeedPerTier)
  );
}

// ---- 10. Room Spawning & Draft Economy ----

export const ROOM_BALANCE = {
  playerSpawnX: 135,
  playerSpawnY: 395,
  minPlayerSpawnClearance: 95,
  safeSpawnMinSeparationPad: 14,
  barrelBaseCount: 1,
  barrelExtraMinRoom: 6,
  barrelExtraChance: 0.45,
  bumperBaseCount: 1,
  bumperExtraChance: 0.55,
} as const;

export const DRAFT_BALANCE = {
  rarityUpgradeMinRoom: 10,
  rarityUpgradeChance: 0.35,
  modRarityUpgradeChance: 0.65,
  weaponSwapLateRoom: 20,
  weaponSwapChanceEarly: 0.35,
  weaponSwapChanceLate: 0.2,
  slotBMasteryLateRoom: 20,
  slotBMasteryLateChance: 0.45,
  slotCMasteryLateRoom: 22,
  slotCMasteryLateChance: 0.5,
  weaponTransferRollRoom: 10,
  weaponTransferRollFlow: 1.5,
  weaponTransferMinRarity: 'rare' as BalanceRarityId,
} as const;

export function calcRoomEnemyCount(roomNumber: number): number {
  const baseCount =
    roomNumber < 15
      ? Math.min(8, 3 + Math.floor(roomNumber * 0.6))
      : Math.min(11, 8 + Math.floor((roomNumber - 14) / 5));
  if (roomNumber > 1 && roomNumber % BOSS_BALANCE.roomInterval === 1) {
    return Math.max(3, baseCount - 2);
  }
  return baseCount;
}

export function getMaxSpecialEnemies(roomNumber: number): number {
  if (roomNumber >= 35) return 5;
  if (roomNumber >= 25) return 4;
  if (roomNumber >= 15) return 3;
  return 2;
}

export function getBossEscortKinds(bossTier: number): EnemyKind[] {
  if (bossTier < 2) return [];
  if (bossTier === 2) return ['drone'];
  if (bossTier === 3) return ['drone', 'slime'];
  if (bossTier === 4) return ['sniper', 'spike_slime'];
  if (bossTier === 5) return ['sniper', 'drone', 'bomb_bot'];
  return ['sniper', 'drone', 'spike_slime', 'bomb_bot'];
}

export function getEnemyKindPool(
  roomNumber: number,
  sniperCount: number,
  bombCount: number,
  droneCount: number,
): EnemyKind[] {
  const maxSpecial = getMaxSpecialEnemies(roomNumber);
  const pool: EnemyKind[] =
    roomNumber >= 30 ? [] : roomNumber >= 16 ? ['slime'] : ['slime', 'slime'];
  if (roomNumber >= 2) {
    pool.push('spike_slime', 'spike_slime');
  }
  if (roomNumber >= 3 && sniperCount < maxSpecial) {
    pool.push('sniper');
    if (roomNumber >= 18) pool.push('sniper');
  }
  if (roomNumber >= 3 && droneCount < maxSpecial) {
    pool.push('drone');
    if (roomNumber >= 18) pool.push('drone');
  }
  if (roomNumber >= 4 && bombCount < maxSpecial) {
    pool.push('bomb_bot');
  }
  return pool;
}

// ---- 11. Balance-Aware UI Description Formatters ----

export const WEAPON_MOD_META: Record<
  WeaponModId,
  { weapon: WeaponId; title: string; description: string }
> = {
  rail_beams: {
    weapon: 'railgun',
    title: 'Split Prism',
    description: 'Fires 2 narrow angled laser beams.',
  },
  rail_width: {
    weapon: 'railgun',
    title: 'Overcharged Bore',
    description: `+${Math.round(WEAPON_BALANCE.railgun.widthPerPotency)}px laser width and +1 beam damage.`,
  },
  rail_bounce: {
    weapon: 'railgun',
    title: 'Mirror Lens',
    description: 'Laser beam reflects 1 time off arena walls.',
  },
  shot_pellets: {
    weapon: 'shotgun',
    title: 'Buckshot Drum',
    description: `+${WEAPON_BALANCE.shotgun.pelletsPerRank} pellets per blast with tighter choke.`,
  },
  shot_bounce: {
    weapon: 'shotgun',
    title: 'Rubber Slugs',
    description: 'Pellets bounce 1 time off arena walls.',
  },
  shot_caliber: {
    weapon: 'shotgun',
    title: 'Heavy Slugs',
    description: `+${WEAPON_BALANCE.shotgun.caliberBonusPerPellet} pellet damage and heavier knockback.`,
  },
  saw_count: {
    weapon: 'sawblade',
    title: 'Twin Blades',
    description: 'Launches 2 tight spinning sawblades.',
  },
  saw_bounce: {
    weapon: 'sawblade',
    title: 'Perpetual Edge',
    description: `+1 wall bounce and +${Math.round(WEAPON_BALANCE.sawblade.speedBonusPerBounceRank * 100)}% blade speed.`,
  },
  saw_size: {
    weapon: 'sawblade',
    title: 'Giant Buzzsaw',
    description: `+${Math.round(WEAPON_BALANCE.sawblade.radiusPerPotency)}px blade radius and +1 slice damage.`,
  },
  arc_jumps: {
    weapon: 'arccoil',
    title: 'Tesla Relay',
    description: `+1 lightning chain jump and +${WEAPON_BALANCE.arccoil.chainRangePerRank}px chain reach.`,
  },
  arc_fork: {
    weapon: 'arccoil',
    title: 'Dual Emitter',
    description: 'Fires 2 forward lightning arcs.',
  },
  arc_overload: {
    weapon: 'arccoil',
    title: 'High Voltage',
    description: `+1 shock damage and +${WEAPON_BALANCE.arccoil.rangePerPotency}px forward range.`,
  },
};

export const PERK_META: Record<PerkId, { title: string; description: string }> = {
  preview_bounce: {
    title: '+1 Aim Preview Bounce',
    description: 'Trajectory preview shows an extra wall bank.',
  },
  explosive_slam: {
    title: 'Explosive Wall Slams',
    description: 'Wall-slammed foes trigger a shockwave blast.',
  },
  brake_shockwave: {
    title: 'Kinetic Repulsor',
    description: 'Charged Brake Tap blasts nearby foes away into walls.',
  },
  longer_focus: {
    title: 'Longer Focus Ring',
    description: 'Extends your slow-mo aiming window.',
  },
  max_shield: {
    title: '+1 Max Shield',
    description: `+1 Max Shield (up to ${COMBAT.HARD_MAX_SHIELD}) and restores Shield.`,
  },
  bounce_speed: {
    title: 'Higher Bounce Speed',
    description: 'Boosts wall bounce speed & max launch power.',
  },
  air_drag_tune: {
    title: 'Low-Friction Hull',
    description: 'Reduces air drag so launches glide farther.',
  },
  heavy_ram: {
    title: 'Kinetic Bumper',
    description: 'Boosts ram knockback and Wall Slam bonus damage.',
  },
  quick_charge: {
    title: 'Capacitor Banks',
    description: `2nd wall bounce hits ${COMBAT.MAX_CHARGE_TIER}x MAX; Bumpers grant +${1 + PERK_TUNING.quickChargeBumperBonus} Charge.`,
  },
  overheat_vent: {
    title: 'Thermal Sink',
    description: 'Delays arena Overheat countdown.',
  },
  momentum_edge: {
    title: 'Momentum Payload',
    description: `Fast Brake Tap (${COMBAT.MOMENTUM_EDGE_MIN_SPEED}+ px/s) deals bonus damage.`,
  },
  flow_surge: {
    title: 'Adrenaline Flow',
    description: `Flow cap ${(FLOW.BASE_MAX + FLOW.SURGE_MAX_BONUS).toFixed(1)}x; no-hit clears grant +${(FLOW.NO_HIT_BASE_GAIN + FLOW.NO_HIT_SURGE_BONUS).toFixed(1)} Flow.`,
  },
  vital_core: {
    title: 'Reinforced Core',
    description: `+1 Max HP (up to ${COMBAT.HARD_MAX_HP}) and restores +1 HP.`,
  },
  field_repair: {
    title: 'Nano Patch',
    description: 'Restores +1 HP immediately.',
  },
  ricochet_crit: {
    title: 'Bank Shot Mastery',
    description: `${PERK_TUNING.ricochetCritMinChargeTier}x+ Charged shots deal bonus damage.`,
  },
  perfect_brake: {
    title: 'Apex Snap-Shot',
    description: `Brake Tap within ${COMBAT.PERFECT_BRAKE_WINDOW_SEC.toFixed(2)}s of wall bounce deals bonus damage.`,
  },
  focus_kill_refund: {
    title: 'Bullet Time Flow',
    description: `Kills right after slow-mo launch grant +${FLOW.FOCUS_KILL_REFUND_GAIN} Flow.`,
  },
  kinetic_mastery: {
    title: 'Kinetic Overdrive',
    description: 'Repeatable: boosts Ram & Wall Slam damage.',
  },
  ordnance_caliber: {
    title: 'Ordnance Tuning',
    description: 'Repeatable: boosts primary weapon damage.',
  },
  velocity_tuning: {
    title: 'Hyper Bearings',
    description: 'Repeatable: boosts launch speed & max Flow cap.',
  },
  overclock_score: {
    title: 'Telemetry Overclock',
    description: 'Repeatable: boosts all score gained.',
  },
};

export function formatMasteryPerkDescription(
  perkId: PerkId,
  rarity: BalanceRarityId,
): string {
  const gain = getMasteryRankGain(rarity);
  if (perkId === 'kinetic_mastery') {
    return `Repeatable: +${(gain * PERK_TUNING.kineticMasteryDamagePerRank).toFixed(1)} Ram & Wall Slam damage (+${gain} stack).`;
  }
  if (perkId === 'ordnance_caliber') {
    return `Repeatable: +${(gain * PERK_TUNING.ordnanceCaliberDamagePerRank).toFixed(1)} primary weapon damage (+${gain} stack).`;
  }
  if (perkId === 'velocity_tuning') {
    return `Repeatable: +${Math.round(gain * PERK_TUNING.velocityTuningLaunchSpeedPerRank * 100)}% launch speed & +${(gain * FLOW.VELOCITY_TUNING_CAP_PER_STACK).toFixed(2)}x Flow cap.`;
  }
  return `Repeatable: +${Math.round(gain * FLOW.OVERCLOCK_SCORE_PER_STACK * 100)}% score from kills & clears.`;
}
