import React from 'react';
import {
  GameMode,
  GameState,
  HONOR_LABELS,
  KANJI_NUMS,
  NEXT_TILE,
  Tile,
  WIND_LABELS,
  getDoraIndicators,
  getRemainingDraws,
  getRoundLabel,
  getSeatWind,
  idToLabel,
  tileToLabel,
} from '../mahjong/rules';
import type {
  ClaimAction,
  DiscardFeedback,
  PracticeSessionStats,
  RecommendationResult,
  SelfAction,
  WaitPopupInfo,
} from '../mahjong/advisor';
import type { HumanPromptPayload } from '../mahjong/runtime';
import type { CutInEvent } from '../mahjong/vfx';
import type { CameraPreset } from '../renderer3d/MahjongScene3D';
import type { ClientRoomState, TurnTimerInfo } from '../multiplayer/protocol';
import type { WsConnectionStatus } from '../multiplayer/clientAdapter';

// ============================================================================
// 1. 2D Tile SVG Component
// ============================================================================

const PIN_COORDS: Record<number, Array<[number, number, number, string]>> = {
  1: [[20, 28, 10, '#b91c1c']],
  2: [
    [20, 17, 6.2, '#1d4ed8'],
    [20, 39, 6.2, '#1d4ed8'],
  ],
  3: [
    [12, 14, 5.2, '#1d4ed8'],
    [20, 28, 5.2, '#b91c1c'],
    [28, 42, 5.2, '#15803d'],
  ],
  4: [
    [13, 17, 5.5, '#1d4ed8'],
    [27, 17, 5.5, '#15803d'],
    [13, 39, 5.5, '#15803d'],
    [27, 39, 5.5, '#1d4ed8'],
  ],
  5: [
    [12, 15, 4.8, '#1d4ed8'],
    [28, 15, 4.8, '#15803d'],
    [20, 28, 4.8, '#b91c1c'],
    [12, 41, 4.8, '#15803d'],
    [28, 41, 4.8, '#1d4ed8'],
  ],
  6: [
    [13, 13, 4.6, '#15803d'],
    [27, 13, 4.6, '#15803d'],
    [13, 29, 4.6, '#b91c1c'],
    [27, 29, 4.6, '#b91c1c'],
    [13, 42, 4.6, '#b91c1c'],
    [27, 42, 4.6, '#b91c1c'],
  ],
  7: [
    [11, 12, 4.2, '#15803d'],
    [20, 16, 4.2, '#15803d'],
    [29, 20, 4.2, '#15803d'],
    [13, 31, 4.2, '#b91c1c'],
    [27, 31, 4.2, '#b91c1c'],
    [13, 43, 4.2, '#b91c1c'],
    [27, 43, 4.2, '#b91c1c'],
  ],
  8: [
    [13, 11, 4.1, '#1d4ed8'],
    [27, 11, 4.1, '#1d4ed8'],
    [13, 22, 4.1, '#1d4ed8'],
    [27, 22, 4.1, '#1d4ed8'],
    [13, 34, 4.1, '#1d4ed8'],
    [27, 34, 4.1, '#1d4ed8'],
    [13, 45, 4.1, '#1d4ed8'],
    [27, 45, 4.1, '#1d4ed8'],
  ],
  9: [
    [11, 13, 4, '#15803d'],
    [20, 13, 4, '#15803d'],
    [29, 13, 4, '#15803d'],
    [11, 28, 4, '#b91c1c'],
    [20, 28, 4, '#b91c1c'],
    [29, 28, 4, '#b91c1c'],
    [11, 43, 4, '#1d4ed8'],
    [20, 43, 4, '#1d4ed8'],
    [29, 43, 4, '#1d4ed8'],
  ],
};

interface TileSvgProps {
  tile: Tile | null;
  faceDown?: boolean;
  className?: string;
}

export const TileSvg: React.FC<TileSvgProps> = ({
  tile,
  faceDown = false,
  className = 'w-6 h-[34px]',
}) => {
  if (faceDown || !tile || tile.id < 0) {
    return (
      <svg
        viewBox="0 0 40 56"
        className={`inline-block shrink-0 ${className}`}
        aria-hidden="true"
      >
        <rect x="1" y="1" width="38" height="54" rx="4" fill="#186b4c" stroke="#0a3324" strokeWidth="2" />
        <rect
          x="5"
          y="5"
          width="30"
          height="46"
          rx="2"
          fill="none"
          stroke="rgba(255,255,255,0.26)"
          strokeWidth="1.2"
        />
      </svg>
    );
  }

  const { id, isRed } = tile;

  return (
    <svg
      viewBox="0 0 40 56"
      className={`inline-block shrink-0 ${className}`}
      aria-label={tileToLabel(tile)}
    >
      <rect x="1" y="1" width="38" height="54" rx="4" fill="#faf8f3" stroke="#9ca3af" strokeWidth="1.5" />
      {id < 9 && (
        <>
          <text
            x="20"
            y="24"
            textAnchor="middle"
            fontSize="18"
            fontWeight="700"
            fill={isRed ? '#dc2626' : '#111827'}
          >
            {KANJI_NUMS[id]}
          </text>
          <text x="20" y="45" textAnchor="middle" fontSize="16" fontWeight="700" fill="#b91c1c">
            萬
          </text>
        </>
      )}
      {id >= 9 &&
        id < 18 &&
        PIN_COORDS[(id % 9) + 1].map(([cx, cy, r, col], idx) => {
          const fill = isRed ? '#dc2626' : col;
          return (
            <g key={idx}>
              <circle cx={cx} cy={cy} r={r} fill={fill} />
              <circle cx={cx} cy={cy} r={Number((r * 0.38).toFixed(1))} fill="#faf8f3" />
            </g>
          );
        })}
      {id >= 18 && id < 27 && (
        <>
          {(id % 9) + 1 === 1 ? (
            <>
              <circle cx="20" cy="24" r="10" fill="none" stroke="#15803d" strokeWidth="2.5" />
              <circle cx="20" cy="24" r="4" fill="#b91c1c" />
              <path
                d="M12 42 L20 33 L28 42"
                fill="none"
                stroke="#15803d"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </>
          ) : (
            <>
              <text
                x="20"
                y="25"
                textAnchor="middle"
                fontSize="18"
                fontWeight="700"
                fill={isRed ? '#dc2626' : '#15803d'}
              >
                {(id % 9) + 1}
              </text>
              <rect
                x="13"
                y="31"
                width="4"
                height="16"
                rx="2"
                fill={isRed ? '#dc2626' : '#15803d'}
              />
              <rect
                x="23"
                y="31"
                width="4"
                height="16"
                rx="2"
                fill={isRed ? '#dc2626' : '#15803d'}
              />
            </>
          )}
        </>
      )}
      {id >= 27 &&
        (id === 31 ? (
          <>
            <rect x="8" y="10" width="24" height="36" rx="2" fill="none" stroke="#1d4ed8" strokeWidth="2.5" />
            <rect x="12" y="14" width="16" height="28" rx="1" fill="none" stroke="#1d4ed8" strokeWidth="1" />
          </>
        ) : (
          <text
            x="20"
            y="36"
            textAnchor="middle"
            fontSize="24"
            fontWeight="700"
            fill={id === 32 ? '#15803d' : id === 33 ? '#b91c1c' : '#111827'}
          >
            {HONOR_LABELS[id - 27]}
          </text>
        ))}
      {isRed && <circle cx="33" cy="8" r="2.6" fill="#dc2626" />}
    </svg>
  );
};

// ============================================================================
// 2. Title Overlay — Quiet Luxury Wa-Modern Editorial
// ============================================================================

interface TitleOverlayProps {
  mode: GameMode;
  aiLevel: number;
  onChangeMode: (m: GameMode) => void;
  onChangeAiLevel: (lv: number) => void;
  onStart: () => void;
  onOpenOnline?: () => void;
  onOpenPractice: () => void;
  onOpenRules: () => void;
  onOpenStats: () => void;
  onOpenDriveSync?: () => void;
  driveConnected?: boolean;
}

const AI_LEVEL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 3, label: '押し引き' },
  { value: 2, label: '牌効率' },
  { value: 1, label: '気まぐれ' },
];

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  mode,
  aiLevel,
  onChangeMode,
  onChangeAiLevel,
  onStart,
  onOpenOnline,
  onOpenPractice,
  onOpenRules,
  onOpenStats,
  onOpenDriveSync,
  driveConnected = false,
}) => {
  return (
    <div className="fixed inset-0 z-20 flex flex-col items-center justify-center pointer-events-none bg-[radial-gradient(ellipse_at_50%_46%,rgba(5,10,8,0.42)_0%,rgba(5,10,8,0.52)_48%,rgba(3,7,6,0.76)_100%)] px-6">
      <div className="pointer-events-auto flex flex-col items-center text-center max-w-[460px] w-full">
        {/* Top brass hairline */}
        <div className="w-28 h-px bg-gradient-to-r from-transparent via-[#d9b25a]/70 to-transparent mb-7" />

        {/* Editorial Title + Traditional Vermilion Hanko Seal */}
        <div className="relative flex items-center justify-center gap-4 mb-2">
          <h1 className="font-serif-jp text-6xl sm:text-7xl font-extrabold tracking-[0.26em] pl-[0.26em] text-[#f5efe2] drop-shadow-[0_10px_32px_rgba(0,0,0,0.85)]">
            四麻
          </h1>
          <span
            aria-hidden="true"
            className="inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-[3px] border border-[#e05248]/85 bg-[#9e1b18]/90 text-[#fbeee8] font-serif-jp text-base sm:text-lg font-extrabold leading-none shadow-[0_6px_18px_rgba(0,0,0,0.6)] -ml-2 -mt-6"
          >
            中
          </span>
        </div>

        <p className="text-xs sm:text-[13px] tracking-[0.38em] pl-[0.38em] text-[#d9b25a]/90 font-medium mb-8 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
          四人打ち リーチ麻雀
        </p>

        {/* Quiet Inline Segmented Match Settings */}
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2.5 px-4 py-2.5 rounded border border-[#d9b25a]/28 bg-[#070c0a]/84 shadow-[0_12px_32px_rgba(0,0,0,0.55)] mb-7">
          <div className="flex items-center gap-2" role="group" aria-label="対局形式">
            <span className="text-[11px] text-[#b7b1a1] tracking-wider">対局</span>
            <div className="inline-flex rounded-[3px] border border-white/12 bg-[#0d1512] p-0.5">
              {(
                [
                  { value: 'hanchan', label: '半荘' },
                  { value: 'tonpuu', label: '東風' },
                ] as Array<{ value: GameMode; label: string }>
              ).map((opt) => {
                const active = mode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeMode(opt.value)}
                    className={`px-3 py-1 rounded-[2px] text-xs font-medium tracking-wider transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                        : 'text-[#d8d1c1] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <span className="hidden sm:inline-block w-px h-4 bg-[#d9b25a]/25" aria-hidden="true" />

          <div className="flex items-center gap-2" role="group" aria-label="CPU強さ">
            <span className="text-[11px] text-[#b7b1a1] tracking-wider">相手</span>
            <div className="inline-flex rounded-[3px] border border-white/12 bg-[#0d1512] p-0.5">
              {AI_LEVEL_OPTIONS.map((opt) => {
                const active = aiLevel === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeAiLevel(opt.value)}
                    className={`px-2.5 py-1 rounded-[2px] text-xs font-medium tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                        : 'text-[#d8d1c1] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Primary & Online Action CTAs */}
        <div className="flex flex-col items-center gap-3 w-full">
          <button
            type="button"
            data-start="true"
            onClick={onStart}
            className="px-14 py-3.5 rounded-[4px] font-serif-jp font-bold text-base sm:text-lg tracking-[0.26em] pl-[calc(3.5rem+0.26em)] text-[#090e0c] bg-gradient-to-b from-[#e4c16f] to-[#c99e44] hover:from-[#edd086] hover:to-[#d4aa50] active:translate-y-[1px] border border-[#f5dfa3]/70 transition-all shadow-[0_12px_32px_rgba(0,0,0,0.65)] cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f5dfa3]"
          >
            対局を始める
          </button>

          {onOpenOnline && (
            <button
              type="button"
              data-testid="open-online-btn"
              onClick={onOpenOnline}
              className="px-8 py-2.5 rounded-[4px] font-serif-jp font-semibold text-sm tracking-[0.18em] pl-[calc(2rem+0.18em)] text-[#f5dfa3] bg-[#0a1410]/90 hover:bg-[#12241c] active:translate-y-[1px] border border-[#d9b25a]/55 hover:border-[#e6c26e] transition-all shadow-[0_8px_24px_rgba(0,0,0,0.55)] cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9b25a]"
            >
              フレンド対戦（オンライン）
            </button>
          )}
        </div>

        {/* Quiet Editorial Secondary Links */}
        <div className="mt-6 flex items-center justify-center gap-5 sm:gap-7 text-xs sm:text-[13px] tracking-[0.14em] text-[#dfd7c5]">
          <button
            type="button"
            onClick={onOpenPractice}
            className="py-1.5 border-b border-transparent hover:border-[#d9b25a]/75 hover:text-[#f5dfa3] transition-colors cursor-pointer whitespace-nowrap"
          >
            練習・何切る
          </button>
          <span className="w-px h-3 bg-[#d9b25a]/30" aria-hidden="true" />
          <button
            type="button"
            onClick={onOpenRules}
            className="py-1.5 border-b border-transparent hover:border-[#d9b25a]/75 hover:text-[#f5dfa3] transition-colors cursor-pointer whitespace-nowrap"
          >
            役とルール
          </button>
          <span className="w-px h-3 bg-[#d9b25a]/30" aria-hidden="true" />
          <button
            type="button"
            onClick={onOpenStats}
            className="py-1.5 border-b border-transparent hover:border-[#d9b25a]/75 hover:text-[#f5dfa3] transition-colors cursor-pointer whitespace-nowrap"
          >
            戦績
          </button>
          {onOpenDriveSync && (
            <>
              <span className="w-px h-3 bg-[#d9b25a]/30" aria-hidden="true" />
              <button
                type="button"
                data-testid="open-drive-sync-btn"
                onClick={onOpenDriveSync}
                className="py-1.5 border-b border-transparent hover:border-[#d9b25a]/75 hover:text-[#f5dfa3] transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
              >
                {driveConnected && (
                  <span
                    aria-hidden="true"
                    className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400"
                  />
                )}
                ドライブ同期
              </button>
            </>
          )}
        </div>

        {/* Bottom brass hairline */}
        <div className="w-28 h-px bg-gradient-to-r from-transparent via-[#d9b25a]/50 to-transparent mt-7" />
      </div>
    </div>
  );
};

// ============================================================================
// 3. Active Playing HUD
// ============================================================================

interface PlayingHudProps {
  state: GameState;
  waitHintText: string;
  waitTooltipText: string;
  isFuriten: boolean;
  cutInEvent: CutInEvent | null;
  roundSplash?: { label: string; sub: string } | null;
  activePrompt: HumanPromptPayload | null;
  riichiSelectMode: boolean;
  subChoices: { type: 'chi' | 'pon' | 'ankan'; candidates: Tile[][] } | null;
  cameraPreset: CameraPreset;
  muted: boolean;
  assistEnabled: boolean;
  recommendation: RecommendationResult | null;
  noCall: boolean;
  autoTsumogiri: boolean;
  twoClick: boolean;
  hoverWaitPopup?: WaitPopupInfo | null;
  currentTenpaiPopup?: WaitPopupInfo | null;
  hoveredTableTile?: { tileId: number; visibleCount: number; remaining: number } | null;
  scoreDisplayMode?: 'absolute' | 'diff';
  handSafeBottomPx?: number;
  onToggleScoreDisplayMode?: () => void;
  onResolvePrompt: (action: SelfAction | ClaimAction) => void;
  onToggleRiichiSelect: (val: boolean) => void;
  onSetSubChoices: (val: { type: 'chi' | 'pon' | 'ankan'; candidates: Tile[][] } | null) => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onOpenRules: () => void;
  onOpenStats: () => void;
  onOpenPause: () => void;
  onToggleAssist: (v: boolean) => void;
  onToggleNoCall: (v: boolean) => void;
  onToggleAutoTsumogiri: (v: boolean) => void;
  onToggleTwoClick: (v: boolean) => void;
  isPracticeMatch?: boolean;
  lastDiscardFeedback?: DiscardFeedback | null;
  practiceStats?: PracticeSessionStats;
  onOpenPractice?: () => void;
  onDismissFeedback?: () => void;
  isOnline?: boolean;
  onlineRoom?: ClientRoomState | null;
  onlineTimer?: TurnTimerInfo | null;
  onlineConnectionStatus?: WsConnectionStatus;
  autoWin?: boolean;
  onToggleAutoWin?: (v: boolean) => void;
}

const CAMERA_LABELS: Record<CameraPreset, string> = {
  standard: '視点: 標準',
  closeup: '視点: 手牌',
  overhead: '視点: 俯瞰',
};

function getPromptAssistMessage(
  prompt: HumanPromptPayload,
  riichiSelectMode: boolean,
): string {
  if (prompt.type === 'self') {
    if (prompt.legal.canTsumo) {
      return 'ツモ和了できます！「ツモ」を押すとアガリです';
    }
    if (riichiSelectMode) {
      return 'リーチ宣言：捨てる牌を1枚選んでください（以降、手牌は変えられません）';
    }
    if (prompt.legal.riichiDiscards.length > 0 && prompt.legal.ankans.length > 0) {
      return 'リーチまたは暗槓（あんかん）が可能！暗槓は門前（リーチ可）のまま新ドラを増やして1枚補充できます';
    }
    if (prompt.legal.riichiDiscards.length > 0) {
      return 'リーチ可能！「リーチ」を押して宣言牌を選ぶと1,000点供託してリーチできます';
    }
    if (prompt.legal.ankans.length > 0) {
      return '暗槓（あんかん）可能！門前（リーチ可）のまま同じ牌4枚を伏せて新ドラを増やし、嶺上牌を1枚補充できます';
    }
    if (prompt.legal.kakans.length > 0) {
      return '加槓（かかん）可能！ポン済みの牌に4枚目を加えて新ドラを増やし、嶺上牌を1枚補充できます';
    }
    return '';
  }

  const opts = prompt.options;
  if (opts.canRon) {
    return 'ロン和了できます！「ロン」を押すと相手の捨て牌でアガリ成立です';
  }
  const acts: string[] = [];
  if (opts.ponOptions.length > 0) acts.push('ポン（同じ牌3枚組）');
  if (opts.chiOptions.length > 0) acts.push('チー（連番3枚組）');
  if (opts.minkanOptions.length > 0) acts.push('カン（4枚組）');
  if (acts.length > 0) {
    return `${acts.join('・')}が可能（鳴くとリーチ不可になるため役がある時が狙い目）`;
  }
  return '';
}

function formatScoreDiff(score: number, baseScore: number): { text: string; colorClass: string } {
  const diff = score - baseScore;
  if (diff > 0) return { text: `+${diff.toLocaleString()}`, colorClass: 'text-emerald-300' };
  if (diff < 0) return { text: diff.toLocaleString(), colorClass: 'text-rose-300' };
  return { text: '±0', colorClass: 'text-slate-300' };
}

interface SeatBadgeProps {
  state: GameState;
  seat: number;
  scoreDisplayMode: 'absolute' | 'diff';
  waitHintText?: string;
  isFuriten?: boolean;
  onlineSeatStatus?: 'connected' | 'grace_wait' | 'cpu_takeover' | 'left' | null;
  onToggleScoreMode?: () => void;
}

const SeatBadge: React.FC<SeatBadgeProps> = ({
  state,
  seat,
  scoreDisplayMode,
  waitHintText,
  isFuriten = false,
  onlineSeatStatus = null,
  onToggleScoreMode,
}) => {
  const p = state.players[seat];
  const humanScore = state.players[0].score;
  const wind = WIND_LABELS[getSeatWind(state, seat)];
  const isSelf = seat === 0;
  const isTurn = state.turn === seat;
  const isDealer = state.dealer === seat;
  const diffInfo = formatScoreDiff(p.score, humanScore);

  return (
    <button
      type="button"
      tabIndex={-1}
      data-testid={`seat-score-${seat}`}
      onClick={(e) => {
        e.currentTarget.blur();
        onToggleScoreMode?.();
      }}
      title="クリックで持ち点／自分との点差表示を切り替え"
      className={`pointer-events-auto text-left rounded-[4px] border px-2 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.52)] transition-colors cursor-pointer min-w-[116px] sm:min-w-[126px] ${
        isTurn
          ? 'border-[#d9b25a] bg-[#101c16]/95 ring-1 ring-[#d9b25a]/35'
          : isSelf
            ? 'border-[#d9b25a]/45 bg-[#0b130f]/94 hover:border-[#d9b25a]/70'
            : 'border-[#d9b25a]/22 bg-[#080c0a]/92 hover:border-[#d9b25a]/50'
      } flex flex-col gap-0.5`}
    >
      <div className="flex items-center justify-between gap-1.5 text-[11px] leading-none">
        <div className="flex items-center gap-1 min-w-0">
          <span
            className={`px-1 py-0.5 rounded-[2px] text-[10px] font-bold leading-none shrink-0 ${
              isDealer
                ? 'bg-[#8f1d1b] text-[#fdebe8] border border-[#e06d66]/45'
                : 'bg-[#122e23] text-[#e5dfd2] border border-white/12'
            }`}
          >
            {wind}
            {isDealer ? '親' : ''}
          </span>
          <span
            className={`font-medium whitespace-nowrap truncate ${
              isSelf ? 'text-[#f8ebd0]' : 'text-[#dfd9cb]'
            }`}
          >
            {p.name}
          </span>
        </div>
        {onlineSeatStatus === 'grace_wait' ? (
          <span className="text-[10px] font-semibold text-amber-300 shrink-0 whitespace-nowrap">
            再接続待ち
          </span>
        ) : onlineSeatStatus === 'cpu_takeover' ? (
          <span className="text-[10px] font-semibold text-rose-300 shrink-0 whitespace-nowrap">
            CPU代打ち
          </span>
        ) : isTurn ? (
          <span className="text-[10px] font-bold text-[#e6c26e] shrink-0">手番</span>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-1.5 leading-tight">
        {scoreDisplayMode === 'diff' && !isSelf ? (
          <span className={`font-mono font-bold text-[13px] tabular-nums ${diffInfo.colorClass}`}>
            {diffInfo.text}
          </span>
        ) : (
          <span className="font-mono font-bold text-[13px] text-[#f7f3ea] tabular-nums">
            {p.score.toLocaleString()}
          </span>
        )}

        <div className="flex items-center gap-1 shrink-0">
          {p.isRiichi && (
            <span className="px-1 py-0.5 rounded-[2px] bg-[#d9b25a] text-[#090e0c] text-[9px] font-bold leading-none">
              立直
            </span>
          )}
          {isSelf && isFuriten && (
            <span
              className="px-1 py-0.5 rounded-[2px] bg-[#8f1d1b] text-white text-[9px] font-bold leading-none"
              title="待ち牌を捨てているためロンできません（ツモは可能）"
            >
              フリテン
            </span>
          )}
          {isSelf && waitHintText && !isFuriten && (
            <span className="text-[10px] font-semibold text-[#e6c26e] whitespace-nowrap">
              {waitHintText}
            </span>
          )}
        </div>
      </div>
    </button>
  );
};

interface CircularActionButtonProps {
  label: string;
  subLabel?: string;
  variant: 'win' | 'riichi' | 'call' | 'ankan' | 'cancel' | 'pass';
  previewTile?: Tile;
  ariaLabel?: string;
  testId?: string;
  onClick: () => void;
}

const CircularActionButton: React.FC<CircularActionButtonProps> = ({
  label,
  subLabel,
  variant,
  previewTile,
  ariaLabel,
  testId,
  onClick,
}) => {
  const sizeClass =
    variant === 'pass'
      ? 'w-[52px] h-[52px] sm:w-[56px] sm:h-[56px]'
      : variant === 'win'
        ? 'w-[68px] h-[68px] sm:w-[74px] sm:h-[74px]'
        : 'w-[60px] h-[60px] sm:w-[66px] sm:h-[66px]';

  const toneClass =
    variant === 'win'
      ? 'bg-gradient-to-b from-[#b02026] to-[#680e14] border-2 border-[#f4cf6a] ring-2 ring-[#f4cf6a]/30 ring-inset text-[#fff9ea] shadow-[0_8px_24px_rgba(153,27,27,0.58)] hover:brightness-110'
      : variant === 'riichi'
        ? 'bg-gradient-to-b from-[#f3ce6b] to-[#b88627] border-2 border-[#fff0be] ring-2 ring-[#0b1611]/25 ring-inset text-[#0a1611] shadow-[0_8px_22px_rgba(229,184,75,0.42)] hover:brightness-105'
        : variant === 'ankan'
          ? 'bg-gradient-to-b from-[#174a5d] to-[#0a2330] border-2 border-[#f2cc6c] ring-2 ring-[#f2cc6c]/30 ring-inset text-[#fdf5df] shadow-[0_8px_22px_rgba(7,24,36,0.68)] hover:brightness-115'
          : variant === 'call'
            ? 'bg-gradient-to-b from-[#176148] to-[#0b3325] border-2 border-[#d9b25a] ring-1 ring-[#f2cc6c]/30 ring-inset text-[#f6efe0] shadow-[0_8px_20px_rgba(0,0,0,0.58)] hover:brightness-115'
            : variant === 'cancel'
              ? 'bg-gradient-to-b from-[#204537] to-[#0f241c] border-2 border-[#d9b25a]/75 text-[#f6efe0] shadow-[0_8px_18px_rgba(0,0,0,0.52)] hover:brightness-115'
              : 'bg-[#0b100e]/94 border border-white/35 text-slate-200 shadow-[0_6px_16px_rgba(0,0,0,0.52)] hover:border-[#d9b25a]/70 hover:text-white';

  const textSize =
    variant === 'pass'
      ? 'text-xs sm:text-[13px]'
      : label.length >= 3
        ? 'text-xs sm:text-sm'
        : 'text-base sm:text-lg';

  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={ariaLabel ?? (subLabel ? `${label}（${subLabel}）` : label)}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      className={`relative ${sizeClass} ${toneClass} rounded-full flex flex-col items-center justify-center leading-tight cursor-pointer transition-transform hover:scale-105 active:scale-95 select-none shrink-0`}
    >
      {previewTile && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-2.5 -left-1.5 rounded-[3px] border border-[#f2cc6c]/80 bg-[#081310] p-[1px] shadow-[0_4px_10px_rgba(0,0,0,0.65)]"
        >
          <TileSvg tile={previewTile} className="w-[18px] h-[25px]" />
        </span>
      )}
      <span className={`font-serif-jp font-extrabold tracking-wider ${textSize}`}>{label}</span>
      {subLabel && (
        <span className="text-[10px] font-sans font-bold opacity-90 -mt-0.5">{subLabel}</span>
      )}
    </button>
  );
};

interface WaitPopupCardProps {
  info: WaitPopupInfo;
  riichiSelectMode: boolean;
}

const WaitPopupCard: React.FC<WaitPopupCardProps> = ({ info, riichiSelectMode }) => {
  return (
    <div
      data-testid="wait-popup"
      className="pointer-events-auto rounded-md border border-[#e5b84b]/80 bg-[#08120e]/96 px-3.5 py-2.5 shadow-[0_14px_34px_rgba(0,0,0,0.7)] max-w-[92vw]"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2 pb-1.5 border-b border-white/10 text-xs">
        <div className="flex items-center gap-2">
          {info.mode === 'discard_preview' && info.discardTile ? (
            <span className="font-bold text-[#f7e7be]">
              {tileToLabel(info.discardTile)} 切りで
              {riichiSelectMode ? 'リーチ聴牌' : '聴牌'}
            </span>
          ) : (
            <span className="font-bold text-[#f7e7be]">聴牌待ち</span>
          )}
          <span className="text-white/25" aria-hidden="true">
            ·
          </span>
          <span className="font-mono font-bold text-[#f2cc6c] tabular-nums">
            計 残{info.totalRemaining}枚
          </span>
        </div>

        {info.isFuriten && (
          <span className="px-1.5 py-0.5 rounded bg-red-800/95 border border-red-400/60 text-white text-[10px] font-extrabold">
            フリテン（ロン不可）
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-end justify-center gap-2">
        {info.waits.map((w) => {
          const fakeTile: Tile = { id: w.tileId, isRed: false, uid: 96000 + w.tileId };
          const statusLabel = !w.hasAnyYaku
            ? { text: '役なし', cls: 'text-rose-300' }
            : !w.hasRonYaku && w.hasTsumoYaku
              ? { text: 'ツモのみ', cls: 'text-amber-300' }
              : { text: '役あり', cls: 'text-emerald-300' };

          return (
            <div
              key={w.tileId}
              className="flex flex-col items-center gap-0.5 px-1.5 py-1 rounded bg-[#0f1d17] border border-white/10 min-w-[46px]"
            >
              <TileSvg tile={fakeTile} className="w-[28px] h-[39px]" />
              <span
                className={`font-mono text-[11px] font-bold tabular-nums leading-tight ${
                  w.remaining > 0 ? 'text-[#f2cc6c]' : 'text-slate-500'
                }`}
              >
                残{w.remaining}
              </span>
              <span className={`text-[9px] font-bold leading-none ${statusLabel.cls}`}>
                {statusLabel.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Theatrical Non-Blocking Cut-In Banner (Height <= 26vh, pointer-events-none, CUD safe)
const TheatricalCutIn: React.FC<{ event: CutInEvent }> = ({ event }) => {
  const isRiichi = event.kind === 'riichi';
  const isRon = event.kind === 'ron';
  const isTsumo = event.kind === 'tsumo';
  const isCall = event.kind === 'call';
  const isMultiRon = isRon && !!event.seats && event.seats.length > 1;
  const isDouble = isRiichi && !!event.isDoubleRiichi;

  const bandStyle = {
    '--cutin-dur': `${event.durationMs}ms`,
  } as React.CSSProperties;

  if (isCall) {
    const isAnkan = event.label === '暗槓';
    return (
      <div
        key={event.id}
        data-testid="theatrical-cutin"
        data-cutin-kind={isAnkan ? 'ankan' : 'call'}
        className="fixed inset-x-0 top-[41%] -translate-y-1/2 z-30 pointer-events-none flex justify-center px-4"
        aria-live="polite"
      >
        <div
          style={bandStyle}
          className={`animate-cutin-band relative overflow-hidden w-full max-w-[440px] py-3 px-9 text-center border-y shadow-[0_14px_40px_rgba(0,0,0,0.65)] ${
            isAnkan
              ? 'border-[#f2cf78]/90 bg-gradient-to-r from-transparent via-[#091822]/96 to-transparent'
              : 'border-[#e3be68]/85 bg-gradient-to-r from-transparent via-[#09110d]/95 to-transparent'
          }`}
        >
          <svg
            viewBox="0 0 440 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <path
              d="M28 54 C120 32, 240 30, 396 46 L386 72 C260 80, 125 80, 44 68 Z"
              fill={isAnkan ? '#06121a' : '#050a07'}
              opacity="0.82"
            />
            {/* Gold hairline rails + corner brackets */}
            <line x1="48" y1="8" x2="392" y2="8" stroke="#f2cf78" strokeOpacity="0.6" strokeWidth="1" />
            <line x1="48" y1="92" x2="392" y2="92" stroke="#f2cf78" strokeOpacity="0.6" strokeWidth="1" />
            <path d="M52 18 L52 8 L66 8" fill="none" stroke="#ffe7a3" strokeWidth="1.6" strokeOpacity="0.85" />
            <path d="M388 18 L388 8 L374 8" fill="none" stroke="#ffe7a3" strokeWidth="1.6" strokeOpacity="0.85" />
            <path d="M52 82 L52 92 L66 92" fill="none" stroke="#ffe7a3" strokeWidth="1.6" strokeOpacity="0.85" />
            <path d="M388 82 L388 92 L374 92" fill="none" stroke="#ffe7a3" strokeWidth="1.6" strokeOpacity="0.85" />
            <polygon points="104,50 112,44 120,50 112,56" fill="#fae29e" opacity="0.72" />
            <polygon points="320,50 328,44 336,50 328,56" fill="#fae29e" opacity="0.72" />
          </svg>

          {!event.reducedMotion && (
            <div className="animate-slash-sweep absolute inset-y-0 left-0 w-28 bg-gradient-to-r from-transparent via-[#fff0b8]/45 to-transparent" />
          )}

          <div className="relative z-10 flex items-center justify-center gap-3">
            <span className="text-[11px] tracking-[0.2em] text-[#e3be68]/95 font-medium">
              {event.seatRelation} · {event.actorName}
            </span>
          </div>
          <div className="relative z-10 flex items-center justify-center gap-2.5 mt-0.5">
            {!event.reducedMotion && (
              <span
                aria-hidden="true"
                className="animate-cutin-echo pointer-events-none absolute font-serif-jp text-3xl sm:text-4xl font-extrabold tracking-[0.28em] pl-[0.28em] text-[#ffe79c]/65"
              >
                {event.label}
              </span>
            )}
            <span
              style={bandStyle}
              className="animate-cutin-text relative font-serif-jp text-3xl sm:text-4xl font-extrabold tracking-[0.28em] pl-[0.28em] text-[#f8de92] drop-shadow-[0_6px_18px_rgba(0,0,0,0.92)]"
            >
              {event.label}
            </span>
            <span
              aria-hidden="true"
              className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded-[2px] border font-serif-jp text-[10px] font-bold leading-none ${
                isAnkan
                  ? 'border-[#7fd0ea]/80 bg-[#0d2a38]/95 text-[#d7f5ff]'
                  : 'border-[#e3be68]/75 bg-[#2a200c]/95 text-[#f8e1a0]'
              } ${!event.reducedMotion ? 'animate-seal-slam' : ''}`}
            >
              {isAnkan ? '門前' : '副露'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Palette + Geometry differentiation:
  // - Ron: Crimson-Gold + Triple Katana Lightning Slashes (裂閃)
  // - Tsumo: Pale-Asagi / Platinum + Gold + 24-Ray Celestial Halo & Dual Concentric Rings (放射光芒)
  // - Riichi / Double Riichi: Deep Lacquer Sumi-e Brush + Ornate Gold Rails + Blazing Aura + Vermilion Seal
  const bandBgClass = isRon
    ? 'bg-gradient-to-r from-transparent via-[#210707]/96 to-transparent border-y-2 border-[#ef5a4a]/90 shadow-[0_0_52px_rgba(220,56,42,0.42)]'
    : isTsumo
      ? 'bg-gradient-to-r from-transparent via-[#061c1a]/96 to-transparent border-y-2 border-[#88f8eb]/88 shadow-[0_0_52px_rgba(92,235,218,0.36)]'
      : isDouble
        ? 'bg-gradient-to-r from-transparent via-[#1c0c08]/96 to-transparent border-y-2 border-[#ffcb61]/95 shadow-[0_0_56px_rgba(244,174,64,0.45)]'
        : event.isSelf
          ? 'bg-gradient-to-r from-transparent via-[#0d120e]/96 to-transparent border-y-2 border-[#f2cf74]/92 shadow-[0_0_46px_rgba(232,188,82,0.35)]'
          : 'bg-gradient-to-r from-transparent via-[#1a0b08]/96 to-transparent border-y-2 border-[#ea7d52]/88 shadow-[0_0_42px_rgba(224,104,64,0.34)]';

  const textClass = isRon
    ? 'text-[#fff0c2] drop-shadow-[0_0_28px_rgba(239,78,60,0.92)]'
    : isTsumo
      ? 'text-[#f0fffd] drop-shadow-[0_0_28px_rgba(116,244,228,0.9)]'
      : isDouble
        ? 'text-[#fff3c4] drop-shadow-[0_0_30px_rgba(255,196,74,0.95)]'
        : 'text-[#fce8ac] drop-shadow-[0_0_24px_rgba(235,192,88,0.85)]';

  const echoColorClass = isRon
    ? 'text-[#ff7864]/75'
    : isTsumo
      ? 'text-[#96fff2]/75'
      : 'text-[#ffe494]/75';

  const edgeFlashBg = isRon
    ? 'bg-[radial-gradient(ellipse_at_50%_45%,transparent_34%,rgba(195,38,28,0.36)_76%,rgba(130,14,12,0.62)_100%)]'
    : isTsumo
      ? 'bg-[radial-gradient(ellipse_at_50%_45%,transparent_34%,rgba(88,236,218,0.28)_76%,rgba(22,126,118,0.52)_100%)]'
      : isDouble
        ? 'bg-[radial-gradient(ellipse_at_50%_45%,transparent_32%,rgba(246,184,64,0.34)_75%,rgba(168,54,26,0.58)_100%)]'
        : 'bg-[radial-gradient(ellipse_at_50%_45%,transparent_38%,rgba(232,186,78,0.24)_78%,rgba(128,82,22,0.44)_100%)]';

  const railStroke = isTsumo ? '#8ef8eb' : isRon ? '#f7b272' : '#f5d47a';

  const kickerLabel = isMultiRon
    ? `${event.seats!.length}人同時ロン · ${event.actorName}`
    : isRiichi
      ? `${event.seatRelation} · ${event.actorName}${isDouble ? ' · ダブルリーチ' : ''}`
      : `${event.seatRelation} · ${event.actorName}`;

  const hankoText = isRiichi
    ? isDouble
      ? '両立直'
      : '立直'
    : isRon
      ? '栄和'
      : '自摸';

  return (
    <>
      {/* Full-viewport fleeting edge vignette flash (GPU opacity only, non-blocking) */}
      {!event.reducedMotion && (
        <div
          key={`flash-${event.id}`}
          aria-hidden="true"
          style={bandStyle}
          className={`animate-cutin-flash fixed inset-0 z-[29] pointer-events-none ${edgeFlashBg}`}
        />
      )}

      <div
        key={event.id}
        data-testid="theatrical-cutin"
        data-cutin-kind={event.kind}
        className="fixed inset-x-0 top-[41%] -translate-y-1/2 z-30 pointer-events-none flex justify-center overflow-hidden"
        aria-live="polite"
      >
        <div
          style={bandStyle}
          className={`animate-cutin-band relative w-full max-w-[980px] max-h-[26vh] py-4 sm:py-5 px-8 text-center overflow-hidden ${bandBgClass}`}
        >
          {/* Sumi-e Brush Stroke, Gold Kanagu Clasps & Geometry Motif Layer */}
          <svg
            viewBox="0 0 980 180"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id={`cutin-flare-${event.id}`} cx="50%" cy="50%" r="50%">
                <stop
                  offset="0%"
                  stopColor={isRon ? '#ff644c' : isTsumo ? '#8ef8eb' : isDouble ? '#ffcf66' : '#f4cb66'}
                  stopOpacity="0.54"
                />
                <stop
                  offset="50%"
                  stopColor={isRon ? '#c62822' : isTsumo ? '#22a69a' : '#c98b2c'}
                  stopOpacity="0.2"
                />
                <stop offset="100%" stopColor="#000000" stopOpacity="0" />
              </radialGradient>
              <linearGradient id={`cutin-rail-${event.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={railStroke} stopOpacity="0" />
                <stop offset="18%" stopColor={railStroke} stopOpacity="0.82" />
                <stop offset="50%" stopColor="#fff4cf" stopOpacity="0.95" />
                <stop offset="82%" stopColor={railStroke} stopOpacity="0.82" />
                <stop offset="100%" stopColor={railStroke} stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Center luminous aura flare inside band */}
            <rect x="0" y="0" width="980" height="180" fill={`url(#cutin-flare-${event.id})`} />

            {/* Tapered Japanese sumi-e ink brush sweep + dry-brush feathered wisps */}
            <path
              d="M24 98 C215 48, 435 54, 720 82 C832 94, 902 74, 956 62 L938 122 C730 142, 355 142, 54 118 Z"
              fill={isRon ? '#3e0909' : isTsumo ? '#07312c' : '#050907'}
              opacity="0.84"
            />
            <path
              d="M110 66 C295 44, 595 44, 868 62 L858 70 C600 58, 305 58, 126 74 Z"
              fill={isRon ? '#631311' : isTsumo ? '#104943' : '#1b1609'}
              opacity="0.62"
            />

            {/* Feathered sumi-e ink & kinpaku splatter droplets */}
            {[
              [142, 36, 4.2],
              [166, 48, 2.2],
              [216, 144, 3.6],
              [262, 134, 2.0],
              [718, 44, 2.4],
              [764, 36, 4.0],
              [814, 142, 3.8],
              [842, 128, 2.1],
            ].map(([cx, cy, r], idx) => (
              <circle
                key={`drop-${idx}`}
                cx={cx}
                cy={cy}
                r={r}
                fill={
                  isTsumo
                    ? idx % 2 === 0
                      ? '#c4fff8'
                      : '#f7d982'
                    : idx % 2 === 0
                      ? '#ffeaa8'
                      : '#f2604c'
                }
                opacity={idx % 2 === 0 ? '0.82' : '0.68'}
              />
            ))}

            {/* Double Gold Hairline Decorative Rails + Corner Kanagu Clasps */}
            <line x1="44" y1="12" x2="936" y2="12" stroke={`url(#cutin-rail-${event.id})`} strokeWidth="1.5" />
            <line x1="92" y1="18" x2="888" y2="18" stroke={railStroke} strokeOpacity="0.34" strokeWidth="0.9" />
            <line x1="44" y1="168" x2="936" y2="168" stroke={`url(#cutin-rail-${event.id})`} strokeWidth="1.5" />
            <line x1="92" y1="162" x2="888" y2="162" stroke={railStroke} strokeOpacity="0.34" strokeWidth="0.9" />

            {/* Ornate Japanese Kazarikanagu corner clasps */}
            <path d="M88 30 L88 12 L114 12" fill="none" stroke="#fff0be" strokeWidth="1.8" strokeOpacity="0.82" />
            <path d="M892 30 L892 12 L866 12" fill="none" stroke="#fff0be" strokeWidth="1.8" strokeOpacity="0.82" />
            <path d="M88 150 L88 168 L114 168" fill="none" stroke="#fff0be" strokeWidth="1.8" strokeOpacity="0.82" />
            <path d="M892 150 L892 168 L866 168" fill="none" stroke="#fff0be" strokeWidth="1.8" strokeOpacity="0.82" />

            {/* Flanking Wa-Modern Gold / Asagi 4-Point Sparkle Glints */}
            {[
              [172, 42, 7.5],
              [232, 134, 5.2],
              [296, 54, 4.4],
              [344, 138, 3.8],
              [636, 46, 4.4],
              [686, 136, 5.2],
              [748, 128, 7.2],
              [806, 54, 4.8],
            ].map(([cx, cy, s], idx) => (
              <polygon
                key={idx}
                points={`${cx},${cy - s} ${cx + s * 0.34},${cy - s * 0.34} ${cx + s},${cy} ${cx + s * 0.34},${cy + s * 0.34} ${cx},${cy + s} ${cx - s * 0.34},${cy + s * 0.34} ${cx - s},${cy} ${cx - s * 0.34},${cy - s * 0.34}`}
                fill={
                  isTsumo
                    ? idx % 2 === 0
                      ? '#d2fff9'
                      : '#fae08e'
                    : idx % 2 === 0
                      ? '#fff4c8'
                      : '#f2624f'
                }
                opacity={idx % 2 === 0 ? '0.92' : '0.76'}
              />
            ))}

            {/* Ron: Triple Sharp Diagonal Lightning Katana Slashes (裂閃) */}
            {isRon && (
              <g>
                <polygon points="118,178 408,2 478,2 198,178" fill="#ef5a48" opacity="0.38" />
                <polygon points="432,178 696,2 732,2 476,178" fill="#fae08c" opacity="0.46" />
                <polygon points="622,178 824,4 846,4 648,178" fill="#ef5a48" opacity="0.28" />
                <line x1="94" y1="172" x2="848" y2="8" stroke="#fff7d6" strokeWidth="3.2" strokeOpacity="0.94" />
                <line x1="210" y1="174" x2="886" y2="26" stroke="#ff9a7e" strokeWidth="1.6" strokeOpacity="0.72" />
                <line x1="88" y1="148" x2="720" y2="6" stroke="#ffe599" strokeWidth="1.4" strokeOpacity="0.68" />
              </g>
            )}

            {/* Tsumo: 24-Ray High-Luminance Pale-Asagi + Gold Celestial Halo (放射光芒) */}
            {isTsumo && (
              <g transform="translate(490 90)">
                {Array.from({ length: 12 }, (_, idx) => {
                  const deg = idx * 15;
                  return (
                    <line
                      key={deg}
                      x1="-440"
                      y1="0"
                      x2="440"
                      y2="0"
                      stroke={idx % 2 === 0 ? '#c4fff8' : '#f8dc82'}
                      strokeOpacity={idx % 3 === 0 ? '0.48' : '0.26'}
                      strokeWidth={idx % 3 === 0 ? '2.4' : '1.1'}
                      transform={`rotate(${deg})`}
                    />
                  );
                })}
                <circle cx="0" cy="0" r="62" fill="none" stroke="#c4fff8" strokeOpacity="0.68" strokeWidth="2.0" />
                <circle cx="0" cy="0" r="96" fill="none" stroke="#f8dc82" strokeOpacity="0.44" strokeWidth="1.2" strokeDasharray="6 6" />
                <circle cx="0" cy="0" r="132" fill="none" stroke="#8df5e8" strokeOpacity="0.28" strokeWidth="1.0" />
              </g>
            )}

            {/* Riichi / Double Riichi: Sweeping Golden Speed Streams & Flaring Crest Wings */}
            {isRiichi && (
              <g>
                <line x1="16" y1="42" x2="964" y2="42" stroke="#fae08c" strokeOpacity="0.54" strokeWidth="1.8" />
                <line x1="48" y1="138" x2="932" y2="138" stroke={event.isSelf ? '#fae08c' : '#f26b54'} strokeOpacity="0.58" strokeWidth="1.8" />
                <line x1="120" y1="54" x2="860" y2="54" stroke="#fff3c4" strokeOpacity="0.28" strokeWidth="1" />
                <line x1="120" y1="126" x2="860" y2="126" stroke="#fff3c4" strokeOpacity="0.28" strokeWidth="1" />
                <polygon points="84,90 278,79 278,101" fill="#fae292" opacity="0.42" />
                <polygon points="896,90 702,79 702,101" fill="#fae292" opacity="0.42" />
                {isDouble && (
                  <>
                    <polygon points="150,174 378,6 410,6 186,174" fill="#ffcf62" opacity="0.34" />
                    <polygon points="830,174 602,6 570,6 794,174" fill="#ef5a48" opacity="0.34" />
                  </>
                )}
              </g>
            )}
          </svg>

          {/* Tsumo Dual Concentric Pulse Rings */}
          {isTsumo && !event.reducedMotion && (
            <>
              <div className="animate-tsumo-ring absolute left-1/2 top-1/2 -ml-16 -mt-16 w-32 h-32 rounded-full border-2 border-[#b8fff6]/85 pointer-events-none" />
              <div className="animate-tsumo-ring-delayed absolute left-1/2 top-1/2 -ml-14 -mt-14 w-28 h-28 rounded-full border-2 border-[#fae292]/75 pointer-events-none" />
            </>
          )}

          {/* Twin Sweeping Glint Streaks */}
          {!event.reducedMotion && (
            <>
              <div
                className={`animate-slash-sweep absolute inset-y-0 left-0 w-40 pointer-events-none bg-gradient-to-r from-transparent ${
                  isTsumo
                    ? 'via-[#d4fff9]/65'
                    : isRon
                      ? 'via-[#ffebb0]/68'
                      : 'via-[#fff0ba]/60'
                } to-transparent`}
              />
              <div
                className={`animate-slash-sweep-delayed absolute inset-y-0 left-0 w-24 pointer-events-none bg-gradient-to-r from-transparent ${
                  isTsumo
                    ? 'via-[#fae292]/45'
                    : isRon
                      ? 'via-[#ff7864]/45'
                      : 'via-[#f5cb6e]/42'
                } to-transparent`}
              />
            </>
          )}

          {/* Foreground Typography, Expanding Impact Echo & Slamming Vermilion Seal */}
          <div className="relative z-10 flex flex-col items-center justify-center">
            <div className="flex items-center gap-3 text-[11px] sm:text-xs tracking-[0.26em] text-[#f3ead0]/95 font-semibold mb-1">
              <span className="inline-block w-6 h-[1px] bg-gradient-to-r from-transparent to-[#f0cd76]/80" aria-hidden="true" />
              <span>{kickerLabel}</span>
              <span className="inline-block w-6 h-[1px] bg-gradient-to-l from-transparent to-[#f0cd76]/80" aria-hidden="true" />
            </div>

            <div
              style={bandStyle}
              className="animate-cutin-text relative flex items-center justify-center gap-3.5 sm:gap-4"
            >
              {!event.reducedMotion && (
                <span
                  aria-hidden="true"
                  className={`animate-cutin-echo pointer-events-none absolute font-serif-jp text-5xl sm:text-6xl font-extrabold tracking-[0.26em] pl-[0.26em] leading-none ${echoColorClass}`}
                >
                  {event.label}
                </span>
              )}
              <span
                className={`relative font-serif-jp text-5xl sm:text-6xl font-extrabold tracking-[0.26em] pl-[0.26em] leading-none ${textClass}`}
              >
                {event.label}
              </span>
              <span
                aria-hidden="true"
                className={`relative inline-flex items-center justify-center px-2 py-1.5 rounded-[3px] border-2 font-serif-jp text-xs sm:text-sm font-extrabold leading-none shadow-[0_6px_18px_rgba(0,0,0,0.72)] ${
                  !event.reducedMotion ? 'animate-seal-slam' : ''
                } ${
                  isTsumo
                    ? 'border-[#96fff2]/90 bg-[#0d4d45]/95 text-[#f0fffd]'
                    : 'border-[#ff8274]/90 bg-[#9f1b17]/96 text-[#fff0ea]'
                }`}
              >
                {hankoText}
              </span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export const PlayingHud: React.FC<PlayingHudProps> = ({
  state,
  waitHintText,
  waitTooltipText,
  isFuriten,
  cutInEvent,
  roundSplash = null,
  activePrompt,
  riichiSelectMode,
  subChoices,
  cameraPreset,
  muted,
  assistEnabled,
  recommendation,
  noCall,
  autoTsumogiri,
  twoClick,
  hoverWaitPopup = null,
  currentTenpaiPopup = null,
  hoveredTableTile = null,
  scoreDisplayMode = 'absolute',
  handSafeBottomPx = 148,
  onToggleScoreDisplayMode,
  onResolvePrompt,
  onToggleRiichiSelect,
  onSetSubChoices,
  onCycleCamera,
  onToggleMute,
  onOpenRules,
  onOpenStats,
  onOpenPause,
  onToggleAssist,
  onToggleNoCall,
  onToggleAutoTsumogiri,
  onToggleTwoClick,
  isPracticeMatch = false,
  lastDiscardFeedback = null,
  practiceStats,
  onOpenPractice,
  onDismissFeedback,
  isOnline = false,
  onlineRoom = null,
  onlineTimer = null,
  onlineConnectionStatus = 'disconnected',
  autoWin = false,
  onToggleAutoWin,
}) => {
  const [tenpaiHovered, setTenpaiHovered] = React.useState(false);
  const [tenpaiPinned, setTenpaiPinned] = React.useState(false);
  const [timerNowMs, setTimerNowMs] = React.useState(() => Date.now());
  const timerAnchorRef = React.useRef<{ refObj: TurnTimerInfo | null; deadlineAt: number }>({
    refObj: null,
    deadlineAt: 0,
  });

  if (timerAnchorRef.current.refObj !== onlineTimer) {
    timerAnchorRef.current = {
      refObj: onlineTimer,
      deadlineAt: onlineTimer ? Date.now() + onlineTimer.remainingMs : 0,
    };
  }

  React.useEffect(() => {
    if (!currentTenpaiPopup) {
      setTenpaiHovered(false);
      setTenpaiPinned(false);
    }
  }, [currentTenpaiPopup]);

  React.useEffect(() => {
    if (!isOnline || !onlineTimer) return;
    setTimerNowMs(Date.now());
    const id = window.setInterval(() => setTimerNowMs(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [isOnline, onlineTimer]);

  const timerRemainingMs =
    isOnline && onlineTimer
      ? Math.max(0, timerAnchorRef.current.deadlineAt - timerNowMs)
      : 0;
  const timerRemainingSec = Math.ceil(timerRemainingMs / 1000);
  const timerRatio =
    isOnline && onlineTimer && onlineTimer.durationMs > 0
      ? Math.max(0, Math.min(1, timerRemainingMs / onlineTimer.durationMs))
      : 0;
  const isMyTimerActive = Boolean(
    isOnline && onlineTimer && onlineTimer.waitingSeats.includes(0),
  );

  const doraIndicators = getDoraIndicators(state);
  const actualDoraLabels = doraIndicators.map((t) => idToLabel(NEXT_TILE[t.id]));
  const promptAssistText =
    assistEnabled && activePrompt ? getPromptAssistMessage(activePrompt, riichiSelectMode) : '';

  const activeWaitPopup: WaitPopupInfo | null =
    hoverWaitPopup ?? (tenpaiHovered || tenpaiPinned ? currentTenpaiPopup : null);

  const utilityBtnClass =
    'px-2.5 py-1.5 rounded-[4px] text-xs font-medium text-[#e5dfd2] bg-[#080c0a]/90 hover:bg-[#141d19] hover:border-[#d9b25a]/45 border border-[#d9b25a]/22 transition-colors cursor-pointer whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.45)]';

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 sm:p-4">
      {/* Non-Blocking Online Reconnect Banner */}
      {isOnline && onlineConnectionStatus === 'reconnecting' && (
        <div
          data-testid="online-reconnect-banner"
          role="status"
          aria-live="polite"
          className="fixed top-2 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-4 py-1.5 rounded-[4px] border border-amber-400/55 bg-[#1a1308]/95 text-xs font-medium text-amber-200 shadow-[0_8px_24px_rgba(0,0,0,0.72)] whitespace-nowrap"
        >
          サーバーへ再接続中…（15秒間は席が保持されます）
        </div>
      )}
      {/* Unified Top Perimeter Flow: Round/Dora + All 4 Player Scores + Utility Controls (Zero Overlap at Any Aspect Ratio) */}
      <div className="flex flex-col gap-1.5 w-full">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {/* Top-Left: Round + 5-Slot Dora Board */}
          <div
            data-testid="dora-board"
            className="order-1 pointer-events-auto rounded-[4px] border border-[#d9b25a]/36 bg-[#080c0a]/92 px-2.5 py-1.5 flex flex-col gap-1 shadow-[0_8px_24px_rgba(0,0,0,0.58)]"
          >
            <div className="flex items-baseline gap-2 text-xs">
              <span className="font-serif-jp text-sm sm:text-base font-extrabold text-[#f7f2e6] tracking-wider">
                {getRoundLabel(state)}
              </span>
              <span className="text-[#c8c2b4] tabular-nums text-[11px]">
                {state.honba}本場 · 供託 {state.riichiSticks}
              </span>
              <span className="font-mono font-bold text-[#e6c26e] tabular-nums">
                残 {getRemainingDraws(state)}
              </span>
            </div>

            {/* 5-Slot Dora Indicator Tray */}
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] bg-[#050807] border border-white/10">
                {Array.from({ length: 5 }).map((_, slotIdx) => {
                  const ind = doraIndicators[slotIdx];
                  if (ind) {
                    return (
                      <TileSvg
                        key={`dora-slot-${slotIdx}`}
                        tile={ind}
                        className="w-[21px] h-[29px]"
                      />
                    );
                  }
                  return (
                    <div
                      key={`dora-slot-${slotIdx}`}
                      aria-hidden="true"
                      className="w-[21px] h-[29px] rounded-[3px] border border-[#245c46]/65 bg-gradient-to-b from-[#114531] to-[#082419] shadow-inner flex items-center justify-center"
                    >
                      <div className="w-[13px] h-[21px] rounded-[2px] border border-[#3a8063]/30" />
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col leading-tight">
                <span className="text-[10px] font-semibold text-[#d9b25a] tracking-widest">ドラ</span>
                <span className="text-xs font-bold text-[#f7ebd0] whitespace-nowrap">
                  {actualDoraLabels.join('・')}
                </span>
              </div>
            </div>

            {isPracticeMatch && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#d9b25a]/18 text-[11px] text-emerald-200/90 tabular-nums">
                <span className="font-bold text-[#e6c26e]">練習対局</span>
                <span className="text-white/25" aria-hidden="true">
                  ·
                </span>
                {practiceStats && practiceStats.totalDiscards > 0 ? (
                  <span>
                    最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards} (
                    {Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%)
                  </span>
                ) : (
                  <span>打牌ごとに牌効率・理由を採点</span>
                )}
              </div>
            )}
            {isOnline && onlineRoom && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#d9b25a]/18 text-[11px] text-[#cbbda0] tabular-nums">
                <span className="font-mono tracking-wider text-[#f5dfa3]">
                  ROOM {onlineRoom.roomCode}
                </span>
                {onlineTimer && !isMyTimerActive && (
                  <span className="font-mono text-[#c8c2b4]">
                    思考中 {timerRemainingSec}秒
                  </span>
                )}
              </div>
            )}
          </div>

          {/* All 4 Player Score Plaques — Inline Centered on xl+, Cleanly Wrapped Flow Row Below Header on Narrow Screens */}
          <div
            data-testid="player-score-strip"
            className="order-3 xl:order-2 w-full xl:w-auto grid grid-cols-2 sm:flex sm:flex-wrap items-stretch justify-center gap-1.5"
          >
            {[0, 1, 2, 3].map((seat) => {
              const roomSeat = isOnline && onlineRoom
                ? onlineRoom.seats.find((s) => s.seat === seat)
                : undefined;
              const onlineSeatStatus =
                roomSeat &&
                roomSeat.kind === 'human' &&
                (roomSeat.connection === 'grace_wait' || roomSeat.connection === 'cpu_takeover')
                  ? roomSeat.connection
                  : null;
              return (
                <SeatBadge
                  key={seat}
                  state={state}
                  seat={seat}
                  scoreDisplayMode={scoreDisplayMode}
                  waitHintText={seat === 0 ? waitHintText : undefined}
                  isFuriten={seat === 0 ? isFuriten : false}
                  onlineSeatStatus={onlineSeatStatus}
                  onToggleScoreMode={onToggleScoreDisplayMode}
                />
              );
            })}
          </div>

          {/* Top-Right: Harmonized Quiet-Luxury Utility Bar */}
          <div className="order-2 xl:order-3 pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
            {isPracticeMatch && onOpenPractice && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenPractice();
                }}
                className="px-2.5 py-1.5 rounded-[4px] text-xs font-semibold text-[#f5dfa3] bg-[#11261d]/92 hover:bg-[#19382b] border border-[#d9b25a]/50 transition-colors cursor-pointer whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
                title="何切るドリルを開く"
              >
                何切る
              </button>
            )}

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenRules();
              }}
              className={utilityBtnClass}
              title="麻雀ルールと役一覧を見る (?)"
            >
              役とルール
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              className={utilityBtnClass}
              title="カメラ視点を切り替え (V)"
            >
              {CAMERA_LABELS[cameraPreset]}
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              aria-label={muted ? '音声オンにする' : '音声をミュートにする'}
              className={utilityBtnClass}
            >
              {muted ? '消音中' : '音声'}
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenStats();
              }}
              className={utilityBtnClass}
            >
              戦績
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenPause();
              }}
              aria-label="メニューを開く"
              className={utilityBtnClass}
            >
              メニュー
            </button>
          </div>
        </div>

        {/* Optional Table-Hover Readout & Practice Feedback (Flows cleanly below top bar & score strip) */}
        {(hoveredTableTile || (isPracticeMatch && lastDiscardFeedback)) && (
          <div className="flex flex-col items-center gap-1.5 mx-auto max-w-[520px] w-full">
            {hoveredTableTile && (
              <div
                data-testid="table-hover-chip"
                className="flex items-center gap-2 px-3 py-1 rounded-[4px] border border-sky-400/45 bg-[#081317]/95 text-xs text-sky-100 shadow-lg tabular-nums"
              >
                <TileSvg
                  tile={{ id: hoveredTableTile.tileId, isRed: false, uid: 97000 + hoveredTableTile.tileId }}
                  className="w-[18px] h-[25px]"
                />
                <span className="font-bold text-white">{idToLabel(hoveredTableTile.tileId)}</span>
                <span className="text-white/25" aria-hidden="true">
                  ·
                </span>
                <span>見え {hoveredTableTile.visibleCount}/4</span>
                <span className="text-white/25" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono font-bold text-sky-300">
                  残 {hoveredTableTile.remaining}枚
                </span>
              </div>
            )}

            {isPracticeMatch && lastDiscardFeedback && (
              <div
                data-testid="practice-feedback-bar"
                className={`pointer-events-auto w-full rounded-[4px] border px-3 py-2 text-xs shadow-xl bg-[#080d0b]/95 ${
                  lastDiscardFeedback.grade === 'optimal'
                    ? 'border-emerald-400/55'
                    : lastDiscardFeedback.grade === 'good'
                      ? 'border-[#d9b25a]/60'
                      : 'border-rose-400/60'
                }`}
                aria-live="polite"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={`font-bold ${
                        lastDiscardFeedback.grade === 'optimal'
                          ? 'text-emerald-300'
                          : lastDiscardFeedback.grade === 'good'
                            ? 'text-[#e6c26e]'
                            : 'text-rose-300'
                      }`}
                    >
                      {lastDiscardFeedback.gradeLabel}
                    </span>
                    <span className="text-white/25" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#f5efe2] font-semibold">
                      打 {tileToLabel(lastDiscardFeedback.chosenTile)}
                      {lastDiscardFeedback.chosenTile.id !== lastDiscardFeedback.bestTile.id && (
                        <span className="text-[#e6c26e] ml-1.5">
                          （推奨: {tileToLabel(lastDiscardFeedback.bestTile)}）
                        </span>
                      )}
                    </span>
                    <span className="text-white/25" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-slate-200 tabular-nums">
                      有効牌 {lastDiscardFeedback.chosenUkeire}枚
                      {lastDiscardFeedback.ukeireLoss > 0
                        ? ` (-${lastDiscardFeedback.ukeireLoss})`
                        : ''}
                    </span>
                  </div>
                  {onDismissFeedback && (
                    <button
                      type="button"
                      onClick={onDismissFeedback}
                      aria-label="フィードバックを閉じる"
                      className="text-slate-400 hover:text-white px-1 leading-none cursor-pointer shrink-0"
                    >
                      ×
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#d7d1c3]">
                  {lastDiscardFeedback.reason}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Ceremonial Non-Blocking Round Start Splash */}
      {roundSplash && !cutInEvent && (
        <div
          data-testid="round-splash"
          className="fixed inset-x-0 top-[40%] -translate-y-1/2 z-25 pointer-events-none flex justify-center"
          aria-live="polite"
        >
          <div className="animate-wa-splash w-full max-w-[460px] py-4 px-8 text-center bg-gradient-to-r from-transparent via-[#070c0a]/90 to-transparent border-y border-[#d9b25a]/45">
            <div className="font-serif-jp text-3xl sm:text-4xl font-extrabold tracking-[0.26em] pl-[0.26em] text-[#f6f0e2] drop-shadow-[0_4px_16px_rgba(0,0,0,0.85)]">
              {roundSplash.label}
            </div>
            <div className="mt-1 text-xs tracking-[0.2em] text-[#d9b25a] font-medium tabular-nums">
              {roundSplash.sub}
            </div>
          </div>
        </div>
      )}

      {/* Theatrical Calligraphic Cut-In Banner */}
      {cutInEvent && <TheatricalCutIn event={cutInEvent} />}

      {/* Bottom-Left: Compact Auto-Toggle Strip + Tenpai Button (Dynamically anchored above 3D hand) */}
      <div
        style={{ bottom: `${handSafeBottomPx}px` }}
        className="fixed left-3 sm:left-4 z-20 pointer-events-none flex items-end gap-2"
      >
        <div
          data-testid="auto-toggles"
          className="pointer-events-auto grid grid-cols-2 md:flex md:items-center gap-1 p-1 rounded-[4px] border border-[#d9b25a]/28 bg-[#080c0a]/92 text-[11px] text-[#dcd5c5] shadow-[0_8px_22px_rgba(0,0,0,0.58)]"
        >
          {[
            { label: 'アシスト', checked: assistEnabled, onChange: onToggleAssist },
            { label: '鳴きなし', checked: noCall, onChange: onToggleNoCall },
            ...(isOnline && onToggleAutoWin
              ? [{ label: '自動和了', checked: autoWin, onChange: onToggleAutoWin }]
              : []),
            { label: 'ツモ切り', checked: autoTsumogiri, onChange: onToggleAutoTsumogiri },
            { label: '2クリック', checked: twoClick, onChange: onToggleTwoClick },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              role="checkbox"
              aria-checked={item.checked}
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                item.onChange(!item.checked);
              }}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-[3px] cursor-pointer whitespace-nowrap transition-colors select-none ${
                item.checked
                  ? 'bg-[#d9b25a]/18 text-[#f2d07a] border border-[#d9b25a]/55'
                  : 'text-[#c9c3b4] border border-white/10 hover:bg-white/5'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-3 h-3 rounded-[2px] flex items-center justify-center border text-[9px] font-bold leading-none ${
                  item.checked
                    ? 'bg-[#d9b25a] border-[#e6c26e] text-[#090e0c]'
                    : 'bg-[#070d0a] border-slate-400/45 text-transparent'
                }`}
              >
                ✓
              </span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {currentTenpaiPopup && (
          <button
            type="button"
            data-testid="tenpai-wait-btn"
            tabIndex={-1}
            onMouseEnter={() => setTenpaiHovered(true)}
            onMouseLeave={() => setTenpaiHovered(false)}
            onClick={(e) => {
              e.currentTarget.blur();
              setTenpaiPinned((p) => !p);
            }}
            className={`pointer-events-auto h-[34px] px-3 rounded-[4px] border flex items-center gap-1.5 leading-tight cursor-pointer shadow-[0_8px_22px_rgba(0,0,0,0.6)] transition-colors ${
              tenpaiPinned || tenpaiHovered
                ? 'border-[#e6c26e] bg-[#142d22] text-[#faf3e0]'
                : 'border-[#d9b25a]/70 bg-[#0a1a13]/95 text-[#e6c26e] hover:bg-[#122a1f]'
            }`}
            title="ホバーまたはクリックで聴牌の待ち牌一覧を表示"
          >
            <span className="font-serif-jp text-xs font-extrabold tracking-widest">聴牌</span>
            <span className="font-mono text-[10px] font-bold text-[#f2e2b8] tabular-nums">
              残{currentTenpaiPopup.totalRemaining}枚
            </span>
          </button>
        )}
      </div>

      {/* Center Above Human Hand: Visual Wait Popup & Compact Assist Readout */}
      <div
        style={{ bottom: `${handSafeBottomPx + 8}px` }}
        className="fixed left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center gap-1.5 w-max max-w-[92vw]"
      >
        {activeWaitPopup ? (
          <WaitPopupCard info={activeWaitPopup} riichiSelectMode={riichiSelectMode} />
        ) : (
          <>
            {riichiSelectMode && !assistEnabled && (
              <div className="px-3.5 py-1 rounded-[4px] border border-[#d9b25a]/65 bg-[#080d0b]/94 text-xs font-semibold text-[#f5dfa3] tracking-wide shadow-lg">
                リーチ宣言牌を選択してください
              </div>
            )}

            {assistEnabled && recommendation && activePrompt?.type === 'self' && (
              <div className="flex flex-wrap items-center justify-center gap-2 px-3.5 py-1.5 rounded-[4px] border border-[#d9b25a]/55 bg-[#080d0b]/94 shadow-lg text-xs font-medium">
                <span className="px-1.5 py-0.5 rounded-[2px] bg-[#d9b25a] text-[#090e0c] text-[10px] font-bold tracking-wide">
                  推奨
                </span>
                <span className="text-[#f5eedb]">{recommendation.headline}</span>
                {recommendation.targetYaku.length > 0 && (
                  <>
                    <span className="text-white/25" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#e6c26e]/90 font-normal">
                      {recommendation.targetYaku.join('・')}
                    </span>
                  </>
                )}
              </div>
            )}

            {waitTooltipText && (
              <div className="px-3.5 py-1 rounded-[4px] border border-[#d9b25a]/50 bg-[#080d0b]/94 text-xs font-medium text-[#f5eedb] shadow-lg">
                {waitTooltipText}
              </div>
            )}

            {promptAssistText && (
              <div className="px-3 py-1 rounded-[4px] border border-white/15 bg-[#080d0b]/92 text-[11px] sm:text-xs font-medium text-[#dfd8c8] shadow-md">
                {promptAssistText}
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Above Human Hand: Slim Online Turn Timer + Circular Action Buttons + Sub-Choices */}
      {(activePrompt || subChoices || isMyTimerActive) && (
        <div
          data-testid="circular-actions"
          style={{ bottom: `${handSafeBottomPx}px` }}
          className="fixed right-3 sm:right-6 z-20 pointer-events-none flex flex-col items-end gap-2.5 max-w-[94vw]"
        >
          {isMyTimerActive && onlineTimer && (
            <div
              data-testid="online-turn-timer"
              className={`pointer-events-none w-48 rounded-[4px] border px-2.5 py-1.5 bg-[#080d0b]/94 shadow-[0_8px_22px_rgba(0,0,0,0.62)] ${
                timerRemainingSec <= 5
                  ? 'border-rose-400/75'
                  : 'border-[#d9b25a]/55'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] leading-none mb-1.5">
                <span className="text-[#cbbda0] tracking-wider">
                  {onlineTimer.kind === 'claim' ? '鳴き応答' : '打牌残り'}
                </span>
                <span
                  className={`font-mono font-bold tabular-nums text-xs ${
                    timerRemainingSec <= 5 ? 'text-rose-300' : 'text-[#f5dfa3]'
                  }`}
                >
                  {timerRemainingSec}秒
                </span>
              </div>
              <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-200 ${
                    timerRemainingSec <= 5 ? 'bg-rose-500' : 'bg-[#d9b25a]'
                  }`}
                  style={{ width: `${Math.round(timerRatio * 100)}%` }}
                />
              </div>
            </div>
          )}

          {subChoices && (
            <div
              data-testid="sub-choices-picker"
              className="pointer-events-auto flex flex-wrap items-center justify-end gap-2 px-3 py-2 rounded-md border border-[#e5b84b] bg-[#091611]/96 shadow-[0_12px_28px_rgba(0,0,0,0.68)]"
            >
              <span className="text-xs font-semibold text-[#f5e3af]">
                {subChoices.type === 'chi'
                  ? 'チーの組み合わせ:'
                  : subChoices.type === 'pon'
                    ? 'ポンの組み合わせ:'
                    : '暗槓する牌を選択:'}
              </span>
              {subChoices.candidates.map((tiles, idx) => {
                const isAnkanChoice = subChoices.type === 'ankan';
                const ankanTid = tiles[0]?.id ?? 0;
                return (
                  <button
                    key={idx}
                    type="button"
                    aria-label={
                      isAnkanChoice ? `暗槓（${idToLabel(ankanTid)}）` : undefined
                    }
                    onClick={() => {
                      if (subChoices.type === 'ankan') {
                        onResolvePrompt({ type: 'ankan', tileId: ankanTid });
                      } else {
                        onResolvePrompt({ type: subChoices.type, tiles });
                      }
                    }}
                    className={`inline-flex items-center gap-0.5 px-2 py-1 rounded border border-white/25 hover:border-[#e5b84b] cursor-pointer transition-colors ${
                      isAnkanChoice
                        ? 'bg-[#103242] hover:bg-[#194c63]'
                        : 'bg-[#183b2e] hover:bg-[#235442]'
                    }`}
                  >
                    {tiles.map((t, ti) => (
                      <TileSvg
                        key={t.uid}
                        tile={t}
                        faceDown={isAnkanChoice && (ti === 0 || ti === 3)}
                        className="w-[22px] h-[31px]"
                      />
                    ))}
                  </button>
                );
              })}
              <button
                type="button"
                aria-label="選択を閉じる"
                onClick={() => onSetSubChoices(null)}
                className="px-2 py-1 rounded text-xs font-bold text-slate-300 hover:text-white bg-white/10 hover:bg-white/20 cursor-pointer transition-colors"
              >
                ×
              </button>
            </div>
          )}

          {activePrompt && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2.5">
              {activePrompt.type === 'self' && (
                <>
                  {!riichiSelectMode && activePrompt.legal.ankans.length === 1 && (() => {
                    const tid = activePrompt.legal.ankans[0];
                    const matching = state.players[0].hand.filter((t) => t.id === tid);
                    const previewTile =
                      matching.find((t) => t.isRed) ??
                      matching[0] ?? { uid: -100 - tid, id: tid, isRed: false };
                    return (
                      <CircularActionButton
                        key={`ankan-${tid}`}
                        testId="btn-ankan"
                        label="暗槓"
                        subLabel={idToLabel(tid)}
                        previewTile={previewTile}
                        ariaLabel={`暗槓（${idToLabel(tid)}）`}
                        variant="ankan"
                        onClick={() => onResolvePrompt({ type: 'ankan', tileId: tid })}
                      />
                    );
                  })()}

                  {!riichiSelectMode && activePrompt.legal.ankans.length > 1 && (
                    <CircularActionButton
                      testId="btn-ankan"
                      label="暗槓"
                      subLabel={`${activePrompt.legal.ankans.length}種`}
                      ariaLabel="暗槓を選択"
                      variant="ankan"
                      onClick={() => {
                        const candidates = activePrompt.legal.ankans.map((tid) => {
                          const raw = state.players[0].hand.filter((t) => t.id === tid);
                          const normal = raw.filter((t) => !t.isRed);
                          const red = raw.filter((t) => t.isRed);
                          if (red.length > 0 && normal.length >= 2) {
                            return [normal[0], ...red, ...normal.slice(1)];
                          }
                          return raw.length === 4
                            ? raw
                            : [0, 1, 2, 3].map((k) => ({
                                uid: -200 - tid * 4 - k,
                                id: tid,
                                isRed: false,
                              }));
                        });
                        onSetSubChoices({ type: 'ankan', candidates });
                      }}
                    />
                  )}

                  {!riichiSelectMode &&
                    activePrompt.legal.kakans.map((tid) => {
                      const previewTile =
                        state.players[0].hand.find((t) => t.id === tid) ?? {
                          uid: -300 - tid,
                          id: tid,
                          isRed: false,
                        };
                      return (
                        <CircularActionButton
                          key={`kakan-${tid}`}
                          testId={`btn-kakan-${tid}`}
                          label="加槓"
                          subLabel={idToLabel(tid)}
                          previewTile={previewTile}
                          ariaLabel={`加槓（${idToLabel(tid)}）`}
                          variant="call"
                          onClick={() => onResolvePrompt({ type: 'kakan', tileId: tid })}
                        />
                      );
                    })}

                  {activePrompt.legal.riichiDiscards.length > 0 &&
                    (riichiSelectMode ? (
                      <CircularActionButton
                        label="解除"
                        subLabel="リーチ"
                        variant="cancel"
                        onClick={() => onToggleRiichiSelect(false)}
                      />
                    ) : (
                      <CircularActionButton
                        label="リーチ"
                        variant="riichi"
                        onClick={() => onToggleRiichiSelect(true)}
                      />
                    ))}

                  {activePrompt.legal.canKyushu && (
                    <CircularActionButton
                      label="流局"
                      subLabel="九種九牌"
                      variant="cancel"
                      onClick={() => onResolvePrompt({ type: 'kyushu' })}
                    />
                  )}

                  {activePrompt.legal.canTsumo && (
                    <CircularActionButton
                      label="ツモ"
                      variant="win"
                      onClick={() => onResolvePrompt({ type: 'tsumo' })}
                    />
                  )}
                </>
              )}

              {activePrompt.type === 'claim' && (
                <>
                  <CircularActionButton
                    label="パス"
                    variant="pass"
                    onClick={() => onResolvePrompt({ type: 'pass' })}
                  />

                  {activePrompt.options.chiOptions.length > 0 && (
                    <CircularActionButton
                      label="チー"
                      variant="call"
                      onClick={() => {
                        if (activePrompt.options.chiOptions.length === 1) {
                          onResolvePrompt({
                            type: 'chi',
                            tiles: activePrompt.options.chiOptions[0],
                          });
                        } else {
                          onSetSubChoices({
                            type: 'chi',
                            candidates: activePrompt.options.chiOptions,
                          });
                        }
                      }}
                    />
                  )}

                  {activePrompt.options.ponOptions.length > 0 && (
                    <CircularActionButton
                      label="ポン"
                      variant="call"
                      onClick={() => {
                        if (activePrompt.options.ponOptions.length === 1) {
                          onResolvePrompt({
                            type: 'pon',
                            tiles: activePrompt.options.ponOptions[0],
                          });
                        } else {
                          onSetSubChoices({
                            type: 'pon',
                            candidates: activePrompt.options.ponOptions,
                          });
                        }
                      }}
                    />
                  )}

                  {activePrompt.options.minkanOptions.length > 0 && (
                    <CircularActionButton
                      label="カン"
                      variant="call"
                      onClick={() =>
                        onResolvePrompt({
                          type: 'minkan',
                          tiles: activePrompt.options.minkanOptions[0],
                        })
                      }
                    />
                  )}

                  {activePrompt.options.canRon && (
                    <CircularActionButton
                      label="ロン"
                      variant="win"
                      onClick={() => onResolvePrompt({ type: 'ron' })}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
