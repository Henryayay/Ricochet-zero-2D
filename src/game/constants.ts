export const CANVAS_WIDTH = 270;
export const CANVAS_HEIGHT = 480;

export const ARENA = {
  left: 10,
  right: 260,
  top: 40,
  bottom: 468,
  width: 250,
  height: 428,
} as const;

export const TRANSITION = {
  ROOM_SCROLL_SEC: 0.65,
  CLEAR_BANNER_SEC: 0.45,
} as const;

export const COLORS = {
  voidBg: '#07080f',
  floorGrid: '#0e1222',
  floorAccent: '#151b33',
  wallOuter: '#1c233d',
  wallInner: '#344270',
  wallOverheatWarn: '#ff9a2e',
  wallOverheat: '#ff2b45',

  playerCore: '#e8feff',
  playerBody: '#2cf5ff',
  playerArmored: '#72ffff',
  playerVulnerable: '#6978a8',

  charge0: '#2cf5ff',
  charge1: '#45ff9a',
  charge2: '#ffd447',
  charge3: '#ff2e88',

  slime: '#45ff9a',
  slimeDark: '#177548',
  spikeCalm: '#3de085',
  spikeWarn: '#ffd447',
  spikeRed: '#ff2b45',
  sniper: '#b967ff',
  sniperLaser: '#ff2b45',
  bombBot: '#ff8c2e',
  drone: '#ff5286',
  bossShell: '#4f5d8a',
  bossCore: '#ff2e88',
  bossShield: '#8bb8ff',

  barrel: '#ff5238',
  bumper: '#ffd447',
  bulletRed: '#ff2b45',
  bulletCore: '#ffe6ea',
  playerBullet: '#d8ff36',
  playerBulletRim: '#8ce600',
  playerBulletCore: '#ffffff',

  textWhite: '#eef4ff',
  textDim: '#7f8bb0',
  textGold: '#ffd447',
  textCyan: '#2cf5ff',
  textRed: '#ff384c',
} as const;

export const STORAGE_KEYS = {
  BEST_SCORE: 'ricochet_zero_best_score_v1',
  BEST_ROOM: 'ricochet_zero_best_room_v1',
  MUTED: 'ricochet_zero_muted_v1',
  TUTORIAL_DONE: 'ricochet_zero_tutorial_done_v1',
  SETTINGS: 'ricochet_zero_settings_v1',
  RECORDS: 'ricochet_zero_records_v1',
} as const;
