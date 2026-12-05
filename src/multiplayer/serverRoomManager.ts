import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  type GameState,
  type RoundResult,
  type Tile,
  createGameState,
} from '../mahjong/rules.ts';
import {
  type ClaimAction,
  type ClaimOptions,
  type SelfAction,
  type SelfLegalActions,
  decideClaimAction,
  decideSelfAction,
} from '../mahjong/advisor.ts';
import {
  type ClaimPromptKind,
  GameEngine,
  type ParallelClaimCandidate,
  type VisualEvent,
} from '../mahjong/engine.ts';
import {
  CLAIM_TIMER_SEC,
  type ClientActionPayload,
  type ClientPromptPayload,
  type ClientRoomState,
  type ClientToServerMessage,
  DEFAULT_ALL_DISCONNECTED_GC_MS,
  DEFAULT_GRACE_WAIT_MS,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_IDLE_ROOM_GC_MS,
  DEFAULT_ONLINE_ROOM_CONFIG,
  DEFAULT_RIICHI_AUTO_DISCARD_MS,
  type OnlineRoomConfig,
  type OnlineRoomPhase,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type RecoveryRequestInfo,
  type RoomSeatInfo,
  type RoundEndSyncState,
  type SeatConnectionStatus,
  type SeatPrefs,
  type ServerGameState,
  type ServerToClientMessage,
  type TurnTimerInfo,
  isValidRoomCode,
  normalizeRoomCode,
  resolveRoundAdvanceTimeoutMs,
  sanitizeNickname,
  validateRoomConfig,
} from './protocol.ts';
import {
  ParallelClaimResolver,
  buildIndexedClaimOptions,
  projectClaimPrompt,
  projectGameStateForSeat,
  projectRoundResultForSeat,
  projectSelfPrompt,
  projectVisualEventForSeat,
  toAbsoluteSeat,
  toRelativeSeat,
} from './projector.ts';

// ============================================================================
// 1. Server Configuration & Internal Interfaces
// ============================================================================

export interface RoomManagerOptions {
  maxRooms?: number;
  maxPendingRecoveriesPerRoom?: number;
  publicUrl?: string | null;
  heartbeatIntervalMs?: number;
  graceWaitMs?: number;
  riichiAutoDiscardMs?: number;
  allDisconnectedGcMs?: number;
  allTakeoverGcMs?: number;
  noRecoverableHumansGcMs?: number;
  recoveryTtlMs?: number;
  recoveryRequestTtlMs?: number;
  idleRoomGcMs?: number;
  gcSweepIntervalMs?: number;
  cpuDelayMs?: number;
  claimTimerMs?: number;
  roundEndTimeoutOverrideMs?: number;
  cpuTakeoverTriggerDelayMs?: number;
  eventPaceMs?: number;
  rateLimitWindowMs?: number;
  rateLimitMaxMessages?: number;
  roomCreateWindowMs?: number;
  roomCreateMaxCount?: number;
  rateLimitMaxViolations?: number;
}

interface InternalSeat {
  absSeat: number;
  kind: 'human' | 'cpu';
  name: string;
  ready: boolean;
  connection: SeatConnectionStatus;
  ws: WebSocket | null;
  seatToken: string | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  prefs: SeatPrefs;
}

interface PendingRecovery {
  requestId: string;
  nickname: string;
  targetAbsSeat: number;
  ws: WebSocket;
  createdAt: number;
}

interface ActiveSelfPrompt {
  promptSeq: number;
  seat: number;
  legal: SelfLegalActions;
  deadlineMs: number;
  durationMs: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (action: SelfAction) => void;
}

interface ActiveClaimPrompt {
  promptSeq: number;
  kind: ClaimPromptKind;
  resolver: ParallelClaimResolver;
  optionMaps: Map<number, Map<string, { type: 'pon' | 'minkan' | 'chi'; tiles: Tile[] }>>;
  clientPrompts: Map<number, ClientPromptPayload>;
  deadlineMs: number;
  durationMs: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (map: Map<number, ClaimAction>) => void;
}

interface ActiveRoundEndWait {
  readySeats: Set<number>;
  deadlineMs: number;
  durationMs: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
}

interface SocketBinding {
  roomCode: string;
  absSeat: number;
}

const DEFAULT_CPU_NAMES = ['東家CPU', '南家CPU', '西家CPU', '北家CPU'];

function safeSend(ws: WebSocket | null, msg: ServerToClientMessage): void {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // ignore broken pipe; heartbeat / close handler will clean up
  }
}

function tokensEqual(a: string | null, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  throw new Error('Failed to allocate unique room code');
}

function generateSeatToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ============================================================================
// 2. Room Instance & Authoritative OnlineMatchSession
// ============================================================================

class OnlineRoom {
  readonly code: string;
  phase: OnlineRoomPhase = 'lobby';
  config: OnlineRoomConfig;
  hostAbsSeat = 0;
  seats: InternalSeat[];
  lastHumanActivityAt = Date.now();
  allDisconnectedSince: number | null = null;
  allCpuTakeoverSince: number | null = null;
  pendingRecoveries = new Map<string, PendingRecovery>();

  // Match runtime state
  engine: GameEngine | null = null;
  serverState: ServerGameState | null = null;
  stateVersion = 0;
  promptSeq = 0;
  activeSelfPrompt: ActiveSelfPrompt | null = null;
  activeClaimPrompt: ActiveClaimPrompt | null = null;
  activeRoundEndWait: ActiveRoundEndWait | null = null;
  private timerBroadcastHandle: ReturnType<typeof setInterval> | null = null;
  destroyed = false;

  constructor(
    code: string,
    hostName: string,
    hostWs: WebSocket,
    initialConfig: OnlineRoomConfig,
  ) {
    this.code = code;
    this.config = { ...initialConfig };
    const seatCount = initialConfig.playerCount === 3 ? 3 : 4;
    this.seats = Array.from({ length: seatCount }, (_, absSeat) => ({
      absSeat,
      kind: absSeat === 0 ? 'human' : 'cpu',
      name: absSeat === 0 ? hostName : DEFAULT_CPU_NAMES[absSeat],
      ready: absSeat === 0,
      connection: absSeat === 0 ? 'connected' : 'cpu',
      ws: absSeat === 0 ? hostWs : null,
      seatToken: absSeat === 0 ? generateSeatToken() : null,
      graceTimer: null,
      prefs: { noCall: false, autoWin: false, autoTsumogiri: false },
    }));
  }

  getConnectedHumanCount(): number {
    let count = 0;
    for (const s of this.seats) {
      if (s.kind === 'human' && s.connection === 'connected') count++;
    }
    return count;
  }

  getRecoverableHumanCount(): number {
    let count = 0;
    for (const s of this.seats) {
      if (s.kind === 'human' && (s.connection === 'connected' || s.connection === 'grace_wait')) {
        count++;
      }
    }
    return count;
  }

  getHumanCount(): number {
    let count = 0;
    for (const s of this.seats) {
      if (s.kind === 'human') count++;
    }
    return count;
  }

  canStartMatch(): boolean {
    if (this.phase !== 'lobby') return false;
    const connectedHumans = this.getConnectedHumanCount();
    if (connectedHumans < 1) return false;
    for (const s of this.seats) {
      if (s.kind === 'human' && s.absSeat !== this.hostAbsSeat && !s.ready) {
        return false;
      }
    }
    return true;
  }

  hasDuplicateNickname(nickname: string, ignoreAbsSeat = -1): boolean {
    const norm = nickname.toLowerCase();
    return this.seats.some(
      (s) =>
        s.kind === 'human' &&
        s.absSeat !== ignoreAbsSeat &&
        s.name.toLowerCase() === norm,
    );
  }

  touchHumanActivity(): void {
    this.lastHumanActivityAt = Date.now();
    if (this.getConnectedHumanCount() > 0) {
      this.allDisconnectedSince = null;
    }
    if (this.getRecoverableHumanCount() > 0) {
      this.allCpuTakeoverSince = null;
    }
  }

  updateDisconnectedTracker(): void {
    const now = Date.now();
    if (this.getConnectedHumanCount() === 0) {
      if (this.allDisconnectedSince === null) {
        this.allDisconnectedSince = now;
      }
    } else {
      this.allDisconnectedSince = null;
    }
    if (this.getRecoverableHumanCount() === 0) {
      if (this.allCpuTakeoverSince === null) {
        this.allCpuTakeoverSince = now;
      }
    } else {
      this.allCpuTakeoverSince = null;
    }
  }

  buildClientRoomState(viewerAbsSeat: number, publicUrl: string | null): ClientRoomState {
    const isHost = viewerAbsSeat === this.hostAbsSeat;
    const seatCount = this.seats.length;
    const seats: RoomSeatInfo[] = Array.from({ length: seatCount }, (_, rel) => {
      const abs = toAbsoluteSeat(rel, viewerAbsSeat, seatCount);
      const s = this.seats[abs];
      return {
        seat: rel,
        absSeat: abs,
        kind: s.kind,
        name: s.name,
        isHost: abs === this.hostAbsSeat,
        ready: s.ready,
        connection: s.connection,
      };
    });

    const pendingRecoveryRequests: RecoveryRequestInfo[] = isHost
      ? Array.from(this.pendingRecoveries.values()).map((r) => ({
          requestId: r.requestId,
          nickname: r.nickname,
          targetAbsSeat: r.targetAbsSeat,
        }))
      : [];

    const viewer = this.seats[viewerAbsSeat];
    return {
      roomCode: this.code,
      phase: this.phase,
      config: { ...this.config },
      myAbsSeat: viewerAbsSeat,
      isHost,
      canStart: this.canStartMatch(),
      connectedHumans: this.getConnectedHumanCount(),
      publicUrl,
      seats,
      myPrefs: { ...viewer.prefs },
      pendingRecoveryRequests,
    };
  }

  buildTimerInfoForSeat(viewerAbsSeat: number): TurnTimerInfo | null {
    const now = Date.now();
    const seatCount = this.seats.length;
    if (this.activeSelfPrompt) {
      return {
        promptSeq: this.activeSelfPrompt.promptSeq,
        waitingSeats: [toRelativeSeat(this.activeSelfPrompt.seat, viewerAbsSeat, seatCount)],
        remainingMs: Math.max(0, this.activeSelfPrompt.deadlineMs - now),
        durationMs: this.activeSelfPrompt.durationMs,
        kind: 'self',
      };
    }
    if (this.activeClaimPrompt) {
      const pending = this.activeClaimPrompt.resolver
        .getPendingSeats()
        .map((s) => toRelativeSeat(s, viewerAbsSeat, seatCount));
      return {
        promptSeq: this.activeClaimPrompt.promptSeq,
        waitingSeats: pending,
        remainingMs: Math.max(0, this.activeClaimPrompt.deadlineMs - now),
        durationMs: this.activeClaimPrompt.durationMs,
        kind: 'claim',
      };
    }
    if (this.activeRoundEndWait) {
      return {
        promptSeq: this.promptSeq,
        waitingSeats: [],
        remainingMs: Math.max(0, this.activeRoundEndWait.deadlineMs - now),
        durationMs: this.activeRoundEndWait.durationMs,
        kind: 'round_end',
      };
    }
    return null;
  }

  buildRoundEndSyncForSeat(viewerAbsSeat: number): RoundEndSyncState | null {
    if (!this.activeRoundEndWait) return null;
    const now = Date.now();
    const seatCount = this.seats.length;
    const readySeats = Array.from(this.activeRoundEndWait.readySeats).map((s) =>
      toRelativeSeat(s, viewerAbsSeat, seatCount),
    );
    return {
      readySeats,
      totalHumans: this.getConnectedHumanCount(),
      myReady: this.activeRoundEndWait.readySeats.has(viewerAbsSeat),
      remainingMs: Math.max(0, this.activeRoundEndWait.deadlineMs - now),
      durationMs: this.activeRoundEndWait.durationMs,
    };
  }

  buildActivePromptForSeat(viewerAbsSeat: number): ClientPromptPayload | null {
    const now = Date.now();
    if (this.activeSelfPrompt && this.activeSelfPrompt.seat === viewerAbsSeat) {
      return projectSelfPrompt(
        this.activeSelfPrompt.promptSeq,
        this.activeSelfPrompt.legal,
        this.activeSelfPrompt.durationMs,
        Math.max(0, this.activeSelfPrompt.deadlineMs - now),
      );
    }
    if (
      this.activeClaimPrompt &&
      this.activeClaimPrompt.resolver.hasPendingSeat(viewerAbsSeat)
    ) {
      const base = this.activeClaimPrompt.clientPrompts.get(viewerAbsSeat);
      if (base && base.type === 'claim') {
        return {
          ...base,
          remainingMs: Math.max(0, this.activeClaimPrompt.deadlineMs - now),
        };
      }
    }
    return null;
  }

  startTimerBroadcast(onTick: () => void): void {
    this.stopTimerBroadcast();
    this.timerBroadcastHandle = setInterval(onTick, 1000);
  }

  stopTimerBroadcast(): void {
    if (this.timerBroadcastHandle) {
      clearInterval(this.timerBroadcastHandle);
      this.timerBroadcastHandle = null;
    }
  }

  clearAllTimersAndEngine(): void {
    // Stop engine first so sessionId invalidates before resolving any pending prompts
    if (this.engine) {
      this.engine.stop();
      this.engine = null;
    }
    this.stopTimerBroadcast();
    for (const s of this.seats) {
      if (s.graceTimer) {
        clearTimeout(s.graceTimer);
        s.graceTimer = null;
      }
    }
    if (this.activeSelfPrompt) {
      clearTimeout(this.activeSelfPrompt.timer);
      const r = this.activeSelfPrompt.resolve;
      this.activeSelfPrompt = null;
      r({ type: '__ABORT__' });
    }
    if (this.activeClaimPrompt) {
      clearTimeout(this.activeClaimPrompt.timer);
      const r = this.activeClaimPrompt.resolve;
      this.activeClaimPrompt = null;
      const aborted = new Map<number, ClaimAction>();
      for (let i = 0; i < this.seats.length; i++) aborted.set(i, { type: '__ABORT__' });
      r(aborted);
    }
    if (this.activeRoundEndWait) {
      clearTimeout(this.activeRoundEndWait.timer);
      const r = this.activeRoundEndWait.resolve;
      this.activeRoundEndWait = null;
      r();
    }
  }
}

// ============================================================================
// 3. Server Room Manager (WebSocket Lifecycle, Heartbeat, GC, Authority)
// ============================================================================

export class OnlineRoomManager {
  readonly rooms = new Map<string, OnlineRoom>();
  private readonly socketBindings = new Map<WebSocket, SocketBinding>();
  private readonly socketAlive = new Map<WebSocket, boolean>();
  private readonly recoverySockets = new Map<WebSocket, { roomCode: string; requestId: string }>();
  private readonly socketRateLimits = new Map<
    WebSocket,
    { msgTimestamps: number[]; createTimestamps: number[]; violations: number }
  >();

  private readonly maxRooms: number;
  private readonly maxPendingRecoveriesPerRoom: number;
  private readonly publicUrl: string | null;
  private readonly heartbeatIntervalMs: number;
  private readonly graceWaitMs: number;
  private readonly riichiAutoDiscardMs: number;
  private readonly allDisconnectedGcMs: number;
  private readonly allTakeoverGcMs: number;
  private readonly recoveryTtlMs: number;
  private readonly idleRoomGcMs: number;
  private readonly cpuDelayMs: number;
  private readonly claimTimerMs: number;
  private readonly roundEndTimeoutOverrideMs: number | null;
  private readonly cpuTakeoverTriggerDelayMs: number;
  private readonly eventPaceMs: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateLimitMaxMessages: number;
  private readonly roomCreateWindowMs: number;
  private readonly roomCreateMaxCount: number;
  private readonly rateLimitMaxViolations: number;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private gcTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: RoomManagerOptions = {}) {
    this.maxRooms = options.maxRooms ?? 64;
    this.maxPendingRecoveriesPerRoom = options.maxPendingRecoveriesPerRoom ?? 8;
    this.publicUrl = options.publicUrl ?? (process.env.PUBLIC_URL?.trim() || null);
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.graceWaitMs = options.graceWaitMs ?? DEFAULT_GRACE_WAIT_MS;
    this.riichiAutoDiscardMs =
      options.riichiAutoDiscardMs ?? DEFAULT_RIICHI_AUTO_DISCARD_MS;
    this.allDisconnectedGcMs =
      options.allDisconnectedGcMs ?? DEFAULT_ALL_DISCONNECTED_GC_MS;
    this.allTakeoverGcMs =
      options.allTakeoverGcMs ?? options.noRecoverableHumansGcMs ?? 10_000;
    this.recoveryTtlMs =
      options.recoveryTtlMs ?? options.recoveryRequestTtlMs ?? 60_000;
    this.idleRoomGcMs = options.idleRoomGcMs ?? DEFAULT_IDLE_ROOM_GC_MS;
    this.cpuDelayMs = options.cpuDelayMs ?? 320;
    this.claimTimerMs = options.claimTimerMs ?? CLAIM_TIMER_SEC * 1000;
    this.roundEndTimeoutOverrideMs = options.roundEndTimeoutOverrideMs ?? null;
    this.cpuTakeoverTriggerDelayMs = options.cpuTakeoverTriggerDelayMs ?? 120;
    this.eventPaceMs = options.eventPaceMs ?? 240;
    this.rateLimitWindowMs = options.rateLimitWindowMs ?? 1_000;
    this.rateLimitMaxMessages = options.rateLimitMaxMessages ?? 20;
    this.roomCreateWindowMs = options.roomCreateWindowMs ?? 10_000;
    this.roomCreateMaxCount = options.roomCreateMaxCount ?? 3;
    this.rateLimitMaxViolations = options.rateLimitMaxViolations ?? 5;

    if (this.heartbeatIntervalMs > 0) {
      this.heartbeatTimer = setInterval(
        () => this.runHeartbeatSweep(),
        this.heartbeatIntervalMs,
      );
      this.heartbeatTimer.unref?.();
    }

    const sweepMs = options.gcSweepIntervalMs ?? 5_000;
    if (sweepMs > 0) {
      this.gcTimer = setInterval(() => this.runGcSweep(), sweepMs);
      this.gcTimer.unref?.();
    }
  }

  getPublicUrl(): string | null {
    return this.publicUrl;
  }

  shutdown(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = null;
    }
    for (const room of Array.from(this.rooms.values())) {
      this.destroyRoom(room, 'サーバーが再起動されました');
    }
    for (const ws of Array.from(this.socketAlive.keys())) {
      try {
        ws.close(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    this.socketAlive.clear();
    this.socketBindings.clear();
    this.recoverySockets.clear();
    this.socketRateLimits.clear();
  }

  private checkSocketRateLimit(ws: WebSocket, msgType: string): boolean {
    const tracker = this.socketRateLimits.get(ws);
    if (!tracker) return true;
    const now = Date.now();

    tracker.msgTimestamps = tracker.msgTimestamps.filter(
      (ts) => now - ts < this.rateLimitWindowMs,
    );
    tracker.createTimestamps = tracker.createTimestamps.filter(
      (ts) => now - ts < this.roomCreateWindowMs,
    );

    const overGeneralLimit = tracker.msgTimestamps.length >= this.rateLimitMaxMessages;
    const overCreateLimit =
      msgType === 'room:create' && tracker.createTimestamps.length >= this.roomCreateMaxCount;

    if (overGeneralLimit || overCreateLimit) {
      tracker.violations += 1;
      safeSend(ws, {
        type: 'room:error',
        code: 'RATE_LIMIT',
        message: '送信頻度が高すぎます。少し待ってから再操作してください',
      });
      if (tracker.violations >= this.rateLimitMaxViolations) {
        this.handleSocketClose(ws);
        try {
          ws.close(1008, 'Rate limit exceeded');
        } catch {
          // ignore
        }
      }
      return false;
    }

    tracker.msgTimestamps.push(now);
    if (msgType === 'room:create') {
      tracker.createTimestamps.push(now);
    }
    return true;
  }

  attachSocket(ws: WebSocket): void {
    this.socketAlive.set(ws, true);
    this.socketRateLimits.set(ws, {
      msgTimestamps: [],
      createTimestamps: [],
      violations: 0,
    });

    ws.on('pong', () => {
      this.socketAlive.set(ws, true);
    });

    ws.on('message', (raw) => {
      this.socketAlive.set(ws, true);
      let parsed: ClientToServerMessage;
      try {
        const str = typeof raw === 'string' ? raw : raw.toString('utf8');
        parsed = JSON.parse(str) as ClientToServerMessage;
      } catch {
        safeSend(ws, {
          type: 'room:error',
          code: 'INVALID_INPUT',
          message: '不正なメッセージ形式です',
        });
        return;
      }
      if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
        safeSend(ws, {
          type: 'room:error',
          code: 'INVALID_INPUT',
          message: '不正なメッセージ形式です',
        });
        return;
      }
      if (!this.checkSocketRateLimit(ws, parsed.type)) return;
      try {
        this.handleMessage(ws, parsed as ClientToServerMessage);
      } catch (err) {
        console.error('[Mahjong Server] handleMessage error:', err);
        safeSend(ws, {
          type: 'room:error',
          code: 'INVALID_INPUT',
          message: '不正なリクエストが送信されました',
        });
      }
    });

    ws.on('close', () => {
      this.handleSocketClose(ws);
    });

    ws.on('error', () => {
      this.handleSocketClose(ws);
    });
  }

  private runHeartbeatSweep(): void {
    const now = Date.now();
    for (const [ws, alive] of Array.from(this.socketAlive.entries())) {
      if (!alive) {
        this.socketAlive.delete(ws);
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        this.handleSocketClose(ws);
        continue;
      }
      this.socketAlive.set(ws, false);
      try {
        ws.ping();
      } catch {
        // ignore
      }
      safeSend(ws, { type: 'sys:ping', ts: now });
    }
  }

  runGcSweep(): void {
    const now = Date.now();
    for (const room of Array.from(this.rooms.values())) {
      if (room.destroyed) continue;
      if (
        room.phase === 'playing' &&
        room.allCpuTakeoverSince !== null &&
        now - room.allCpuTakeoverSince >= this.allTakeoverGcMs
      ) {
        this.destroyRoom(room, '参加中のプレイヤーが不在となったためルームを終了しました');
        continue;
      }
      if (
        room.allDisconnectedSince !== null &&
        now - room.allDisconnectedSince >= this.allDisconnectedGcMs
      ) {
        this.destroyRoom(room, '全員が切断されたためルームを終了しました');
        continue;
      }
      if (
        room.phase !== 'playing' &&
        now - room.lastHumanActivityAt >= this.idleRoomGcMs
      ) {
        this.destroyRoom(room, '無操作のためルームが自動解散されました');
        continue;
      }

      let expiredRecoveries = 0;
      for (const [reqId, req] of Array.from(room.pendingRecoveries.entries())) {
        if (now - req.createdAt >= this.recoveryTtlMs) {
          room.pendingRecoveries.delete(reqId);
          this.recoverySockets.delete(req.ws);
          safeSend(req.ws, {
            type: 'room:recovery_denied',
            message: '復帰申請がタイムアウトしました',
          });
          expiredRecoveries++;
        }
      }
      if (expiredRecoveries > 0) {
        this.broadcastRoomState(room);
      }
    }
  }

  private destroyRoom(room: OnlineRoom, reason?: string): void {
    if (room.destroyed) return;
    room.destroyed = true;
    room.clearAllTimersAndEngine();
    for (const s of room.seats) {
      if (s.ws) {
        safeSend(s.ws, { type: 'room:left', reason });
        this.socketBindings.delete(s.ws);
        s.ws = null;
      }
    }
    for (const req of room.pendingRecoveries.values()) {
      safeSend(req.ws, {
        type: 'room:recovery_denied',
        message: reason || 'ルームが解散されました',
      });
      this.recoverySockets.delete(req.ws);
    }
    room.pendingRecoveries.clear();
    this.rooms.delete(room.code);
  }

  private broadcastRoomState(room: OnlineRoom): void {
    for (const s of room.seats) {
      if (s.kind === 'human' && s.ws && s.connection === 'connected') {
        safeSend(s.ws, {
          type: 'room:state',
          room: room.buildClientRoomState(s.absSeat, this.publicUrl),
        });
      }
    }
  }

  private sendSnapshotToSeat(room: OnlineRoom, absSeat: number): void {
    const s = room.seats[absSeat];
    if (!s || !s.ws || s.connection !== 'connected' || !room.serverState) return;
    safeSend(s.ws, {
      type: 'game:snapshot',
      stateVersion: room.stateVersion,
      state: projectGameStateForSeat(room.serverState, absSeat),
      room: room.buildClientRoomState(absSeat, this.publicUrl),
      timer: room.buildTimerInfoForSeat(absSeat),
      prompt: room.buildActivePromptForSeat(absSeat),
      roundEndSync: room.buildRoundEndSyncForSeat(absSeat),
    });
  }

  private broadcastSnapshot(room: OnlineRoom): void {
    room.stateVersion++;
    for (const s of room.seats) {
      if (s.kind === 'human' && s.connection === 'connected') {
        this.sendSnapshotToSeat(room, s.absSeat);
      }
    }
  }

  private broadcastVisualEvent(room: OnlineRoom, event: VisualEvent): void {
    if (!room.serverState) return;
    room.stateVersion++;
    const seatCount = room.seats.length;
    for (const s of room.seats) {
      if (s.kind === 'human' && s.ws && s.connection === 'connected') {
        safeSend(s.ws, {
          type: 'game:event',
          stateVersion: room.stateVersion,
          event: projectVisualEventForSeat(event, s.absSeat, seatCount),
          state: projectGameStateForSeat(room.serverState, s.absSeat),
        });
      }
    }
  }

  private broadcastTimers(room: OnlineRoom): void {
    for (const s of room.seats) {
      if (s.kind === 'human' && s.ws && s.connection === 'connected') {
        safeSend(s.ws, {
          type: 'game:timer',
          stateVersion: room.stateVersion,
          timer: room.buildTimerInfoForSeat(s.absSeat),
          roundEndSync: room.buildRoundEndSyncForSeat(s.absSeat),
        });
      }
    }
  }

  private transferHostIfNeeded(room: OnlineRoom): boolean {
    const currentHost = room.seats[room.hostAbsSeat];
    if (
      currentHost &&
      currentHost.kind === 'human' &&
      currentHost.connection === 'connected'
    ) {
      return false;
    }
    const nextHost = room.seats.find(
      (s) => s.kind === 'human' && s.connection === 'connected',
    );
    if (!nextHost) return false;
    room.hostAbsSeat = nextHost.absSeat;
    nextHost.ready = true;
    return true;
  }

  private detachSocketFromCurrentRoom(ws: WebSocket, explicitLeave: boolean): void {
    const rec = this.recoverySockets.get(ws);
    if (rec) {
      this.recoverySockets.delete(ws);
      const r = this.rooms.get(rec.roomCode);
      if (r && r.pendingRecoveries.delete(rec.requestId)) {
        this.broadcastRoomState(r);
      }
    }

    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    this.socketBindings.delete(ws);

    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed) return;
    const seat = room.seats[binding.absSeat];
    if (!seat || seat.ws !== ws) return;

    seat.ws = null;

    if (room.phase === 'lobby' || room.phase === 'finished') {
      // In lobby/finished: immediately free seat back to CPU backfill
      seat.kind = 'cpu';
      seat.name = DEFAULT_CPU_NAMES[seat.absSeat];
      seat.ready = false;
      seat.connection = 'cpu';
      seat.seatToken = null;
      if (seat.graceTimer) {
        clearTimeout(seat.graceTimer);
        seat.graceTimer = null;
      }

      if (room.getConnectedHumanCount() === 0) {
        this.destroyRoom(room);
        return;
      }

      this.transferHostIfNeeded(room);
      room.touchHumanActivity();
      this.broadcastRoomState(room);
      return;
    }

    // Playing phase
    if (explicitLeave) {
      // Explicit leave mid-match: immediately switch to CPU takeover & transfer host
      if (seat.graceTimer) {
        clearTimeout(seat.graceTimer);
        seat.graceTimer = null;
      }
      seat.connection = 'cpu_takeover';
      seat.seatToken = null;
      this.transferHostIfNeeded(room);
      room.updateDisconnectedTracker();
      this.broadcastRoomState(room);
      this.triggerImmediateCpuTakeoverIfWaiting(room, seat.absSeat, true);
      this.checkRoundEndReadyProgress(room);
      return;
    }

    // Unexpected disconnect mid-match: enter grace_wait (15s), then transition to cpu_takeover
    seat.connection = 'grace_wait';
    room.updateDisconnectedTracker();
    this.broadcastRoomState(room);

    if (seat.graceTimer) clearTimeout(seat.graceTimer);
    seat.graceTimer = setTimeout(() => {
      seat.graceTimer = null;
      if (room.destroyed || seat.connection !== 'grace_wait') return;
      seat.connection = 'cpu_takeover';
      this.transferHostIfNeeded(room);
      room.updateDisconnectedTracker();
      this.broadcastRoomState(room);
      // Grace period already elapsed: immediately trigger CPU decision without extra delay
      this.triggerImmediateCpuTakeoverIfWaiting(room, seat.absSeat, true);
      this.checkRoundEndReadyProgress(room);
    }, this.graceWaitMs);
  }

  private handleSocketClose(ws: WebSocket): void {
    this.socketAlive.delete(ws);
    this.socketRateLimits.delete(ws);
    this.detachSocketFromCurrentRoom(ws, false);
  }

  private handleMessage(ws: WebSocket, msg: ClientToServerMessage): void {
    switch (msg.type) {
      case 'sys:pong':
        this.socketAlive.set(ws, true);
        return;
      case 'room:create':
        this.handleRoomCreate(ws, msg.nickname, msg.config);
        return;
      case 'room:join':
        this.handleRoomJoin(ws, msg.roomCode, msg.nickname);
        return;
      case 'room:reconnect':
        this.handleRoomReconnect(ws, msg.roomCode, msg.seatToken);
        return;
      case 'room:request_recovery':
        this.handleRequestRecovery(ws, msg.roomCode, msg.nickname);
        return;
      case 'room:respond_recovery':
        this.handleRespondRecovery(ws, msg.requestId, msg.approve);
        return;
      case 'room:leave':
        this.detachSocketFromCurrentRoom(ws, true);
        safeSend(ws, { type: 'room:left' });
        return;
      case 'room:update_config':
        this.handleUpdateConfig(ws, msg.config);
        return;
      case 'room:set_ready':
        if (typeof msg.ready !== 'boolean') {
          safeSend(ws, {
            type: 'room:error',
            code: 'INVALID_INPUT',
            message: '準備状態の形式が不正です',
          });
          return;
        }
        this.handleSetReady(ws, msg.ready);
        return;
      case 'room:start':
        this.handleStartMatch(ws);
        return;
      case 'room:rematch':
        this.handleRematch(ws);
        return;
      case 'game:action':
        this.handleGameAction(ws, msg.payload);
        return;
      case 'game:prefs':
        this.handleGamePrefs(ws, msg.prefs);
        return;
      case 'game:round_ready':
        this.handleRoundReady(ws);
        return;
    }
  }

  private handleRoomCreate(
    ws: WebSocket,
    rawNickname: string,
    rawConfig?: Partial<OnlineRoomConfig>,
  ): void {
    if (
      typeof rawNickname !== 'string' ||
      (rawConfig !== undefined && !isPlainObject(rawConfig))
    ) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: 'ルーム作成パラメータの形式が不正です',
      });
      return;
    }
    const nickname = sanitizeNickname(rawNickname);
    if (!nickname) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: 'ニックネームを入力してください（1〜12文字）',
      });
      return;
    }
    if (this.rooms.size >= this.maxRooms) {
      safeSend(ws, {
        type: 'room:error',
        code: 'SERVER_FULL',
        message: '現在ルーム数が上限に達しています。しばらくしてからお試しください',
      });
      return;
    }

    this.detachSocketFromCurrentRoom(ws, true);
    const code = generateRoomCode(new Set(this.rooms.keys()));
    const config = validateRoomConfig(DEFAULT_ONLINE_ROOM_CONFIG, rawConfig);
    const room = new OnlineRoom(code, nickname, ws, config);
    this.rooms.set(code, room);
    this.socketBindings.set(ws, { roomCode: code, absSeat: 0 });

    safeSend(ws, {
      type: 'room:joined',
      roomCode: code,
      seatToken: room.seats[0].seatToken!,
      nickname,
      room: room.buildClientRoomState(0, this.publicUrl),
    });
  }

  private handleRoomJoin(ws: WebSocket, rawCode: string, rawNickname: string): void {
    if (typeof rawCode !== 'string' || typeof rawNickname !== 'string') {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '参加リクエストの形式が不正です',
      });
      return;
    }
    const code = normalizeRoomCode(rawCode);
    const nickname = sanitizeNickname(rawNickname);
    if (!isValidRoomCode(code)) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '合言葉は6文字の英数字で入力してください',
      });
      return;
    }
    if (!nickname) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: 'ニックネームを入力してください（1〜12文字）',
      });
      return;
    }

    const room = this.rooms.get(code);
    if (!room || room.destroyed) {
      safeSend(ws, {
        type: 'room:error',
        code: 'ROOM_NOT_FOUND',
        message: '指定された合言葉のルームが見つかりません',
      });
      return;
    }

    if (room.phase !== 'lobby') {
      safeSend(ws, {
        type: 'room:error',
        code: 'MATCH_IN_PROGRESS',
        message: '対局進行中のため参加できません',
      });
      return;
    }

    if (room.hasDuplicateNickname(nickname)) {
      safeSend(ws, {
        type: 'room:error',
        code: 'DUPLICATE_NICKNAME',
        message: '同じニックネームのプレイヤーがすでに在室しています',
      });
      return;
    }

    const freeSeat = room.seats.find((s) => s.kind === 'cpu');
    if (!freeSeat) {
      safeSend(ws, {
        type: 'room:error',
        code: 'ROOM_FULL',
        message: `このルームは満席（${room.seats.length}人）です`,
      });
      return;
    }

    this.detachSocketFromCurrentRoom(ws, true);
    freeSeat.kind = 'human';
    freeSeat.name = nickname;
    freeSeat.ready = false;
    freeSeat.connection = 'connected';
    freeSeat.ws = ws;
    freeSeat.seatToken = generateSeatToken();
    freeSeat.prefs = { noCall: false, autoWin: false, autoTsumogiri: false };
    this.socketBindings.set(ws, { roomCode: code, absSeat: freeSeat.absSeat });
    room.touchHumanActivity();

    safeSend(ws, {
      type: 'room:joined',
      roomCode: code,
      seatToken: freeSeat.seatToken,
      nickname,
      room: room.buildClientRoomState(freeSeat.absSeat, this.publicUrl),
    });
    this.broadcastRoomState(room);
  }

  private handleRoomReconnect(ws: WebSocket, rawCode: string, seatToken: string): void {
    if (typeof rawCode !== 'string' || typeof seatToken !== 'string') {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '再接続リクエストの形式が不正です',
      });
      return;
    }
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code) || seatToken.length < 16) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_TOKEN',
        message: '再接続トークンが無効です',
      });
      return;
    }
    const room = this.rooms.get(code);
    if (!room || room.destroyed) {
      safeSend(ws, {
        type: 'room:error',
        code: 'ROOM_NOT_FOUND',
        message: 'ルームはすでに終了しています',
      });
      return;
    }

    const seat = room.seats.find(
      (s) => s.kind === 'human' && tokensEqual(s.seatToken, seatToken),
    );
    if (!seat) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_TOKEN',
        message: '再接続の認証に失敗しました',
      });
      return;
    }

    this.detachSocketFromCurrentRoom(ws, false);

    // Cleanly detach any stale socket bound to this seat
    if (seat.ws && seat.ws !== ws) {
      const oldWs = seat.ws;
      this.socketBindings.delete(oldWs);
      seat.ws = null;
      try {
        oldWs.close(4001, 'Replaced by reconnect');
      } catch {
        // ignore
      }
    }

    if (seat.graceTimer) {
      clearTimeout(seat.graceTimer);
      seat.graceTimer = null;
    }

    seat.ws = ws;
    seat.connection = 'connected';
    this.socketBindings.set(ws, { roomCode: code, absSeat: seat.absSeat });
    room.touchHumanActivity();

    for (const [reqId, req] of Array.from(room.pendingRecoveries.entries())) {
      if (req.targetAbsSeat === seat.absSeat) {
        room.pendingRecoveries.delete(reqId);
        this.recoverySockets.delete(req.ws);
        safeSend(req.ws, {
          type: 'room:recovery_denied',
          message: '本人が元のセッションから再接続しました',
        });
      }
    }

    safeSend(ws, {
      type: 'room:joined',
      roomCode: code,
      seatToken: seat.seatToken!,
      nickname: seat.name,
      room: room.buildClientRoomState(seat.absSeat, this.publicUrl),
    });

    this.broadcastRoomState(room);
    if (room.phase === 'playing' || room.phase === 'finished') {
      this.sendSnapshotToSeat(room, seat.absSeat);
    }
  }

  private handleRequestRecovery(ws: WebSocket, rawCode: string, rawNickname: string): void {
    if (typeof rawCode !== 'string' || typeof rawNickname !== 'string') {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '復帰申請の形式が不正です',
      });
      return;
    }
    const code = normalizeRoomCode(rawCode);
    const nickname = sanitizeNickname(rawNickname);
    if (!isValidRoomCode(code) || !nickname) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '合言葉およびニックネームを正しく入力してください',
      });
      return;
    }
    const room = this.rooms.get(code);
    if (!room || room.destroyed) {
      safeSend(ws, {
        type: 'room:error',
        code: 'ROOM_NOT_FOUND',
        message: '指定されたルームが見つかりません',
      });
      return;
    }
    if (room.phase !== 'playing') {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '対局中のルームのみ復帰申請が可能です',
      });
      return;
    }
    const target = room.seats.find(
      (s) =>
        s.kind === 'human' &&
        s.name.toLowerCase() === nickname.toLowerCase() &&
        (s.connection === 'grace_wait' || s.connection === 'cpu_takeover'),
    );
    if (!target) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '一致する離脱中の席が見つかりません',
      });
      return;
    }
    if (room.getConnectedHumanCount() === 0) {
      safeSend(ws, {
        type: 'room:error',
        code: 'NOT_HOST',
        message: '承認できるホストが在室していません',
      });
      return;
    }

    // Cancel any prior pending request from this socket
    const prev = this.recoverySockets.get(ws);
    if (prev) {
      this.rooms.get(prev.roomCode)?.pendingRecoveries.delete(prev.requestId);
      this.recoverySockets.delete(ws);
    }

    if (room.pendingRecoveries.size >= this.maxPendingRecoveriesPerRoom) {
      safeSend(ws, {
        type: 'room:error',
        code: 'RATE_LIMIT',
        message: '復帰申請の保留件数が上限に達しています。しばらくしてからお試しください',
      });
      return;
    }

    const requestId = crypto.randomBytes(10).toString('hex');
    room.pendingRecoveries.set(requestId, {
      requestId,
      nickname: target.name,
      targetAbsSeat: target.absSeat,
      ws,
      createdAt: Date.now(),
    });
    this.recoverySockets.set(ws, { roomCode: code, requestId });

    safeSend(ws, {
      type: 'room:recovery_pending',
      roomCode: code,
      nickname: target.name,
      message: 'ホストの承認を待っています…',
    });
    this.broadcastRoomState(room);
  }

  private handleRespondRecovery(ws: WebSocket, requestId: string, approve: boolean): void {
    if (typeof requestId !== 'string' || !requestId || typeof approve !== 'boolean') {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '復帰応答パラメータの形式が不正です',
      });
      return;
    }
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed) return;
    if (binding.absSeat !== room.hostAbsSeat) {
      safeSend(ws, {
        type: 'room:error',
        code: 'NOT_HOST',
        message: 'ホストのみ承認できます',
      });
      return;
    }

    const req = room.pendingRecoveries.get(requestId);
    if (!req) return;
    room.pendingRecoveries.delete(requestId);
    this.recoverySockets.delete(req.ws);
    room.touchHumanActivity();

    if (!approve) {
      safeSend(req.ws, {
        type: 'room:recovery_denied',
        message: 'ホストにより席復帰が拒否されました',
      });
      this.broadcastRoomState(room);
      return;
    }

    const target = room.seats[req.targetAbsSeat];
    if (
      !target ||
      target.kind !== 'human' ||
      target.connection === 'connected' ||
      req.ws.readyState !== 1
    ) {
      safeSend(req.ws, {
        type: 'room:recovery_denied',
        message: '対象の席へ復帰できませんでした',
      });
      this.broadcastRoomState(room);
      return;
    }

    // Prevent ghost socket bindings if applicant socket was connected to another room
    this.detachSocketFromCurrentRoom(req.ws, true);

    if (target.ws && target.ws !== req.ws) {
      const oldWs = target.ws;
      this.socketBindings.delete(oldWs);
      target.ws = null;
      try {
        oldWs.close(4001, 'Replaced by recovery');
      } catch {
        // ignore
      }
    }

    if (target.graceTimer) {
      clearTimeout(target.graceTimer);
      target.graceTimer = null;
    }

    // Rotate seatToken on host-approved recovery, revoking any prior token
    target.seatToken = generateSeatToken();
    target.ws = req.ws;
    target.connection = 'connected';
    this.socketBindings.set(req.ws, { roomCode: room.code, absSeat: target.absSeat });

    safeSend(req.ws, {
      type: 'room:joined',
      roomCode: room.code,
      seatToken: target.seatToken,
      nickname: target.name,
      room: room.buildClientRoomState(target.absSeat, this.publicUrl),
    });
    this.broadcastRoomState(room);
    this.sendSnapshotToSeat(room, target.absSeat);
  }

  private handleUpdateConfig(ws: WebSocket, patch: Partial<OnlineRoomConfig>): void {
    if (!isPlainObject(patch)) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: 'ルール設定の形式が不正です',
      });
      return;
    }
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed || room.phase !== 'lobby') return;
    if (binding.absSeat !== room.hostAbsSeat) {
      safeSend(ws, {
        type: 'room:error',
        code: 'NOT_HOST',
        message: 'ルール変更はホストのみ可能です',
      });
      return;
    }
    const nextConfig = validateRoomConfig(room.config, patch);
    if (nextConfig.playerCount !== room.config.playerCount) {
      if (nextConfig.playerCount === 3) {
        if (room.getHumanCount() > 3) {
          safeSend(ws, {
            type: 'room:error',
            code: 'INVALID_INPUT',
            message: '現在4人参加中のため三人麻雀に変更できません',
          });
          return;
        }
        // Compact human seats into 0..2 and fill remainder with CPU seats
        const hostSeatRef = room.seats[room.hostAbsSeat];
        const humanSeats = room.seats.filter((s) => s.kind === 'human');
        const oldIndexToNew = new Map<number, number>();
        const nextSeats: InternalSeat[] = [];
        for (let idx = 0; idx < 3; idx++) {
          const existingHuman = humanSeats[idx];
          if (existingHuman) {
            oldIndexToNew.set(existingHuman.absSeat, idx);
            existingHuman.absSeat = idx;
            existingHuman.ready = existingHuman === hostSeatRef;
            if (existingHuman.ws) {
              this.socketBindings.set(existingHuman.ws, { roomCode: room.code, absSeat: idx });
            }
            nextSeats.push(existingHuman);
          } else {
            nextSeats.push({
              absSeat: idx,
              kind: 'cpu',
              name: DEFAULT_CPU_NAMES[idx],
              ready: false,
              connection: 'cpu',
              ws: null,
              seatToken: null,
              graceTimer: null,
              prefs: { noCall: false, autoWin: false, autoTsumogiri: false },
            });
          }
        }
        room.seats = nextSeats;
        room.hostAbsSeat = hostSeatRef.absSeat;
        for (const req of room.pendingRecoveries.values()) {
          const mapped = oldIndexToNew.get(req.targetAbsSeat);
          if (mapped !== undefined) req.targetAbsSeat = mapped;
        }
      } else {
        // Expand 3 -> 4: append 4th CPU seat and reset non-host guest ready flags
        while (room.seats.length < 4) {
          const idx = room.seats.length;
          room.seats.push({
            absSeat: idx,
            kind: 'cpu',
            name: DEFAULT_CPU_NAMES[idx],
            ready: false,
            connection: 'cpu',
            ws: null,
            seatToken: null,
            graceTimer: null,
            prefs: { noCall: false, autoWin: false, autoTsumogiri: false },
          });
        }
        for (const s of room.seats) {
          if (s.kind === 'human') {
            s.ready = s.absSeat === room.hostAbsSeat;
          }
        }
      }
    }
    room.config = nextConfig;
    room.touchHumanActivity();
    this.broadcastRoomState(room);
  }

  private handleSetReady(ws: WebSocket, ready: boolean): void {
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed || room.phase !== 'lobby') return;
    const seat = room.seats[binding.absSeat];
    if (!seat || seat.kind !== 'human') return;
    seat.ready = binding.absSeat === room.hostAbsSeat ? true : ready;
    room.touchHumanActivity();
    this.broadcastRoomState(room);
  }

  private handleStartMatch(ws: WebSocket): void {
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed || room.phase !== 'lobby') return;
    if (binding.absSeat !== room.hostAbsSeat) {
      safeSend(ws, {
        type: 'room:error',
        code: 'NOT_HOST',
        message: '対局開始はホストのみ実行できます',
      });
      return;
    }
    if (!room.canStartMatch()) {
      safeSend(ws, {
        type: 'room:error',
        code: 'NOT_READY',
        message: 'すべての参加者が準備完了になるまで開始できません',
      });
      return;
    }

    room.touchHumanActivity();

    // Optional seat shuffle (re-mapping hostAbsSeat and socket bindings)
    if (room.config.shuffleSeats) {
      const hostSeatRef = room.seats[room.hostAbsSeat];
      const shuffled = room.seats.slice();
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        const tmp = shuffled[i];
        shuffled[i] = shuffled[j];
        shuffled[j] = tmp;
      }
      shuffled.forEach((seat, idx) => {
        seat.absSeat = idx;
        if (seat.kind === 'cpu') {
          seat.name = DEFAULT_CPU_NAMES[idx];
        }
        if (seat.ws) {
          this.socketBindings.set(seat.ws, { roomCode: room.code, absSeat: idx });
        }
      });
      room.seats = shuffled;
      room.hostAbsSeat = hostSeatRef.absSeat;
    }

    this.startOnlineMatchSession(room);
  }

  private handleRematch(ws: WebSocket): void {
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed || room.phase !== 'finished') return;
    if (binding.absSeat !== room.hostAbsSeat) {
      safeSend(ws, {
        type: 'room:error',
        code: 'NOT_HOST',
        message: '再戦はホストのみ開始できます',
      });
      return;
    }

    room.clearAllTimersAndEngine();
    room.phase = 'lobby';
    room.serverState = null;
    for (const s of room.seats) {
      if (s.kind === 'human' && s.connection !== 'connected') {
        s.kind = 'cpu';
        s.name = DEFAULT_CPU_NAMES[s.absSeat];
        s.connection = 'cpu';
        s.seatToken = null;
        s.ready = false;
      } else if (s.kind === 'human') {
        s.ready = s.absSeat === room.hostAbsSeat;
      }
    }
    room.touchHumanActivity();
    this.broadcastRoomState(room);
  }

  private handleGamePrefs(ws: WebSocket, patch: Partial<SeatPrefs>): void {
    if (!isPlainObject(patch)) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: '設定データの形式が不正です',
      });
      return;
    }
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed) return;
    const seat = room.seats[binding.absSeat];
    if (!seat || seat.kind !== 'human') return;
    if (typeof patch.noCall === 'boolean') seat.prefs.noCall = patch.noCall;
    if (typeof patch.autoWin === 'boolean') seat.prefs.autoWin = patch.autoWin;
    if (typeof patch.autoTsumogiri === 'boolean') {
      seat.prefs.autoTsumogiri = patch.autoTsumogiri;
    }
    room.touchHumanActivity();
    safeSend(ws, {
      type: 'room:state',
      room: room.buildClientRoomState(seat.absSeat, this.publicUrl),
    });

    if (room.phase !== 'playing' || seat.connection !== 'connected') return;

    if (room.activeSelfPrompt && room.activeSelfPrompt.seat === seat.absSeat) {
      const legal = room.activeSelfPrompt.legal;
      if (seat.prefs.autoWin && legal.canTsumo) {
        this.resolveActiveSelfPrompt(room, seat.absSeat, { type: 'tsumo' });
        return;
      }
      if (
        seat.prefs.autoTsumogiri &&
        !legal.canTsumo &&
        !room.serverState?.isFromCall &&
        !legal.canKyushu &&
        !legal.canKita
      ) {
        const drawn = room.serverState?.players[seat.absSeat]?.drawnTile;
        const tile =
          (drawn && legal.discards.find((d) => d.uid === drawn.uid)) ??
          legal.discards[legal.discards.length - 1];
        if (tile) {
          this.resolveActiveSelfPrompt(room, seat.absSeat, { type: 'discard', tile });
        }
      }
      return;
    }

    if (
      room.activeClaimPrompt &&
      room.activeClaimPrompt.resolver.hasPendingSeat(seat.absSeat)
    ) {
      const entry = room.activeClaimPrompt.resolver.entries.get(seat.absSeat);
      if (!entry) return;
      if (seat.prefs.autoWin && entry.options.canRon) {
        this.submitActiveClaimAction(room, seat.absSeat, { type: 'ron' });
      } else if (seat.prefs.noCall && !entry.options.canRon) {
        this.submitActiveClaimAction(room, seat.absSeat, { type: 'pass' });
      }
    }
  }

  // ==========================================================================
  // 4. OnlineMatchSession — Authoritative Engine + Timers + Parallel Claims
  // ==========================================================================

  private startOnlineMatchSession(room: OnlineRoom): void {
    room.clearAllTimersAndEngine();
    room.phase = 'playing';
    room.stateVersion = 0;
    room.promptSeq = 0;

    const seed = crypto.randomInt(1, 0x7fffffff);
    const names = room.seats.map((s) => s.name);
    const serverState: ServerGameState = createGameState({
      seed,
      rules: { playerCount: room.config.playerCount, mode: room.config.mode },
      names,
      allCpu: false,
      aiLevel: room.config.cpuLevel,
    });
    for (let i = 0; i < room.seats.length; i++) {
      serverState.players[i].isHuman = room.seats[i].kind === 'human';
    }
    room.serverState = serverState;

    const engine = new GameEngine(serverState, {
      headless: false,
      cpuDelayMs: this.cpuDelayMs,
      riichiAutoDiscardMs: this.riichiAutoDiscardMs,
      yieldToEventLoop: true,
      isHumanSeat: (seat) => {
        const s = room.seats[seat];
        return (
          !!s &&
          s.kind === 'human' &&
          (s.connection === 'connected' || s.connection === 'grace_wait')
        );
      },
      isNoCallForSeat: (seat) => !!room.seats[seat]?.prefs.noCall,
      isAutoTsumogiriForSeat: (seat) => !!room.seats[seat]?.prefs.autoTsumogiri,
      isAutoWinForSeat: (seat) => !!room.seats[seat]?.prefs.autoWin,
      onRender: (_st, extra) => {
        if (room.destroyed) return;
        if (extra.event === 'round_start') {
          this.broadcastSnapshot(room);
        }
      },
      onAnimate: async (event) => {
        if (room.destroyed) return;
        if (event.type === 'round_end') return; // handled in onRoundEnd with sync payload
        this.broadcastVisualEvent(room, event);
        if (this.eventPaceMs > 0) {
          const pace =
            event.type === 'call_banner' || event.type === 'riichi' || event.type === 'riichi_declare'
              ? Math.round(this.eventPaceMs * 1.4)
              : event.type === 'discard'
                ? this.eventPaceMs
                : Math.round(this.eventPaceMs * 0.45);
          await sleepMs(pace);
        }
      },
      onSelfPrompt: (st, seat, legal) => this.runServerSelfPrompt(room, st, seat, legal),
      onParallelClaimPrompt: (st, candidates, kind) =>
        this.runServerParallelClaimPrompt(room, st, candidates, kind),
      onRoundEnd: (st, result) => this.runServerRoundEndSync(room, st, result),
      onGameEnd: () => {
        if (room.destroyed) return;
        room.stopTimerBroadcast();
        room.phase = 'finished';
        room.stateVersion++;
        for (const s of room.seats) {
          if (s.kind === 'human' && s.ws && s.connection === 'connected' && room.serverState) {
            safeSend(s.ws, {
              type: 'game:over',
              stateVersion: room.stateVersion,
              state: projectGameStateForSeat(room.serverState, s.absSeat),
              room: room.buildClientRoomState(s.absSeat, this.publicUrl),
            });
          }
        }
      },
    });

    room.engine = engine;
    room.startTimerBroadcast(() => {
      if (room.destroyed) return;
      if (room.activeSelfPrompt || room.activeClaimPrompt || room.activeRoundEndWait) {
        this.broadcastTimers(room);
      }
    });

    this.broadcastRoomState(room);

    void engine.runGame().catch(() => {
      // Engine aborted or ended unexpectedly; clean up safely
      if (!room.destroyed && room.phase === 'playing') {
        this.destroyRoom(room, '対局処理でエラーが発生しました');
      }
    });
  }

  private runServerSelfPrompt(
    room: OnlineRoom,
    st: GameState,
    seat: number,
    legal: SelfLegalActions,
  ): Promise<SelfAction> {
    return new Promise((resolve) => {
      if (room.destroyed) {
        resolve({ type: '__ABORT__' });
        return;
      }

      // Double-check if seat already transitioned to cpu_takeover before prompt opened
      const seatObj = room.seats[seat];
      if (!seatObj || seatObj.connection === 'cpu_takeover' || seatObj.kind === 'cpu') {
        resolve(decideSelfAction(st, seat, legal));
        return;
      }

      const seq = ++room.promptSeq;
      const durationMs = room.config.turnTimerSec * 1000;
      const deadlineMs = Date.now() + durationMs;

      const timer = setTimeout(() => {
        if (!room.activeSelfPrompt || room.activeSelfPrompt.promptSeq !== seq) return;
        // Synchronous cancellation & seq increment blocks any racing client message
        room.promptSeq++;
        const active = room.activeSelfPrompt;
        room.activeSelfPrompt = null;
        this.sendPromptClearToSeat(room, seat);
        this.broadcastTimers(room);

        const p = st.players[seat];
        const fallbackTile = p.drawnTile || legal.discards[legal.discards.length - 1];
        active.resolve({ type: 'discard', tile: fallbackTile });
      }, durationMs);

      room.activeSelfPrompt = {
        promptSeq: seq,
        seat,
        legal,
        deadlineMs,
        durationMs,
        timer,
        resolve,
      };

      // Broadcast timer to all seats and send self prompt ONLY to acting seat
      this.broadcastTimers(room);
      if (seatObj.ws && seatObj.connection === 'connected') {
        safeSend(seatObj.ws, {
          type: 'game:prompt',
          stateVersion: room.stateVersion,
          prompt: projectSelfPrompt(seq, legal, durationMs, durationMs),
        });
      }
    });
  }

  private runServerParallelClaimPrompt(
    room: OnlineRoom,
    st: GameState,
    candidates: ParallelClaimCandidate[],
    kind: ClaimPromptKind,
  ): Promise<Map<number, ClaimAction>> {
    return new Promise((resolve) => {
      if (room.destroyed) {
        const aborted = new Map<number, ClaimAction>();
        for (const c of candidates) aborted.set(c.seat, { type: '__ABORT__' });
        resolve(aborted);
        return;
      }

      const resolver = new ParallelClaimResolver(candidates);

      // Step 1: Immediately evaluate CPU seats, cpu_takeover seats, autoWin seats, and noCall seats
      for (const c of candidates) {
        const s = room.seats[c.seat];
        const isHumanActive =
          s && s.kind === 'human' && (s.connection === 'connected' || s.connection === 'grace_wait');

        if (!isHumanActive) {
          const cpuAct = decideClaimAction(st, c.seat, c.options);
          resolver.submit(c.seat, cpuAct);
          continue;
        }

        if (c.options.canRon && s.prefs.autoWin) {
          resolver.submit(c.seat, { type: 'ron' });
          continue;
        }

        // Server-side noCall auto-pass prevents network timing leaks!
        if (s.prefs.noCall && !c.options.canRon) {
          resolver.submit(c.seat, { type: 'pass' });
          continue;
        }
      }

      if (resolver.canResolveNow()) {
        resolve(resolver.finalizeWithPasses());
        return;
      }

      // Step 2: Build indexed options for all remaining human claim candidates
      const seq = ++room.promptSeq;
      const durationMs = this.claimTimerMs;
      const deadlineMs = Date.now() + durationMs;
      const optionMaps = new Map<
        number,
        Map<string, { type: 'pon' | 'minkan' | 'chi'; tiles: Tile[] }>
      >();
      const clientPrompts = new Map<number, ClientPromptPayload>();

      const pendingSeats = resolver.getPendingSeats();
      for (const absSeat of pendingSeats) {
        const entry = resolver.entries.get(absSeat)!;
        const { clientOptions, optionMap } = buildIndexedClaimOptions(entry.options);
        optionMaps.set(absSeat, optionMap);
        clientPrompts.set(
          absSeat,
          projectClaimPrompt(seq, clientOptions, durationMs, durationMs),
        );
      }

      const timer = setTimeout(() => {
        if (!room.activeClaimPrompt || room.activeClaimPrompt.promptSeq !== seq) return;
        room.promptSeq++;
        const active = room.activeClaimPrompt;
        room.activeClaimPrompt = null;
        for (const s of active.clientPrompts.keys()) {
          this.sendPromptClearToSeat(room, s);
        }
        this.broadcastTimers(room);
        active.resolve(active.resolver.finalizeWithPasses());
      }, durationMs);

      room.activeClaimPrompt = {
        promptSeq: seq,
        kind,
        resolver,
        optionMaps,
        clientPrompts,
        deadlineMs,
        durationMs,
        timer,
        resolve,
      };

      this.broadcastTimers(room);
      for (const [absSeat, prompt] of clientPrompts.entries()) {
        const s = room.seats[absSeat];
        if (s && s.ws && s.connection === 'connected') {
          safeSend(s.ws, {
            type: 'game:prompt',
            stateVersion: room.stateVersion,
            prompt,
          });
        }
      }
    });
  }

  private runServerRoundEndSync(
    room: OnlineRoom,
    _st: GameState,
    result: RoundResult,
  ): Promise<void> {
    return new Promise((resolve) => {
      if (room.destroyed) {
        resolve();
        return;
      }
      const durationMs =
        this.roundEndTimeoutOverrideMs ?? resolveRoundAdvanceTimeoutMs(result);
      const deadlineMs = Date.now() + durationMs;
      const readySeats = new Set<number>();

      const timer = setTimeout(() => {
        if (!room.activeRoundEndWait) return;
        const w = room.activeRoundEndWait;
        room.activeRoundEndWait = null;
        this.broadcastTimers(room);
        w.resolve();
      }, durationMs);

      room.activeRoundEndWait = {
        readySeats,
        deadlineMs,
        durationMs,
        timer,
        resolve,
      };

      room.stateVersion++;
      const seatCount = room.seats.length;
      for (const s of room.seats) {
        if (s.kind === 'human' && s.ws && s.connection === 'connected' && room.serverState) {
          safeSend(s.ws, {
            type: 'game:round_end',
            stateVersion: room.stateVersion,
            state: projectGameStateForSeat(room.serverState, s.absSeat),
            result: projectRoundResultForSeat(result, s.absSeat, seatCount)!,
            roundEndSync: room.buildRoundEndSyncForSeat(s.absSeat)!,
          });
        }
      }

      // If no connected humans remain at round end, advance after short pause (GC will handle 3m)
      if (room.getConnectedHumanCount() === 0) {
        clearTimeout(timer);
        room.activeRoundEndWait.timer = setTimeout(() => {
          if (!room.activeRoundEndWait) return;
          const w = room.activeRoundEndWait;
          room.activeRoundEndWait = null;
          w.resolve();
        }, Math.min(durationMs, 800));
      }
    });
  }

  private handleRoundReady(ws: WebSocket): void {
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed || !room.activeRoundEndWait) return;
    room.touchHumanActivity();
    room.activeRoundEndWait.readySeats.add(binding.absSeat);
    this.checkRoundEndReadyProgress(room);
  }

  private checkRoundEndReadyProgress(room: OnlineRoom): void {
    const wait = room.activeRoundEndWait;
    if (!wait) return;
    const connectedHumans = room.seats.filter(
      (s) => s.kind === 'human' && s.connection === 'connected',
    );
    const allReady =
      connectedHumans.length > 0 &&
      connectedHumans.every((s) => wait.readySeats.has(s.absSeat));
    if (allReady) {
      clearTimeout(wait.timer);
      room.activeRoundEndWait = null;
      this.broadcastTimers(room);
      wait.resolve();
    } else {
      this.broadcastTimers(room);
    }
  }

  private sendPromptClearToSeat(room: OnlineRoom, absSeat: number): void {
    const s = room.seats[absSeat];
    if (s && s.ws && s.connection === 'connected') {
      safeSend(s.ws, {
        type: 'game:prompt',
        stateVersion: room.stateVersion,
        prompt: null,
      });
    }
  }

  private resolveActiveSelfPrompt(
    room: OnlineRoom,
    actorSeat: number,
    action: SelfAction,
  ): void {
    const active = room.activeSelfPrompt;
    if (!active || active.seat !== actorSeat) return;
    clearTimeout(active.timer);
    room.promptSeq++;
    room.activeSelfPrompt = null;
    this.sendPromptClearToSeat(room, actorSeat);
    this.broadcastTimers(room);
    active.resolve(action);
  }

  private submitActiveClaimAction(
    room: OnlineRoom,
    actorSeat: number,
    action: ClaimAction,
  ): void {
    const active = room.activeClaimPrompt;
    if (!active || !active.resolver.hasPendingSeat(actorSeat)) return;
    const resolved = active.resolver.submit(actorSeat, action);
    this.sendPromptClearToSeat(room, actorSeat);

    if (resolved) {
      clearTimeout(active.timer);
      room.promptSeq++;
      room.activeClaimPrompt = null;
      for (const ps of active.clientPrompts.keys()) {
        this.sendPromptClearToSeat(room, ps);
      }
      this.broadcastTimers(room);
      active.resolve(active.resolver.finalizeWithPasses());
    } else {
      this.broadcastTimers(room);
    }
  }

  private triggerImmediateCpuTakeoverIfWaiting(
    room: OnlineRoom,
    absSeat: number,
    immediate = false,
  ): void {
    if (room.destroyed || !room.serverState) return;
    const st = room.serverState;

    if (room.activeSelfPrompt && room.activeSelfPrompt.seat === absSeat) {
      const seq = room.activeSelfPrompt.promptSeq;
      const legal = room.activeSelfPrompt.legal;
      const runTakeoverSelf = () => {
        if (
          room.destroyed ||
          !room.activeSelfPrompt ||
          room.activeSelfPrompt.promptSeq !== seq
        ) {
          return;
        }
        const s = room.seats[absSeat];
        if (!s || s.connection !== 'cpu_takeover') return;
        this.resolveActiveSelfPrompt(room, absSeat, decideSelfAction(st, absSeat, legal));
      };
      if (immediate || this.cpuTakeoverTriggerDelayMs <= 0) {
        runTakeoverSelf();
      } else {
        setTimeout(runTakeoverSelf, this.cpuTakeoverTriggerDelayMs);
      }
      return;
    }

    if (
      room.activeClaimPrompt &&
      room.activeClaimPrompt.resolver.hasPendingSeat(absSeat)
    ) {
      const seq = room.activeClaimPrompt.promptSeq;
      const entry = room.activeClaimPrompt.resolver.entries.get(absSeat);
      if (!entry) return;
      const runTakeoverClaim = () => {
        if (
          room.destroyed ||
          !room.activeClaimPrompt ||
          room.activeClaimPrompt.promptSeq !== seq
        ) {
          return;
        }
        const s = room.seats[absSeat];
        if (!s || s.connection !== 'cpu_takeover') return;
        const cpuAct = decideClaimAction(st, absSeat, entry.options);
        this.submitActiveClaimAction(room, absSeat, cpuAct);
      };
      if (immediate || this.cpuTakeoverTriggerDelayMs <= 0) {
        runTakeoverClaim();
      } else {
        setTimeout(runTakeoverClaim, this.cpuTakeoverTriggerDelayMs);
      }
    }
  }

  private handleGameAction(ws: WebSocket, payload: ClientActionPayload): void {
    if (
      !isPlainObject(payload) ||
      typeof payload.promptSeq !== 'number' ||
      !Number.isFinite(payload.promptSeq) ||
      typeof payload.actionType !== 'string'
    ) {
      safeSend(ws, {
        type: 'room:error',
        code: 'INVALID_INPUT',
        message: 'アクションペイロードの形式が不正です',
      });
      return;
    }
    const binding = this.socketBindings.get(ws);
    if (!binding) return;
    const room = this.rooms.get(binding.roomCode);
    if (!room || room.destroyed || room.phase !== 'playing') return;

    const actorSeat = binding.absSeat;
    const seat = room.seats[actorSeat];
    if (!seat || seat.kind !== 'human' || seat.connection === 'cpu_takeover') return;
    room.touchHumanActivity();

    // Case 1: Active Self Prompt
    if (
      room.activeSelfPrompt &&
      room.activeSelfPrompt.promptSeq === payload.promptSeq &&
      room.activeSelfPrompt.seat === actorSeat
    ) {
      const legal = room.activeSelfPrompt.legal;
      const validated = this.validateSelfAction(payload, legal);
      if (!validated) return;

      this.resolveActiveSelfPrompt(room, actorSeat, validated);
      return;
    }

    // Case 2: Active Parallel Claim Prompt
    if (
      room.activeClaimPrompt &&
      room.activeClaimPrompt.promptSeq === payload.promptSeq &&
      room.activeClaimPrompt.resolver.hasPendingSeat(actorSeat)
    ) {
      const entry = room.activeClaimPrompt.resolver.entries.get(actorSeat);
      const optMap = room.activeClaimPrompt.optionMaps.get(actorSeat);
      if (!entry || !optMap) return;

      const validated = this.validateClaimAction(payload, entry.options, optMap);
      if (!validated) return;

      this.submitActiveClaimAction(room, actorSeat, validated);
    }
  }

  private validateSelfAction(
    payload: ClientActionPayload,
    legal: SelfLegalActions,
  ): SelfAction | null {
    switch (payload.actionType) {
      case 'tsumo':
        return legal.canTsumo ? { type: 'tsumo' } : null;
      case 'kyushu':
        return legal.canKyushu ? { type: 'kyushu' } : null;
      case 'kita':
        return legal.canKita ? { type: 'kita' } : null;
      case 'discard': {
        const tile = legal.discards.find((t) => t.uid === payload.tileUid);
        return tile ? { type: 'discard', tile } : null;
      }
      case 'riichi': {
        const tile = legal.riichiDiscards.find((t) => t.uid === payload.tileUid);
        return tile ? { type: 'riichi', tile } : null;
      }
      case 'ankan':
        return legal.ankans.includes(payload.tileId)
          ? { type: 'ankan', tileId: payload.tileId }
          : null;
      case 'kakan':
        return legal.kakans.includes(payload.tileId)
          ? { type: 'kakan', tileId: payload.tileId }
          : null;
      default:
        return null;
    }
  }

  private validateClaimAction(
    payload: ClientActionPayload,
    options: ClaimOptions,
    optionMap: Map<string, { type: 'pon' | 'minkan' | 'chi'; tiles: Tile[] }>,
  ): ClaimAction | null {
    switch (payload.actionType) {
      case 'pass':
        return { type: 'pass' };
      case 'ron':
        return options.canRon ? { type: 'ron' } : null;
      case 'pon':
      case 'minkan':
      case 'chi': {
        const opt = optionMap.get(payload.optionId);
        if (!opt || opt.type !== payload.actionType) return null;
        return { type: opt.type, tiles: opt.tiles };
      }
      default:
        return null;
    }
  }
}
