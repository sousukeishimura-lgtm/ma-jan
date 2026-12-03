import type {
  ClientActionPayload,
  ClientGameState,
  ClientPromptPayload,
  ClientRoomState,
  ClientToServerMessage,
  OnlineRoomConfig,
  RoundEndSyncState,
  SeatPrefs,
  ServerToClientMessage,
  TurnTimerInfo,
} from './protocol';
import type { RoundResult } from '../mahjong/rules';
import type { VisualEvent } from '../mahjong/engine';

// ============================================================================
// 1. SessionStorage Per-Tab Reconnect Persistence
// ============================================================================

const SESSION_STORAGE_KEY = 'mj4p_online_session_v1';

export interface SavedOnlineSession {
  roomCode: string;
  seatToken: string;
  nickname: string;
}

export function loadSavedOnlineSession(): SavedOnlineSession | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedOnlineSession>;
    if (
      parsed &&
      typeof parsed.roomCode === 'string' &&
      typeof parsed.seatToken === 'string' &&
      typeof parsed.nickname === 'string' &&
      parsed.roomCode.length > 0 &&
      parsed.seatToken.length >= 16
    ) {
      return {
        roomCode: parsed.roomCode,
        seatToken: parsed.seatToken,
        nickname: parsed.nickname,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveOnlineSession(session: SavedOnlineSession): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage errors
  }
}

export function clearSavedOnlineSession(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function buildWebSocketUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const proto = window.location.protocol;
  if (proto !== 'http:' && proto !== 'https:') {
    return null; // file:// standalone HTML
  }
  const wsProto = proto === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${window.location.host}/ws`;
}

export function buildInviteUrl(roomCode: string, publicUrl: string | null): {
  url: string;
  isLocalhostWarning: boolean;
} {
  const origin =
    publicUrl && /^https?:\/\//i.test(publicUrl)
      ? publicUrl.replace(/\/+$/, '')
      : typeof window !== 'undefined' && window.location.origin !== 'null'
        ? window.location.origin
        : '';
  const url = origin ? `${origin}/?room=${encodeURIComponent(roomCode)}` : `?room=${roomCode}`;
  const isLocalhostWarning =
    !publicUrl &&
    typeof window !== 'undefined' &&
    /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(window.location.hostname);
  return { url, isLocalhostWarning };
}

export interface OnlineServerConfigInfo {
  onlineAvailable: boolean;
  wsPath: string;
  publicUrl: string | null;
}

export async function fetchOnlineServerConfig(): Promise<OnlineServerConfigInfo> {
  if (
    typeof window === 'undefined' ||
    (window.location.protocol !== 'http:' && window.location.protocol !== 'https:')
  ) {
    return { onlineAvailable: false, wsPath: '/ws', publicUrl: null };
  }
  try {
    const res = await fetch('/api/online/config', { cache: 'no-store' });
    if (!res.ok) return { onlineAvailable: false, wsPath: '/ws', publicUrl: null };
    const data = (await res.json()) as Partial<OnlineServerConfigInfo>;
    return {
      onlineAvailable: !!data.onlineAvailable,
      wsPath: data.wsPath || '/ws',
      publicUrl: data.publicUrl ?? null,
    };
  } catch {
    return { onlineAvailable: false, wsPath: '/ws', publicUrl: null };
  }
}

// ============================================================================
// 2. WebSocket Client Adapter (Auto-Reconnect + stateVersion Ordering)
// ============================================================================

export type WsConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export const MAX_RECONNECT_ATTEMPTS = 10;

export interface OnlineClientCallbacks {
  onStatusChange?: (status: WsConnectionStatus) => void;
  onRoomJoined?: (room: ClientRoomState, session: SavedOnlineSession) => void;
  onRoomState?: (room: ClientRoomState) => void;
  onRoomLeft?: (reason?: string) => void;
  onRoomError?: (code: string, message: string) => void;
  onRecoveryPending?: (roomCode: string, nickname: string, message: string) => void;
  onRecoveryDenied?: (message: string) => void;
  onGameSnapshot?: (payload: {
    stateVersion: number;
    state: ClientGameState;
    room: ClientRoomState;
    timer: TurnTimerInfo | null;
    prompt: ClientPromptPayload | null;
    roundEndSync: RoundEndSyncState | null;
  }) => void;
  onGameEvent?: (payload: {
    stateVersion: number;
    event: VisualEvent;
    state: ClientGameState;
  }) => void;
  onGamePrompt?: (stateVersion: number, prompt: ClientPromptPayload | null) => void;
  onGameTimer?: (
    stateVersion: number,
    timer: TurnTimerInfo | null,
    roundEndSync?: RoundEndSyncState | null,
  ) => void;
  onRoundEnd?: (payload: {
    stateVersion: number;
    state: ClientGameState;
    result: RoundResult;
    roundEndSync: RoundEndSyncState;
  }) => void;
  onGameOver?: (payload: {
    stateVersion: number;
    state: ClientGameState;
    room: ClientRoomState;
  }) => void;
}

export class OnlineClientAdapter {
  private ws: WebSocket | null = null;
  private cb: OnlineClientCallbacks;
  private status: WsConnectionStatus = 'disconnected';
  private activeSession: SavedOnlineSession | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private manualClose = false;
  private lastStateVersion = 0;
  private pendingOnOpen: ClientToServerMessage[] = [];

  constructor(callbacks: OnlineClientCallbacks) {
    this.cb = callbacks;
  }

  getStatus(): WsConnectionStatus {
    return this.status;
  }

  getLastStateVersion(): number {
    return this.lastStateVersion;
  }

  resetStateVersion(): void {
    this.lastStateVersion = 0;
  }

  private setStatus(next: WsConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.cb.onStatusChange?.(next);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private ensureSocket(onReadyMsg?: ClientToServerMessage): boolean {
    const url = buildWebSocketUrl();
    if (!url) {
      this.cb.onRoomError?.(
        'OFFLINE_ENV',
        'この環境（単体HTMLなど）ではオンラインサーバーに接続できません。1人用対局をお楽しみください。',
      );
      return false;
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (onReadyMsg) this.sendRaw(onReadyMsg);
      return true;
    }

    if (onReadyMsg) {
      this.pendingOnOpen.push(onReadyMsg);
    }

    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return true;
    }

    this.manualClose = false;
    this.clearReconnectTimer();
    this.setStatus(this.activeSession ? 'reconnecting' : 'connecting');

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempts = 0;
        this.setStatus('connected');

        const queued = this.pendingOnOpen.splice(0, this.pendingOnOpen.length);
        if (queued.length > 0) {
          for (const m of queued) this.sendRaw(m);
        } else if (this.activeSession) {
          this.sendRaw({
            type: 'room:reconnect',
            roomCode: this.activeSession.roomCode,
            seatToken: this.activeSession.seatToken,
          });
        }
      };

      ws.onmessage = (evt) => {
        if (this.ws !== ws) return;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(evt.data)) as ServerToClientMessage;
        } catch {
          return;
        }
        this.handleServerMessage(msg);
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (this.manualClose || !this.activeSession) {
          this.pendingOnOpen = [];
          this.setStatus('disconnected');
          return;
        }
        this.scheduleAutoReconnect();
      };

      ws.onerror = () => {
        // close event will trigger reconnect or error handling
      };
      return true;
    } catch {
      this.setStatus('disconnected');
      this.cb.onRoomError?.(
        'CONNECTION_FAILED',
        'オンラインサーバーへの接続に失敗しました',
      );
      return false;
    }
  }

  private scheduleAutoReconnect(): void {
    if (!this.activeSession || this.manualClose) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.clearReconnectTimer();
      this.setStatus('disconnected');
      this.cb.onRoomError?.(
        'CONNECTION_FAILED',
        'サーバーへの再接続に失敗しました',
      );
      return;
    }
    this.setStatus('reconnecting');
    const delay = Math.min(5000, 600 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.clearReconnectTimer();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.activeSession && !this.manualClose) {
        this.ensureSocket();
      }
    }, delay);
  }

  private sendRaw(msg: ClientToServerMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private handleServerMessage(msg: ServerToClientMessage): void {
    switch (msg.type) {
      case 'sys:ping':
        this.sendRaw({ type: 'sys:pong', ts: msg.ts });
        return;

      case 'room:joined': {
        const session: SavedOnlineSession = {
          roomCode: msg.roomCode,
          seatToken: msg.seatToken,
          nickname: msg.nickname,
        };
        this.activeSession = session;
        saveOnlineSession(session);
        this.cb.onRoomJoined?.(msg.room, session);
        return;
      }

      case 'room:state':
        if (msg.room.phase === 'lobby') {
          this.lastStateVersion = 0;
        }
        this.cb.onRoomState?.(msg.room);
        return;

      case 'room:recovery_pending':
        this.cb.onRecoveryPending?.(msg.roomCode, msg.nickname, msg.message);
        return;

      case 'room:recovery_denied':
        this.cb.onRecoveryDenied?.(msg.message);
        return;

      case 'room:left':
        this.activeSession = null;
        this.lastStateVersion = 0;
        clearSavedOnlineSession();
        this.cb.onRoomLeft?.(msg.reason);
        return;

      case 'room:error':
        if (
          (msg.code === 'INVALID_TOKEN' || msg.code === 'ROOM_NOT_FOUND') &&
          this.activeSession
        ) {
          this.activeSession = null;
          clearSavedOnlineSession();
        }
        this.cb.onRoomError?.(msg.code, msg.message);
        return;

      case 'game:snapshot':
        if (msg.stateVersion !== 1 && msg.stateVersion < this.lastStateVersion) return;
        this.lastStateVersion = msg.stateVersion;
        this.cb.onGameSnapshot?.({
          stateVersion: msg.stateVersion,
          state: msg.state,
          room: msg.room,
          timer: msg.timer,
          prompt: msg.prompt,
          roundEndSync: msg.roundEndSync,
        });
        return;

      case 'game:event':
        // Drop stale visual events if a newer stateVersion snapshot already arrived
        if (msg.stateVersion < this.lastStateVersion) return;
        this.lastStateVersion = msg.stateVersion;
        this.cb.onGameEvent?.({
          stateVersion: msg.stateVersion,
          event: msg.event,
          state: msg.state,
        });
        return;

      case 'game:prompt':
        if (msg.stateVersion < this.lastStateVersion) return;
        this.cb.onGamePrompt?.(msg.stateVersion, msg.prompt);
        return;

      case 'game:timer':
        if (msg.stateVersion < this.lastStateVersion) return;
        this.cb.onGameTimer?.(msg.stateVersion, msg.timer, msg.roundEndSync);
        return;

      case 'game:round_end':
        if (msg.stateVersion < this.lastStateVersion) return;
        this.lastStateVersion = msg.stateVersion;
        this.cb.onRoundEnd?.({
          stateVersion: msg.stateVersion,
          state: msg.state,
          result: msg.result,
          roundEndSync: msg.roundEndSync,
        });
        return;

      case 'game:over':
        if (msg.stateVersion < this.lastStateVersion) return;
        this.lastStateVersion = msg.stateVersion;
        this.cb.onGameOver?.({
          stateVersion: msg.stateVersion,
          state: msg.state,
          room: msg.room,
        });
        return;
    }
  }

  // ==========================================================================
  // Public Client Commands
  // ==========================================================================

  createRoom(nickname: string, config?: Partial<OnlineRoomConfig>): void {
    this.lastStateVersion = 0;
    this.ensureSocket({ type: 'room:create', nickname, config });
  }

  joinRoom(roomCode: string, nickname: string): void {
    this.lastStateVersion = 0;
    this.ensureSocket({ type: 'room:join', roomCode, nickname });
  }

  reconnectSavedSession(session: SavedOnlineSession): void {
    this.activeSession = session;
    this.lastStateVersion = 0;
    this.ensureSocket({
      type: 'room:reconnect',
      roomCode: session.roomCode,
      seatToken: session.seatToken,
    });
  }

  requestSeatRecovery(roomCode: string, nickname: string): void {
    this.ensureSocket({ type: 'room:request_recovery', roomCode, nickname });
  }

  respondSeatRecovery(requestId: string, approve: boolean): void {
    this.sendRaw({ type: 'room:respond_recovery', requestId, approve });
  }

  updateConfig(config: Partial<OnlineRoomConfig>): void {
    this.sendRaw({ type: 'room:update_config', config });
  }

  setReady(ready: boolean): void {
    this.sendRaw({ type: 'room:set_ready', ready });
  }

  startMatch(): void {
    this.sendRaw({ type: 'room:start' });
  }

  rematch(): void {
    this.sendRaw({ type: 'room:rematch' });
  }

  sendGameAction(payload: ClientActionPayload): void {
    this.sendRaw({ type: 'game:action', payload });
  }

  sendPrefs(prefs: Partial<SeatPrefs>): void {
    this.sendRaw({ type: 'game:prefs', prefs });
  }

  sendRoundReady(): void {
    this.sendRaw({ type: 'game:round_ready' });
  }

  leaveRoom(): void {
    this.activeSession = null;
    this.lastStateVersion = 0;
    this.reconnectAttempts = 0;
    clearSavedOnlineSession();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'room:leave' });
    }
    this.disconnect();
  }

  disconnect(): void {
    this.manualClose = true;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();
    this.pendingOnOpen = [];
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close(1000, 'Client closed');
      } catch {
        // ignore
      }
    }
    this.setStatus('disconnected');
  }
}
