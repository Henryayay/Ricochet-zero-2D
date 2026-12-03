import {
  BOSS_BALANCE,
  calcOrdnanceBonus,
  COMBAT,
  RARITY_META,
  WEAPON_BALANCE,
} from './balance';
import { ARENA, COLORS } from './constants';
import {
  allocEntityId,
  ArcEffect,
  BeamEffect,
  Enemy,
  Hazard,
  Particle,
  PlayerState,
  Projectile,
  RingEffect,
  Sawblade,
  Vec2,
  WeaponId,
  WeaponModId,
} from './entities';
import {
  clamp,
  isBossFrontShieldHit,
  len,
  normalizeOr,
  raycastArena,
  segmentCircleIntersect,
} from './physics';

export const WEAPON_META: Record<
  WeaponId,
  { name: string; short: string; color: string; desc: string }
> = {
  railgun: {
    name: 'Piercing Railgun',
    short: 'RAIL',
    color: COLORS.charge0,
    desc: 'Instant full-screen laser along your velocity vector.',
  },
  shotgun: {
    name: 'Recoil Shotgun',
    short: 'SHOT',
    color: COLORS.charge2,
    desc: 'Kinetic buckshot that wall-slams foes & dashes you back armored.',
  },
  sawblade: {
    name: 'Ricochet Sawblade',
    short: 'SAW',
    color: COLORS.charge1,
    desc: 'Spinning blade that ricochets off walls and slices foes.',
  },
  arccoil: {
    name: 'Arc Coil',
    short: 'ARC',
    color: COLORS.charge3,
    desc: 'Tight forward shock arc that chains lightning to nearby foes.',
  },
};

export { WEAPON_MOD_META } from './balance';

export const WEAPON_MODS_BY_WEAPON: Record<WeaponId, readonly WeaponModId[]> = {
  railgun: ['rail_beams', 'rail_width', 'rail_bounce'],
  shotgun: ['shot_pellets', 'shot_bounce', 'shot_caliber'],
  sawblade: ['saw_count', 'saw_bounce', 'saw_size'],
  arccoil: ['arc_jumps', 'arc_fork', 'arc_overload'],
};

export interface WeaponFireContext {
  player: PlayerState;
  enemies: Enemy[];
  hazards: Hazard[];
  projectiles: Projectile[];
  sawblades: Sawblade[];
  beams: BeamEffect[];
  arcs: ArcEffect[];
  rings: RingEffect[];
  particles: Particle[];
  onDamageEnemy: (
    enemy: Enemy,
    dmg: number,
    kx: number,
    ky: number,
    sourceX: number,
    sourceY: number,
    shieldPierceRatio?: number,
  ) => void;
  onHitHazard: (hazard: Hazard, sourceX: number, sourceY: number) => void;
  onHitstop: (sec: number) => void;
  onShake: (dx: number, dy: number, intensity: number) => void;
  playWeaponSfx: (weapon: WeaponId, tier: number) => void;
  bonusDamage?: number;
}

function getModRank(player: PlayerState, modId: WeaponModId): number {
  return clamp(player.weaponMods?.[modId] ?? 0, 0, COMBAT.MAX_WEAPON_MOD_RANK);
}

function getModPotency(player: PlayerState, modId: WeaponModId): number {
  const rank = getModRank(player, modId);
  if (rank <= 0) return 0;
  const rarity = player.weaponModRarities?.[modId] ?? 'common';
  return rank * RARITY_META[rarity].multiplier;
}

function getOrdnanceBonus(player: PlayerState): number {
  return calcOrdnanceBonus(player.perks?.ordnance_caliber ?? 0);
}

function rotateVec(dx: number, dy: number, angleRad: number): Vec2 {
  if (angleRad === 0) return { x: dx, y: dy };
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return {
    x: dx * c - dy * s,
    y: dx * s + dy * c,
  };
}

function getSpreadOffsetsDeg(rank: number, rank1Deg: number, rank2Deg: number): number[] {
  if (rank <= 0) return [0];
  if (rank === 1) return [(-rank1Deg * Math.PI) / 180, (rank1Deg * Math.PI) / 180];
  return [(-rank2Deg * Math.PI) / 180, 0, (rank2Deg * Math.PI) / 180];
}

function spawnSparks(
  particles: Particle[],
  x: number,
  y: number,
  dirX: number,
  dirY: number,
  color: string,
  count: number,
  speedMin: number,
  speedMax: number,
  spreadRad: number,
): void {
  const baseAngle = Math.atan2(dirY, dirX);
  for (let i = 0; i < count; i++) {
    const angle = baseAngle + (Math.random() - 0.5) * spreadRad;
    const speed = speedMin + Math.random() * (speedMax - speedMin);
    const maxLife = 0.14 + Math.random() * 0.16;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 1.5 + Math.random() * 1.5,
      color,
      life: maxLife,
      maxLife,
    });
  }
}

function buildJaggedArc(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  segments = 5,
  jitter = 7,
): Vec2[] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = len(dx, dy);
  if (dist < 1e-3) {
    return [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ];
  }
  const nx = -dy / dist;
  const ny = dx / dist;
  const points: Vec2[] = [{ x: x1, y: y1 }];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const offset = (Math.random() - 0.5) * 2 * jitter;
    points.push({
      x: x1 + dx * t + nx * offset,
      y: y1 + dy * t + ny * offset,
    });
  }
  points.push({ x: x2, y: y2 });
  return points;
}

interface BeamTraceParams {
  ctx: WeaponFireContext;
  path: Vec2[];
  fallbackDir: Vec2;
  width: number;
  hitHalfWidth: number;
  lifeSec: number;
  color: string;
  primaryDmg: number;
  repeatHitDmg: number;
  kbSpeed: number;
  shieldPierceRatio: number;
  hitEnemies: Set<number>;
  hitHazards: Set<number>;
  bonusRef?: { remaining: number };
}

function traceBeamSegments(params: BeamTraceParams): boolean {
  const {
    ctx,
    path,
    fallbackDir,
    width,
    hitHalfWidth,
    lifeSec,
    color,
    primaryDmg,
    repeatHitDmg,
    kbSpeed,
    shieldPierceRatio,
    hitEnemies,
    hitHazards,
    bonusRef,
  } = params;
  let hitSomething = false;

  for (let s = 0; s < path.length - 1; s++) {
    const segStart = path[s];
    const segEnd = path[s + 1];
    const segDir = normalizeOr(
      segEnd.x - segStart.x,
      segEnd.y - segStart.y,
      fallbackDir.x,
      fallbackDir.y,
    );

    ctx.beams.push({
      x1: segStart.x,
      y1: segStart.y,
      x2: segEnd.x,
      y2: segEnd.y,
      width,
      color,
      life: lifeSec,
      maxLife: lifeSec,
    });

    for (const enemy of [...ctx.enemies]) {
      if (enemy.hp <= 0) continue;
      if (
        segmentCircleIntersect(
          segStart.x,
          segStart.y,
          segEnd.x,
          segEnd.y,
          enemy.x,
          enemy.y,
          enemy.radius + hitHalfWidth,
        )
      ) {
        hitSomething = true;
        const deflected =
          enemy.kind === 'boss' &&
          isBossFrontShieldHit(enemy, segStart.x, segStart.y) &&
          shieldPierceRatio <= 0;
        const baseHitDmg = hitEnemies.has(enemy.id) ? repeatHitDmg : primaryDmg;
        const oneTimeBonus =
          !deflected && !hitEnemies.has(enemy.id) && bonusRef && bonusRef.remaining > 0
            ? bonusRef.remaining
            : 0;
        const hitDmg = baseHitDmg + oneTimeBonus;
        if (oneTimeBonus > 0 && bonusRef) {
          bonusRef.remaining = 0;
        }
        ctx.onDamageEnemy(
          enemy,
          hitDmg,
          segDir.x * kbSpeed,
          segDir.y * kbSpeed,
          segStart.x,
          segStart.y,
          shieldPierceRatio,
        );
        if (!deflected) {
          hitEnemies.add(enemy.id);
        }
        spawnSparks(ctx.particles, enemy.x, enemy.y, segDir.x, segDir.y, color, 6, 60, 170, 1.8);
      }
    }

    for (const hazard of [...ctx.hazards]) {
      if (hazard.triggered || hitHazards.has(hazard.id)) continue;
      if (
        segmentCircleIntersect(
          segStart.x,
          segStart.y,
          segEnd.x,
          segEnd.y,
          hazard.x,
          hazard.y,
          hazard.radius + hitHalfWidth,
        )
      ) {
        hitSomething = true;
        hitHazards.add(hazard.id);
        ctx.onHitHazard(hazard, segStart.x, segStart.y);
      }
    }

    const isFinalSegment = s === path.length - 2;
    spawnSparks(
      ctx.particles,
      segEnd.x,
      segEnd.y,
      -segDir.x,
      -segDir.y,
      color,
      isFinalSegment ? 8 : 5,
      50,
      150,
      2.2,
    );
  }

  return hitSomething;
}

function fireRailgun(
  ctx: WeaponFireContext,
  dx: number,
  dy: number,
  tier: number,
): void {
  const { player } = ctx;
  const rail = WEAPON_BALANCE.railgun;
  const isCharged = tier >= 1;
  const beamsRank = isCharged ? getModRank(player, 'rail_beams') : 0;
  const widthPotency = isCharged ? getModPotency(player, 'rail_width') : 0;
  const bounceRank = isCharged ? getModRank(player, 'rail_bounce') : 0;

  const beamOffsets = isCharged
    ? getSpreadOffsetsDeg(beamsRank, rail.spreadDegPerRank, rail.spreadDegPerRank)
    : [0];
  const width = isCharged
    ? rail.baseWidth + tier * rail.widthPerTier + widthPotency * rail.widthPerPotency
    : rail.tier0Width;
  const bonus = isCharged ? Math.max(0, ctx.bonusDamage ?? 0) : 0;
  const bonusRef = { remaining: bonus };
  const shieldPierceRatio =
    tier >= COMBAT.MAX_CHARGE_TIER ? BOSS_BALANCE.railgunMaxChargeShieldPierceRatio : 0;
  const dmg = isCharged
    ? rail.baseDamage +
      tier * rail.damagePerTier +
      Math.round(widthPotency) +
      getOrdnanceBonus(player) * rail.procCoeff
    : rail.tier0Damage + getOrdnanceBonus(player) * rail.procCoeff * 0.5;
  const repeatHitDmg = Math.max(1, Math.floor(dmg * rail.repeatHitDamageRatio));
  const hitstop =
    tier >= 2 ? COMBAT.HITSTOP_HEAVY_SEC : COMBAT.HITSTOP_LIGHT_SEC;
  const color = COLORS.playerBullet;
  const beamHalfWidth = width * 0.5 + rail.hitHalfWidthPad;
  const kbSpeed = isCharged
    ? rail.baseKnockback + tier * rail.knockbackPerTier
    : rail.baseKnockback * rail.tier0KnockbackRatio;
  const lifeSec = rail.beamLifeBaseSec + tier * rail.beamLifePerTierSec;

  let hitSomething = false;
  const hitEnemies = new Set<number>();
  const hitHazards = new Set<number>();

  for (const offsetRad of beamOffsets) {
    const beamDir = rotateVec(dx, dy, offsetRad);
    const rawPath = raycastArena(player.x, player.y, beamDir.x, beamDir.y, bounceRank, 0);
    const path =
      rawPath.length >= 2
        ? rawPath
        : [
            { x: player.x, y: player.y },
            {
              x: player.x + beamDir.x * rail.fallbackRayLength,
              y: player.y + beamDir.y * rail.fallbackRayLength,
            },
          ];

    if (
      traceBeamSegments({
        ctx,
        path,
        fallbackDir: beamDir,
        width,
        hitHalfWidth: beamHalfWidth,
        lifeSec,
        color,
        primaryDmg: dmg,
        repeatHitDmg,
        kbSpeed,
        shieldPierceRatio,
        hitEnemies,
        hitHazards,
        bonusRef,
      })
    ) {
      hitSomething = true;
    }
  }

  spawnSparks(ctx.particles, player.x, player.y, dx, dy, color, 6, 70, 160, 1.1);

  if (hitSomething) {
    ctx.onHitstop(hitstop);
  }
  ctx.onShake(dx, dy, isCharged ? 2.4 + tier * 1.3 : 1.5);
}

function fireShotgun(
  ctx: WeaponFireContext,
  dx: number,
  dy: number,
  tier: number,
): void {
  const { player } = ctx;
  const shot = WEAPON_BALANCE.shotgun;
  const isCharged = tier >= 1;
  const pelletsRank = isCharged ? getModRank(player, 'shot_pellets') : 0;
  const shotBounceRank = isCharged ? getModRank(player, 'shot_bounce') : 0;
  const caliberPotency = isCharged ? getModPotency(player, 'shot_caliber') : 0;

  const pelletCount = isCharged
    ? shot.basePellets + tier * shot.pelletsPerTier + pelletsRank * shot.pelletsPerRank
    : shot.tier0Pellets;
  const totalSpread = ((shot.baseSpreadDeg - pelletsRank * shot.spreadTightenDegPerRank) * Math.PI) / 180;
  const baseAngle = Math.atan2(dy, dx);
  const ordnanceBonus = getOrdnanceBonus(player);
  const bonus = isCharged ? Math.max(0, ctx.bonusDamage ?? 0) : 0;
  const dmg = isCharged
    ? shot.baseDamage +
      (tier >= shot.tier2MinTier ? shot.tier2BonusDamage : 0) +
      caliberPotency * shot.caliberBonusPerPellet +
      ordnanceBonus * shot.procCoeff
    : shot.tier0Damage + ordnanceBonus * shot.procCoeff * 0.5;
  const centerPelletIdx = Math.floor(pelletCount / 2);
  const knockback = isCharged
    ? shot.baseKnockback + tier * shot.knockbackPerTier + caliberPotency * shot.knockbackPerPotency
    : shot.baseKnockback * 0.55;
  const speed = shot.pelletSpeed;
  const life = isCharged
    ? shot.baseLifeSec + shotBounceRank * shot.lifePerBounceRankSec
    : shot.baseLifeSec * 0.78;
  const piercesLeft = tier >= shot.pierceMinTier ? shot.piercesAtTier2 : 0;
  const color = COLORS.playerBullet;
  const spawnOffset = player.radius + shot.spawnOffsetPad;

  for (let i = 0; i < pelletCount; i++) {
    const t = pelletCount === 1 ? 0.5 : i / (pelletCount - 1);
    const jitter = (Math.random() - 0.5) * shot.spreadJitterRad;
    const angle = baseAngle + (t - 0.5) * totalSpread + jitter;
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;

    ctx.projectiles.push({
      id: allocEntityId(),
      fromPlayer: true,
      x: player.x + Math.cos(angle) * spawnOffset,
      y: player.y + Math.sin(angle) * spawnOffset,
      vx,
      vy,
      radius: i === centerPelletIdx ? shot.pelletRadiusCenter : shot.pelletRadiusOuter,
      damage: dmg + (i === centerPelletIdx ? bonus : 0),
      life,
      maxLife: life,
      color,
      knockback,
      fromCharge: isCharged,
      bouncesLeft: shotBounceRank,
      bouncesDone: 0,
      piercesLeft,
      hitEnemyIds: [],
      slamTimerSec: isCharged ? shot.slamTimerSec : undefined,
      pointBlankBonus: isCharged ? shot.pointBlankBonus : 0,
      pointBlankWindowSec: shot.pointBlankWindowSec,
    });
  }

  // Stylish muzzle cone flash beams + forward kinetic shock ring
  const coneAngles = [-totalSpread * 0.6, 0, totalSpread * 0.6];
  for (let c = 0; c < coneAngles.length; c++) {
    const coneDir = rotateVec(dx, dy, coneAngles[c]);
    const flashLen = c === 1 ? 34 + tier * 6 : 26 + tier * 4;
    ctx.beams.push({
      x1: player.x + coneDir.x * (player.radius + 1),
      y1: player.y + coneDir.y * (player.radius + 1),
      x2: player.x + coneDir.x * (player.radius + flashLen),
      y2: player.y + coneDir.y * (player.radius + flashLen),
      width: c === 1 ? 4 + tier : 2.5,
      color: c === 1 ? COLORS.charge2 : color,
      life: 0.09,
      maxLife: 0.09,
    });
  }
  ctx.rings.push({
    x: player.x + dx * (player.radius + 10),
    y: player.y + dy * (player.radius + 10),
    radius: 4,
    maxRadius: 24 + tier * 5,
    color: COLORS.charge2,
    life: 0.14,
    maxLife: 0.14,
  });

  // Tier 0 uses soft unarmored recoil; Tier 1-3 grants armored backward escape dash
  const recoilSpeed = isCharged
    ? shot.recoilSpeedBase + tier * shot.recoilSpeedPerTier
    : shot.tier0RecoilSpeed;
  player.vx = -dx * recoilSpeed;
  player.vy = -dy * recoilSpeed;
  player.armored = isCharged;

  spawnSparks(
    ctx.particles,
    player.x + dx * spawnOffset,
    player.y + dy * spawnOffset,
    dx,
    dy,
    color,
    isCharged ? 12 + tier * 2 : 7,
    100,
    240,
    totalSpread * 1.15,
  );
  ctx.onShake(-dx, -dy, isCharged ? 3.0 + tier * 1.2 : 1.6);
}

function fireSawblade(
  ctx: WeaponFireContext,
  dx: number,
  dy: number,
  tier: number,
): void {
  const { player } = ctx;
  const saw = WEAPON_BALANCE.sawblade;
  const isCharged = tier >= 1;
  const countRank = getModRank(player, 'saw_count');
  const bounceRank = isCharged ? getModRank(player, 'saw_bounce') : 0;
  const sizePotency = isCharged ? getModPotency(player, 'saw_size') : 0;

  const maxActive = saw.maxActiveBlades + countRank * saw.maxActiveBladesPerCountRank;
  const bladeOffsets = isCharged
    ? getSpreadOffsetsDeg(countRank, saw.spreadDegPerRank, saw.spreadDegPerRank)
    : [0];
  const speed = (saw.baseSpeed + tier * saw.speedPerTier) * (1 + bounceRank * saw.speedBonusPerBounceRank);
  const bouncesLeft = isCharged ? saw.baseBounces + tier + bounceRank : saw.tier0Bounces;
  const bonus = isCharged ? Math.max(0, ctx.bonusDamage ?? 0) : 0;
  const baseDamage = isCharged
    ? saw.baseDamage +
      tier * saw.damagePerTier +
      Math.round(sizePotency) +
      getOrdnanceBonus(player) * saw.procCoeff
    : saw.tier0Damage + getOrdnanceBonus(player) * saw.procCoeff * 0.5;
  const radius = isCharged
    ? saw.baseRadius +
      (tier >= saw.tier2MinTier ? saw.tier2BonusRadius : 0) +
      Math.min(saw.maxBonusRadius, Math.round(sizePotency * saw.radiusPerPotency))
    : saw.baseRadius - 1;
  const lifeSec = isCharged ? saw.maxLifeSec : saw.tier0MaxLifeSec;
  const color = COLORS.playerBullet;

  for (let i = 0; i < bladeOffsets.length; i++) {
    while (ctx.sawblades.length >= maxActive) {
      const popped = ctx.sawblades.shift();
      if (popped) {
        spawnSparks(ctx.particles, popped.x, popped.y, 0, -1, color, 8, 45, 130, Math.PI * 2);
      }
    }
    const offsetRad = bladeOffsets[i];
    const bladeDir = rotateVec(dx, dy, offsetRad);
    const spawnX = clamp(
      player.x + bladeDir.x * (player.radius + radius + saw.spawnOffsetPad),
      ARENA.left + radius,
      ARENA.right - radius,
    );
    const spawnY = clamp(
      player.y + bladeDir.y * (player.radius + radius + saw.spawnOffsetPad),
      ARENA.top + radius,
      ARENA.bottom - radius,
    );

    ctx.sawblades.push({
      id: allocEntityId(),
      x: spawnX,
      y: spawnY,
      vx: bladeDir.x * speed,
      vy: bladeDir.y * speed,
      radius,
      damage: baseDamage,
      bonusDamage: i === 0 ? bonus : 0,
      bouncesLeft,
      bouncesDone: 0,
      fromCharge: isCharged,
      spin: 0,
      life: lifeSec,
      maxLife: lifeSec,
      hitCooldowns: new Map<number, number>(),
    });

    spawnSparks(ctx.particles, spawnX, spawnY, bladeDir.x, bladeDir.y, color, 6, 50, 140, 1.4);
  }

  ctx.onShake(dx, dy, isCharged ? 1.8 + tier * 0.6 : 1.1);
}

function pickForwardArcTarget(
  ctx: WeaponFireContext,
  dx: number,
  dy: number,
  range: number,
  claimedEnemies: Set<number>,
  claimedHazards: Set<number>,
  preferUnclaimed: boolean,
): {
  bestEnemy: Enemy | null;
  bestEnemyDist: number;
  bestHazard: Hazard | null;
  bestHazardDist: number;
} {
  const { player } = ctx;
  let bestEnemy: Enemy | null = null;
  let bestEnemyDist = Infinity;
  let bestEnemyScore = Infinity;

  for (const enemy of ctx.enemies) {
    if (enemy.hp <= 0) continue;
    if (preferUnclaimed && claimedEnemies.has(enemy.id)) continue;
    const ox = enemy.x - player.x;
    const oy = enemy.y - player.y;
    const dist = len(ox, oy);
    if (dist > range + enemy.radius) continue;

    const arcCfg = WEAPON_BALANCE.arccoil;
    const forwardDot = dist < 1e-3 ? 1 : (ox * dx + oy * dy) / dist;
    const pointBlank = dist <= player.radius + enemy.radius + arcCfg.pointBlankExtraDist;
    if (pointBlank ? forwardDot < arcCfg.pointBlankMinDot : forwardDot < arcCfg.forwardDotThreshold) {
      continue;
    }

    // Prefer targets well-aligned along the nose chevron (skill-based aiming)
    const alignScore = dist * (1 + arcCfg.alignPenaltyWeight - arcCfg.alignPenaltyWeight * Math.max(0, forwardDot));
    if (alignScore < bestEnemyScore) {
      bestEnemyScore = alignScore;
      bestEnemyDist = dist;
      bestEnemy = enemy;
    }
  }

  let bestHazard: Hazard | null = null;
  let bestHazardDist = Infinity;
  let bestHazardScore = Infinity;
  for (const hazard of ctx.hazards) {
    if (hazard.triggered || hazard.kind !== 'barrel') continue;
    if (preferUnclaimed && claimedHazards.has(hazard.id)) continue;
    const ox = hazard.x - player.x;
    const oy = hazard.y - player.y;
    const dist = len(ox, oy);
    if (dist > range + hazard.radius) continue;

    const arcCfg = WEAPON_BALANCE.arccoil;
    const forwardDot = dist < 1e-3 ? 1 : (ox * dx + oy * dy) / dist;
    const pointBlank = dist <= player.radius + hazard.radius + arcCfg.pointBlankExtraDist;
    if (pointBlank ? forwardDot < arcCfg.pointBlankMinDot : forwardDot < arcCfg.forwardDotThreshold) {
      continue;
    }

    const alignScore = dist * (1 + arcCfg.alignPenaltyWeight - arcCfg.alignPenaltyWeight * Math.max(0, forwardDot));
    if (alignScore < bestHazardScore) {
      bestHazardScore = alignScore;
      bestHazardDist = dist;
      bestHazard = hazard;
    }
  }

  return { bestEnemy, bestEnemyDist, bestHazard, bestHazardDist };
}

function fireArcCoil(
  ctx: WeaponFireContext,
  dx: number,
  dy: number,
  tier: number,
): void {
  const { player } = ctx;
  const arcCfg = WEAPON_BALANCE.arccoil;
  const isCharged = tier >= 1;
  const jumpsRank = isCharged ? getModRank(player, 'arc_jumps') : 0;
  const forkRank = isCharged ? getModRank(player, 'arc_fork') : 0;
  const overloadPotency = isCharged ? getModPotency(player, 'arc_overload') : 0;

  const range = isCharged
    ? arcCfg.baseRange + tier * arcCfg.rangePerTier + Math.round(overloadPotency * arcCfg.rangePerPotency)
    : Math.round(arcCfg.baseRange * arcCfg.tier0RangeRatio);
  const chainRange = arcCfg.baseChainRange + jumpsRank * arcCfg.chainRangePerRank;
  const maxJumps = isCharged ? arcCfg.baseMaxJumps + tier + jumpsRank : arcCfg.tier0MaxJumps;
  const bonus = isCharged ? Math.max(0, ctx.bonusDamage ?? 0) : 0;
  const ordnanceBonus = getOrdnanceBonus(player);
  const primaryBaseDmg = isCharged
    ? arcCfg.basePrimaryDamage + tier * arcCfg.damagePerTier + Math.round(overloadPotency) + ordnanceBonus
    : arcCfg.tier0PrimaryDamage + ordnanceBonus * arcCfg.procCoeff * 0.5;
  const chainDmg =
    arcCfg.baseChainDamage +
    tier * arcCfg.damagePerTier +
    Math.round(overloadPotency) +
    ordnanceBonus * arcCfg.procCoeff;
  const forkCount = 1 + forkRank;
  const color = COLORS.playerBullet;

  const claimedPrimaryEnemies = new Set<number>();
  const claimedPrimaryHazards = new Set<number>();
  const everHitEnemies = new Set<number>();
  let anyEnemyHit = false;

  for (let f = 0; f < forkCount; f++) {
    const forkPrimaryDmg = primaryBaseDmg + (f === 0 ? bonus : 0);
    let target = pickForwardArcTarget(
      ctx,
      dx,
      dy,
      range,
      claimedPrimaryEnemies,
      claimedPrimaryHazards,
      true,
    );
    if (!target.bestEnemy && !target.bestHazard) {
      target = pickForwardArcTarget(
        ctx,
        dx,
        dy,
        range,
        claimedPrimaryEnemies,
        claimedPrimaryHazards,
        false,
      );
    }

    let { bestEnemy } = target;
    const { bestEnemyDist, bestHazard, bestHazardDist } = target;

    const hitEnemies = new Set<number>();
    let anchorX = player.x;
    let anchorY = player.y;
    let jumpsUsed = 0;

    // Trigger explosive barrel if it is closer than the primary enemy or no enemy was found
    if (bestHazard && (!bestEnemy || bestHazardDist < bestEnemyDist)) {
      claimedPrimaryHazards.add(bestHazard.id);
      ctx.arcs.push({
        points: buildJaggedArc(player.x, player.y, bestHazard.x, bestHazard.y, 5, 7),
        life: 0.18,
        maxLife: 0.18,
        color,
      });
      ctx.onHitHazard(bestHazard, player.x, player.y);
      spawnSparks(
        ctx.particles,
        bestHazard.x,
        bestHazard.y,
        dx,
        dy,
        color,
        6,
        50,
        140,
        Math.PI * 2,
      );
      anchorX = bestHazard.x;
      anchorY = bestHazard.y;
      jumpsUsed++;

      // Re-check if bestEnemy survived the barrel detonation
      if (bestEnemy && bestEnemy.hp <= 0) {
        bestEnemy = null;
      }
    }

    if (bestEnemy && bestEnemy.hp > 0 && jumpsUsed < maxJumps) {
      const isPrimary = jumpsUsed === 0;
      const baseDmg = isPrimary ? forkPrimaryDmg : chainDmg;
      const dmg = everHitEnemies.has(bestEnemy.id)
        ? Math.max(1, Math.floor(baseDmg * arcCfg.multiForkHitDamageRatio))
        : baseDmg;
      const pushDir = normalizeOr(
        bestEnemy.x - anchorX,
        bestEnemy.y - anchorY,
        dx,
        dy,
      );
      const kb = isPrimary
        ? arcCfg.primaryKnockbackBase + tier * arcCfg.primaryKnockbackPerTier
        : arcCfg.chainKnockbackBase + tier * arcCfg.chainKnockbackPerTier;

      ctx.arcs.push({
        points: buildJaggedArc(anchorX, anchorY, bestEnemy.x, bestEnemy.y, 5, 8),
        life: 0.2,
        maxLife: 0.2,
        color,
      });
      ctx.rings.push({
        x: bestEnemy.x,
        y: bestEnemy.y,
        radius: 4,
        maxRadius: 24 + tier * 4,
        color,
        life: 0.18,
        maxLife: 0.18,
      });

      claimedPrimaryEnemies.add(bestEnemy.id);
      hitEnemies.add(bestEnemy.id);
      everHitEnemies.add(bestEnemy.id);
      anyEnemyHit = true;
      jumpsUsed++;
      const prevX = anchorX;
      const prevY = anchorY;
      anchorX = bestEnemy.x;
      anchorY = bestEnemy.y;

      const primaryShieldBleed =
        isPrimary && tier >= COMBAT.MAX_CHARGE_TIER
          ? BOSS_BALANCE.arccoilMaxChargeShieldBleedRatio
          : 0;

      ctx.onDamageEnemy(
        bestEnemy,
        dmg,
        pushDir.x * kb,
        pushDir.y * kb,
        prevX,
        prevY,
        primaryShieldBleed,
      );
      spawnSparks(
        ctx.particles,
        bestEnemy.x,
        bestEnemy.y,
        pushDir.x,
        pushDir.y,
        color,
        7,
        60,
        160,
        Math.PI * 2,
      );
    }

    // Chain lightning to nearby enemies only after a forward primary strike hits
    while (jumpsUsed > 0 && jumpsUsed < maxJumps) {
      let nextEnemy: Enemy | null = null;
      let nextDist = Infinity;

      for (const candidate of ctx.enemies) {
        if (hitEnemies.has(candidate.id) || candidate.hp <= 0) continue;
        const d = len(candidate.x - anchorX, candidate.y - anchorY);
        if (d <= chainRange + candidate.radius && d < nextDist) {
          nextDist = d;
          nextEnemy = candidate;
        }
      }

      if (!nextEnemy) break;

      const pushDir = normalizeOr(
        nextEnemy.x - anchorX,
        nextEnemy.y - anchorY,
        dx,
        dy,
      );
      const kb = arcCfg.chainKnockbackBase + tier * arcCfg.chainKnockbackPerTier;

      ctx.arcs.push({
        points: buildJaggedArc(anchorX, anchorY, nextEnemy.x, nextEnemy.y, 4, 7),
        life: 0.19,
        maxLife: 0.19,
        color,
      });
      ctx.rings.push({
        x: nextEnemy.x,
        y: nextEnemy.y,
        radius: 3,
        maxRadius: 18 + tier * 3,
        color,
        life: 0.16,
        maxLife: 0.16,
      });

      hitEnemies.add(nextEnemy.id);
      const jumpDmg = everHitEnemies.has(nextEnemy.id)
        ? Math.max(1, Math.floor(chainDmg * arcCfg.multiForkHitDamageRatio))
        : chainDmg;
      everHitEnemies.add(nextEnemy.id);
      anyEnemyHit = true;
      jumpsUsed++;
      const prevX = anchorX;
      const prevY = anchorY;
      anchorX = nextEnemy.x;
      anchorY = nextEnemy.y;

      ctx.onDamageEnemy(
        nextEnemy,
        jumpDmg,
        pushDir.x * kb,
        pushDir.y * kb,
        prevX,
        prevY,
      );
      spawnSparks(
        ctx.particles,
        nextEnemy.x,
        nextEnemy.y,
        pushDir.x,
        pushDir.y,
        color,
        5,
        50,
        140,
        Math.PI * 2,
      );
    }

    if (jumpsUsed === 0) {
      const reach = range * arcCfg.emptyForkReachRatio;
      const spreadAngle = forkCount > 1 ? (f - (forkCount - 1) * 0.5) * arcCfg.emptyForkSpreadRad : 0;
      const arcDir = rotateVec(dx, dy, spreadAngle);
      const tipX = clamp(player.x + arcDir.x * reach, ARENA.left + 4, ARENA.right - 4);
      const tipY = clamp(player.y + arcDir.y * reach, ARENA.top + 4, ARENA.bottom - 4);
      ctx.arcs.push({
        points: buildJaggedArc(player.x, player.y, tipX, tipY, 5, 8),
        life: 0.15,
        maxLife: 0.15,
        color,
      });
      spawnSparks(ctx.particles, tipX, tipY, arcDir.x, arcDir.y, color, 5, 40, 120, 2.0);
    }
  }

  // Forward burst ring
  const burstX = player.x + dx * (player.radius + 10);
  const burstY = player.y + dy * (player.radius + 10);
  ctx.rings.push({
    x: burstX,
    y: burstY,
    radius: 5,
    maxRadius: 34 + tier * 8,
    color,
    life: 0.16,
    maxLife: 0.16,
  });

  if (anyEnemyHit) {
    ctx.onHitstop(tier >= 2 ? COMBAT.HITSTOP_LIGHT_SEC : COMBAT.HITSTOP_ARC_UNCHARGED_SEC);
  }

  ctx.onShake(dx, dy, 2.0 + tier * 0.9);
}

export function fireActiveWeapon(ctx: WeaponFireContext): void {
  const { player } = ctx;
  const dir = normalizeOr(player.aimDirX, player.aimDirY, 0, -1);
  const tier = clamp(player.chargeTier, 0, COMBAT.MAX_CHARGE_TIER);

  ctx.playWeaponSfx(player.weapon, tier);

  switch (player.weapon) {
    case 'railgun':
      fireRailgun(ctx, dir.x, dir.y, tier);
      break;
    case 'shotgun':
      fireShotgun(ctx, dir.x, dir.y, tier);
      break;
    case 'sawblade':
      fireSawblade(ctx, dir.x, dir.y, tier);
      break;
    case 'arccoil':
      fireArcCoil(ctx, dir.x, dir.y, tier);
      break;
  }
}
