import {
  BOSS_BALANCE,
  calcBossInitialIdleTimer,
  calcBossScaledHp,
  calcEnemyScaledHp,
  calcRoomEnemyCount,
  COMBAT,
  DRAFT_BALANCE,
  ENEMY_BALANCE,
  formatMasteryPerkDescription,
  getBossEscortKinds,
  getEnemyKindPool,
  getMasteryRankGain,
  getNextRarity,
  HAZARD_BALANCE,
  MASTERY_PERKS,
  PERK_MAX_RANKS,
  PERK_META,
  RARITY_META,
  rollDraftRarity,
  ROOM_BALANCE,
  SCALABLE_PERKS,
  SCALABLE_WEAPON_MODS,
  STANDARD_PERKS,
  WEAPON_MOD_META,
} from './balance';
import {
  allocEntityId,
  DifficultyId,
  DraftOption,
  Enemy,
  EnemyKind,
  Hazard,
  HazardKind,
  PerkId,
  PlayerState,
  RarityId,
  WeaponId,
  WeaponModId,
} from './entities';
import { WEAPON_META, WEAPON_MODS_BY_WEAPON } from './weapons';

export {
  getMasteryRankGain,
  getRarityMultiplier,
  MASTERY_PERKS,
  PERK_META,
  SCALABLE_PERKS,
  SCALABLE_WEAPON_MODS,
  STANDARD_PERKS,
} from './balance';

export interface RoomSpawnResult {
  enemies: Enemy[];
  hazards: Hazard[];
  isBossRoom: boolean;
  roomName: string;
}

const ALL_WEAPONS: WeaponId[] = ['railgun', 'shotgun', 'sawblade', 'arccoil'];

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function makeEnemy(
  kind: EnemyKind,
  x: number,
  y: number,
  roomNumber: number,
  difficulty: DifficultyId = 'standard',
): Enemy {
  switch (kind) {
    case 'slime': {
      const cfg = ENEMY_BALANCE.slime;
      const hp = calcEnemyScaledHp('slime', roomNumber, difficulty);
      return {
        id: allocEntityId(),
        kind,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: cfg.radius,
        hp,
        maxHp: hp,
        hitFlash: 0,
        slammedTimer: 0,
        angle: 0,
        stateTimer: randRange(cfg.initialStateTimerMin, cfg.initialStateTimerMax),
        canShoot: roomNumber >= cfg.canShootMinRoom,
        fireTimer: randRange(cfg.initialFireTimerMin, cfg.initialFireTimerMax),
      };
    }
    case 'spike_slime': {
      const cfg = ENEMY_BALANCE.spike_slime;
      const hp = calcEnemyScaledHp('spike_slime', roomNumber, difficulty);
      return {
        id: allocEntityId(),
        kind,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: cfg.radius,
        hp,
        maxHp: hp,
        hitFlash: 0,
        slammedTimer: 0,
        angle: 0,
        stateTimer: randRange(cfg.initialStateTimerMin, cfg.initialStateTimerMax),
        spikeState: 'calm',
        spikePhaseParity: 0,
      };
    }
    case 'sniper': {
      const cfg = ENEMY_BALANCE.sniper;
      const hp = calcEnemyScaledHp('sniper', roomNumber, difficulty);
      return {
        id: allocEntityId(),
        kind,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: cfg.radius,
        hp,
        maxHp: hp,
        hitFlash: 0,
        slammedTimer: 0,
        angle: Math.PI / 2,
        stateTimer: randRange(cfg.initialStateTimerMin, cfg.initialStateTimerMax),
        sniperState: 'cooldown',
        isFanShot: roomNumber >= cfg.fanShotMinRoom,
        burstRemaining: 0,
        burstCooldown: 0,
      };
    }
    case 'bomb_bot': {
      const cfg = ENEMY_BALANCE.bomb_bot;
      const hp = calcEnemyScaledHp('bomb_bot', roomNumber, difficulty);
      return {
        id: allocEntityId(),
        kind,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: cfg.radius,
        hp,
        maxHp: hp,
        hitFlash: 0,
        slammedTimer: 0,
        angle: 0,
        stateTimer: randRange(cfg.initialStateTimerMin, cfg.initialStateTimerMax),
      };
    }
    case 'drone': {
      const cfg = ENEMY_BALANCE.drone;
      const hp = calcEnemyScaledHp('drone', roomNumber, difficulty);
      return {
        id: allocEntityId(),
        kind,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: cfg.radius,
        hp,
        maxHp: hp,
        hitFlash: 0,
        slammedTimer: 0,
        angle: Math.random() * Math.PI * 2,
        stateTimer: randRange(cfg.initialStateTimerMin, cfg.initialStateTimerMax),
        fireTimer: randRange(cfg.initialFireTimerMin, cfg.initialFireTimerMax),
      };
    }
    case 'boss': {
      const bossTier = Math.max(1, Math.floor(roomNumber / BOSS_BALANCE.roomInterval));
      const hp = calcBossScaledHp(bossTier, difficulty);
      return {
        id: allocEntityId(),
        kind,
        x,
        y,
        vx: 0,
        vy: 0,
        radius: BOSS_BALANCE.radius,
        hp,
        maxHp: hp,
        hitFlash: 0,
        slammedTimer: 0,
        angle: Math.PI / 2,
        stateTimer: calcBossInitialIdleTimer(bossTier),
        bossPhase: 0,
        bossBurstCount: 0,
        bossPattern: 0,
        bossTier,
        burstRemaining: 0,
        burstCooldown: 0,
      };
    }
  }
}

function makeHazard(kind: HazardKind, x: number, y: number): Hazard {
  const cfg = HAZARD_BALANCE[kind];
  return {
    id: allocEntityId(),
    kind,
    x,
    y,
    radius: cfg.radius,
    hp: cfg.hp,
    pulseTimer: 0,
    triggered: false,
  };
}

interface OccupiedCircle {
  x: number;
  y: number;
  r: number;
}

function findSafeSpawnPos(
  occupied: OccupiedCircle[],
  radius: number,
  minX = 35,
  maxX = 235,
  minY = 75,
  maxY = 295,
): { x: number; y: number } {
  let bestX = (minX + maxX) * 0.5;
  let bestY = (minY + maxY) * 0.5;
  let bestMinClearance = -Infinity;

  for (let attempt = 0; attempt < 64; attempt++) {
    const cx = randRange(minX, maxX);
    const cy = randRange(minY, maxY);

    const playerDist = Math.hypot(
      cx - ROOM_BALANCE.playerSpawnX,
      cy - ROOM_BALANCE.playerSpawnY,
    );
    if (playerDist < ROOM_BALANCE.minPlayerSpawnClearance) {
      continue;
    }

    let minClearance = Infinity;
    let valid = true;
    for (const occ of occupied) {
      const dist = Math.hypot(cx - occ.x, cy - occ.y);
      const required = radius + occ.r + ROOM_BALANCE.safeSpawnMinSeparationPad;
      const clearance = dist - required;
      if (clearance < minClearance) {
        minClearance = clearance;
      }
      if (dist < required) {
        valid = false;
      }
    }

    if (valid) {
      return { x: cx, y: cy };
    }

    if (minClearance > bestMinClearance) {
      bestMinClearance = minClearance;
      bestX = cx;
      bestY = cy;
    }
  }

  return { x: bestX, y: bestY };
}

function pickEnemyKind(
  roomNumber: number,
  sniperCount: number,
  bombCount: number,
  droneCount: number,
): EnemyKind {
  const pool = getEnemyKindPool(roomNumber, sniperCount, bombCount, droneCount);
  return pool[Math.floor(Math.random() * pool.length)];
}

export function generateRoom(
  roomNumber: number,
  difficulty: DifficultyId = 'standard',
): RoomSpawnResult {
  const enemies: Enemy[] = [];
  const hazards: Hazard[] = [];
  const occupied: OccupiedCircle[] = [];

  if (roomNumber === 1) {
    // Friendly pinball-billiards intro room
    const introEnemies: Array<[EnemyKind, number, number]> = [
      ['slime', 82, 138],
      ['slime', 188, 138],
      ['slime', 135, 228],
    ];
    for (const [kind, x, y] of introEnemies) {
      const e = makeEnemy(kind, x, y, roomNumber, difficulty);
      enemies.push(e);
      occupied.push({ x: e.x, y: e.y, r: e.radius });
    }

    const barrel = makeHazard('barrel', 135, 145);
    const bumper = makeHazard('bumper', 72, 200);
    hazards.push(barrel, bumper);

    return {
      enemies,
      hazards,
      isBossRoom: false,
      roomName: 'SECTOR 01 // ENTRY',
    };
  }

  if (roomNumber % BOSS_BALANCE.roomInterval === 0) {
    const bossTier = Math.max(1, Math.floor(roomNumber / BOSS_BALANCE.roomInterval));
    const boss = makeEnemy('boss', 135, 130, roomNumber, difficulty);
    enemies.push(boss);
    occupied.push({ x: boss.x, y: boss.y, r: boss.radius });

    const leftBumper = makeHazard('bumper', 54, 175);
    const rightBumper = makeHazard('bumper', 216, 175);
    hazards.push(leftBumper, rightBumper);
    occupied.push(
      { x: leftBumper.x, y: leftBumper.y, r: leftBumper.radius },
      { x: rightBumper.x, y: rightBumper.y, r: rightBumper.radius },
    );

    // Tier 2+ bosses bring tactical escorts instead of helpful barrels
    const escorts = getBossEscortKinds(bossTier);
    for (const escortKind of escorts) {
      const minY = escortKind === 'sniper' ? 74 : 95;
      const maxY = escortKind === 'sniper' ? 170 : 250;
      const pos = findSafeSpawnPos(occupied, 11, 40, 230, minY, maxY);
      const escort = makeEnemy(escortKind, pos.x, pos.y, roomNumber, difficulty);
      enemies.push(escort);
      occupied.push({ x: escort.x, y: escort.y, r: escort.radius });
    }

    return {
      enemies,
      hazards,
      isBossRoom: true,
      roomName: bossTier > 1 ? `ARMORED CORE MK.${bossTier}` : 'ARMORED CORE',
    };
  }

  const enemyCount = calcRoomEnemyCount(roomNumber);

  let sniperCount = 0;
  let bombCount = 0;
  let droneCount = 0;

  // Ensure new enemy types appear reliably when first introduced
  const guaranteed: EnemyKind[] = [];
  if (roomNumber === 2) {
    guaranteed.push('spike_slime', 'slime', 'slime');
  } else if (roomNumber === 3) {
    guaranteed.push('sniper', 'drone', 'spike_slime');
  } else if (roomNumber === 4) {
    guaranteed.push('bomb_bot', 'sniper', 'spike_slime');
  }

  for (let i = 0; i < enemyCount; i++) {
    let kind: EnemyKind;
    if (i < guaranteed.length) {
      kind = guaranteed[i];
    } else if (i === enemyCount - 1 && roomNumber >= 3 && sniperCount === 0 && droneCount === 0) {
      kind = Math.random() < 0.5 ? 'sniper' : 'drone';
    } else {
      kind = pickEnemyKind(roomNumber, sniperCount, bombCount, droneCount);
    }

    if (kind === 'sniper') sniperCount++;
    if (kind === 'bomb_bot') bombCount++;
    if (kind === 'drone') droneCount++;

    const minY = kind === 'sniper' ? 72 : kind === 'drone' ? 75 : 85;
    const maxY = kind === 'sniper' ? 195 : kind === 'drone' ? 220 : 290;
    const pos = findSafeSpawnPos(occupied, 11, 35, 235, minY, maxY);
    const enemy = makeEnemy(kind, pos.x, pos.y, roomNumber, difficulty);
    enemies.push(enemy);
    occupied.push({ x: enemy.x, y: enemy.y, r: enemy.radius });
  }

  const barrelCount =
    ROOM_BALANCE.barrelBaseCount +
    (roomNumber >= ROOM_BALANCE.barrelExtraMinRoom && Math.random() < ROOM_BALANCE.barrelExtraChance ? 1 : 0);
  const bumperCount =
    ROOM_BALANCE.bumperBaseCount + (Math.random() < ROOM_BALANCE.bumperExtraChance ? 1 : 0);

  for (let i = 0; i < barrelCount; i++) {
    const pos = findSafeSpawnPos(occupied, 10, 42, 228, 95, 285);
    const h = makeHazard('barrel', pos.x, pos.y);
    hazards.push(h);
    occupied.push({ x: h.x, y: h.y, r: h.radius });
  }

  for (let i = 0; i < bumperCount; i++) {
    const pos = findSafeSpawnPos(occupied, 11, 45, 225, 115, 295);
    const h = makeHazard('bumper', pos.x, pos.y);
    hazards.push(h);
    occupied.push({ x: h.x, y: h.y, r: h.radius });
  }

  const sectorNum = String(roomNumber).padStart(2, '0');
  const labels = ['VECTOR GRID', 'PINBALL VAULT', 'RICOCHET BAY', 'CHAMBER'];
  const label = labels[(roomNumber - 1) % labels.length];

  return {
    enemies,
    hazards,
    isBossRoom: false,
    roomName: `SECTOR ${sectorNum} // ${label}`,
  };
}

function shuffled<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function formatModDescription(modId: WeaponModId, rarity: RarityId): string {
  const meta = WEAPON_MOD_META[modId];
  if (!SCALABLE_WEAPON_MODS.has(modId) || rarity === 'common') {
    return meta.description;
  }
  const mult = RARITY_META[rarity].multiplier;
  return `${meta.description} (${Math.round(mult * 100)}% potency)`;
}

function formatPerkDescription(perkId: PerkId, rarity: RarityId): string {
  const meta = PERK_META[perkId];
  if (MASTERY_PERKS.includes(perkId)) {
    return formatMasteryPerkDescription(perkId, rarity);
  }
  if (!SCALABLE_PERKS.has(perkId) || rarity === 'common') {
    return meta.description;
  }
  const mult = RARITY_META[rarity].multiplier;
  return `${meta.description} (${Math.round(mult * 100)}% potency)`;
}

function makeWeaponModOption(
  modId: WeaponModId,
  currentRank: number,
  rarity: RarityId,
  previousRarity?: RarityId,
): DraftOption {
  const meta = WEAPON_MOD_META[modId];
  const nextRank = currentRank + 1;
  const isUpgrade = previousRarity !== undefined;
  return {
    id: isUpgrade ? `mod_up_${modId}` : `mod_${modId}`,
    kind: 'weapon_mod',
    weaponId: meta.weapon,
    weaponModId: modId,
    title: isUpgrade ? `${meta.title} +` : meta.title,
    description: formatModDescription(modId, rarity),
    rankLabel: isUpgrade
      ? `${RARITY_META[previousRarity].label} → ${RARITY_META[rarity].label}`
      : `Rank ${nextRank}/${COMBAT.MAX_WEAPON_MOD_RANK}`,
    rarity,
    ...(isUpgrade ? { previousRarity, isRarityUpgrade: true } : {}),
  };
}

function makePerkOption(
  perkId: PerkId,
  currentRank = 0,
  rarity: RarityId = 'common',
  previousRarity?: RarityId,
): DraftOption {
  const meta = PERK_META[perkId];
  const maxRank = PERK_MAX_RANKS[perkId];
  const isMastery = MASTERY_PERKS.includes(perkId);
  const isUpgrade = previousRarity !== undefined;

  let rankLabel: string | undefined;
  if (isUpgrade) {
    rankLabel = `${RARITY_META[previousRarity].label} → ${RARITY_META[rarity].label}`;
  } else if (isMastery) {
    const gain = getMasteryRankGain(rarity);
    rankLabel = `Lv.${currentRank + gain}`;
  } else if (maxRank > 1 && maxRank < 99) {
    rankLabel = `Rank ${currentRank + 1}/${maxRank}`;
  }

  return {
    id: isUpgrade ? `perk_up_${perkId}` : `perk_${perkId}`,
    kind: 'perk',
    perkId,
    title: isUpgrade ? `${meta.title} +` : meta.title,
    description: formatPerkDescription(perkId, rarity),
    ...(rankLabel ? { rankLabel } : {}),
    rarity,
    ...(isUpgrade ? { previousRarity, isRarityUpgrade: true } : {}),
    ...(isMastery ? { isMastery: true } : {}),
  };
}

export function generateWeaponTransferOptions(
  player: PlayerState,
  newWeapon: WeaponId,
): DraftOption[] {
  const options: DraftOption[] = [];
  for (const modId of WEAPON_MODS_BY_WEAPON[newWeapon]) {
    const currentRank = player.weaponMods?.[modId] ?? 0;
    if (currentRank < COMBAT.MAX_WEAPON_MOD_RANK) {
      const rarity = SCALABLE_WEAPON_MODS.has(modId)
        ? rollDraftRarity(
            DRAFT_BALANCE.weaponTransferRollRoom,
            DRAFT_BALANCE.weaponTransferRollFlow,
            DRAFT_BALANCE.weaponTransferMinRarity,
          )
        : 'common';
      options.push(makeWeaponModOption(modId, currentRank, rarity));
    }
  }
  return options;
}

function makeWeaponSwapOption(weaponId: WeaponId, budget: number): DraftOption {
  const meta = WEAPON_META[weaponId];
  const transferNote =
    budget > 0 ? ` Transfers ${budget} weapon upgrade(s) to re-pick!` : '';
  return {
    id: `weapon_${weaponId}`,
    kind: 'weapon',
    weaponId,
    title: `Equip: ${meta.name}`,
    description: `${meta.desc}${transferNote}`,
    rarity: 'rare',
  };
}

export function generateDraftOptions(
  player: PlayerState,
  roomNumber: number,
  flowMultiplier = 1.0,
): DraftOption[] {
  const options: DraftOption[] = [];
  const usedIds = new Set<string>();
  const budget = player.weaponUpgradeBudget ?? 0;

  // 1. Standard perks still below max rank (respecting strict survivability & preview caps)
  const eligiblePerks = STANDARD_PERKS.filter((id) => {
    const rank = player.perks?.[id] ?? 0;
    if (rank >= PERK_MAX_RANKS[id]) return false;
    if (id === 'max_shield' && player.maxShield >= COMBAT.HARD_MAX_SHIELD) {
      return false;
    }
    if (id === 'vital_core' && player.maxHp >= COMBAT.HARD_MAX_HP) {
      return false;
    }
    if (id === 'field_repair' && player.hp >= player.maxHp) {
      return false;
    }
    return true;
  });

  // 2. Owned scalable perks whose rarity can still be upgraded toward Mythic
  const rarityUpgradePerks = STANDARD_PERKS.filter((id) => {
    if (!SCALABLE_PERKS.has(id)) return false;
    const rank = player.perks?.[id] ?? 0;
    if (rank <= 0) return false;
    const curRarity = player.perkRarities?.[id] ?? 'common';
    return getNextRarity(curRarity) !== null;
  });

  // 3. Current weapon mods: new unmaxed mods OR rarity upgrades on scalable non-clutter mods
  const upgradeableMods =
    budget < COMBAT.MAX_WEAPON_UPGRADES
      ? WEAPON_MODS_BY_WEAPON[player.weapon].filter(
          (modId) => (player.weaponMods?.[modId] ?? 0) < COMBAT.MAX_WEAPON_MOD_RANK,
        )
      : [];

  const rarityUpgradeMods = WEAPON_MODS_BY_WEAPON[player.weapon].filter((modId) => {
    if (!SCALABLE_WEAPON_MODS.has(modId)) return false;
    if ((player.weaponMods?.[modId] ?? 0) <= 0) return false;
    const curRarity = player.weaponModRarities?.[modId] ?? 'common';
    return getNextRarity(curRarity) !== null;
  });

  const shuffledPerks = shuffled(eligiblePerks);
  const shuffledUpgradePerks = shuffled(rarityUpgradePerks);
  const shuffledMastery = shuffled(MASTERY_PERKS);
  const otherWeapons = shuffled(ALL_WEAPONS.filter((w) => w !== player.weapon));

  const tryAddPerkOrUpgrade = (): boolean => {
    // Prefer new perks early; blend in rarity upgrades & mastery past Rm 14 or when perks thin out
    const wantRarityUpgrade =
      shuffledUpgradePerks.length > 0 &&
      (shuffledPerks.length === 0 ||
        (roomNumber >= DRAFT_BALANCE.rarityUpgradeMinRoom &&
          Math.random() < DRAFT_BALANCE.rarityUpgradeChance));

    if (wantRarityUpgrade) {
      for (const perkId of shuffledUpgradePerks) {
        const curRarity = player.perkRarities?.[perkId] ?? 'common';
        const nextRarity = getNextRarity(curRarity);
        if (!nextRarity) continue;
        // Can jump higher rarity at high rooms
        const rolled = rollDraftRarity(roomNumber, flowMultiplier, nextRarity);
        const opt = makePerkOption(
          perkId,
          player.perks?.[perkId] ?? 1,
          rolled,
          curRarity,
        );
        if (usedIds.has(opt.id) || usedIds.has(`perk_${perkId}`)) continue;
        options.push(opt);
        usedIds.add(opt.id);
        return true;
      }
    }

    for (const perkId of shuffledPerks) {
      const rarity = SCALABLE_PERKS.has(perkId)
        ? rollDraftRarity(roomNumber, flowMultiplier)
        : 'common';
      const opt = makePerkOption(perkId, player.perks?.[perkId] ?? 0, rarity);
      if (usedIds.has(opt.id) || usedIds.has(`perk_up_${perkId}`)) continue;
      options.push(opt);
      usedIds.add(opt.id);
      return true;
    }

    // Fallback to any remaining rarity upgrade perks
    for (const perkId of shuffledUpgradePerks) {
      const curRarity = player.perkRarities?.[perkId] ?? 'common';
      const nextRarity = getNextRarity(curRarity);
      if (!nextRarity) continue;
      const rolled = rollDraftRarity(roomNumber, flowMultiplier, nextRarity);
      const opt = makePerkOption(
        perkId,
        player.perks?.[perkId] ?? 1,
        rolled,
        curRarity,
      );
      if (usedIds.has(opt.id) || usedIds.has(`perk_${perkId}`)) continue;
      options.push(opt);
      usedIds.add(opt.id);
      return true;
    }

    return false;
  };

  const tryAddMastery = (): boolean => {
    for (const perkId of shuffledMastery) {
      const rarity = rollDraftRarity(roomNumber, flowMultiplier);
      const opt = makePerkOption(perkId, player.perks?.[perkId] ?? 0, rarity);
      if (usedIds.has(opt.id)) continue;
      options.push(opt);
      usedIds.add(opt.id);
      return true;
    }
    return false;
  };

  // Slot A: Weapon Mod (new or rarity upgrade on scalable mod) -> otherwise Perk/Mastery
  if (upgradeableMods.length > 0) {
    const pickedMod = shuffled(upgradeableMods)[0];
    const rarity = SCALABLE_WEAPON_MODS.has(pickedMod)
      ? rollDraftRarity(roomNumber, flowMultiplier)
      : 'common';
    const opt = makeWeaponModOption(pickedMod, player.weaponMods?.[pickedMod] ?? 0, rarity);
    options.push(opt);
    usedIds.add(opt.id);
  } else if (rarityUpgradeMods.length > 0 && Math.random() < DRAFT_BALANCE.modRarityUpgradeChance) {
    const pickedMod = shuffled(rarityUpgradeMods)[0];
    const curRarity = player.weaponModRarities?.[pickedMod] ?? 'common';
    const nextRarity = getNextRarity(curRarity) ?? 'mythic';
    const rolled = rollDraftRarity(roomNumber, flowMultiplier, nextRarity);
    const opt = makeWeaponModOption(
      pickedMod,
      player.weaponMods?.[pickedMod] ?? 1,
      rolled,
      curRarity,
    );
    options.push(opt);
    usedIds.add(opt.id);
  } else if (!tryAddPerkOrUpgrade()) {
    tryAddMastery();
  }

  // Slot B: Weapon Swap (~35% chance early/mid, lower late so mastery/upgrades shine) or Perk/Mastery
  const weaponSwapChance =
    roomNumber >= DRAFT_BALANCE.weaponSwapLateRoom
      ? DRAFT_BALANCE.weaponSwapChanceLate
      : DRAFT_BALANCE.weaponSwapChanceEarly;
  if (otherWeapons.length > 0 && Math.random() < weaponSwapChance) {
    const opt = makeWeaponSwapOption(otherWeapons[0], budget);
    options.push(opt);
    usedIds.add(opt.id);
  } else if (
    roomNumber >= DRAFT_BALANCE.slotBMasteryLateRoom &&
    Math.random() < DRAFT_BALANCE.slotBMasteryLateChance
  ) {
    if (!tryAddMastery()) tryAddPerkOrUpgrade();
  } else if (!tryAddPerkOrUpgrade()) {
    tryAddMastery();
  }

  // Slot C: Guarantee a distinct Perk, Rarity Upgrade, or Mastery card (never 3 weapon swaps!)
  while (options.length < 3) {
    const preferMasteryLate =
      roomNumber >= DRAFT_BALANCE.slotCMasteryLateRoom &&
      Math.random() < DRAFT_BALANCE.slotCMasteryLateChance;
    if (preferMasteryLate) {
      if (tryAddMastery()) continue;
      if (tryAddPerkOrUpgrade()) continue;
    } else {
      if (tryAddPerkOrUpgrade()) continue;
      if (tryAddMastery()) continue;
    }

    // Ultimate fallback if somehow exhausted
    let addedWeapon = false;
    for (const weaponId of otherWeapons) {
      const opt = makeWeaponSwapOption(weaponId, budget);
      if (usedIds.has(opt.id)) continue;
      options.push(opt);
      usedIds.add(opt.id);
      addedWeapon = true;
      break;
    }
    if (!addedWeapon) break;
  }

  return options;
}
