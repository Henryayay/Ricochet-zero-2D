import { AudioEngine } from './audio.ts';
import {
  BOSS_BALANCE,
  calcBossIdleDuration,
  calcBossRadialCount,
  calcBossRadialSpeed,
  calcBossTelegraphDuration,
  calcBumperBounceSpeed,
  calcEffectiveDrag,
  calcEnemyBulletSpeedMul,
  calcEnemyCooldownMul,
  calcKineticBonus,
  calcMaxFlowMultiplier,
  calcMaxFocusDuration,
  calcMaxLaunchSpeed,
  calcOverheatDelaySec,
  calcOverheatTimings,
  calcScoreMultiplier,
  calcWallRestitution,
  COMBAT,
  CONTROLS,
  ENEMY_BALANCE,
  FLOW,
  getMasteryRankGain,
  getRarityMultiplier,
  MASTERY_PERKS,
  OVERHEAT,
  PERK_MAX_RANKS,
  PERK_TUNING,
  PHYSICS,
  ROOM_BALANCE,
  WEAPON_BALANCE,
} from './balance.ts';
import {
  ARENA,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  COLORS,
  STORAGE_KEYS,
  TRANSITION,
} from './constants.ts';
import {
  allocEntityId,
  ArcEffect,
  BeamEffect,
  createInitialPerkRarities,
  createInitialPerks,
  createInitialWeaponModRarities,
  createInitialWeaponMods,
  DifficultyId,
  DifficultyRecord,
  DraftOption,
  Enemy,
  FloatingText,
  GameSettings,
  Hazard,
  Particle,
  PerkId,
  PlayerState,
  Projectile,
  RarityId,
  RingEffect,
  Sawblade,
  Vec2,
  WeaponId,
} from './entities.ts';
import {
  clamp,
  isBossFrontShieldHit,
  len,
  normalize,
  normalizeOr,
  raycastArena,
  resolveCircleCollision,
  stepCircleArena,
} from './physics.ts';
import { AimRenderState, GameRenderer, RenderState } from './renderer.ts';
import {
  generateDraftOptions,
  generateRoom,
  generateWeaponTransferOptions,
} from './rooms.ts';
import {
  buildTutorialRenderState,
  spawnTutorialStage,
  TUTORIAL_STAGE_COUNT,
  TutorialRenderInfo,
} from './tutorial.ts';
import { fireActiveWeapon } from './weapons.ts';

export type GamePhase = 'title' | 'playing' | 'transition' | 'draft' | 'gameover';

export interface RunSummary {
  score: number;
  bestScore: number;
  roomNumber: number;
  bestRoom: number;
  isNewBest: boolean;
}

export interface EngineCallbacks {
  onPhaseChange?: (phase: GamePhase) => void;
  onDraftReady?: (
    options: DraftOption[],
    roomNumber: number,
    transferRemaining?: number,
    transferWeapon?: WeaponId,
  ) => void;
  onGameOver?: (summary: RunSummary) => void;
  onMuteChange?: (muted: boolean) => void;
  onTutorialStateChange?: (info: TutorialRenderInfo | null) => void;
  onSettingsChange?: (settings: GameSettings) => void;
  onPauseChange?: (paused: boolean) => void;
}

export class GameEngine {
  readonly audio = new AudioEngine();
  private readonly renderer = new GameRenderer();
  private callbacks: EngineCallbacks;

  private ctx: CanvasRenderingContext2D | null = null;
  private rafId: number | null = null;
  private lastFrameTimeMs = 0;
  private accumulator = 0;

  phase: GamePhase = 'title';
  player: PlayerState;
  enemies: Enemy[] = [];
  hazards: Hazard[] = [];
  projectiles: Projectile[] = [];
  sawblades: Sawblade[] = [];
  beams: BeamEffect[] = [];
  arcs: ArcEffect[] = [];
  rings: RingEffect[] = [];
  particles: Particle[] = [];
  floatingTexts: FloatingText[] = [];

  roomNumber = 1;
  roomName = '';
  isBossRoom = false;
  initialRoomEnemyCount = 0;
  score = 0;
  bestScore = 0;
  bestRoom = 1;
  flowMultiplier = 1.0;
  roomTimer = 0;
  tookDamageThisRoom = false;

  private hitstopTimer = 0;
  private shakeTimer = 0;
  private shakeIntensity = 0;
  private shakeDirX = 0;
  private shakeDirY = 0;
  private shakeX = 0;
  private shakeY = 0;

  private transitionTimer = 0;
  private timeElapsed = 0;
  private lastShieldDeflectTime = -1;
  private overheatWarnSecond = -1;
  private multiKillCount = 0;
  private multiKillTimer = 0;
  private selectedStartWeapon: WeaponId = 'railgun';
  private pendingWeaponTransfers = 0;
  private paused = false;
  private postSlowMoLaunchTimer = 0;
  private timeSinceWallBounce = 99;
  private weaponFireCooldownTimer = 0;
  private apexSnapUsedThisFlight = false;
  private enteredSlowMoByHoldThisPress = false;

  private settings: GameSettings = {
    bgmVolume: 1.0,
    sfxVolume: 1.0,
    pullSensitivityPx: CONTROLS.SLINGSHOT_MAX_PULL_PX,
    screenShake: true,
    difficulty: 'standard',
  };

  private records: Record<DifficultyId, DifficultyRecord> = {
    chill: { bestScore: 0, bestRoom: 1 },
    standard: { bestScore: 0, bestRoom: 1 },
    overdrive: { bestScore: 0, bestRoom: 1 },
  };

  // Interactive tutorial state
  private tutorialCompleted = false;
  private tutorialActive = false;
  private tutorialStageIndex = 0;
  private tutorialReturnToTitle = false;
  private tutorialPostStartWeapon: WeaponId = 'railgun';
  private tutorialBriefVisible = false;
  private tutorialRamKillCount = 0;
  private tutorialKilledByChargedShot = false;
  private tutorialDroneShielded = false;
  private tutorialWaveActive = false;
  private tutorialWaveIndex = 0;
  private tutorialSlowMoDuringBullets = false;
  private tutorialMovedDuringWave = false;
  private tutorialWaveStartPos: Vec2 = { x: 135, y: 395 };
  private tutorialResetDuringStep = false;
  private lastTutorialUiKey = '';

  // One-thumb pointer state machine
  private activePointerId: number | null = null;
  private pointerDownPos: Vec2 = { x: 0, y: 0 };
  private pointerCurPos: Vec2 = { x: 0, y: 0 };
  private pointerDownTimeMs = 0;
  private pointerHoldMs = 0;
  private isSlingshotDragging = false;
  private wasArmoredOnPointerDown = false;
  private slowMoActive = false;
  private focusRemainingSec: number = CONTROLS.AIM_MAX_DURATION_SEC;
  private focusRegenLockoutSec = 0;
  private focusDeniedTimer = 0;
  private focusDeniedThisPress = false;

  constructor(callbacks: EngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.player = this.createFreshPlayer('railgun');
    this.loadPersistentState();
  }

  private syncBestFromRecord(): void {
    const rec = this.records[this.settings.difficulty];
    this.bestScore = rec.bestScore;
    this.bestRoom = rec.bestRoom;
  }

  private loadPersistentState(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const bs = Number(localStorage.getItem(STORAGE_KEYS.BEST_SCORE) ?? '0');
      const br = Number(localStorage.getItem(STORAGE_KEYS.BEST_ROOM) ?? '1');
      const muted = localStorage.getItem(STORAGE_KEYS.MUTED) === '1';
      const tutDone = localStorage.getItem(STORAGE_KEYS.TUTORIAL_DONE) === '1';
      if (Number.isFinite(bs) && bs > 0) this.records.standard.bestScore = bs;
      if (Number.isFinite(br) && br >= 1) this.records.standard.bestRoom = br;

      const rawSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (rawSettings) {
        const parsed = JSON.parse(rawSettings) as Partial<GameSettings>;
        if (typeof parsed.bgmVolume === 'number' && Number.isFinite(parsed.bgmVolume)) {
          this.settings.bgmVolume = clamp(parsed.bgmVolume, 0, 1);
        }
        if (typeof parsed.sfxVolume === 'number' && Number.isFinite(parsed.sfxVolume)) {
          this.settings.sfxVolume = clamp(parsed.sfxVolume, 0, 1);
        }
        if (typeof parsed.pullSensitivityPx === 'number' && Number.isFinite(parsed.pullSensitivityPx)) {
          this.settings.pullSensitivityPx = clamp(
            parsed.pullSensitivityPx,
            CONTROLS.MIN_PULL_SENSITIVITY_PX,
            CONTROLS.MAX_PULL_SENSITIVITY_PX,
          );
        }
        if (typeof parsed.screenShake === 'boolean') {
          this.settings.screenShake = parsed.screenShake;
        }
        if (
          parsed.difficulty === 'chill' ||
          parsed.difficulty === 'standard' ||
          parsed.difficulty === 'overdrive'
        ) {
          this.settings.difficulty = parsed.difficulty;
        }
      }

      const rawRecords = localStorage.getItem(STORAGE_KEYS.RECORDS);
      if (rawRecords) {
        const parsed = JSON.parse(rawRecords) as Partial<Record<DifficultyId, Partial<DifficultyRecord>>>;
        for (const d of ['chill', 'standard', 'overdrive'] as const) {
          const r = parsed[d];
          if (r) {
            if (typeof r.bestScore === 'number' && Number.isFinite(r.bestScore) && r.bestScore >= 0) {
              this.records[d].bestScore = Math.max(this.records[d].bestScore, r.bestScore);
            }
            if (typeof r.bestRoom === 'number' && Number.isFinite(r.bestRoom) && r.bestRoom >= 1) {
              this.records[d].bestRoom = Math.max(this.records[d].bestRoom, r.bestRoom);
            }
          }
        }
      }

      this.syncBestFromRecord();
      this.tutorialCompleted = tutDone;
      this.audio.setMuted(muted);
      this.audio.setBgmVolume(this.settings.bgmVolume);
      this.audio.setSfxVolume(this.settings.sfxVolume);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  private savePersistentState(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      this.records[this.settings.difficulty].bestScore = Math.max(
        this.records[this.settings.difficulty].bestScore,
        Math.floor(this.bestScore),
      );
      this.records[this.settings.difficulty].bestRoom = Math.max(
        this.records[this.settings.difficulty].bestRoom,
        this.bestRoom,
      );
      localStorage.setItem(STORAGE_KEYS.BEST_SCORE, String(Math.floor(this.records.standard.bestScore)));
      localStorage.setItem(STORAGE_KEYS.BEST_ROOM, String(this.records.standard.bestRoom));
      localStorage.setItem(STORAGE_KEYS.MUTED, this.audio.isMuted() ? '1' : '0');
      localStorage.setItem(STORAGE_KEYS.TUTORIAL_DONE, this.tutorialCompleted ? '1' : '0');
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
      localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(this.records));
    } catch {
      // Ignore storage failures
    }
  }

  getSettings(): GameSettings {
    return { ...this.settings };
  }

  getDifficultyRecord(difficulty: DifficultyId = this.settings.difficulty): DifficultyRecord {
    return { ...this.records[difficulty] };
  }

  updateSettings(patch: Partial<GameSettings>): void {
    if (patch.bgmVolume !== undefined) {
      this.settings.bgmVolume = clamp(patch.bgmVolume, 0, 1);
      this.audio.setBgmVolume(this.settings.bgmVolume);
    }
    if (patch.sfxVolume !== undefined) {
      this.settings.sfxVolume = clamp(patch.sfxVolume, 0, 1);
      this.audio.setSfxVolume(this.settings.sfxVolume);
    }
    if (patch.pullSensitivityPx !== undefined) {
      this.settings.pullSensitivityPx = clamp(
        patch.pullSensitivityPx,
        CONTROLS.MIN_PULL_SENSITIVITY_PX,
        CONTROLS.MAX_PULL_SENSITIVITY_PX,
      );
    }
    if (patch.screenShake !== undefined) {
      this.settings.screenShake = patch.screenShake;
      if (!this.settings.screenShake) {
        this.shakeTimer = 0;
        this.shakeX = 0;
        this.shakeY = 0;
      }
    }
    // Difficulty can only change when not in an active run (title or gameover)
    if (
      patch.difficulty !== undefined &&
      (this.phase === 'title' || this.phase === 'gameover')
    ) {
      this.settings.difficulty = patch.difficulty;
      this.syncBestFromRecord();
    }
    this.savePersistentState();
    this.callbacks.onSettingsChange?.(this.getSettings());
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    if (this.phase !== 'playing' && paused) return;
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.cancelActiveInput();
    }
    this.callbacks.onPauseChange?.(this.paused);
  }

  togglePause(): boolean {
    this.setPaused(!this.paused);
    return this.paused;
  }

  quitToTitle(): void {
    this.paused = false;
    this.tutorialActive = false;
    this.tutorialBriefVisible = false;
    this.clearPointerState(true);
    this.audio.stopMusic();
    this.setPhase('title');
    this.callbacks.onPauseChange?.(false);
    this.emitTutorialStateIfChanged();
  }

  private createFreshPlayer(weapon: WeaponId): PlayerState {
    return {
      x: CANVAS_WIDTH / 2,
      y: ROOM_BALANCE.playerSpawnY,
      vx: 0,
      vy: 0,
      radius: PHYSICS.PLAYER_RADIUS,
      aimDirX: 0,
      aimDirY: -1,
      hp: COMBAT.BASE_MAX_HP,
      maxHp: COMBAT.BASE_MAX_HP,
      shield: COMBAT.BASE_MAX_SHIELD,
      maxShield: COMBAT.BASE_MAX_SHIELD,
      iframes: 0,
      chargeTier: 0,
      armored: false,
      weapon,
      weaponMods: createInitialWeaponMods(),
      weaponModRarities: createInitialWeaponModRarities(),
      weaponUpgradeBudget: 0,
      perks: createInitialPerks(),
      perkRarities: createInitialPerkRarities(),
      trail: [],
      flashTimer: 0,
    };
  }

  attachCanvas(canvas: HTMLCanvasElement): void {
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D canvas context');
    ctx.imageSmoothingEnabled = false;
    this.ctx = ctx;
  }

  startLoop(): void {
    if (this.rafId !== null) return;
    this.lastFrameTimeMs = performance.now();
    const tick = (now: number) => {
      const rawDt = Math.min(PHYSICS.MAX_FRAME_DT, Math.max(0, (now - this.lastFrameTimeMs) / 1000));
      this.lastFrameTimeMs = now;
      this.update(rawDt);
      this.renderFrame();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  setStartingWeapon(weapon: WeaponId): void {
    this.selectedStartWeapon = weapon;
    if (this.phase === 'title') {
      this.player.weapon = weapon;
    }
  }

  getStartingWeapon(): WeaponId {
    return this.selectedStartWeapon;
  }

  toggleMute(): boolean {
    this.audio.init();
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.savePersistentState();
    this.callbacks.onMuteChange?.(next);
    return next;
  }

  isTutorialCompleted(): boolean {
    return this.tutorialCompleted;
  }

  isTutorialActive(): boolean {
    return this.tutorialActive;
  }

  getTutorialStageIndex(): number {
    return this.tutorialStageIndex;
  }

  startTutorial(options: { returnToTitle?: boolean; postWeapon?: WeaponId } = {}): void {
    this.audio.init();
    this.tutorialActive = true;
    this.tutorialStageIndex = 0;
    this.tutorialReturnToTitle = options.returnToTitle ?? false;
    this.tutorialPostStartWeapon = options.postWeapon ?? this.selectedStartWeapon;

    // Tutorial locks to Railgun for clear straight-line aiming
    this.player = this.createFreshPlayer('railgun');
    this.roomNumber = 1;
    this.isBossRoom = false;
    this.score = 0;
    this.flowMultiplier = 1.0;
    this.hitstopTimer = 0;
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.multiKillCount = 0;
    this.multiKillTimer = 0;
    this.pendingWeaponTransfers = 0;
    this.clearPointerState(false);
    this.loadTutorialStage(0, false);
    this.setPhase('playing');
    this.audio.startMusic(1);
  }

  skipTutorial(): void {
    if (!this.tutorialActive) return;
    this.finishTutorial();
  }

  private loadTutorialStage(stageIndex: number, preserveEffects = false, showBrief = true): void {
    const spawned = spawnTutorialStage(stageIndex);
    this.tutorialStageIndex = stageIndex;
    this.enemies = spawned.enemies;
    this.hazards = spawned.hazards;
    this.isBossRoom = false;
    this.initialRoomEnemyCount = this.enemies.length;
    this.roomName = spawned.roomName;
    this.projectiles = [];
    this.sawblades = [];
    if (!preserveEffects) {
      this.beams = [];
      this.arcs = [];
      this.rings = [];
      this.particles = [];
      this.floatingTexts = [];
    }
    this.roomTimer = 0;
    this.overheatWarnSecond = -1;
    this.tookDamageThisRoom = false;
    this.tutorialBriefVisible = showBrief;
    if (!showBrief && stageIndex === 2 && this.enemies[0]) {
      this.enemies[0].fireTimer = 0.55;
    }
    this.tutorialRamKillCount = 0;
    this.tutorialKilledByChargedShot = false;
    this.tutorialDroneShielded = stageIndex === 2;
    this.tutorialWaveActive = false;
    this.tutorialWaveIndex = 0;
    this.tutorialSlowMoDuringBullets = false;
    this.tutorialMovedDuringWave = false;
    this.lastTutorialUiKey = '';

    this.player.x = CANVAS_WIDTH / 2;
    this.player.y = 395;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.aimDirX = 0;
    this.player.aimDirY = -1;
    this.player.armored = false;
    this.player.chargeTier = 0;
    this.player.trail = [];
    this.player.hp = this.player.maxHp;
    this.player.shield = this.player.maxShield;
    this.player.iframes = 0;
    this.focusRemainingSec = this.getMaxFocusDuration();
    this.focusRegenLockoutSec = 0;
    this.focusDeniedTimer = 0;
    this.focusDeniedThisPress = false;

    this.audio.setMusicTrack(1, false);
    this.updateMusicIntensity();
    this.emitTutorialStateIfChanged();
  }

  private emitTutorialStateIfChanged(): void {
    if (!this.tutorialActive || this.phase !== 'playing') {
      if (this.lastTutorialUiKey !== 'inactive') {
        this.lastTutorialUiKey = 'inactive';
        this.callbacks.onTutorialStateChange?.(null);
      }
      return;
    }

    const info = this.buildCurrentTutorialInfo();
    const key = [
      info.stageIndex,
      info.briefVisible ? 1 : 0,
      info.stepBadge,
      info.promptLine1,
      info.promptLine2,
      info.droneBarrierActive ? 1 : 0,
    ].join('|');

    if (key !== this.lastTutorialUiKey) {
      this.lastTutorialUiKey = key;
      this.callbacks.onTutorialStateChange?.(info);
    }
  }

  private buildCurrentTutorialInfo(): TutorialRenderInfo {
    return buildTutorialRenderState({
      stageIndex: this.tutorialStageIndex,
      player: this.player,
      enemies: this.enemies,
      projectiles: this.projectiles,
      isDragging: this.isSlingshotDragging,
      slowMoActive: this.slowMoActive,
      briefVisible: this.tutorialBriefVisible,
      ramKillCount: this.tutorialRamKillCount,
      droneBarrierActive: this.tutorialDroneShielded,
      slowMoDuringBullets: this.tutorialSlowMoDuringBullets,
    });
  }

  private resetCurrentTutorialDrill(hint: string): void {
    this.tutorialResetDuringStep = true;
    this.clearPointerState(true);
    this.loadTutorialStage(this.tutorialStageIndex, true, false);
    this.addFloatingText(CANVAS_WIDTH / 2, 225, hint, COLORS.textGold, 1.0);
  }

  private advanceTutorialStage(): void {
    this.clearPointerState(true);
    this.audio.playRoomClear();
    const nextIndex = this.tutorialStageIndex + 1;
    if (nextIndex >= TUTORIAL_STAGE_COUNT) {
      this.finishTutorial();
      return;
    }
    this.loadTutorialStage(nextIndex, true);
    this.addFloatingText(CANVAS_WIDTH / 2, 225, 'DRILL CLEAR!', COLORS.slime, 1.05);
  }

  private finishTutorial(): void {
    this.tutorialCompleted = true;
    this.savePersistentState();
    const returnToTitle = this.tutorialReturnToTitle;
    const postWeapon = this.tutorialPostStartWeapon;
    this.tutorialActive = false;
    this.tutorialBriefVisible = false;
    this.clearPointerState(true);
    this.emitTutorialStateIfChanged();

    if (returnToTitle) {
      this.selectedStartWeapon = postWeapon;
      this.player = this.createFreshPlayer(postWeapon);
      this.setPhase('title');
    } else {
      this.startNewRun(postWeapon);
    }
  }

  startNewRun(weapon = this.selectedStartWeapon): void {
    this.audio.init();
    this.paused = false;
    this.callbacks.onPauseChange?.(false);
    this.tutorialActive = false;
    this.tutorialBriefVisible = false;
    this.emitTutorialStateIfChanged();
    this.selectedStartWeapon = weapon;
    this.player = this.createFreshPlayer(weapon);
    this.roomNumber = 1;
    this.score = 0;
    this.flowMultiplier = 1.0;
    this.hitstopTimer = 0;
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.multiKillCount = 0;
    this.multiKillTimer = 0;
    this.pendingWeaponTransfers = 0;
    this.postSlowMoLaunchTimer = 0;
    this.timeSinceWallBounce = 99;
    this.weaponFireCooldownTimer = 0;
    this.apexSnapUsedThisFlight = false;
    this.clearPointerState(false);
    this.loadRoom(1);
    this.setPhase('playing');
    this.audio.startMusic(this.isBossRoom ? 2 : 1);
  }

  private setPhase(phase: GamePhase): void {
    this.phase = phase;
    this.updateMusicIntensity();
    this.callbacks.onPhaseChange?.(phase);
  }

  private updateMusicIntensity(): void {
    if (this.phase === 'playing' || this.phase === 'transition') {
      const intense = this.isBossRoom || this.flowMultiplier >= 2.0 ? 2 : 1;
      this.audio.setMusicIntensity(intense);
    } else {
      this.audio.setMusicIntensity(0);
    }
  }

  private loadRoom(roomNum: number): void {
    const spawned = generateRoom(roomNum, this.settings.difficulty);
    this.enemies = spawned.enemies;
    this.hazards = spawned.hazards;
    this.isBossRoom = spawned.isBossRoom;
    this.initialRoomEnemyCount = this.enemies.length;
    this.roomName = spawned.roomName;
    this.projectiles = [];
    this.sawblades = [];
    this.beams = [];
    this.arcs = [];
    this.rings = [];
    this.particles = [];
    this.floatingTexts = [];
    this.roomTimer = 0;
    this.overheatWarnSecond = -1;
    this.tookDamageThisRoom = false;

    this.player.x = CANVAS_WIDTH / 2;
    this.player.y = ROOM_BALANCE.playerSpawnY;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.aimDirX = 0;
    this.player.aimDirY = -1;
    this.player.armored = false;
    this.player.chargeTier = 0;
    this.player.trail = [];
    this.player.shield = this.player.maxShield;
    this.focusRemainingSec = this.getMaxFocusDuration();
    this.focusRegenLockoutSec = 0;
    this.focusDeniedTimer = 0;
    this.focusDeniedThisPress = false;
    this.audio.setMusicTrack(roomNum, this.isBossRoom);
    this.updateMusicIntensity();

    this.addFloatingText(
      CANVAS_WIDTH / 2,
      235,
      this.isBossRoom ? `BOSS: ${this.roomName}` : `ROOM ${roomNum}`,
      this.isBossRoom ? COLORS.bossCore : COLORS.textCyan,
      1.1,
    );
  }

  selectDraftOption(option: DraftOption): void {
    if (this.phase !== 'draft') return;
    this.audio.init();
    this.audio.playDraftPick();

    if (option.kind === 'weapon_mod' && option.weaponModId) {
      if (!this.player.weaponModRarities) {
        this.player.weaponModRarities = createInitialWeaponModRarities();
      }
      if (option.isRarityUpgrade && option.rarity) {
        this.player.weaponModRarities[option.weaponModId] = option.rarity;
      } else {
        const current = this.player.weaponMods[option.weaponModId] ?? 0;
        this.player.weaponMods[option.weaponModId] = Math.min(
          COMBAT.MAX_WEAPON_MOD_RANK,
          current + 1,
        );
        if (option.rarity) {
          this.player.weaponModRarities[option.weaponModId] = option.rarity;
        }

        if (this.pendingWeaponTransfers > 0) {
          this.pendingWeaponTransfers -= 1;
          if (this.pendingWeaponTransfers > 0) {
            const transferOpts = generateWeaponTransferOptions(this.player, this.player.weapon);
            if (transferOpts.length > 0) {
              this.callbacks.onDraftReady?.(
                transferOpts,
                this.roomNumber,
                this.pendingWeaponTransfers,
                this.player.weapon,
              );
              return;
            }
            this.pendingWeaponTransfers = 0;
          }
        } else {
          this.player.weaponUpgradeBudget = Math.min(
            COMBAT.MAX_WEAPON_UPGRADES,
            this.player.weaponUpgradeBudget + 1,
          );
        }
      }
    } else if (option.kind === 'weapon' && option.weaponId) {
      this.player.weapon = option.weaponId;
      this.player.weaponMods = createInitialWeaponMods();
      this.player.weaponModRarities = createInitialWeaponModRarities();
      if (this.player.weaponUpgradeBudget > 0) {
        this.pendingWeaponTransfers = this.player.weaponUpgradeBudget;
        const transferOpts = generateWeaponTransferOptions(this.player, this.player.weapon);
        if (transferOpts.length > 0) {
          this.callbacks.onDraftReady?.(
            transferOpts,
            this.roomNumber,
            this.pendingWeaponTransfers,
            this.player.weapon,
          );
          return;
        }
        this.pendingWeaponTransfers = 0;
      }
    } else if (option.kind === 'perk' && option.perkId) {
      this.applyPerk(option.perkId, option.rarity ?? 'common', Boolean(option.isRarityUpgrade));
    }

    this.roomNumber += 1;
    this.loadRoom(this.roomNumber);
    this.setPhase('playing');
  }

  skipDraft(): void {
    if (this.phase !== 'draft' || this.pendingWeaponTransfers > 0) return;
    this.audio.init();
    this.audio.playDraftPick();
    const bonus = Math.round(
      COMBAT.SKIP_DRAFT_BASE_BONUS * this.flowMultiplier * this.getScoreMultiplier(),
    );
    this.score += bonus;
    if (this.score > this.bestScore) this.bestScore = this.score;
    this.savePersistentState();
    this.roomNumber += 1;
    this.loadRoom(this.roomNumber);
    this.setPhase('playing');
  }

  private applyPerk(perkId: PerkId, rarity: RarityId = 'common', isRarityUpgrade = false): void {
    if (!this.player.perkRarities) {
      this.player.perkRarities = createInitialPerkRarities();
    }
    const cap = PERK_MAX_RANKS[perkId];
    if (isRarityUpgrade) {
      this.player.perkRarities[perkId] = rarity;
      return;
    }
    if (MASTERY_PERKS.includes(perkId)) {
      const gain = getMasteryRankGain(rarity);
      this.player.perks[perkId] = Math.min(cap, (this.player.perks[perkId] ?? 0) + gain);
      this.player.perkRarities[perkId] = rarity;
      return;
    }

    this.player.perks[perkId] = Math.min(cap, (this.player.perks[perkId] ?? 0) + 1);
    this.player.perkRarities[perkId] = rarity;
    if (perkId === 'max_shield') {
      this.player.maxShield = Math.min(COMBAT.HARD_MAX_SHIELD, this.player.maxShield + 1);
      this.player.shield = this.player.maxShield;
    } else if (perkId === 'vital_core') {
      this.player.maxHp = Math.min(COMBAT.HARD_MAX_HP, this.player.maxHp + 1);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 1);
    } else if (perkId === 'field_repair') {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 1);
    }
  }

  private getPerkPower(perkId: PerkId): number {
    const rank = this.player.perks?.[perkId] ?? 0;
    if (rank <= 0) return 0;
    const rarity = this.player.perkRarities?.[perkId] ?? 'common';
    return rank * getRarityMultiplier(rarity);
  }

  private getScoreMultiplier(): number {
    return calcScoreMultiplier(
      this.settings.difficulty,
      this.player.perks?.overclock_score ?? 0,
    );
  }

  private getEnemyBulletSpeedMul(): number {
    if (this.tutorialActive) return 1.0;
    return calcEnemyBulletSpeedMul(this.roomNumber, this.settings.difficulty);
  }

  private getEnemyCooldownMul(): number {
    if (this.tutorialActive) return 1.0;
    return calcEnemyCooldownMul(this.roomNumber, this.settings.difficulty);
  }

  private getOverheatDelaySec(): number {
    return calcOverheatDelaySec(this.getPerkPower('overheat_vent'));
  }

  private getOverheatTimings(): {
    warningStartSec: number;
    overheatStartSec: number;
    disabled: boolean;
  } {
    const base = calcOverheatTimings(this.initialRoomEnemyCount, this.isBossRoom);
    const delay = this.getOverheatDelaySec();
    return {
      warningStartSec: base.warningStartSec + delay,
      overheatStartSec: base.overheatStartSec + delay,
      disabled: base.disabled,
    };
  }

  private getMaxFlowMultiplier(): number {
    return calcMaxFlowMultiplier(
      this.player.perks.flow_surge,
      this.player.perks.velocity_tuning ?? 0,
    );
  }

  // ---- Input State Machine ----

  private getMaxFocusDuration(): number {
    return calcMaxFocusDuration(
      this.getPerkPower('longer_focus'),
      this.settings.difficulty,
    );
  }

  private refundFocusEnergy(amountSec: number): void {
    if (amountSec <= 0) return;
    this.focusRemainingSec = Math.min(
      this.getMaxFocusDuration(),
      this.focusRemainingSec + amountSec,
    );
  }

  private tryEnterSlowMoFocus(): boolean {
    if (this.slowMoActive) return true;
    if (this.focusRemainingSec >= CONTROLS.FOCUS_MIN_ENTER_SEC) {
      this.focusRemainingSec = Math.max(
        0,
        this.focusRemainingSec - CONTROLS.FOCUS_ACTIVATION_COST_SEC,
      );
      this.slowMoActive = true;
      this.focusRegenLockoutSec = 0;
      this.audio.playSlowMoEnter();
      if (
        this.tutorialActive &&
        this.tutorialStageIndex === 2 &&
        this.projectiles.some((pr) => !pr.fromPlayer)
      ) {
        this.tutorialSlowMoDuringBullets = true;
      }
      return true;
    }

    if (!this.focusDeniedThisPress) {
      this.focusDeniedThisPress = true;
      this.focusDeniedTimer = 0.35;
      this.audio.playFocusEmpty();
      this.addFloatingText(
        this.player.x,
        Math.max(ARENA.top + 14, this.player.y - 18),
        'LOW FOCUS',
        COLORS.textDim,
        0.8,
      );
    }
    return false;
  }

  private getMaxLaunchSpeed(): number {
    return calcMaxLaunchSpeed(
      this.getPerkPower('bounce_speed'),
      this.player.perks.velocity_tuning ?? 0,
    );
  }

  private getWallRestitution(): number {
    return calcWallRestitution(this.getPerkPower('bounce_speed'));
  }

  handlePointerDown(canvasX: number, canvasY: number, pointerId: number, nowMs: number): void {
    this.audio.init();
    if (this.phase !== 'playing' || this.paused) return;
    if (this.activePointerId !== null) return;

    this.activePointerId = pointerId;
    this.pointerDownPos = { x: canvasX, y: canvasY };
    this.pointerCurPos = { x: canvasX, y: canvasY };
    this.pointerDownTimeMs = nowMs;
    this.pointerHoldMs = 0;
    this.isSlingshotDragging = false;
    this.focusDeniedThisPress = false;
    this.enteredSlowMoByHoldThisPress = false;
    this.wasArmoredOnPointerDown = this.player.armored;
    if (this.tutorialActive && this.tutorialBriefVisible) {
      this.tutorialBriefVisible = false;
      this.emitTutorialStateIfChanged();
    }
  }

  handlePointerMove(canvasX: number, canvasY: number, pointerId: number): void {
    if (this.phase !== 'playing' || this.paused) return;
    if (this.activePointerId !== pointerId) return;

    this.pointerCurPos = { x: canvasX, y: canvasY };
    const dist = len(
      this.pointerCurPos.x - this.pointerDownPos.x,
      this.pointerCurPos.y - this.pointerDownPos.y,
    );

    if (!this.isSlingshotDragging && dist > CONTROLS.DRAG_THRESHOLD_PX) {
      this.isSlingshotDragging = true;
      this.tryEnterSlowMoFocus();
    }
  }

  handlePointerUp(canvasX: number, canvasY: number, pointerId: number, nowMs: number): void {
    if (this.activePointerId !== pointerId) return;
    this.pointerCurPos = { x: canvasX, y: canvasY };

    const elapsedMs = nowMs - this.pointerDownTimeMs;
    const pullX = this.pointerDownPos.x - this.pointerCurPos.x;
    const pullY = this.pointerDownPos.y - this.pointerCurPos.y;
    const pullDist = len(pullX, pullY);

    if (this.phase === 'playing' && !this.paused) {
      if (
        !this.enteredSlowMoByHoldThisPress &&
        elapsedMs < CONTROLS.TAP_MAX_DURATION_MS &&
        pullDist < CONTROLS.DRAG_THRESHOLD_PX &&
        (this.player.armored || this.wasArmoredOnPointerDown)
      ) {
        this.executeBrakeAndFire();
      } else if (this.isSlingshotDragging && pullDist >= CONTROLS.DRAG_THRESHOLD_PX) {
        const dir = normalize(pullX, pullY);
        const maxPull = Math.max(
          CONTROLS.MIN_PULL_SENSITIVITY_PX,
          this.settings.pullSensitivityPx,
        );
        const ratio = clamp(pullDist / maxPull, PHYSICS.MIN_PULL_RATIO, 1.0);
        const armRatio = 0.25;
        const speed =
          ratio < armRatio
            ? PHYSICS.MIN_LAUNCH_SPEED +
              (PHYSICS.ARMORED_SPEED_THRESHOLD - 10 - PHYSICS.MIN_LAUNCH_SPEED) *
                (ratio / armRatio)
            : 220 + (this.getMaxLaunchSpeed() - 220) * ratio;

        this.player.vx = dir.x * speed;
        this.player.vy = dir.y * speed;
        this.player.aimDirX = dir.x;
        this.player.aimDirY = dir.y;
        this.player.armored = speed >= PHYSICS.ARMORED_SPEED_THRESHOLD;
        this.apexSnapUsedThisFlight = false;
        if (this.slowMoActive) {
          this.postSlowMoLaunchTimer = CONTROLS.POST_SLOWMO_LAUNCH_WINDOW_SEC;
        }
        if (
          this.tutorialActive &&
          this.tutorialStageIndex === 2 &&
          (this.tutorialWaveActive || this.projectiles.some((pr) => !pr.fromPlayer))
        ) {
          this.tutorialMovedDuringWave = true;
        }
        this.spawnSparks(this.player.x, this.player.y, -dir.x, -dir.y, COLORS.playerCore, 6, 40, 110);
      }
    }

    this.clearPointerState(true);
  }

  handlePointerCancel(pointerId: number): void {
    if (this.activePointerId !== pointerId) return;
    this.clearPointerState(true);
  }

  cancelActiveInput(): void {
    if (this.activePointerId !== null || this.slowMoActive || this.isSlingshotDragging) {
      this.clearPointerState(true);
    }
  }

  private clearPointerState(restoreAudio: boolean): void {
    if (restoreAudio && this.slowMoActive) {
      this.audio.playSlowMoExit();
    }
    this.activePointerId = null;
    this.pointerHoldMs = 0;
    this.isSlingshotDragging = false;
    this.wasArmoredOnPointerDown = false;
    this.slowMoActive = false;
    this.focusDeniedThisPress = false;
    this.enteredSlowMoByHoldThisPress = false;
    this.focusRegenLockoutSec = CONTROLS.FOCUS_REGEN_DELAY_SEC;
  }

  private executeBrakeAndFire(): void {
    if (this.tutorialActive && this.tutorialStageIndex === 0) {
      this.addFloatingText(
        this.player.x,
        Math.max(ARENA.top + 14, this.player.y - 18),
        'RAM ONLY! NO FIRE',
        COLORS.textGold,
        0.9,
      );
      return;
    }

    if (this.tutorialActive && this.tutorialStageIndex === 1 && this.player.chargeTier === 0) {
      this.addFloatingText(
        this.player.x,
        Math.max(ARENA.top + 14, this.player.y - 18),
        'BOUNCE WALL FIRST!',
        COLORS.textGold,
        0.9,
      );
      return;
    }

    const preBrakeSpeed = len(this.player.vx, this.player.vy);
    const dir = normalizeOr(
      this.player.aimDirX,
      this.player.aimDirY,
      this.player.vx,
      this.player.vy,
    );
    this.player.aimDirX = dir.x;
    this.player.aimDirY = dir.y;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.armored = false;

    if (this.weaponFireCooldownTimer > 0) {
      this.player.chargeTier = 0;
      this.audio.playBounce(0, false);
      this.addFloatingText(
        this.player.x,
        Math.max(ARENA.top + 14, this.player.y - 18),
        'CYCLING',
        COLORS.textDim,
        0.85,
      );
      return;
    }

    this.weaponFireCooldownTimer = CONTROLS.WEAPON_FIRE_COOLDOWN_SEC;

    const isCharged = this.player.chargeTier >= 1;
    const momentumBonus =
      isCharged &&
      this.player.perks.momentum_edge > 0 &&
      preBrakeSpeed >= COMBAT.MOMENTUM_EDGE_MIN_SPEED
        ? Math.max(1, Math.round(this.getPerkPower('momentum_edge')))
        : 0;
    const bankBonus =
      isCharged &&
      this.player.perks.ricochet_crit > 0 &&
      this.player.chargeTier >= PERK_TUNING.ricochetCritMinChargeTier
        ? Math.max(1, Math.round(this.getPerkPower('ricochet_crit')))
        : 0;
    const snapBonus =
      isCharged &&
      !this.apexSnapUsedThisFlight &&
      this.player.perks.perfect_brake > 0 &&
      this.timeSinceWallBounce <= COMBAT.PERFECT_BRAKE_WINDOW_SEC
        ? Math.max(1, Math.round(this.getPerkPower('perfect_brake')))
        : 0;
    if (snapBonus > 0) {
      this.apexSnapUsedThisFlight = true;
    }
    const bonusDamage = momentumBonus + bankBonus + snapBonus;

    if (momentumBonus > 0) {
      this.addFloatingText(
        this.player.x,
        Math.max(ARENA.top + 12, this.player.y - 20),
        'FAST SHOT!',
        COLORS.textGold,
        0.9,
      );
    } else if (snapBonus > 0) {
      this.addFloatingText(
        this.player.x,
        Math.max(ARENA.top + 12, this.player.y - 20),
        'APEX SNAP!',
        COLORS.textCyan,
        0.9,
      );
    }

    // Reworked perk (Kinetic Repulsor): blasts nearby foes away into walls without erasing bullets
    if (this.player.perks.brake_shockwave > 0 && this.player.chargeTier >= 1) {
      const shockPower = this.getPerkPower('brake_shockwave');
      const shockRadius =
        COMBAT.BRAKE_SHOCKWAVE_RADIUS *
        (1 + (shockPower - 1) * PERK_TUNING.brakeShockwaveRadiusGrowthPerPower);
      this.rings.push({
        x: this.player.x,
        y: this.player.y,
        radius: 6,
        maxRadius: shockRadius,
        color: COLORS.playerArmored,
        life: 0.22,
        maxLife: 0.22,
      });

      let pushed = 0;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const dx = e.x - this.player.x;
        const dy = e.y - this.player.y;
        const d = len(dx, dy);
        if (d > 0 && d <= shockRadius + e.radius) {
          const n = normalize(dx, dy);
          e.vx += n.x * COMBAT.BRAKE_SHOCKWAVE_PUSH_SPEED;
          e.vy += n.y * COMBAT.BRAKE_SHOCKWAVE_PUSH_SPEED;
          e.slammedTimer = Math.max(e.slammedTimer, COMBAT.RAM_SLAM_TIMER_SEC);
          pushed++;
          this.spawnSparks(e.x, e.y, n.x, n.y, COLORS.playerArmored, 4, 40, 100);
        }
      }
      if (pushed > 0) {
        this.addFloatingText(this.player.x, this.player.y - 16, `REPULSE x${pushed}`, COLORS.playerArmored, 0.85);
      }
    }

    const preFireTier = this.player.chargeTier;

    fireActiveWeapon({
      player: this.player,
      enemies: this.enemies,
      hazards: this.hazards,
      projectiles: this.projectiles,
      sawblades: this.sawblades,
      beams: this.beams,
      arcs: this.arcs,
      rings: this.rings,
      particles: this.particles,
      bonusDamage,
      onDamageEnemy: (enemy, dmg, kx, ky, sx, sy, shieldPierceRatio) => {
        this.damageEnemy(enemy, dmg, kx, ky, sx, sy, preFireTier >= 1, false, shieldPierceRatio);
        if (
          this.tutorialActive &&
          this.tutorialStageIndex === 1 &&
          preFireTier >= 1 &&
          enemy.hp <= 0
        ) {
          this.tutorialKilledByChargedShot = true;
        }
      },
      onHitHazard: (hazard, sx, sy) => this.hitHazard(hazard, sx, sy),
      onHitstop: (sec) => this.triggerHitstop(sec),
      onShake: (dx, dy, intensity) => this.addShake(dx, dy, intensity),
      playWeaponSfx: (weapon, tier) => this.audio.playWeapon(weapon, tier),
    });

    // Charge resets after firing
    this.player.chargeTier = 0;
  }

  // ---- Main Simulation Step ----

  update(rawDt: number): void {
    this.timeElapsed += rawDt;
    if (this.focusDeniedTimer > 0) {
      this.focusDeniedTimer = Math.max(0, this.focusDeniedTimer - rawDt);
    }

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - rawDt);
      const t = this.shakeTimer > 0 ? this.shakeIntensity * (this.shakeTimer / 0.18) : 0;
      this.shakeX = (Math.random() * 2 - 1) * t + this.shakeDirX * t * 0.6;
      this.shakeY = (Math.random() * 2 - 1) * t + this.shakeDirY * t * 0.6;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }

    if (this.phase === 'transition') {
      this.updateEffects(rawDt);
      this.transitionTimer += rawDt;
      if (this.transitionTimer >= TRANSITION.ROOM_SCROLL_SEC) {
        this.transitionTimer = 0;
        const options = generateDraftOptions(this.player, this.roomNumber, this.flowMultiplier);
        this.setPhase('draft');
        this.callbacks.onDraftReady?.(options, this.roomNumber);
      }
      return;
    }

    if (this.phase !== 'playing' || this.paused) return;

    if (this.tutorialActive && this.tutorialBriefVisible) {
      this.updateEffects(rawDt);
      this.emitTutorialStateIfChanged();
      return;
    }

    // Hold-to-Focus: pressing and holding >= 90ms also enters slow-mo immediately
    if (this.activePointerId !== null && !this.isSlingshotDragging && !this.slowMoActive) {
      this.pointerHoldMs += rawDt * 1000;
      if (this.pointerHoldMs >= CONTROLS.HOLD_SLOWMO_DELAY_MS) {
        if (this.tryEnterSlowMoFocus()) {
          this.enteredSlowMoByHoldThisPress = true;
        }
      }
    }

    // Focus Ring countdown happens in real-time; passive regen when not aiming after lockout
    if (this.slowMoActive) {
      if (
        this.tutorialActive &&
        this.tutorialStageIndex === 2 &&
        this.projectiles.some((pr) => !pr.fromPlayer)
      ) {
        this.tutorialSlowMoDuringBullets = true;
      }
      this.focusRemainingSec -= rawDt;
      if (this.focusRemainingSec <= 0) {
        this.focusRemainingSec = 0;
        this.slowMoActive = false;
        this.audio.playSlowMoExit();
      }
    } else if (this.activePointerId === null && !this.isSlingshotDragging) {
      if (this.focusRegenLockoutSec > 0) {
        const afterLockout = Math.max(0, rawDt - this.focusRegenLockoutSec);
        this.focusRegenLockoutSec = Math.max(0, this.focusRegenLockoutSec - rawDt);
        if (this.focusRegenLockoutSec <= 0 && afterLockout > 0) {
          this.refundFocusEnergy(afterLockout * CONTROLS.FOCUS_PASSIVE_REGEN_PER_SEC);
        }
      } else {
        this.refundFocusEnergy(rawDt * CONTROLS.FOCUS_PASSIVE_REGEN_PER_SEC);
      }
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      return;
    }

    let timeScale = 1.0;
    if (this.slowMoActive) {
      if (this.focusRemainingSec < CONTROLS.FOCUS_RAMPOUT_SEC) {
        const rampT = 1 - clamp(this.focusRemainingSec / CONTROLS.FOCUS_RAMPOUT_SEC, 0, 1);
        timeScale = CONTROLS.AIM_TIME_SCALE + (1.0 - CONTROLS.AIM_TIME_SCALE) * (rampT * rampT);
      } else {
        timeScale = CONTROLS.AIM_TIME_SCALE;
      }
    }
    const simDt = rawDt * timeScale;
    this.accumulator += simDt;

    let guard = 0;
    while (this.accumulator >= PHYSICS.FIXED_DT && guard < 16) {
      this.stepSimulation(PHYSICS.FIXED_DT);
      this.accumulator -= PHYSICS.FIXED_DT;
      guard++;
      if (this.phase !== 'playing') {
        this.accumulator = 0;
        break;
      }
    }

    if (this.tutorialActive) {
      this.emitTutorialStateIfChanged();
    }
  }

  stepSimulation(dt: number): void {
    this.tutorialResetDuringStep = false;
    this.roomTimer += dt;
    this.timeSinceWallBounce += dt;
    if (this.weaponFireCooldownTimer > 0) {
      this.weaponFireCooldownTimer = Math.max(0, this.weaponFireCooldownTimer - dt);
    }
    if (this.postSlowMoLaunchTimer > 0) {
      this.postSlowMoLaunchTimer = Math.max(0, this.postSlowMoLaunchTimer - dt);
    }
    this.checkOverheatWarning();

    if (this.multiKillTimer > 0) {
      this.multiKillTimer -= dt;
      if (this.multiKillTimer <= 0) {
        this.multiKillCount = 0;
      }
    }

    this.updatePlayer(dt);
    if (this.tutorialResetDuringStep) return;
    this.updateSawblades(dt);
    if (this.tutorialResetDuringStep) return;
    this.updateProjectiles(dt);
    if (this.tutorialResetDuringStep) return;
    this.updateEnemies(dt);
    if (this.tutorialResetDuringStep) return;
    this.updateHazards(dt);
    if (this.tutorialResetDuringStep) return;
    this.updateEffects(dt);
    this.checkTutorialDodgeWave();
    this.cleanupDeadAndCheckClear();
  }

  private checkTutorialDodgeWave(): void {
    if (
      !this.tutorialActive ||
      this.tutorialStageIndex !== 2 ||
      !this.tutorialDroneShielded ||
      !this.tutorialWaveActive
    ) {
      return;
    }

    if (
      !this.tutorialMovedDuringWave &&
      len(
        this.player.x - this.tutorialWaveStartPos.x,
        this.player.y - this.tutorialWaveStartPos.y,
      ) >= 24
    ) {
      this.tutorialMovedDuringWave = true;
    }

    const enemyBullets = this.projectiles.filter((pr) => !pr.fromPlayer);
    const hasEnemyBullets = enemyBullets.length > 0;

    if (hasEnemyBullets) {
      if (!this.tutorialSlowMoDuringBullets || !this.tutorialMovedDuringWave) {
        return;
      }
      const allPassed = enemyBullets.every((pr) => {
        const dx = this.player.x - pr.x;
        const dy = this.player.y - pr.y;
        const movingAway = dx * pr.vx + dy * pr.vy < -10;
        const clearDist = len(dx, dy) > this.player.radius + pr.radius + 14;
        return movingAway && clearDist;
      });
      if (!allPassed) return;
    }

    this.tutorialWaveActive = false;
    if (this.tutorialSlowMoDuringBullets && this.tutorialMovedDuringWave) {
      this.tutorialDroneShielded = false;
      const drone = this.enemies[0];
      if (drone) {
        this.rings.push({
          x: drone.x,
          y: drone.y,
          radius: drone.radius + 4,
          maxRadius: drone.radius + 28,
          color: COLORS.textCyan,
          life: 0.35,
          maxLife: 0.35,
        });
        this.addFloatingText(drone.x, drone.y - 16, 'BARRIER DOWN!', COLORS.textCyan, 1.05);
      }
      this.audio.playShieldBreak();
    } else {
      this.tutorialSlowMoDuringBullets = false;
      this.tutorialMovedDuringWave = false;
      this.addFloatingText(
        CANVAS_WIDTH / 2,
        225,
        'USE 0.2X SLOW-MO TO DODGE!',
        COLORS.textGold,
        0.95,
      );
      const drone = this.enemies[0];
      if (drone) {
        drone.fireTimer = Math.min(drone.fireTimer ?? 0.55, 0.55);
      }
    }
  }

  private checkOverheatWarning(): void {
    if (this.tutorialActive) return;
    const oh = this.getOverheatTimings();
    if (oh.disabled) return;
    const warnStart = oh.warningStartSec;
    const overheatStart = oh.overheatStartSec;

    if (this.roomTimer >= warnStart && this.roomTimer < overheatStart) {
      const sec = Math.ceil(overheatStart - this.roomTimer);
      if (sec !== this.overheatWarnSecond) {
        this.overheatWarnSecond = sec;
        this.audio.playOverheatWarn();
      }
    } else if (this.roomTimer >= overheatStart && this.overheatWarnSecond !== 0) {
      this.overheatWarnSecond = 0;
      this.audio.playOverheatWarn();
      this.addFloatingText(CANVAS_WIDTH / 2, 110, 'OVERHEAT!', COLORS.textRed, 1.15);
    }
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    if (p.iframes > 0) p.iframes = Math.max(0, p.iframes - dt);
    if (p.flashTimer > 0) p.flashTimer = Math.max(0, p.flashTimer - dt);

    const effectiveDrag = calcEffectiveDrag(this.getPerkPower('air_drag_tune'));
    const drag = Math.exp(-effectiveDrag * dt);
    p.vx *= drag;
    p.vy *= drag;

    let speed = len(p.vx, p.vy);
    if (speed < PHYSICS.STOP_SPEED_THRESHOLD) {
      p.vx = 0;
      p.vy = 0;
      speed = 0;
    } else {
      p.aimDirX = p.vx / speed;
      p.aimDirY = p.vy / speed;
    }

    p.armored = speed >= PHYSICS.ARMORED_SPEED_THRESHOLD;
    if (!p.armored && p.chargeTier > 0) {
      p.chargeTier = 0;
    }

    // Trail emission
    if (speed > PHYSICS.STOP_SPEED_THRESHOLD * 1.5) {
      const maxLife = 0.16 + p.chargeTier * 0.04;
      p.trail.push({
        x: p.x,
        y: p.y,
        life: maxLife,
        maxLife,
        tier: p.chargeTier,
        armored: p.armored,
      });
      if (p.trail.length > 22) {
        p.trail.shift();
      }
    }
    for (let i = p.trail.length - 1; i >= 0; i--) {
      p.trail[i].life -= dt;
      if (p.trail[i].life <= 0) {
        p.trail.splice(i, 1);
      }
    }

    const preVx = p.vx;
    const preVy = p.vy;
    const wallRes = stepCircleArena(p, dt, this.getWallRestitution());
    if (wallRes.hitWall) {
      const impactNormalSpeed = Math.abs(
        preVx * wallRes.normalX + preVy * wallRes.normalY,
      );
      const validBankImpact = impactNormalSpeed >= PHYSICS.MIN_BANK_NORMAL_SPEED;
      const postSpeed = len(p.vx, p.vy);
      if (postSpeed >= PHYSICS.STOP_SPEED_THRESHOLD) {
        p.aimDirX = p.vx / postSpeed;
        p.aimDirY = p.vy / postSpeed;
      }
      const oh = this.getOverheatTimings();
      const overheated =
        !this.tutorialActive &&
        !oh.disabled &&
        this.roomTimer >= oh.overheatStartSec;
      if (!overheated && validBankImpact) {
        this.refundFocusEnergy(CONTROLS.FOCUS_REFUND_BOUNCE_SEC);
      }
      if (overheated) {
        this.audio.playBounce(p.chargeTier, true);
        this.spawnSparks(p.x, p.y, wallRes.normalX, wallRes.normalY, COLORS.wallOverheat, 8, 60, 140);
        this.damagePlayer(OVERHEAT.WALL_DAMAGE, wallRes.normalX, wallRes.normalY);
      } else if (p.armored && validBankImpact) {
        if (!this.apexSnapUsedThisFlight) {
          this.timeSinceWallBounce = 0;
        }
        const prevTier = p.chargeTier;
        const chargeStep =
          p.perks.quick_charge > 0 && p.chargeTier === PERK_TUNING.quickChargeWallJumpFromTier
            ? PERK_TUNING.quickChargeWallStep
            : 1;
        p.chargeTier = Math.min(COMBAT.MAX_CHARGE_TIER, p.chargeTier + chargeStep);
        this.audio.playBounce(p.chargeTier, false);
        const tierColors = [COLORS.charge0, COLORS.charge1, COLORS.charge2, COLORS.charge3];
        const col = tierColors[p.chargeTier] ?? COLORS.charge3;
        this.spawnSparks(p.x, p.y, wallRes.normalX, wallRes.normalY, col, 6 + p.chargeTier * 2, 50, 130);
        if (p.chargeTier > prevTier) {
          const label = p.chargeTier === 3 ? '3x MAX!' : `${p.chargeTier}x`;
          this.addFloatingText(p.x, p.y - 12, label, col, 0.9);
        }
      } else {
        this.audio.playBounce(0, false);
      }
    }
  }

  private updateSawblades(dt: number): void {
    for (let i = this.sawblades.length - 1; i >= 0; i--) {
      const s = this.sawblades[i];
      s.spin += dt * 22;
      if (s.life !== undefined) {
        s.life -= dt;
        if (s.life <= 0) {
          this.sawblades.splice(i, 1);
          continue;
        }
      }

      for (const [id, cd] of s.hitCooldowns.entries()) {
        if (cd - dt <= 0) {
          s.hitCooldowns.delete(id);
        } else {
          s.hitCooldowns.set(id, cd - dt);
        }
      }

      const wallHit = stepCircleArena(s, dt, 1.0);
      if (wallHit.hitWall) {
        s.bouncesLeft -= wallHit.wallHitCount;
        s.bouncesDone = (s.bouncesDone ?? 0) + wallHit.wallHitCount;
        this.audio.playBounce(1, false);
        this.spawnSparks(s.x, s.y, wallHit.normalX, wallHit.normalY, COLORS.charge1, 4, 40, 100);
        if (s.bouncesLeft < 0) {
          this.sawblades.splice(i, 1);
          continue;
        }
      }

      for (const e of this.enemies) {
        if (e.hp <= 0 || s.hitCooldowns.has(e.id)) continue;
        if (len(e.x - s.x, e.y - s.y) <= e.radius + s.radius) {
          s.hitCooldowns.set(e.id, WEAPON_BALANCE.sawblade.hitCooldownSec);
          if (e.kind === 'boss' && isBossFrontShieldHit(e, s.x - s.vx * 0.03, s.y - s.vy * 0.03)) {
            this.deflectOffBossShield(s.x, s.y);
            const n = normalizeOr(s.x - e.x, s.y - e.y, -s.vx, -s.vy);
            const speed = len(s.vx, s.vy);
            s.x = e.x + n.x * (e.radius + s.radius + 1);
            s.y = e.y + n.y * (e.radius + s.radius + 1);
            s.vx = n.x * speed;
            s.vy = n.y * speed;
            s.bouncesLeft--;
            s.bouncesDone = (s.bouncesDone ?? 0) + 1;
          } else {
            const dir = normalize(s.vx, s.vy);
            const isBankOrCharged = (s.bouncesDone ?? 0) > 0 || Boolean(s.fromCharge);
            const kb = WEAPON_BALANCE.sawblade.knockback;
            const bonus = s.bonusDamage ?? 0;
            if (bonus > 0) {
              s.bonusDamage = 0;
            }
            this.damageEnemy(e, s.damage + bonus, dir.x * kb, dir.y * kb, s.x, s.y, isBankOrCharged);
          }
        }
      }

      for (const h of this.hazards) {
        if (h.triggered || h.kind !== 'barrel') continue;
        if (len(h.x - s.x, h.y - s.y) <= h.radius + s.radius) {
          this.hitHazard(h, s.x, s.y);
          if (this.tutorialResetDuringStep) return;
        }
      }

      if (s.bouncesLeft < 0) {
        this.sawblades.splice(i, 1);
      }
    }
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      if (!pr) continue;
      pr.life -= dt;
      if (pr.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (pr.fromPlayer) {
        const wallHit = stepCircleArena(pr, dt, 1.0);
        if (wallHit.hitWall) {
          const left = pr.bouncesLeft ?? 0;
          if (left <= 0) {
            this.spawnSparks(pr.x, pr.y, wallHit.normalX, wallHit.normalY, pr.color, 3, 25, 75);
            this.projectiles.splice(i, 1);
            continue;
          }
          pr.bouncesLeft = left - wallHit.wallHitCount;
          pr.bouncesDone = (pr.bouncesDone ?? 0) + wallHit.wallHitCount;
          this.spawnSparks(pr.x, pr.y, wallHit.normalX, wallHit.normalY, pr.color, 4, 30, 85);
          if (pr.bouncesLeft < 0) {
            this.projectiles.splice(i, 1);
            continue;
          }
        }

        let consumed = false;
        for (const e of this.enemies) {
          if (e.hp <= 0) continue;
          if (pr.hitEnemyIds?.includes(e.id)) continue;
          if (len(e.x - pr.x, e.y - pr.y) <= e.radius + pr.radius) {
            const dir = normalize(pr.vx, pr.vy);
            const kb = pr.knockback ?? 160;
            const elapsed = (pr.maxLife ?? pr.life) - pr.life;
            const pbBonus =
              pr.pointBlankBonus && pr.pointBlankWindowSec && elapsed <= pr.pointBlankWindowSec
                ? pr.pointBlankBonus
                : 0;
            if (pr.slamTimerSec) {
              e.slammedTimer = Math.max(e.slammedTimer, pr.slamTimerSec);
            }
            this.damageEnemy(
              e,
              pr.damage + pbBonus,
              dir.x * kb,
              dir.y * kb,
              pr.x - dir.x * 8,
              pr.y - dir.y * 8,
              Boolean(pr.fromCharge) || (pr.bouncesDone ?? 0) > 0,
            );
            if ((pr.piercesLeft ?? 0) > 0) {
              pr.piercesLeft = (pr.piercesLeft ?? 1) - 1;
              if (!pr.hitEnemyIds) pr.hitEnemyIds = [];
              pr.hitEnemyIds.push(e.id);
            } else {
              consumed = true;
              break;
            }
          }
        }
        if (!consumed) {
          for (const h of this.hazards) {
            if (h.triggered || h.kind !== 'barrel') continue;
            if (len(h.x - pr.x, h.y - pr.y) <= h.radius + pr.radius) {
              this.hitHazard(h, pr.x, pr.y);
              if (this.tutorialResetDuringStep) return;
              consumed = true;
              break;
            }
          }
        }
        if (consumed) {
          this.projectiles.splice(i, 1);
        }
      } else {
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;

        if (
          pr.x - pr.radius <= ARENA.left ||
          pr.x + pr.radius >= ARENA.right ||
          pr.y - pr.radius <= ARENA.top ||
          pr.y + pr.radius >= ARENA.bottom
        ) {
          this.spawnSparks(pr.x, pr.y, -pr.vx, -pr.vy, pr.color, 3, 25, 75);
          this.projectiles.splice(i, 1);
          continue;
        }

        // Red enemy projectile: damages player even while armored!
        if (len(this.player.x - pr.x, this.player.y - pr.y) <= this.player.radius + pr.radius) {
          const dir = normalize(pr.vx, pr.vy);
          this.damagePlayer(pr.damage, dir.x, dir.y);
          if (this.tutorialResetDuringStep) return;
          this.projectiles.splice(i, 1);
        }
      }
    }
  }

  private updateEnemies(dt: number): void {
    const p = this.player;
    const cdMul = this.getEnemyCooldownMul();

    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.slammedTimer > 0) e.slammedTimer = Math.max(0, e.slammedTimer - dt);

      const toPlayer = normalize(p.x - e.x, p.y - e.y);

      switch (e.kind) {
        case 'slime': {
          const cfg = ENEMY_BALANCE.slime;
          e.stateTimer += dt;
          let moveSpeed: number = cfg.moveSpeed;
          if (e.canShoot) {
            e.fireTimer = (e.fireTimer ?? 2.0) - dt;
            if (e.fireTimer <= cfg.preFireWindupSec) {
              moveSpeed = cfg.preFireMoveSpeed;
            }
            if (e.fireTimer <= 0) {
              const aimAngle = Math.atan2(p.y - e.y, p.x - e.x);
              this.spawnEnemyBullet(e.x, e.y, aimAngle, cfg.bulletSpeed, e.radius + 2, cfg.bulletRadius);
              this.spawnSparks(
                e.x + Math.cos(aimAngle) * e.radius,
                e.y + Math.sin(aimAngle) * e.radius,
                Math.cos(aimAngle),
                Math.sin(aimAngle),
                COLORS.bulletRed,
                4,
                30,
                75,
              );
              e.fireTimer = (cfg.cooldownBaseSec + Math.random() * cfg.cooldownJitterSec) * cdMul;
            }
          }
          const desiredVx = e.stationary ? 0 : toPlayer.x * moveSpeed;
          const desiredVy = e.stationary ? 0 : toPlayer.y * moveSpeed;
          e.vx += (desiredVx - e.vx) * Math.min(1, dt * PHYSICS.ENEMY_KNOCKBACK_DRAG);
          e.vy += (desiredVy - e.vy) * Math.min(1, dt * PHYSICS.ENEMY_KNOCKBACK_DRAG);
          break;
        }
        case 'spike_slime': {
          const cfg = ENEMY_BALANCE.spike_slime;
          e.stateTimer -= dt;
          if (e.spikeState === 'calm' && e.stateTimer <= 0) {
            e.spikeState = 'telegraph';
            e.stateTimer = cfg.telegraphDurationSec * Math.max(cfg.telegraphMinCooldownMul, cdMul);
          } else if (e.spikeState === 'telegraph' && e.stateTimer <= 0) {
            e.spikeState = 'spiked';
            e.stateTimer = cfg.spikedDurationSec;
            const parity = (e.spikePhaseParity ?? 0) % 2;
            const baseOffset = parity === 0 ? 0 : Math.PI / 4;
            for (let k = 0; k < cfg.burstCount; k++) {
              this.spawnEnemyBullet(
                e.x,
                e.y,
                baseOffset + (k * Math.PI * 2) / cfg.burstCount,
                cfg.bulletSpeed,
                e.radius + 2,
                cfg.bulletRadius,
              );
            }
            e.spikePhaseParity = (parity + 1) % 2;
          } else if (e.spikeState === 'spiked' && e.stateTimer <= 0) {
            e.spikeState = 'calm';
            e.stateTimer = cfg.calmDurationSec * cdMul;
          }
          const chaseSpeed = e.spikeState === 'spiked' ? cfg.spikedMoveSpeed : cfg.calmMoveSpeed;
          e.vx += (toPlayer.x * chaseSpeed - e.vx) * Math.min(1, dt * PHYSICS.ENEMY_KNOCKBACK_DRAG);
          e.vy += (toPlayer.y * chaseSpeed - e.vy) * Math.min(1, dt * PHYSICS.ENEMY_KNOCKBACK_DRAG);
          break;
        }
        case 'sniper': {
          const cfg = ENEMY_BALANCE.sniper;
          e.vx *= Math.exp(-PHYSICS.ENEMY_KNOCKBACK_DRAG * dt);
          e.vy *= Math.exp(-PHYSICS.ENEMY_KNOCKBACK_DRAG * dt);
          e.stateTimer -= dt;
          const targetAngle = Math.atan2(p.y - e.y, p.x - e.x);

          if ((e.burstRemaining ?? 0) > 0) {
            e.burstCooldown = (e.burstCooldown ?? 0) - dt;
            if (e.burstCooldown <= 0) {
              const bx = Math.cos(e.angle);
              const by = Math.sin(e.angle);
              this.spawnEnemyBullet(
                e.x,
                e.y,
                e.angle,
                cfg.burstBulletSpeed,
                e.radius + cfg.bulletOffset,
                cfg.bulletRadius,
              );
              this.spawnSparks(e.x + bx * 10, e.y + by * 10, bx, by, COLORS.bulletRed, 4, 40, 90);
              e.burstRemaining = (e.burstRemaining ?? 1) - 1;
              e.burstCooldown = cfg.burstCooldownSec;
            }
          }

          if (e.sniperState === 'cooldown') {
            e.angle = this.rotateToward(e.angle, targetAngle, dt * cfg.turnRateCooldown);
            if (e.stateTimer <= 0) {
              e.sniperState = 'tracking';
              e.stateTimer = cfg.trackingDurationSec * Math.max(cfg.trackingMinCooldownMul, cdMul);
            }
          } else if (e.sniperState === 'tracking') {
            e.angle = this.rotateToward(e.angle, targetAngle, dt * cfg.turnRateTracking);
            if (e.stateTimer <= 0) {
              e.sniperState = 'locked';
              e.stateTimer = cfg.lockedDurationSec;
            }
          } else if (e.sniperState === 'locked') {
            if (e.stateTimer <= 0) {
              const bx = Math.cos(e.angle);
              const by = Math.sin(e.angle);
              if (e.isFanShot) {
                const fanRad = (cfg.fanSpreadDeg * Math.PI) / 180;
                for (const off of [-fanRad, 0, fanRad]) {
                  this.spawnEnemyBullet(
                    e.x,
                    e.y,
                    e.angle + off,
                    cfg.fanBulletSpeed,
                    e.radius + cfg.bulletOffset,
                    cfg.bulletRadius,
                  );
                }
              } else {
                this.spawnEnemyBullet(
                  e.x,
                  e.y,
                  e.angle,
                  cfg.burstBulletSpeed,
                  e.radius + cfg.bulletOffset,
                  cfg.bulletRadius,
                );
                e.burstRemaining = 1;
                e.burstCooldown = cfg.burstCooldownSec;
              }
              this.spawnSparks(e.x + bx * 10, e.y + by * 10, bx, by, COLORS.bulletRed, 5, 40, 100);
              e.sniperState = 'cooldown';
              e.stateTimer = cfg.cooldownDurationSec * cdMul;
            }
          }
          break;
        }
        case 'bomb_bot': {
          const cfg = ENEMY_BALANCE.bomb_bot;
          const distToPlayer = len(p.x - e.x, p.y - e.y);
          e.stateTimer = clamp((distToPlayer - 30) / 80, 0.2, 2.5);
          e.vx += (toPlayer.x * cfg.moveSpeed - e.vx) * Math.min(1, dt * PHYSICS.ENEMY_KNOCKBACK_DRAG);
          e.vy += (toPlayer.y * cfg.moveSpeed - e.vy) * Math.min(1, dt * PHYSICS.ENEMY_KNOCKBACK_DRAG);
          break;
        }
        case 'drone': {
          const cfg = ENEMY_BALANCE.drone;
          e.stateTimer += dt;
          e.angle += dt * cfg.spinRate;
          if (e.stationary) {
            e.vx *= Math.exp(-PHYSICS.ENEMY_KNOCKBACK_DRAG * dt);
            e.vy *= Math.exp(-PHYSICS.ENEMY_KNOCKBACK_DRAG * dt);
          } else {
            const anchorX = 135 + Math.sin(e.stateTimer * 0.95 + e.id) * cfg.anchorAmplitudeX;
            const anchorY = 140 + Math.cos(e.stateTimer * 0.7 + e.id) * cfg.anchorAmplitudeY;
            const toAnchor = normalizeOr(anchorX - e.x, anchorY - e.y, 0, 0);
            const anchorDist = len(anchorX - e.x, anchorY - e.y);
            const moveSpeed = anchorDist > 5 ? cfg.moveSpeed : 0;
            e.vx += (toAnchor.x * moveSpeed - e.vx) * Math.min(1, dt * 3.5);
            e.vy += (toAnchor.y * moveSpeed - e.vy) * Math.min(1, dt * 3.5);
          }

          const waitTutorialWave =
            this.tutorialActive &&
            this.tutorialStageIndex === 2 &&
            this.tutorialDroneShielded &&
            (this.tutorialWaveActive || this.projectiles.some((pr) => !pr.fromPlayer));

          if (!waitTutorialWave) {
            const nextFire = (e.fireTimer ?? 1.5) - dt;
            e.fireTimer = nextFire;
            if (nextFire <= 0) {
              if (this.tutorialActive && this.tutorialStageIndex === 2) {
                if (this.tutorialDroneShielded) {
                  const baseAim = Math.atan2(p.y - e.y, p.x - e.x);
                  const stepRad = (15 * Math.PI) / 180;
                  const gapSlot = this.tutorialWaveIndex % 2 === 0 ? 1 : -1;
                  for (let slot = -3; slot <= 3; slot++) {
                    if (slot === gapSlot) continue;
                    this.spawnEnemyBullet(e.x, e.y, baseAim + slot * stepRad, 116, e.radius + 2, 3.4);
                  }
                  this.tutorialWaveIndex++;
                  this.tutorialWaveActive = true;
                  this.tutorialWaveStartPos = { x: p.x, y: p.y };
                  this.tutorialSlowMoDuringBullets = this.slowMoActive;
                  this.tutorialMovedDuringWave = false;
                  e.fireTimer = 0.65;
                } else {
                  for (let k = 0; k < 5; k++) {
                    this.spawnEnemyBullet(e.x, e.y, e.angle + (k * Math.PI * 2) / 5, 108, e.radius + 2, 3.2);
                  }
                  e.fireTimer = 2.4;
                }
              } else {
                for (let k = 0; k < cfg.burstCount; k++) {
                  this.spawnEnemyBullet(
                    e.x,
                    e.y,
                    e.angle + (k * Math.PI * 2) / cfg.burstCount,
                    cfg.bulletSpeed,
                    e.radius + 2,
                    cfg.bulletRadius,
                  );
                }
                e.fireTimer = (cfg.cooldownBaseSec + Math.random() * cfg.cooldownJitterSec) * cdMul;
              }
              this.rings.push({
                x: e.x,
                y: e.y,
                radius: e.radius,
                maxRadius: e.radius + 14,
                color: COLORS.drone,
                life: 0.2,
                maxLife: 0.2,
              });
            }
          }
          break;
        }
        case 'boss': {
          const bossCfg = BOSS_BALANCE;
          const bossTier = e.bossTier ?? Math.max(1, Math.floor(this.roomNumber / bossCfg.roomInterval));
          const isPhase2 = e.hp <= e.maxHp * bossCfg.phase2HpRatio;
          const targetAngle = Math.atan2(p.y - e.y, p.x - e.x);
          const baseTurn =
            bossTier === 1
              ? isPhase2
                ? bossCfg.turnRateTier1Phase2
                : bossCfg.turnRateTier1Phase1
              : (isPhase2 ? bossCfg.turnRateHighPhase2 : bossCfg.turnRateHighPhase1) +
                Math.min(bossCfg.turnRateMaxTierBonus, (bossTier - 2) * bossCfg.turnRatePerTierBonus);
          e.angle = this.rotateToward(e.angle, targetAngle, dt * baseTurn);

          // Drift gently in upper/mid arena (faster horizontal sweep on Tier 2+)
          const driftSpeed =
            bossTier >= 2
              ? bossCfg.driftSpeedHighBase +
                Math.min(bossCfg.driftSpeedMaxBonus, (bossTier - 2) * bossCfg.driftSpeedPerTierBonus)
              : bossCfg.driftSpeedTier1;
          const anchorX =
            135 +
            Math.sin(this.roomTimer * driftSpeed) *
              (bossTier >= 2 ? bossCfg.driftAmpXHigh : bossCfg.driftAmpXTier1);
          const anchorY = 145 + Math.cos(this.roomTimer * 0.5) * bossCfg.driftAmpY;
          const toAnchor = normalizeOr(anchorX - e.x, anchorY - e.y, 0, 0);
          const anchorDist = len(anchorX - e.x, anchorY - e.y);
          const moveSpeed =
            anchorDist > 6
              ? bossCfg.moveSpeedBase + Math.min(bossCfg.moveSpeedMaxBonus, (bossTier - 1) * bossCfg.moveSpeedPerTier)
              : 0;
          e.vx += (toAnchor.x * moveSpeed - e.vx) * Math.min(1, dt * 3.5);
          e.vy += (toAnchor.y * moveSpeed - e.vy) * Math.min(1, dt * 3.5);

          if ((e.burstRemaining ?? 0) > 0) {
            e.burstCooldown = (e.burstCooldown ?? 0) - dt;
            if (e.burstCooldown <= 0) {
              const pat = e.bossPattern ?? 0;
              if (pat === 0) {
                this.fireBossRadialBurst(e, 0.26);
              } else if (pat === 2) {
                const aim = e.telegraphAngle ?? Math.atan2(p.y - e.y, p.x - e.x);
                this.spawnEnemyBullet(e.x, e.y, aim, bossCfg.burstAimBulletSpeed, e.radius + 2, 3.5);
              } else if (pat === 3) {
                this.fireBossRadialBurst(e, 0.18 * ((e.burstRemaining ?? 1) + 1));
              }
              e.burstRemaining = (e.burstRemaining ?? 1) - 1;
              e.burstCooldown =
                pat === 2
                  ? bossCfg.burstCooldownPat2Sec
                  : pat === 3
                    ? bossCfg.burstCooldownPat3Sec
                    : bossCfg.burstCooldownPat0Sec;
            }
          }

          e.stateTimer -= dt;
          if (e.bossPhase === 0 && e.stateTimer <= 0) {
            const patternCount = bossTier >= 2 ? (isPhase2 ? 4 : 3) : isPhase2 ? 3 : 2;
            const nextPat = ((e.bossPattern ?? 0) + 1) % patternCount;
            e.bossPattern = nextPat;
            e.telegraphAngle = Math.atan2(p.y - e.y, p.x - e.x);
            e.bossPhase = 1; // Telegraph active pattern
            e.stateTimer = calcBossTelegraphDuration(bossTier, isPhase2);
          } else if (e.bossPhase === 1 && e.stateTimer <= 0) {
            const pat = e.bossPattern ?? 0;
            if (pat === 0) {
              this.fireBossRadialBurst(e, 0);
              e.burstRemaining = bossTier >= 4 ? 2 : 1;
              e.burstCooldown = bossCfg.burstCooldownPat0InitialSec;
            } else if (pat === 1) {
              const baseAim = e.telegraphAngle ?? Math.atan2(p.y - e.y, p.x - e.x);
              const fanHalfCount =
                bossTier >= 4 ? bossCfg.fanHalfCountTier4Plus : bossCfg.fanHalfCountBase;
              const fanSpan = (bossCfg.fanSpanDeg * Math.PI) / 180;
              const total = fanHalfCount * 2 + 1;
              for (let k = 0; k < total; k++) {
                const off = ((k / (total - 1)) * 2 - 1) * fanSpan;
                this.spawnEnemyBullet(e.x, e.y, baseAim + off, bossCfg.fanBulletSpeed, e.radius + 2, 3.5);
              }
              this.audio.playWeapon('shotgun', 0);
            } else if (pat === 2) {
              this.fireBossRadialBurst(e, 0);
              e.burstRemaining = bossTier >= 2 ? 3 : 2;
              e.burstCooldown = bossCfg.burstCooldownPat2Sec;
            } else {
              // Tier 2+ Spiral barrage + aimed center shot
              const baseAim = e.telegraphAngle ?? Math.atan2(p.y - e.y, p.x - e.x);
              this.spawnEnemyBullet(e.x, e.y, baseAim, bossCfg.spiralAimBulletSpeed, e.radius + 2, 3.5);
              this.fireBossRadialBurst(e, 0.15);
              e.burstRemaining = bossTier >= 4 ? 3 : 2;
              e.burstCooldown = bossCfg.burstCooldownPat3Sec;
            }
            e.bossPhase = 0;
            e.stateTimer = calcBossIdleDuration(bossTier, isPhase2, this.settings.difficulty);
          }
          break;
        }
      }

      const preWallSpeed = len(e.vx, e.vy);
      const wallHit = stepCircleArena(e, dt, PHYSICS.ENEMY_WALL_RESTITUTION);
      if (wallHit.hitWall && e.slammedTimer > 0 && preWallSpeed >= PHYSICS.WALL_SLAM_SPEED_THRESHOLD) {
        e.slammedTimer = 0;
        this.audio.playWallSlam();
        this.triggerHitstop(COMBAT.HITSTOP_LIGHT_SEC);
        this.addShake(-wallHit.normalX, -wallHit.normalY, 4);
        this.addFloatingText(e.x, e.y - 12, 'WALL SLAM!', COLORS.textGold, 0.95);
        this.spawnSparks(e.x, e.y, wallHit.normalX, wallHit.normalY, COLORS.textGold, 10, 50, 140);
        const kineticBonus = calcKineticBonus(p.perks.kinetic_mastery ?? 0);
        const slamDmg = COMBAT.WALL_SLAM_BONUS_DAMAGE + Math.round(this.getPerkPower('heavy_ram')) + kineticBonus;
        this.damageEnemy(e, slamDmg, 0, 0, e.x, e.y, true, true);
        if (this.tutorialActive && this.tutorialStageIndex === 0 && e.hp <= 0) {
          this.tutorialRamKillCount++;
        }

        if (p.perks.explosive_slam > 0) {
          this.triggerExplosiveSlam(e.x, e.y, this.getPerkPower('explosive_slam'));
        }
      }

      // Player vs Enemy collision
      if (e.hp <= 0) continue;
      const dist = len(p.x - e.x, p.y - e.y);
      if (dist < p.radius + e.radius) {
        if (p.armored) {
          if (e.kind === 'spike_slime' && e.spikeState === 'spiked') {
            const away = normalizeOr(p.x - e.x, p.y - e.y, 0, 1);
            resolveCircleCollision(p, e, 0.9);
            this.clampToArena(p);
            this.clampToArena(e);
            this.damagePlayer(1, away.x, away.y);
            if (this.tutorialResetDuringStep) return;
          } else if (e.kind === 'bomb_bot') {
            resolveCircleCollision(p, e, 0.9);
            this.clampToArena(p);
            this.clampToArena(e);
            this.detonateBombBot(e);
            if (this.tutorialResetDuringStep) return;
          } else if (e.kind === 'boss' && isBossFrontShieldHit(e, p.x, p.y)) {
            resolveCircleCollision(p, e, PHYSICS.PLAYER_ENEMY_COLLISION_RESTITUTION);
            this.clampToArena(p);
            this.clampToArena(e);
            this.deflectOffBossShield(p.x, p.y);
          } else if (this.tutorialActive && this.tutorialStageIndex === 1) {
            resolveCircleCollision(p, e, PHYSICS.PLAYER_ENEMY_COLLISION_RESTITUTION);
            this.clampToArena(p);
            this.clampToArena(e);
            this.audio.playShieldDeflect();
            this.spawnSparks(e.x, e.y, p.x - e.x, p.y - e.y, COLORS.textGold, 6, 40, 100);
            this.addFloatingText(e.x, e.y - 16, 'BOUNCE + TAP FIRE!', COLORS.textGold, 0.9);
          } else if (
            this.tutorialActive &&
            this.tutorialStageIndex === 2 &&
            this.tutorialDroneShielded
          ) {
            resolveCircleCollision(p, e, PHYSICS.PLAYER_ENEMY_COLLISION_RESTITUTION);
            this.clampToArena(p);
            this.clampToArena(e);
            this.audio.playShieldDeflect();
            this.spawnSparks(e.x, e.y, p.x - e.x, p.y - e.y, COLORS.textCyan, 6, 40, 100);
            this.addFloatingText(e.x, e.y - 16, 'DODGE WAVE FIRST!', COLORS.textCyan, 0.9);
          } else {
            const ramDir = normalizeOr(e.x - p.x, e.y - p.y, p.aimDirX, p.aimDirY);
            resolveCircleCollision(p, e, PHYSICS.PLAYER_ENEMY_COLLISION_RESTITUTION);
            this.clampToArena(p);
            this.clampToArena(e);
            const kineticBonus = calcKineticBonus(p.perks.kinetic_mastery ?? 0);
            const ramDmg =
              COMBAT.RAM_BASE_DAMAGE +
              (p.chargeTier >= COMBAT.RAM_CHARGED_TIER_MIN ? COMBAT.RAM_CHARGED_BONUS_DAMAGE : 0) +
              kineticBonus;
            const knockSpeed =
              COMBAT.RAM_BASE_KNOCKBACK +
              p.chargeTier * COMBAT.RAM_KNOCKBACK_PER_TIER +
              this.getPerkPower('heavy_ram') * PERK_TUNING.heavyRamKnockbackPerPower;
            e.slammedTimer = COMBAT.RAM_SLAM_TIMER_SEC;
            this.audio.playRam(p.chargeTier >= COMBAT.RAM_CHARGED_TIER_MIN);
            this.triggerHitstop(COMBAT.HITSTOP_LIGHT_SEC);
            this.addShake(ramDir.x, ramDir.y, 3.5);
            this.damageEnemy(
              e,
              ramDmg,
              ramDir.x * knockSpeed,
              ramDir.y * knockSpeed,
              p.x,
              p.y,
              p.chargeTier >= 1,
            );
            if (e.hp > 0) {
              this.refundFocusEnergy(CONTROLS.FOCUS_REFUND_RAM_OR_KILL_SEC);
            }
            if (this.tutorialActive && this.tutorialStageIndex === 0 && e.hp <= 0) {
              this.tutorialRamKillCount++;
            }
          }
        } else {
          // Vulnerable: touching enemies hurts player
          const away = normalizeOr(p.x - e.x, p.y - e.y, 0, 1);
          resolveCircleCollision(p, e, PHYSICS.PLAYER_VULN_COLLISION_RESTITUTION);
          this.clampToArena(p);
          this.clampToArena(e);
          if (e.kind === 'bomb_bot') {
            this.detonateBombBot(e);
          } else {
            this.damagePlayer(1, away.x, away.y);
          }
          if (this.tutorialResetDuringStep) return;
        }
      }
    }

    // Separate overlapping enemies softly
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (a.hp <= 0) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        if (b.hp <= 0) continue;
        const res = resolveCircleCollision(a, b, PHYSICS.ENEMY_SEPARATION_RESTITUTION);
        if (res.collided) {
          this.clampToArena(a);
          this.clampToArena(b);
        }
      }
    }
  }

  private clampToArena(entity: { x: number; y: number; radius: number }): void {
    entity.x = clamp(entity.x, ARENA.left + entity.radius, ARENA.right - entity.radius);
    entity.y = clamp(entity.y, ARENA.top + entity.radius, ARENA.bottom - entity.radius);
  }

  private spawnEnemyBullet(
    x: number,
    y: number,
    angle: number,
    speed: number,
    spawnOffset: number,
    radius: number = ENEMY_BALANCE.bulletDefaultRadius,
  ): void {
    const finalSpeed = speed * this.getEnemyBulletSpeedMul();
    const bx = Math.cos(angle);
    const by = Math.sin(angle);
    this.projectiles.push({
      id: allocEntityId(),
      fromPlayer: false,
      x: x + bx * spawnOffset,
      y: y + by * spawnOffset,
      vx: bx * finalSpeed,
      vy: by * finalSpeed,
      radius,
      damage: 1,
      life: ENEMY_BALANCE.bulletLifeSec,
      color: COLORS.bulletRed,
    });
  }

  private fireBossRadialBurst(boss: Enemy, extraAngleOffset = 0): void {
    const burstIndex = (boss.bossBurstCount ?? 0) + 1;
    boss.bossBurstCount = burstIndex;
    const bossTier = boss.bossTier ?? Math.max(1, Math.floor(this.roomNumber / BOSS_BALANCE.roomInterval));
    const count = calcBossRadialCount(bossTier);
    const baseSpeed = calcBossRadialSpeed(bossTier);
    const offset = extraAngleOffset + (burstIndex % 2) * (Math.PI / count);

    for (let i = 0; i < count; i++) {
      const a = offset + (i * Math.PI * 2) / count;
      this.spawnEnemyBullet(boss.x, boss.y, a, baseSpeed, boss.radius + 2, 3.5);
    }
    this.rings.push({
      x: boss.x,
      y: boss.y,
      radius: boss.radius,
      maxRadius: boss.radius + 20,
      color: COLORS.bossCore,
      life: 0.25,
      maxLife: 0.25,
    });
    this.audio.playWeapon('shotgun', 0);
  }

  private updateHazards(dt: number): void {
    const p = this.player;
    for (const h of this.hazards) {
      if (h.pulseTimer > 0) h.pulseTimer = Math.max(0, h.pulseTimer - dt);
      if (h.triggered) continue;

      const d = len(p.x - h.x, p.y - h.y);
      if (d < p.radius + h.radius) {
        if (h.kind === 'bumper') {
          const away = normalizeOr(p.x - h.x, p.y - h.y, p.aimDirX, p.aimDirY);
          p.x = h.x + away.x * (p.radius + h.radius + 1);
          p.y = h.y + away.y * (p.radius + h.radius + 1);
          const bumpSpeed = calcBumperBounceSpeed(p.perks.bounce_speed);
          p.vx = away.x * bumpSpeed;
          p.vy = away.y * bumpSpeed;
          p.aimDirX = away.x;
          p.aimDirY = away.y;
          p.armored = true;
          const prev = p.chargeTier;
          const bumpCharge = 1 + (p.perks.quick_charge > 0 ? PERK_TUNING.quickChargeBumperBonus : 0);
          p.chargeTier = Math.min(COMBAT.MAX_CHARGE_TIER, p.chargeTier + bumpCharge);
          h.pulseTimer = 0.28;
          this.audio.playBumper();
          this.addShake(away.x, away.y, 2.5);
          this.spawnSparks(h.x, h.y, away.x, away.y, COLORS.bumper, 8, 60, 150);
          this.addFloatingText(
            h.x,
            h.y - 14,
            p.chargeTier > prev ? `BUMP +${p.chargeTier}x` : 'BUMP!',
            COLORS.bumper,
            0.9,
          );
        } else if (h.kind === 'barrel') {
          const away = normalizeOr(p.x - h.x, p.y - h.y, -p.aimDirX, -p.aimDirY);
          if (p.armored) {
            p.vx = away.x * Math.max(len(p.vx, p.vy), PHYSICS.BARREL_ARMORED_MIN_ESCAPE_SPEED);
            p.vy = away.y * Math.max(len(p.vx, p.vy), PHYSICS.BARREL_ARMORED_MIN_ESCAPE_SPEED);
            p.x = h.x + away.x * (p.radius + h.radius + 12);
            p.y = h.y + away.y * (p.radius + h.radius + 12);
          }
          this.detonateBarrel(h);
        }
      }
    }
  }

  private hitHazard(hazard: Hazard, sourceX: number, sourceY: number): void {
    if (hazard.triggered) return;
    if (hazard.kind === 'barrel') {
      this.detonateBarrel(hazard);
    } else if (hazard.kind === 'bumper') {
      hazard.pulseTimer = 0.25;
      this.audio.playBumper();
      const dir = normalizeOr(hazard.x - sourceX, hazard.y - sourceY, 0, -1);
      this.spawnSparks(hazard.x, hazard.y, dir.x, dir.y, COLORS.bumper, 5, 40, 90);
    }
  }

  private detonateBarrel(barrel: Hazard): void {
    if (barrel.triggered) return;
    barrel.triggered = true;
    barrel.hp = 0;
    this.explodeAt(barrel.x, barrel.y, COMBAT.BARREL_BLAST_RADIUS, COMBAT.BARREL_DAMAGE, false);
  }

  private detonateBombBot(bot: Enemy): void {
    if (bot.hp <= 0) return;
    bot.hp = 0;
    this.explodeAt(bot.x, bot.y, COMBAT.BOMB_BLAST_RADIUS, COMBAT.BOMB_DAMAGE, true, bot.id);
    this.onEnemyKilled(bot, this.player.chargeTier >= 1);
  }

  private explodeAt(
    x: number,
    y: number,
    radius: number,
    enemyDamage: number,
    hurtsPlayerArmored: boolean,
    skipEnemyId?: number,
  ): void {
    this.audio.playExplosion();
    this.triggerHitstop(COMBAT.HITSTOP_HEAVY_SEC);
    this.addShake(0, 1, 6);
    this.rings.push({
      x,
      y,
      radius: 6,
      maxRadius: radius,
      color: COLORS.bombBot,
      life: 0.28,
      maxLife: 0.28,
    });
    this.spawnSparks(x, y, 0, -1, COLORS.textGold, 16, 60, 180, Math.PI * 2);

    for (const e of this.enemies) {
      if (e.hp <= 0 || e.id === skipEnemyId) continue;
      if (len(e.x - x, e.y - y) <= radius + e.radius) {
        const dir = normalizeOr(e.x - x, e.y - y, 0, -1);
        this.damageEnemy(
          e,
          enemyDamage,
          dir.x * COMBAT.BOMB_BLAST_KNOCKBACK,
          dir.y * COMBAT.BOMB_BLAST_KNOCKBACK,
          x,
          y,
          true,
          true,
        );
      }
    }

    for (const h of this.hazards) {
      if (!h.triggered && h.kind === 'barrel' && len(h.x - x, h.y - y) <= radius + h.radius) {
        this.detonateBarrel(h);
      }
    }

    const pDist = len(this.player.x - x, this.player.y - y);
    if (pDist <= radius + this.player.radius && (hurtsPlayerArmored || !this.player.armored)) {
      const away = normalizeOr(this.player.x - x, this.player.y - y, 0, 1);
      this.damagePlayer(1, away.x, away.y);
    }

    // Bomb Bot detonations release radial crimson shrapnel bullets for Matrix dodging
    if (hurtsPlayerArmored && skipEnemyId !== undefined) {
      for (let k = 0; k < COMBAT.BOMB_SHRAPNEL_COUNT; k++) {
        this.spawnEnemyBullet(
          x,
          y,
          (k * Math.PI * 2) / COMBAT.BOMB_SHRAPNEL_COUNT,
          COMBAT.BOMB_SHRAPNEL_SPEED,
          COMBAT.BOMB_SHRAPNEL_OFFSET,
          COMBAT.BOMB_SHRAPNEL_RADIUS,
        );
      }
    }
  }

  private triggerExplosiveSlam(x: number, y: number, stacks: number): void {
    const radius =
      COMBAT.EXPLOSIVE_SLAM_RADIUS + (stacks - 1) * COMBAT.EXPLOSIVE_SLAM_RADIUS_PER_STACK;
    this.rings.push({
      x,
      y,
      radius: 4,
      maxRadius: radius,
      color: COLORS.textGold,
      life: 0.22,
      maxLife: 0.22,
    });
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      if (len(e.x - x, e.y - y) <= radius + e.radius) {
        const dir = normalizeOr(e.x - x, e.y - y, 0, -1);
        this.damageEnemy(
          e,
          COMBAT.EXPLOSIVE_SLAM_BASE_DAMAGE + stacks,
          dir.x * COMBAT.EXPLOSIVE_SLAM_KNOCKBACK,
          dir.y * COMBAT.EXPLOSIVE_SLAM_KNOCKBACK,
          x,
          y,
          true,
          true,
        );
      }
    }
  }

  private damageEnemy(
    enemy: Enemy,
    dmg: number,
    kx: number,
    ky: number,
    sourceX: number,
    sourceY: number,
    isBankOrCharged: boolean,
    ignoreShield = false,
    shieldPierceRatio = 0,
  ): void {
    if (enemy.hp <= 0) return;

    if (this.tutorialActive && this.tutorialStageIndex === 2 && this.tutorialDroneShielded) {
      this.audio.playShieldDeflect();
      this.spawnSparks(sourceX, sourceY, 0, 1, COLORS.textCyan, 6, 40, 100);
      this.addFloatingText(enemy.x, enemy.y - 16, 'DODGE WAVE FIRST!', COLORS.textCyan, 0.9);
      return;
    }

    const hitFrontShield =
      !ignoreShield && enemy.kind === 'boss' && isBossFrontShieldHit(enemy, sourceX, sourceY);
    if (hitFrontShield) {
      if (shieldPierceRatio > 0) {
        this.triggerShieldCrackFeedback(sourceX, sourceY);
        dmg = dmg * shieldPierceRatio;
      } else {
        this.deflectOffBossShield(sourceX, sourceY);
        return;
      }
    }

    const isWeakspotCrit =
      enemy.kind === 'boss' &&
      !ignoreShield &&
      !hitFrontShield &&
      dmg >= COMBAT.BOSS_WEAKSPOT_MIN_DAMAGE;
    const totalDmg = dmg + (isWeakspotCrit ? COMBAT.BOSS_WEAKSPOT_CRIT_BONUS : 0);
    const displayDmg = Number(totalDmg.toFixed(1));
    enemy.hp -= totalDmg;
    enemy.hitFlash = 0.12;
    enemy.vx += kx;
    enemy.vy += ky;

    this.addFloatingText(
      enemy.x,
      enemy.y - enemy.radius - 2,
      isWeakspotCrit ? `CRIT -${displayDmg}!` : `-${displayDmg}`,
      isWeakspotCrit ? COLORS.bossCore : COLORS.textWhite,
      isWeakspotCrit ? 1.05 : 0.9,
    );
    this.spawnSparks(
      enemy.x,
      enemy.y,
      kx,
      ky,
      isWeakspotCrit ? COLORS.bossCore : COLORS.textGold,
      6,
      40,
      120,
    );

    if (enemy.hp <= 0) {
      if (enemy.kind === 'bomb_bot') {
        // Trigger AoE blast on death!
        this.explodeAt(enemy.x, enemy.y, COMBAT.BOMB_BLAST_RADIUS, COMBAT.BOMB_DAMAGE, true, enemy.id);
      }
      this.onEnemyKilled(enemy, isBankOrCharged);
    }
  }

  private deflectOffBossShield(x: number, y: number): void {
    if (this.timeElapsed - this.lastShieldDeflectTime < COMBAT.SHIELD_DEFLECT_COOLDOWN_SEC) return;
    this.lastShieldDeflectTime = this.timeElapsed;
    this.audio.playShieldDeflect();
    this.spawnSparks(x, y, 0, 1, COLORS.bossShield, 7, 50, 120);
    this.addFloatingText(x, y - 10, 'DEFLECT!', COLORS.bossShield, 0.85);
  }

  private triggerShieldCrackFeedback(x: number, y: number): void {
    this.audio.playShieldCrack();
    this.spawnSparks(x, y, 0, 1, COLORS.charge3, 10, 60, 150, Math.PI * 1.4);
    this.rings.push({
      x,
      y,
      radius: 4,
      maxRadius: 22,
      color: COLORS.bossShield,
      life: 0.16,
      maxLife: 0.16,
    });
    this.addFloatingText(x, y - 12, 'SHIELD CRACK!', COLORS.charge3, 0.9);
  }

  private onEnemyKilled(enemy: Enemy, isBankOrCharged: boolean): void {
    this.refundFocusEnergy(CONTROLS.FOCUS_REFUND_RAM_OR_KILL_SEC);
    this.multiKillTimer = FLOW.MULTIKILL_WINDOW_SEC;
    this.multiKillCount += 1;
    this.audio.playKill(this.multiKillCount);

    if (isBankOrCharged || this.multiKillCount >= FLOW.MULTIKILL_FLOW_MIN_COUNT) {
      const refundBonus =
        this.player.perks.focus_kill_refund > 0 && this.postSlowMoLaunchTimer > 0
          ? FLOW.FOCUS_KILL_REFUND_GAIN
          : 0;
      if (refundBonus > 0) this.postSlowMoLaunchTimer = 0;
      this.flowMultiplier = Math.min(
        this.getMaxFlowMultiplier(),
        +(this.flowMultiplier + FLOW.KILL_GAIN + refundBonus).toFixed(1),
      );
      this.updateMusicIntensity();
    }

    const basePoints = enemy.kind === 'boss' ? FLOW.BOSS_KILL_POINTS : FLOW.ENEMY_KILL_POINTS;
    const gained = Math.round(basePoints * this.flowMultiplier * this.getScoreMultiplier());
    this.score += gained;

    if (this.multiKillCount >= 3 || enemy.kind === 'boss') {
      this.triggerHitstop(COMBAT.HITSTOP_HEAVY_SEC);
      this.addShake(0, -1, 5.5);
      if (this.multiKillCount >= 3) {
        this.addFloatingText(enemy.x, enemy.y - 20, `${this.multiKillCount}x KILL!`, COLORS.charge3, 1.15);
      }
    }

    this.spawnSparks(
      enemy.x,
      enemy.y,
      0,
      -1,
      enemy.kind === 'boss' ? COLORS.bossCore : COLORS.slime,
      enemy.kind === 'boss' ? 24 : 10,
      50,
      160,
      Math.PI * 2,
    );
  }

  private damagePlayer(amount: number, knockX: number, knockY: number): void {
    const p = this.player;
    if (p.iframes > 0 || this.phase !== 'playing') return;

    if (this.tutorialActive) {
      this.audio.playShieldBreak();
      this.triggerHitstop(COMBAT.HITSTOP_LIGHT_SEC);
      this.addShake(knockX, knockY, 4.5);
      this.spawnSparks(p.x, p.y, knockX, knockY, COLORS.textRed, 10, 60, 140, Math.PI * 2);
      const hint =
        this.tutorialStageIndex === 0
          ? 'PULL FURTHER TO RAM!'
          : this.tutorialStageIndex === 2
            ? 'RED PIERCES ARMOR!'
            : 'WATCH OUT! TRY AGAIN';
      this.resetCurrentTutorialDrill(hint);
      return;
    }

    p.iframes = COMBAT.PLAYER_IFRAMES_SEC;
    p.flashTimer = 0.25;
    this.tookDamageThisRoom = true;
    this.flowMultiplier = 1.0;
    this.updateMusicIntensity();

    if (p.shield > 0) {
      p.shield -= 1;
      this.audio.playShieldBreak();
      this.triggerHitstop(COMBAT.HITSTOP_LIGHT_SEC);
      this.addShake(knockX, knockY, 5);
      this.addFloatingText(p.x, p.y - 14, 'SHIELD BREAK!', COLORS.textCyan, 1.0);
      this.spawnSparks(p.x, p.y, knockX, knockY, COLORS.textCyan, 12, 60, 150, Math.PI * 2);
      return;
    }

    p.hp = Math.max(0, p.hp - amount);
    this.audio.playHpHit();
    this.triggerHitstop(COMBAT.HITSTOP_HEAVY_SEC);
    this.addShake(knockX, knockY, 7);
    this.addFloatingText(p.x, p.y - 14, `-${amount} HP`, COLORS.textRed, 1.1);
    this.spawnSparks(p.x, p.y, knockX, knockY, COLORS.textRed, 14, 60, 160, Math.PI * 2);

    if (p.hp <= 0) {
      this.triggerGameOver();
    }
  }

  private triggerGameOver(): void {
    this.clearPointerState(true);
    const isNewBest = this.score > this.bestScore;
    if (isNewBest) this.bestScore = this.score;
    if (this.roomNumber > this.bestRoom) this.bestRoom = this.roomNumber;
    this.savePersistentState();
    this.setPhase('gameover');
    this.callbacks.onGameOver?.({
      score: this.score,
      bestScore: this.bestScore,
      roomNumber: this.roomNumber,
      bestRoom: this.bestRoom,
      isNewBest,
    });
  }

  private updateEffects(dt: number): void {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      this.beams[i].life -= dt;
      if (this.beams[i].life <= 0) this.beams.splice(i, 1);
    }
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      this.arcs[i].life -= dt;
      if (this.arcs[i].life <= 0) this.arcs.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const t = 1 - Math.max(0, r.life / r.maxLife);
      r.radius = r.maxRadius * t;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= Math.exp(-4 * dt);
      pt.vy *= Math.exp(-4 * dt);
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      ft.y += ft.vy * dt;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  private cleanupDeadAndCheckClear(): void {
    this.enemies = this.enemies.filter((e) => e.hp > 0);
    this.hazards = this.hazards.filter((h) => !h.triggered);

    if (this.enemies.length === 0 && this.phase === 'playing') {
      if (this.tutorialActive) {
        if (this.tutorialStageIndex === 0 && this.tutorialRamKillCount < 2) {
          this.resetCurrentTutorialDrill('RAM BOTH SLIMES!');
          return;
        }
        if (this.tutorialStageIndex === 1 && !this.tutorialKilledByChargedShot) {
          this.resetCurrentTutorialDrill('BOUNCE WALL + TAP FIRE!');
          return;
        }
        if (
          this.tutorialStageIndex === 2 &&
          (this.tutorialDroneShielded ||
            !this.tutorialSlowMoDuringBullets ||
            !this.tutorialMovedDuringWave)
        ) {
          this.resetCurrentTutorialDrill('DODGE WITH 0.12X SLOW-MO!');
          return;
        }
        this.advanceTutorialStage();
        return;
      }

      if (!this.tookDamageThisRoom) {
        const noHitGain =
          FLOW.NO_HIT_BASE_GAIN +
          (this.player.perks.flow_surge > 0 ? FLOW.NO_HIT_SURGE_BONUS : 0);
        this.flowMultiplier = Math.min(
          this.getMaxFlowMultiplier(),
          +(this.flowMultiplier + noHitGain).toFixed(1),
        );
      }
      const clearBonus = Math.round(
        this.roomNumber *
          FLOW.ROOM_CLEAR_POINTS_PER_ROOM *
          this.flowMultiplier *
          this.getScoreMultiplier(),
      );
      this.score += clearBonus;
      if (this.score > this.bestScore) this.bestScore = this.score;
      if (this.roomNumber > this.bestRoom) this.bestRoom = this.roomNumber;
      this.savePersistentState();
      this.player.shield = this.player.maxShield;
      this.hazards = [];
      this.projectiles = [];
      this.sawblades = [];
      this.clearPointerState(true);
      this.focusRemainingSec = this.getMaxFocusDuration();
      this.focusRegenLockoutSec = 0;
      this.audio.playRoomClear();
      this.transitionTimer = 0;
      this.setPhase('transition');
    }
  }

  private rotateToward(current: number, target: number, maxStep: number): number {
    let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) <= maxStep) return target;
    return current + Math.sign(diff) * maxStep;
  }

  private triggerHitstop(sec: number): void {
    this.hitstopTimer = Math.max(this.hitstopTimer, sec);
  }

  private addShake(dx: number, dy: number, intensity: number): void {
    if (!this.settings.screenShake) return;
    const n = normalizeOr(dx, dy, 0, 1);
    this.shakeDirX = n.x;
    this.shakeDirY = n.y;
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = 0.18;
  }

  private addFloatingText(
    x: number,
    y: number,
    text: string,
    color: string,
    scale = 1,
  ): void {
    this.floatingTexts.push({
      x,
      y,
      vy: -24,
      text,
      color,
      life: 0.72,
      maxLife: 0.72,
      scale,
    });
  }

  private spawnSparks(
    x: number,
    y: number,
    dirX: number,
    dirY: number,
    color: string,
    count: number,
    speedMin: number,
    speedMax: number,
    spreadRad = Math.PI * 0.9,
  ): void {
    const baseAngle = Math.atan2(dirY, dirX);
    for (let i = 0; i < count; i++) {
      const a = baseAngle + (Math.random() - 0.5) * spreadRad;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      const maxLife = 0.16 + Math.random() * 0.18;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 1.5 + Math.random() * 1.5,
        color,
        life: maxLife,
        maxLife,
      });
    }
  }

  // ---- Rendering Snapshot ----

  private buildAimRenderState(): AimRenderState {
    const maxFocus = this.getMaxFocusDuration();
    const focusRemainingRatio = clamp(this.focusRemainingSec / maxFocus, 0, 1);
    const focusDenied = this.focusDeniedTimer > 0;

    if ((!this.isSlingshotDragging && !this.slowMoActive) || this.phase !== 'playing') {
      return {
        active: false,
        pullX: 0,
        pullY: 0,
        pullRatio: 0,
        focusRemainingRatio,
        slowMoActive: false,
        focusDenied,
        previewPoints: [],
      };
    }

    const rawPullX = this.pointerDownPos.x - this.pointerCurPos.x;
    const rawPullY = this.pointerDownPos.y - this.pointerCurPos.y;
    const pullDist = len(rawPullX, rawPullY);
    const dir = normalize(rawPullX, rawPullY);
    const maxPull = Math.max(
      CONTROLS.MIN_PULL_SENSITIVITY_PX,
      this.settings.pullSensitivityPx,
    );
    const pullRatio = clamp(pullDist / maxPull, PHYSICS.MIN_PULL_RATIO, 1.0);
    const maxBounces = CONTROLS.BASE_PREVIEW_BOUNCES + this.player.perks.preview_bounce;

    const previewPoints =
      pullDist >= CONTROLS.DRAG_THRESHOLD_PX
        ? raycastArena(
            this.player.x,
            this.player.y,
            dir.x,
            dir.y,
            maxBounces,
            this.player.radius,
          )
        : [];

    return {
      active: pullDist >= CONTROLS.DRAG_THRESHOLD_PX || this.slowMoActive,
      pullX: -dir.x * Math.min(pullDist, maxPull) * 0.45,
      pullY: -dir.y * Math.min(pullDist, maxPull) * 0.45,
      pullRatio,
      focusRemainingRatio,
      slowMoActive: this.slowMoActive,
      focusDenied,
      previewPoints,
    };
  }

  getRenderState(): RenderState {
    const tutorial = this.tutorialActive ? this.buildCurrentTutorialInfo() : undefined;

    return {
      phase: this.phase,
      player: this.player,
      enemies: this.enemies,
      hazards: this.hazards,
      projectiles: this.projectiles,
      sawblades: this.sawblades,
      beams: this.beams,
      arcs: this.arcs,
      rings: this.rings,
      particles: this.particles,
      floatingTexts: this.floatingTexts,
      roomNumber: this.roomNumber,
      isBossRoom: this.isBossRoom,
      initialRoomEnemyCount: this.initialRoomEnemyCount,
      score: this.score,
      flowMultiplier: this.flowMultiplier,
      roomTimer: this.roomTimer,
      overheatDelaySec: this.getOverheatDelaySec(),
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      transitionProgress: clamp(this.transitionTimer / TRANSITION.ROOM_SCROLL_SEC, 0, 1),
      aim: this.buildAimRenderState(),
      time: this.timeElapsed,
      tutorial,
    };
  }

  renderFrame(): void {
    if (!this.ctx) return;
    this.renderer.render(this.ctx, this.getRenderState());
  }
}
