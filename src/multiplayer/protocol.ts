import type { GameMode, GameState, RoundResult, Tile } from '../mahjong/rules.ts';
import type { ClaimOptions, SelfLegalActions } from '../mahjong/advisor.ts';
import type { VisualEvent } from '../mahjong/engine.ts';

// ============================================================================
// 1. Shared Constants & Sanitizers (Node & Browser Safe)
// ============================================================================

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const NICKNAME_MAX_LENGTH = 12;
export const MAX_WS_PAYLOAD_BYTES = 16 * 1024;
export const TURN_TIMER_OPTIONS = [15, 20, 30] as const;
export type TurnTimerSec = (typeof TURN_TIMER_OPTIONS)[number];
export const CLAIM_TIMER_SEC = 10;

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;
export const DEFAULT_GRACE_WAIT_MS = 15_000;
export const DEFAULT_RIICHI_AUTO_DISCARD_MS = 600;
export const DEFAULT_ALL_DISCONNECTED_GC_MS = 3 * 60 * 1000;
export const DEFAULT_IDLE_ROOM_GC_MS = 15 * 60 * 1000;

export function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Strip control characters and collapse whitespace
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, NICKNAME_MAX_LENGTH);
}

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH);
}

export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (let i = 0; i < code.length; i++) {
    if (!ROOM_CODE_ALPHABET.includes(code[i])) return false;
  }
  return true;
}

export function resolveRoundAdvanceTimeoutMs(result: RoundResult): number {
  if (result.type === 'draw') return 25_000;
  let maxHan = 0;
  let hasYakuman = false;
  for (const w of result.winners) {
    if (w.score.isYakuman) hasYakuman = true;
    if (w.score.han > maxHan) maxHan = w.score.han;
  }
  if (hasYakuman || maxHan >= 8) return 32_000; // 倍満〜役満
  if (maxHan >= 5) return 28_000; // 満貫・跳満
  return 25_000;
}

// ============================================================================
// 2. Strict Coordinate-Space Types (Server Absolute vs Client Relative)
// ============================================================================

export type ServerGameState = GameState & { readonly __viewSpace?: 'absolute' };

export type SerializableGameState = Omit<GameState, 'rng'>;

export interface ClientGameState extends SerializableGameState {
  readonly __viewSpace: 'relative';
  readonly viewerSeat: 0;
}

// ============================================================================
// 3. Room, Seat, Timer & Prompt Models
// ============================================================================

export type OnlineRoomPhase = 'lobby' | 'playing' | 'finished';

export type SeatConnectionStatus =
  | 'cpu'
  | 'connected'
  | 'grace_wait'
  | 'cpu_takeover';

export interface OnlineRoomConfig {
  playerCount: 3 | 4;
  mode: GameMode;
  cpuLevel: 1 | 2 | 3;
  turnTimerSec: TurnTimerSec;
  shuffleSeats: boolean;
}

export const DEFAULT_ONLINE_ROOM_CONFIG: OnlineRoomConfig = {
  playerCount: 4,
  mode: 'hanchan',
  cpuLevel: 2,
  turnTimerSec: 20,
  shuffleSeats: true,
};

export interface SeatPrefs {
  noCall: boolean;
  autoWin: boolean;
  autoTsumogiri: boolean;
}

export interface RoomSeatInfo {
  /** Viewer-relative seat index (0 = self, 1 = shimocha, 2 = toimen, 3 = kamicha) when sent to client */
  seat: number;
  /** Server absolute seat index (for lobby display consistency) */
  absSeat: number;
  kind: 'human' | 'cpu';
  name: string;
  isHost: boolean;
  ready: boolean;
  connection: SeatConnectionStatus;
}

export interface TurnTimerInfo {
  promptSeq: number;
  /** Viewer-relative active seats waiting for action (empty if none) */
  waitingSeats: number[];
  /** Milliseconds remaining from server reference */
  remainingMs: number;
  /** Total timer budget for progress bar */
  durationMs: number;
  kind: 'self' | 'claim' | 'round_end';
}

export interface IndexedClaimOption {
  optionId: string;
  tiles: Tile[];
}

export interface ClientClaimOptions {
  canRon: boolean;
  ronScore: ClaimOptions['ronScore'];
  ponOptions: IndexedClaimOption[];
  minkanOptions: IndexedClaimOption[];
  chiOptions: IndexedClaimOption[];
}

export type ClientPromptPayload =
  | {
      type: 'self';
      seat: 0;
      promptSeq: number;
      durationMs: number;
      remainingMs: number;
      legal: SelfLegalActions;
    }
  | {
      type: 'claim';
      seat: 0;
      promptSeq: number;
      durationMs: number;
      remainingMs: number;
      options: ClientClaimOptions;
    };

export interface RoundEndSyncState {
  readySeats: number[];
  totalHumans: number;
  myReady: boolean;
  remainingMs: number;
  durationMs: number;
}

export interface RecoveryRequestInfo {
  requestId: string;
  nickname: string;
  targetAbsSeat: number;
}

export interface ClientRoomState {
  roomCode: string;
  phase: OnlineRoomPhase;
  config: OnlineRoomConfig;
  myAbsSeat: number;
  isHost: boolean;
  canStart: boolean;
  connectedHumans: number;
  publicUrl: string | null;
  seats: RoomSeatInfo[];
  myPrefs: SeatPrefs;
  pendingRecoveryRequests: RecoveryRequestInfo[];
}

// ============================================================================
// 4. WebSocket Message Contracts (No Seat Parameter in Client Actions!)
// ============================================================================

export type ClientActionPayload =
  | { promptSeq: number; actionType: 'discard'; tileUid: number }
  | { promptSeq: number; actionType: 'riichi'; tileUid: number }
  | { promptSeq: number; actionType: 'tsumo' }
  | { promptSeq: number; actionType: 'kyushu' }
  | { promptSeq: number; actionType: 'kita' }
  | { promptSeq: number; actionType: 'ankan'; tileId: number }
  | { promptSeq: number; actionType: 'kakan'; tileId: number }
  | { promptSeq: number; actionType: 'ron' }
  | { promptSeq: number; actionType: 'pon'; optionId: string }
  | { promptSeq: number; actionType: 'minkan'; optionId: string }
  | { promptSeq: number; actionType: 'chi'; optionId: string }
  | { promptSeq: number; actionType: 'pass' };

export type ClientToServerMessage =
  | { type: 'room:create'; nickname: string; config?: Partial<OnlineRoomConfig> }
  | { type: 'room:join'; roomCode: string; nickname: string }
  | { type: 'room:reconnect'; roomCode: string; seatToken: string }
  | { type: 'room:request_recovery'; roomCode: string; nickname: string }
  | { type: 'room:respond_recovery'; requestId: string; approve: boolean }
  | { type: 'room:leave' }
  | { type: 'room:update_config'; config: Partial<OnlineRoomConfig> }
  | { type: 'room:set_ready'; ready: boolean }
  | { type: 'room:start' }
  | { type: 'room:rematch' }
  | { type: 'game:action'; payload: ClientActionPayload }
  | { type: 'game:prefs'; prefs: Partial<SeatPrefs> }
  | { type: 'game:round_ready' }
  | { type: 'sys:pong'; ts: number };

export type ServerToClientMessage =
  | {
      type: 'room:joined';
      roomCode: string;
      seatToken: string;
      nickname: string;
      room: ClientRoomState;
    }
  | {
      type: 'room:state';
      room: ClientRoomState;
    }
  | {
      type: 'room:recovery_pending';
      roomCode: string;
      nickname: string;
      message: string;
    }
  | {
      type: 'room:recovery_denied';
      message: string;
    }
  | {
      type: 'room:left';
      reason?: string;
    }
  | {
      type: 'game:snapshot';
      stateVersion: number;
      state: ClientGameState;
      room: ClientRoomState;
      timer: TurnTimerInfo | null;
      prompt: ClientPromptPayload | null;
      roundEndSync: RoundEndSyncState | null;
    }
  | {
      type: 'game:event';
      stateVersion: number;
      event: VisualEvent;
      state: ClientGameState;
    }
  | {
      type: 'game:prompt';
      stateVersion: number;
      prompt: ClientPromptPayload | null;
    }
  | {
      type: 'game:timer';
      stateVersion: number;
      timer: TurnTimerInfo | null;
      roundEndSync?: RoundEndSyncState | null;
    }
  | {
      type: 'game:round_end';
      stateVersion: number;
      state: ClientGameState;
      result: RoundResult;
      roundEndSync: RoundEndSyncState;
    }
  | {
      type: 'game:over';
      stateVersion: number;
      state: ClientGameState;
      room: ClientRoomState;
    }
  | {
      type: 'room:error';
      code:
        | 'INVALID_INPUT'
        | 'ROOM_NOT_FOUND'
        | 'ROOM_FULL'
        | 'DUPLICATE_NICKNAME'
        | 'MATCH_IN_PROGRESS'
        | 'INVALID_TOKEN'
        | 'NOT_HOST'
        | 'NOT_READY'
        | 'RATE_LIMIT'
        | 'SERVER_FULL';
      message: string;
    }
  | {
      type: 'sys:ping';
      ts: number;
    };

export function validateRoomConfig(
  current: OnlineRoomConfig,
  patch: Partial<OnlineRoomConfig> | undefined,
): OnlineRoomConfig {
  if (!patch) return { ...current };
  const playerCount: 3 | 4 =
    patch.playerCount === 3 || patch.playerCount === 4 ? patch.playerCount : current.playerCount;
  const mode: GameMode =
    patch.mode === 'tonpuu' || patch.mode === 'hanchan' ? patch.mode : current.mode;
  const cpuLevel: 1 | 2 | 3 =
    patch.cpuLevel === 1 || patch.cpuLevel === 2 || patch.cpuLevel === 3
      ? patch.cpuLevel
      : current.cpuLevel;
  const turnTimerSec: TurnTimerSec =
    patch.turnTimerSec === 15 || patch.turnTimerSec === 20 || patch.turnTimerSec === 30
      ? patch.turnTimerSec
      : current.turnTimerSec;
  const shuffleSeats =
    typeof patch.shuffleSeats === 'boolean' ? patch.shuffleSeats : current.shuffleSeats;
  return { playerCount, mode, cpuLevel, turnTimerSec, shuffleSeats };
}
