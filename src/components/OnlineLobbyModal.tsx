import React, { useEffect, useState } from 'react';
import { Copy, Check, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import {
  ClientRoomState,
  NICKNAME_MAX_LENGTH,
  OnlineRoomConfig,
  ROOM_CODE_LENGTH,
  RecoveryRequestInfo,
  TURN_TIMER_OPTIONS,
  normalizeRoomCode,
} from '../multiplayer/protocol';
import { buildInviteUrl, WsConnectionStatus } from '../multiplayer/clientAdapter';
import { ModalShell } from './GameOverlays';

const WIND_SEAT_LABELS = ['東家', '南家', '西家', '北家'];

const CPU_LEVEL_LABELS: Array<{ value: 1 | 2 | 3; label: string }> = [
  { value: 1, label: '気まぐれ' },
  { value: 2, label: '牌効率' },
  { value: 3, label: '押し引き' },
];

// ============================================================================
// 1. Create / Join Private Room Modal
// ============================================================================

export interface OnlineEntryModalProps {
  initialRoomCode?: string;
  initialNickname?: string;
  defaultPlayerCount?: 3 | 4;
  onlineAvailable: boolean | null;
  connectionStatus: WsConnectionStatus;
  errorMsg: string | null;
  errorCode: string | null;
  recoveryPendingMsg: string | null;
  onCreateRoom: (nickname: string, config: Partial<OnlineRoomConfig>) => void;
  onJoinRoom: (roomCode: string, nickname: string) => void;
  onRequestRecovery: (roomCode: string, nickname: string) => void;
  onClose: () => void;
}

export const OnlineEntryModal: React.FC<OnlineEntryModalProps> = ({
  initialRoomCode = '',
  initialNickname = '',
  defaultPlayerCount = 4,
  onlineAvailable,
  connectionStatus,
  errorMsg,
  errorCode,
  recoveryPendingMsg,
  onCreateRoom,
  onJoinRoom,
  onRequestRecovery,
  onClose,
}) => {
  const [tab, setTab] = useState<'create' | 'join'>(initialRoomCode ? 'join' : 'create');
  const [nickname, setNickname] = useState(initialNickname);
  const [createPlayerCount, setCreatePlayerCount] = useState<3 | 4>(defaultPlayerCount);
  const [roomCode, setRoomCode] = useState(normalizeRoomCode(initialRoomCode));
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (initialRoomCode) {
      setTab('join');
      setRoomCode(normalizeRoomCode(initialRoomCode));
    }
  }, [initialRoomCode]);

  const isBusy = connectionStatus === 'connecting';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nickname.trim();
    if (!trimmed) {
      setLocalError('ニックネームを入力してください（1〜12文字）');
      return;
    }
    if (tab === 'join') {
      const code = normalizeRoomCode(roomCode);
      if (code.length !== ROOM_CODE_LENGTH) {
        setLocalError('合言葉は6文字の英数字で入力してください');
        return;
      }
      setLocalError(null);
      onJoinRoom(code, trimmed);
    } else {
      setLocalError(null);
      onCreateRoom(trimmed, { playerCount: createPlayerCount });
    }
  };

  const handleRecoveryClick = () => {
    const trimmed = nickname.trim();
    const code = normalizeRoomCode(roomCode);
    if (!trimmed || code.length !== ROOM_CODE_LENGTH) {
      setLocalError('合言葉（6文字）と離脱時のニックネームを入力してください');
      return;
    }
    setLocalError(null);
    onRequestRecovery(code, trimmed);
  };

  const displayError = localError || errorMsg;

  return (
    <ModalShell
      titleId="online-entry-title"
      title="フレンド対戦（プライベートルーム）"
      subtitle="ログイン不要 · 2〜4人対戦（四麻・三麻対応 / 空き席はCPU補充）"
      maxWidthClass="max-w-[480px]"
      headerAction={
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded-[3px] text-xs text-[#d8d1c1] border border-white/15 hover:border-[#d9b25a]/60 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
        >
          閉じる
        </button>
      }
    >
      {onlineAvailable === false ? (
        <div className="space-y-4 py-2">
          <div className="rounded-[4px] border border-amber-500/35 bg-amber-950/25 px-4 py-3.5 text-sm text-[#efe9dc] leading-relaxed">
            現在オンライン対戦サーバーに接続できません（単体HTML版またはオフライン環境で実行中です）。
            1人用CPU対局・何切る練習はそのままお楽しみいただけます。
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-[3px] text-sm font-semibold bg-[#d9b25a] text-[#090e0c] hover:bg-[#e5c16e] transition-colors cursor-pointer whitespace-nowrap"
            >
              タイトルへ戻る
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Segmented Mode Tabs */}
          <div
            className="grid grid-cols-2 gap-1 p-1 rounded-[4px] border border-white/12 bg-[#0d1512]"
            role="tablist"
            aria-label="オンライン入室モード"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'create'}
              onClick={() => {
                setTab('create');
                setLocalError(null);
              }}
              className={`py-2 rounded-[3px] text-xs sm:text-sm font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'create'
                  ? 'bg-[#d9b25a] text-[#090e0c]'
                  : 'text-[#d8d1c1] hover:text-white'
              }`}
            >
              ルームを作成
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'join'}
              onClick={() => {
                setTab('join');
                setLocalError(null);
              }}
              className={`py-2 rounded-[3px] text-xs sm:text-sm font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'join'
                  ? 'bg-[#d9b25a] text-[#090e0c]'
                  : 'text-[#d8d1c1] hover:text-white'
              }`}
            >
              合言葉で参加
            </button>
          </div>

          {/* Nickname Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="online-nickname-input"
              className="block text-xs text-[#cbbda0] tracking-wider"
            >
              ニックネーム（最大{NICKNAME_MAX_LENGTH}文字 · ルーム内重複不可）
            </label>
            <input
              id="online-nickname-input"
              type="text"
              maxLength={NICKNAME_MAX_LENGTH}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="例: 雀士たろう"
              autoComplete="nickname"
              className="w-full px-3.5 py-2.5 rounded-[4px] bg-[#0e1814] border border-white/15 focus:border-[#d9b25a] focus:outline-none text-sm text-[#f7f2e6] placeholder:text-[#7c857e]"
            />
          </div>

          {/* Player Count Selector (Create Tab) */}
          {tab === 'create' && (
            <div className="space-y-1.5">
              <span className="block text-xs text-[#cbbda0] tracking-wider">対局人数</span>
              <div
                className="grid grid-cols-2 gap-1 p-1 rounded-[4px] border border-white/12 bg-[#0d1512]"
                role="group"
                aria-label="ルームの対局人数"
              >
                {(
                  [
                    { value: 4, label: '四人麻雀', testId: 'online-create-players-4' },
                    { value: 3, label: '三人麻雀', testId: 'online-create-players-3' },
                  ] as Array<{ value: 3 | 4; label: string; testId: string }>
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={opt.testId}
                    aria-pressed={createPlayerCount === opt.value}
                    onClick={() => setCreatePlayerCount(opt.value)}
                    className={`py-2 rounded-[3px] text-xs sm:text-sm font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                      createPlayerCount === opt.value
                        ? 'bg-[#d9b25a] text-[#090e0c]'
                        : 'text-[#d8d1c1] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {createPlayerCount === 3 && (
                <p className="text-[11px] text-[#9ef3e0]/90 leading-relaxed">
                  108牌・北抜きドラ・チーなし・35,000点持ち・ツモ損（雀魂・天鳳準拠）
                </p>
              )}
            </div>
          )}

          {/* Room Code Input (Join Tab) */}
          {tab === 'join' && (
            <div className="space-y-1.5">
              <label
                htmlFor="online-roomcode-input"
                className="block text-xs text-[#cbbda0] tracking-wider"
              >
                合言葉（6文字のルームコード）
              </label>
              <input
                id="online-roomcode-input"
                type="text"
                maxLength={ROOM_CODE_LENGTH}
                value={roomCode}
                onChange={(e) => setRoomCode(normalizeRoomCode(e.target.value))}
                placeholder="例: K7M3P9"
                autoComplete="off"
                className="w-full px-3.5 py-2.5 rounded-[4px] bg-[#0b1124] border border-white/15 focus:border-[#d9b25a] focus:outline-none font-score text-base tracking-[0.26em] uppercase text-[#f5dfa3] placeholder:text-[#7c857e] placeholder:tracking-normal"
              />
            </div>
          )}

          {/* Recovery Pending Notice */}
          {recoveryPendingMsg && (
            <div className="rounded-[4px] border border-[#d9b25a]/40 bg-[#1a170e] px-3.5 py-2.5 text-xs text-[#f5dfa3] flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{recoveryPendingMsg}</span>
            </div>
          )}

          {/* Error Notice + Optional Host-Approved Recovery Trigger */}
          {displayError && (
            <div className="rounded-[4px] border border-rose-500/45 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200 space-y-2">
              <p>{displayError}</p>
              {tab === 'join' && errorCode === 'MATCH_IN_PROGRESS' && (
                <button
                  type="button"
                  onClick={handleRecoveryClick}
                  className="text-[#f5dfa3] underline underline-offset-2 hover:text-white cursor-pointer"
                >
                  別端末・別タブから離脱席の復帰をホストへ申請する
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-[3px] text-xs sm:text-sm text-[#d8d1c1] border border-white/15 hover:border-white/35 transition-colors cursor-pointer whitespace-nowrap"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="px-6 py-2 rounded-[3px] text-xs sm:text-sm font-bold tracking-[0.12em] bg-gradient-to-b from-[#e4c16f] to-[#c99e44] text-[#090e0c] hover:from-[#edd086] hover:to-[#d4aa50] disabled:opacity-55 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isBusy
                ? '接続中…'
                : tab === 'create'
                  ? 'ルームを作成'
                  : 'ルームへ参加'}
            </button>
          </div>
        </form>
      )}
    </ModalShell>
  );
};

// ============================================================================
// 2. Waiting Room (Lobby) Overlay
// ============================================================================

export interface OnlineWaitingRoomProps {
  room: ClientRoomState;
  connectionStatus: WsConnectionStatus;
  errorMsg: string | null;
  onUpdateConfig: (patch: Partial<OnlineRoomConfig>) => void;
  onToggleReady: (ready: boolean) => void;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
  onRespondRecovery: (requestId: string, approve: boolean) => void;
}

export const OnlineWaitingRoom: React.FC<OnlineWaitingRoomProps> = ({
  room,
  connectionStatus,
  errorMsg,
  onUpdateConfig,
  onToggleReady,
  onStartMatch,
  onLeaveRoom,
  onRespondRecovery,
}) => {
  const [copiedField, setCopiedField] = useState<'code' | 'url' | null>(null);

  const { url: inviteUrl, isLocalhostWarning } = buildInviteUrl(
    room.roomCode,
    room.publicUrl,
  );

  // Order lobby seats by absolute seat 0..3 so all players see a consistent 東/南/西/北 table order
  const orderedSeats = [...room.seats].sort((a, b) => a.absSeat - b.absSeat);
  const mySeat = room.seats.find((s) => s.absSeat === room.myAbsSeat);
  const myReady = !!mySeat?.ready;

  const copyText = async (text: string, field: 'code' | 'url') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Fallback: select via transient textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopiedField(field);
        window.setTimeout(() => setCopiedField(null), 2000);
      } catch {
        // ignore
      }
      document.body.removeChild(ta);
    }
  };

  const seatCount = room.config.playerCount === 3 ? 3 : 4;
  const startLabel =
    room.connectedHumans <= 1 ? `CPU${seatCount - 1}人とテスト開始` : '対局開始';

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-6 bg-[#050814]/86"
      role="dialog"
      aria-modal="true"
      aria-labelledby="waiting-room-title"
    >
      <div className="w-full max-w-[780px] max-h-[92vh] overflow-y-auto rounded-[6px] mjs-panel-lacquer border border-[#d9b25a]/50 text-[#f3ecdc] shadow-[0_24px_64px_rgba(0,0,0,0.85)] p-5 sm:p-7">
        {/* Header Row */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#d9b25a]/20">
          <div>
            <h2
              id="waiting-room-title"
              className="font-wa-title text-xl sm:text-2xl font-bold tracking-[0.16em] text-[#f7f2e6]"
            >
              プライベートルーム待機席
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#b7b1a1]">
              <span>
                {seatCount === 3 ? '三人麻雀' : '四人麻雀'} · 参加人数 {room.connectedHumans} /{' '}
                {seatCount}
              </span>
              <span aria-hidden="true">·</span>
              <span>空き席はCPUが自動補充</span>
              {connectionStatus === 'reconnecting' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-300">再接続中…</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="px-3.5 py-1.5 rounded-[3px] border border-[#d9b25a]/35 bg-[#0e1814] flex items-center gap-2.5">
              <span className="text-[11px] text-[#b7b1a1] tracking-wider">合言葉</span>
              <span
                data-testid="room-code-display"
                className="font-score text-base sm:text-lg font-bold tracking-[0.22em] text-[#f5dfa3] tabular-nums"
              >
                {room.roomCode}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void copyText(room.roomCode, 'code')}
              className="px-3 py-2 rounded-[3px] text-xs border border-white/15 bg-[#0f1915] hover:border-[#d9b25a]/60 text-[#efe9dc] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {copiedField === 'code' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  コピー済
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  合言葉をコピー
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void copyText(inviteUrl, 'url')}
              className="px-3 py-2 rounded-[3px] text-xs border border-[#d9b25a]/45 bg-[#19160d] hover:bg-[#241f12] text-[#f5dfa3] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {copiedField === 'url' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  URLコピー済
                </>
              ) : (
                <>
                  <Users className="w-3.5 h-3.5" />
                  招待URLをコピー
                </>
              )}
            </button>
          </div>
        </div>

        {/* Localhost Warning Notice */}
        {isLocalhostWarning && (
          <div className="mt-3 rounded-[3px] border border-amber-500/35 bg-amber-950/25 px-3.5 py-2 text-xs text-amber-200 leading-relaxed">
            現在 <span className="font-score">localhost</span> で開いているため、招待URLは他端末から接続できません。外部公開URLで開き直すか、環境変数 <span className="font-score">PUBLIC_URL</span> を設定してください。
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-[3px] border border-rose-500/45 bg-rose-950/35 px-3.5 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Main 2-Column Content: Seat Slots + Match Rules */}
        <div className="mt-5 grid grid-cols-1 md:grid-cols-12 gap-6 items-stretch">
          {/* Seat Slots */}
          <div className="md:col-span-7 space-y-2.5">
            <div className="text-xs text-[#cbbda0] tracking-wider mb-1">
              着席メンバー（{seatCount}席）
            </div>
            <div className="divide-y divide-white/10 rounded-[4px] border border-white/12 bg-[#0c1511]">
              {orderedSeats.map((s) => {
                const isSelf = s.absSeat === room.myAbsSeat;
                const statusText =
                  s.kind === 'cpu'
                    ? 'CPU自動補充'
                    : s.isHost
                      ? 'ホスト'
                      : s.ready
                        ? '準備完了'
                        : '準備中';
                return (
                  <div
                    key={s.absSeat}
                    className="px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex items-center gap-3">
                      <span className="font-wa-title text-xs text-[#d9b25a] tracking-wider shrink-0 w-9">
                        {WIND_SEAT_LABELS[s.absSeat]}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-sm font-medium text-[#f7f2e6] truncate">
                          <span className="truncate">{s.name}</span>
                          {isSelf && (
                            <span className="text-[11px] text-[#f5dfa3] shrink-0">
                              （あなた）
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#9aa39c]">
                          {s.kind === 'human' ? 'プレイヤー' : '空席 · 開始時にCPUが着席'}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`text-xs font-medium shrink-0 whitespace-nowrap ${
                        s.kind === 'cpu'
                          ? 'text-[#8c958f]'
                          : s.isHost
                            ? 'text-[#f5dfa3]'
                            : s.ready
                              ? 'text-emerald-300'
                              : 'text-amber-300'
                      }`}
                    >
                      {statusText}
                    </span>
                  </div>
                );
              })}
            </div>
            {seatCount === 3 && (
              <div className="rounded-[3px] border border-[#7de3cb]/30 bg-[#0e1f1c] px-3.5 py-2 text-[11px] text-[#b9f5e6] leading-relaxed">
                三人麻雀ルール：108牌（2〜8萬なし）・北抜きドラ・チーなし・35,000点持ち・ツモ損
              </div>
            )}
          </div>

          {/* Room Rule Controls */}
          <div className="md:col-span-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4 rounded-[4px] border border-white/12 bg-[#0c1511] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#cbbda0] tracking-wider">対局ルール設定</span>
                {!room.isHost && (
                  <span className="text-[11px] text-[#8c958f]">ホストが設定</span>
                )}
              </div>

              {/* Player Count (4p / 3p) */}
              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#b7b1a1]">対局人数</span>
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[3px] border border-white/12 bg-[#09110e]">
                  {([4, 3] as const).map((cnt) => {
                    const blockedByFourHumans = cnt === 3 && room.connectedHumans >= 4;
                    const disabled = !room.isHost || blockedByFourHumans;
                    return (
                      <button
                        key={cnt}
                        type="button"
                        data-testid={`lobby-players-${cnt}`}
                        disabled={disabled}
                        aria-pressed={seatCount === cnt}
                        onClick={() => onUpdateConfig({ playerCount: cnt })}
                        className={`py-1.5 rounded-[2px] text-xs font-medium transition-colors whitespace-nowrap ${
                          seatCount === cnt
                            ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                            : 'text-[#d8d1c1] hover:text-white'
                        } ${disabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        {cnt === 4 ? '四人麻雀' : '三人麻雀'}
                      </button>
                    );
                  })}
                </div>
                {room.isHost && room.connectedHumans >= 4 && (
                  <p className="text-[10px] text-amber-300/90">
                    4人参加中のため三人麻雀へ変更できません
                  </p>
                )}
              </div>

              {/* Game Mode */}
              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#b7b1a1]">局数</span>
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[3px] border border-white/12 bg-[#09110e]">
                  {(['tonpuu', 'hanchan'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={!room.isHost}
                      aria-pressed={room.config.mode === m}
                      onClick={() => onUpdateConfig({ mode: m })}
                      className={`py-1.5 rounded-[2px] text-xs font-medium transition-colors whitespace-nowrap ${
                        room.config.mode === m
                          ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                          : 'text-[#d8d1c1] hover:text-white'
                      } ${!room.isHost ? 'opacity-75 cursor-default' : 'cursor-pointer'}`}
                    >
                      {m === 'tonpuu' ? '東風戦' : '半荘戦'}
                    </button>
                  ))}
                </div>
              </div>

              {/* CPU Level */}
              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#b7b1a1]">補充CPUの強さ</span>
                <div className="grid grid-cols-3 gap-1 p-0.5 rounded-[3px] border border-white/12 bg-[#09110e]">
                  {CPU_LEVEL_LABELS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={!room.isHost}
                      aria-pressed={room.config.cpuLevel === opt.value}
                      onClick={() => onUpdateConfig({ cpuLevel: opt.value })}
                      className={`py-1.5 rounded-[2px] text-xs font-medium transition-colors whitespace-nowrap ${
                        room.config.cpuLevel === opt.value
                          ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                          : 'text-[#d8d1c1] hover:text-white'
                      } ${!room.isHost ? 'opacity-75 cursor-default' : 'cursor-pointer'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Turn Timer */}
              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#b7b1a1]">
                  打牌タイマー（鳴き応答は10秒固定）
                </span>
                <div className="grid grid-cols-3 gap-1 p-0.5 rounded-[3px] border border-white/12 bg-[#09110e]">
                  {TURN_TIMER_OPTIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      disabled={!room.isHost}
                      aria-pressed={room.config.turnTimerSec === sec}
                      onClick={() => onUpdateConfig({ turnTimerSec: sec })}
                      className={`py-1.5 rounded-[2px] font-score text-xs tabular-nums transition-colors whitespace-nowrap ${
                        room.config.turnTimerSec === sec
                          ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                          : 'text-[#d8d1c1] hover:text-white'
                      } ${!room.isHost ? 'opacity-75 cursor-default' : 'cursor-pointer'}`}
                    >
                      {sec}秒
                    </button>
                  ))}
                </div>
              </div>

              {/* Seat Shuffle */}
              <label className="flex items-center justify-between gap-2 pt-1 text-xs text-[#dfd7c5] cursor-pointer">
                <span>開始時に席順をシャッフル</span>
                <input
                  type="checkbox"
                  checked={room.config.shuffleSeats}
                  disabled={!room.isHost}
                  onChange={(e) => onUpdateConfig({ shuffleSeats: e.target.checked })}
                  className="accent-[#d9b25a] w-4 h-4"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="mt-6 pt-4 border-t border-[#d9b25a]/20 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onLeaveRoom}
            className="px-4 py-2 rounded-[3px] text-xs sm:text-sm text-[#d8d1c1] border border-white/15 hover:border-rose-400/50 hover:text-rose-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            ルームを退出
          </button>

          <div className="flex items-center gap-3">
            {!room.isHost ? (
              <button
                type="button"
                onClick={() => onToggleReady(!myReady)}
                className={`px-7 py-2.5 rounded-[3px] text-sm font-bold tracking-[0.14em] transition-colors cursor-pointer whitespace-nowrap ${
                  myReady
                    ? 'bg-emerald-700/80 text-white border border-emerald-400/50 hover:bg-emerald-700'
                    : 'bg-gradient-to-b from-[#e4c16f] to-[#c99e44] text-[#090e0c] hover:from-[#edd086] hover:to-[#d4aa50]'
                }`}
              >
                {myReady ? '準備完了を解除' : '準備完了'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!room.canStart}
                onClick={onStartMatch}
                className="px-8 py-2.5 rounded-[3px] font-wa-title text-sm sm:text-base font-bold tracking-[0.18em] bg-gradient-to-b from-[#e4c16f] to-[#c99e44] text-[#141008] hover:from-[#edd086] hover:to-[#d4aa50] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                {startLabel}
              </button>
            )}
          </div>
        </div>

        {/* Host Recovery Request Inline Notice (if any) */}
        {room.isHost && room.pendingRecoveryRequests.length > 0 && (
          <RecoveryApprovalBanner
            requests={room.pendingRecoveryRequests}
            onRespond={onRespondRecovery}
          />
        )}
      </div>
    </div>
  );
};

// ============================================================================
// 3. Host-Approved Cross-Tab Seat Recovery Modal / Banner
// ============================================================================

export const RecoveryApprovalBanner: React.FC<{
  requests: RecoveryRequestInfo[];
  onRespond: (requestId: string, approve: boolean) => void;
}> = ({ requests, onRespond }) => {
  if (requests.length === 0) return null;
  const req = requests[0];
  return (
    <div
      className="fixed top-14 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,440px)] rounded-[5px] mjs-panel-lacquer border border-[#d9b25a]/65 px-4 py-3 shadow-[0_14px_40px_rgba(0,0,0,0.82)]"
      role="alertdialog"
      aria-label="席復帰の承認確認"
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#f5dfa3] shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-xs sm:text-sm font-semibold text-[#f7f2e6]">
            「{req.nickname}」から離脱席への復帰申請が届いています
          </p>
          <p className="text-[11px] text-[#b7b1a1] mt-0.5">
            承認すると旧セッションのトークンは無効化され、新しい端末へ席が引き継がれます。
          </p>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onRespond(req.requestId, false)}
              className="px-3 py-1 rounded-[3px] text-xs border border-white/15 text-[#d8d1c1] hover:border-rose-400/50 hover:text-rose-200 cursor-pointer whitespace-nowrap"
            >
              拒否
            </button>
            <button
              type="button"
              onClick={() => onRespond(req.requestId, true)}
              className="px-3.5 py-1 rounded-[3px] text-xs font-bold bg-[#d9b25a] text-[#090e0c] hover:bg-[#e5c16e] cursor-pointer whitespace-nowrap"
            >
              復帰を承認
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
