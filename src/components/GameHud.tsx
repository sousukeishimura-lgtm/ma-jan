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
  if (faceDown || !tile) {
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
  onOpenPractice: () => void;
  onOpenRules: () => void;
  onOpenStats: () => void;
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
  onOpenPractice,
  onOpenRules,
  onOpenStats,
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

        {/* Single Focal Primary CTA */}
        <button
          type="button"
          data-start="true"
          onClick={onStart}
          className="px-14 py-3.5 rounded-[4px] font-serif-jp font-bold text-base sm:text-lg tracking-[0.26em] pl-[calc(3.5rem+0.26em)] text-[#090e0c] bg-gradient-to-b from-[#e4c16f] to-[#c99e44] hover:from-[#edd086] hover:to-[#d4aa50] active:translate-y-[1px] border border-[#f5dfa3]/70 transition-all shadow-[0_12px_32px_rgba(0,0,0,0.65)] cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f5dfa3]"
        >
          対局を始める
        </button>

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
  subChoices: { type: 'chi' | 'pon'; candidates: Tile[][] } | null;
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
  onToggleScoreDisplayMode?: () => void;
  onResolvePrompt: (action: SelfAction | ClaimAction) => void;
  onToggleRiichiSelect: (val: boolean) => void;
  onSetSubChoices: (val: { type: 'chi' | 'pon'; candidates: Tile[][] } | null) => void;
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
    if (prompt.legal.riichiDiscards.length > 0) {
      return 'リーチ可能！「リーチ」を押して宣言牌を選ぶと1,000点供託してリーチできます';
    }
    if (prompt.legal.ankans.length > 0 || prompt.legal.kakans.length > 0) {
      return '同じ牌4枚の「カン」ができます（ドラが増えて1枚補充されます）';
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
  compact?: boolean;
  scoreDisplayMode: 'absolute' | 'diff';
  onToggleScoreMode?: () => void;
}

const SeatBadge: React.FC<SeatBadgeProps> = ({
  state,
  seat,
  compact = false,
  scoreDisplayMode,
  onToggleScoreMode,
}) => {
  const p = state.players[seat];
  const humanScore = state.players[0].score;
  const wind = WIND_LABELS[getSeatWind(state, seat)];
  const isTurn = state.turn === seat;
  const isDealer = state.dealer === seat;
  const diffInfo = formatScoreDiff(p.score, humanScore);

  return (
    <button
      type="button"
      tabIndex={-1}
      onClick={(e) => {
        e.currentTarget.blur();
        onToggleScoreMode?.();
      }}
      title="クリックで持ち点／自分との点差表示を切り替え"
      className={`pointer-events-auto text-left rounded-[4px] border px-2.5 py-1.5 shadow-[0_6px_18px_rgba(0,0,0,0.52)] transition-colors cursor-pointer ${
        isTurn
          ? 'border-[#d9b25a] bg-[#101c16]/95'
          : 'border-[#d9b25a]/22 bg-[#080c0a]/90 hover:border-[#d9b25a]/50'
      } ${compact ? 'flex items-center gap-2.5' : 'flex flex-col gap-0.5 min-w-[112px]'}`}
    >
      <div className="flex items-center justify-between gap-1.5 text-[11px]">
        <div className="flex items-center gap-1.5">
          <span
            className={`px-1.5 py-0.5 rounded-[2px] text-[10px] font-bold leading-none ${
              isDealer
                ? 'bg-[#8f1d1b] text-[#fdebe8] border border-[#e06d66]/45'
                : 'bg-[#122e23] text-[#e5dfd2] border border-white/12'
            }`}
          >
            {wind}
          </span>
          <span className="font-medium text-[#e5dfd2] whitespace-nowrap">{p.name}</span>
        </div>
        {isTurn && <span className="text-[10px] font-bold text-[#e5c16c]">手番</span>}
      </div>

      <div className="flex items-center justify-between gap-2">
        {scoreDisplayMode === 'diff' && seat !== 0 ? (
          <span className={`font-mono font-bold text-sm tabular-nums ${diffInfo.colorClass}`}>
            {diffInfo.text}
          </span>
        ) : (
          <span className="font-mono font-bold text-sm text-[#f7f3ea] tabular-nums">
            {p.score.toLocaleString()}
          </span>
        )}
        {p.isRiichi && (
          <span className="px-1.5 py-0.5 rounded-[2px] bg-[#d9b25a] text-[#090e0c] text-[10px] font-bold leading-none">
            リーチ
          </span>
        )}
      </div>
    </button>
  );
};

interface CircularActionButtonProps {
  label: string;
  subLabel?: string;
  variant: 'win' | 'riichi' | 'call' | 'cancel' | 'pass';
  onClick: () => void;
}

const CircularActionButton: React.FC<CircularActionButtonProps> = ({
  label,
  subLabel,
  variant,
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
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      className={`${sizeClass} ${toneClass} rounded-full flex flex-col items-center justify-center leading-tight cursor-pointer transition-transform hover:scale-105 active:scale-95 select-none shrink-0`}
    >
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

  const bandStyle = {
    '--cutin-dur': `${event.durationMs}ms`,
  } as React.CSSProperties;

  if (isCall) {
    return (
      <div
        key={event.id}
        data-testid="theatrical-cutin"
        data-cutin-kind="call"
        className="fixed inset-x-0 top-[41%] -translate-y-1/2 z-30 pointer-events-none flex justify-center px-4"
        aria-live="polite"
      >
        <div
          style={bandStyle}
          className="animate-cutin-band relative overflow-hidden w-full max-w-[380px] py-2.5 px-8 text-center border-y border-[#d9b25a]/75 bg-gradient-to-r from-transparent via-[#070d0a]/94 to-transparent"
        >
          <div className="animate-slash-sweep absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-transparent via-[#f6df9d]/40 to-transparent" />
          <div className="relative flex items-center justify-center gap-3">
            <span className="text-[11px] tracking-[0.18em] text-[#d9b25a]/90 font-medium">
              {event.seatRelation} · {event.actorName}
            </span>
          </div>
          <div
            style={bandStyle}
            className="animate-cutin-text relative font-serif-jp text-3xl sm:text-4xl font-extrabold tracking-[0.28em] pl-[0.28em] text-[#f3d482] drop-shadow-[0_6px_18px_rgba(0,0,0,0.92)]"
          >
            {event.label}
          </div>
        </div>
      </div>
    );
  }

  // Palette + Geometry differentiation:
  // - Ron: Vermilion-Gold + Sharp Diagonal Slash (裂閃)
  // - Tsumo: Pale-Asagi / Platinum + Gold + Radial Sunburst & Concentric Rings (放射光芒)
  // - Riichi: Deep Lacquer Sumi-e Brush + Double Gold Rails + Vermilion Seal (立直 / 両立直)
  const bandBgClass = isRon
    ? 'bg-gradient-to-r from-transparent via-[#1c0707]/95 to-transparent border-y-2 border-[#e35648]/85'
    : isTsumo
      ? 'bg-gradient-to-r from-transparent via-[#061816]/95 to-transparent border-y-2 border-[#7ef3e5]/80'
      : event.isSelf
        ? 'bg-gradient-to-r from-transparent via-[#0b0f0c]/96 to-transparent border-y-2 border-[#e8c36b]/90'
        : 'bg-gradient-to-r from-transparent via-[#160b09]/96 to-transparent border-y-2 border-[#e07a52]/85';

  const textClass = isRon
    ? 'text-[#fde6a6] drop-shadow-[0_0_24px_rgba(227,76,60,0.85)]'
    : isTsumo
      ? 'text-[#eafffc] drop-shadow-[0_0_24px_rgba(110,231,216,0.8)]'
      : 'text-[#f8e1a0] drop-shadow-[0_0_22px_rgba(228,187,94,0.75)]';

  const kickerLabel = isMultiRon
    ? `${event.seats!.length}人同時ロン · ${event.actorName}`
    : isRiichi
      ? `${event.seatRelation} · ${event.actorName}${event.isDoubleRiichi ? ' · ダブルリーチ' : ''}`
      : `${event.seatRelation} · ${event.actorName}`;

  const hankoText = isRiichi
    ? event.isDoubleRiichi
      ? '両立直'
      : '立直'
    : isRon
      ? '栄和'
      : '自摸';

  return (
    <div
      key={event.id}
      data-testid="theatrical-cutin"
      data-cutin-kind={event.kind}
      className="fixed inset-x-0 top-[41%] -translate-y-1/2 z-30 pointer-events-none flex justify-center overflow-hidden"
      aria-live="polite"
    >
      <div
        style={bandStyle}
        className={`animate-cutin-band relative w-full max-w-[920px] max-h-[26vh] py-4 sm:py-5 px-8 text-center overflow-hidden ${bandBgClass}`}
      >
        {/* Sumi-e Brush Stroke & Geometry Motif Layer */}
        <svg
          viewBox="0 0 920 180"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        >
          <defs>
            <radialGradient id={`cutin-flare-${event.id}`} cx="50%" cy="50%" r="48%">
              <stop
                offset="0%"
                stopColor={isRon ? '#ef5644' : isTsumo ? '#7ef3e5' : '#f2c863'}
                stopOpacity="0.42"
              />
              <stop
                offset="55%"
                stopColor={isRon ? '#b92a22' : isTsumo ? '#259d93' : '#c68e32'}
                stopOpacity="0.14"
              />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Center luminous aura flare inside band */}
          <rect x="0" y="0" width="920" height="180" fill={`url(#cutin-flare-${event.id})`} />

          {/* Tapered Japanese sumi-e ink brush sweep behind calligraphy */}
          <path
            d="M36 96 C210 54, 410 58, 680 84 C780 94, 845 78, 898 68 L882 118 C690 136, 340 136, 62 114 Z"
            fill={isRon ? '#3a0a0a' : isTsumo ? '#082c28' : '#050807'}
            opacity="0.78"
          />
          {/* Gold hairline decorative rails */}
          <line
            x1="72"
            y1="14"
            x2="848"
            y2="14"
            stroke={isTsumo ? '#7ef3e5' : '#f0cd76'}
            strokeOpacity="0.58"
            strokeWidth="1.2"
          />
          <line
            x1="72"
            y1="166"
            x2="848"
            y2="166"
            stroke={isTsumo ? '#7ef3e5' : '#f0cd76'}
            strokeOpacity="0.58"
            strokeWidth="1.2"
          />

          {/* Flanking Wa-Modern Gold / Asagi Diamond Foil Glints */}
          {[
            [185, 42, 6],
            [238, 134, 4.5],
            [292, 54, 3.8],
            [632, 48, 4.2],
            [690, 132, 6],
            [744, 58, 4],
          ].map(([cx, cy, s], idx) => (
            <polygon
              key={idx}
              points={`${cx},${cy - s} ${cx + s * 0.72},${cy} ${cx},${cy + s} ${cx - s * 0.72},${cy}`}
              fill={
                isTsumo
                  ? idx % 2 === 0
                    ? '#c6fff8'
                    : '#f5d47a'
                  : idx % 2 === 0
                    ? '#fff0b8'
                    : '#ef5b4a'
              }
              opacity={idx % 2 === 0 ? '0.88' : '0.7'}
            />
          ))}

          {/* Ron: Sharp Diagonal Lightning Slash Geometry (裂閃) */}
          {isRon && (
            <g>
              <polygon
                points="155,178 430,4 492,4 228,178"
                fill="#ef5a48"
                opacity="0.36"
              />
              <polygon
                points="445,178 682,6 710,6 480,178"
                fill="#f8dd8c"
                opacity="0.42"
              />
              <line
                x1="108"
                y1="170"
                x2="812"
                y2="10"
                stroke="#fff4cc"
                strokeWidth="2.8"
                strokeOpacity="0.9"
              />
            </g>
          )}

          {/* Tsumo: High-Luminance Pale-Asagi + Gold Radial Rays Geometry (放射光芒) */}
          {isTsumo && (
            <g transform="translate(460 90)">
              {[0, 22.5, 45, 67.5, 90, 112.5, 135, 157.5].map((deg) => (
                <line
                  key={deg}
                  x1="-400"
                  y1="0"
                  x2="400"
                  y2="0"
                  stroke={deg % 45 === 0 ? '#b7fff6' : '#f5d47a'}
                  strokeOpacity={deg % 45 === 0 ? '0.42' : '0.28'}
                  strokeWidth={deg % 45 === 0 ? '2.2' : '1.1'}
                  transform={`rotate(${deg})`}
                />
              ))}
              <circle cx="0" cy="0" r="68" fill="none" stroke="#b7fff6" strokeOpacity="0.58" strokeWidth="1.8" />
              <circle cx="0" cy="0" r="108" fill="none" stroke="#f5d47a" strokeOpacity="0.32" strokeWidth="1" />
            </g>
          )}

          {/* Riichi: Sweeping Golden Speed Lines & Brush Accents */}
          {isRiichi && (
            <g>
              <line
                x1="18"
                y1="48"
                x2="902"
                y2="48"
                stroke="#f5d47a"
                strokeOpacity="0.46"
                strokeWidth="1.6"
              />
              <line
                x1="54"
                y1="134"
                x2="866"
                y2="134"
                stroke={event.isSelf ? '#f5d47a' : '#ef6552'}
                strokeOpacity="0.5"
                strokeWidth="1.6"
              />
              <polygon
                points="110,90 260,82 260,98"
                fill="#f8dd8c"
                opacity="0.34"
              />
              <polygon
                points="810,90 660,82 660,98"
                fill="#f8dd8c"
                opacity="0.34"
              />
            </g>
          )}
        </svg>

        {/* Tsumo Concentric Pulse Ring */}
        {isTsumo && !event.reducedMotion && (
          <div className="animate-tsumo-ring absolute left-1/2 top-1/2 -ml-16 -mt-16 w-32 h-32 rounded-full border-2 border-[#a7fff5]/75 pointer-events-none" />
        )}

        {/* Sweeping Glint Streak */}
        {!event.reducedMotion && (
          <div
            className={`animate-slash-sweep absolute inset-y-0 left-0 w-36 pointer-events-none bg-gradient-to-r from-transparent ${
              isTsumo
                ? 'via-[#c5fff8]/55'
                : isRon
                  ? 'via-[#ffe5a3]/55'
                  : 'via-[#f7df9c]/50'
            } to-transparent`}
          />
        )}

        {/* Foreground Typography & Vermilion Seal */}
        <div className="relative z-10 flex flex-col items-center justify-center">
          <div className="text-[11px] sm:text-xs tracking-[0.24em] text-[#ede3c8]/92 font-semibold mb-0.5">
            {kickerLabel}
          </div>

          <div
            style={bandStyle}
            className="animate-cutin-text flex items-center justify-center gap-3.5 sm:gap-4"
          >
            <span
              className={`font-serif-jp text-5xl sm:text-6xl font-extrabold tracking-[0.26em] pl-[0.26em] leading-none ${textClass}`}
            >
              {event.label}
            </span>
            <span
              aria-hidden="true"
              className={`inline-flex items-center justify-center px-1.5 py-1 rounded-[3px] border font-serif-jp text-xs sm:text-sm font-extrabold leading-none shadow-[0_4px_14px_rgba(0,0,0,0.65)] ${
                isTsumo
                  ? 'border-[#8af5e8]/85 bg-[#0e4942]/95 text-[#eafffc]'
                  : 'border-[#ef6b5e]/85 bg-[#9c1c18]/95 text-[#fdeee8]'
              }`}
            >
              {hankoText}
            </span>
          </div>
        </div>
      </div>
    </div>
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
}) => {
  const [tenpaiHovered, setTenpaiHovered] = React.useState(false);
  const [tenpaiPinned, setTenpaiPinned] = React.useState(false);

  React.useEffect(() => {
    if (!currentTenpaiPopup) {
      setTenpaiHovered(false);
      setTenpaiPinned(false);
    }
  }, [currentTenpaiPopup]);

  const human = state.players[0];
  const doraIndicators = getDoraIndicators(state);
  const actualDoraLabels = doraIndicators.map((t) => idToLabel(NEXT_TILE[t.id]));
  const humanWind = WIND_LABELS[getSeatWind(state, 0)];
  const isDealer = state.dealer === 0;
  const isHumanTurn = state.turn === 0;
  const promptAssistText =
    assistEnabled && activePrompt ? getPromptAssistMessage(activePrompt, riichiSelectMode) : '';

  const activeWaitPopup: WaitPopupInfo | null =
    hoverWaitPopup ?? (tenpaiHovered || tenpaiPinned ? currentTenpaiPopup : null);

  const utilityBtnClass =
    'px-2.5 py-1.5 rounded-[4px] text-xs font-medium text-[#e5dfd2] bg-[#080c0a]/90 hover:bg-[#141d19] hover:border-[#d9b25a]/45 border border-[#d9b25a]/22 transition-colors cursor-pointer whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.45)]';

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 sm:p-4">
      {/* Top Perimeter Row */}
      <div className="flex items-start justify-between gap-3">
        {/* Top-Left: Round + 5-Slot Dora Board */}
        <div
          data-testid="dora-board"
          className="pointer-events-auto rounded-[4px] border border-[#d9b25a]/36 bg-[#080c0a]/92 px-3 py-2 flex flex-col gap-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.58)]"
        >
          <div className="flex items-baseline gap-2.5 text-xs">
            <span className="font-serif-jp text-base font-extrabold text-[#f7f2e6] tracking-wider">
              {getRoundLabel(state)}
            </span>
            <span className="text-[#c8c2b4] tabular-nums">
              {state.honba}本場 · 供託 {state.riichiSticks}
            </span>
            <span className="font-mono font-bold text-[#e6c26e] tabular-nums">
              残 {getRemainingDraws(state)}
            </span>
          </div>

          {/* 5-Slot Dora Indicator Tray */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 px-1.5 py-1 rounded-[3px] bg-[#050807] border border-white/10">
              {Array.from({ length: 5 }).map((_, slotIdx) => {
                const ind = doraIndicators[slotIdx];
                if (ind) {
                  return (
                    <TileSvg
                      key={`dora-slot-${slotIdx}`}
                      tile={ind}
                      className="w-[23px] h-[32px]"
                    />
                  );
                }
                return (
                  <div
                    key={`dora-slot-${slotIdx}`}
                    aria-hidden="true"
                    className="w-[23px] h-[32px] rounded-[3px] border border-[#245c46]/65 bg-gradient-to-b from-[#114531] to-[#082419] shadow-inner flex items-center justify-center"
                  >
                    <div className="w-[15px] h-[24px] rounded-[2px] border border-[#3a8063]/30" />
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
        </div>

        {/* Top-Center: Facing Seat + Optional Table-Hover Readout + Practice Feedback Only */}
        <div className="hidden md:flex flex-col items-center gap-1.5 max-w-[520px]">
          <SeatBadge
            state={state}
            seat={2}
            compact
            scoreDisplayMode={scoreDisplayMode}
            onToggleScoreMode={onToggleScoreDisplayMode}
          />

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

        {/* Top-Right: Harmonized Quiet-Luxury Utility Bar */}
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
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

      {/* Left & Right Outer Perimeter Opponent Score Plates */}
      <div className="hidden xl:block fixed left-3 top-[46%] -translate-y-1/2 z-10 pointer-events-none">
        <SeatBadge
          state={state}
          seat={3}
          scoreDisplayMode={scoreDisplayMode}
          onToggleScoreMode={onToggleScoreDisplayMode}
        />
      </div>
      <div className="hidden xl:block fixed right-3 top-[46%] -translate-y-1/2 z-10 pointer-events-none">
        <SeatBadge
          state={state}
          seat={1}
          scoreDisplayMode={scoreDisplayMode}
          onToggleScoreMode={onToggleScoreDisplayMode}
        />
      </div>

      <div className="xl:hidden flex justify-between px-1 pointer-events-none">
        <SeatBadge
          state={state}
          seat={3}
          compact
          scoreDisplayMode={scoreDisplayMode}
          onToggleScoreMode={onToggleScoreDisplayMode}
        />
        <SeatBadge
          state={state}
          seat={1}
          compact
          scoreDisplayMode={scoreDisplayMode}
          onToggleScoreMode={onToggleScoreDisplayMode}
        />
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

      {/* Bottom-Left: Human Plate + Auto-Toggle Dock + Tenpai Wait Button */}
      <div className="fixed left-3 sm:left-4 bottom-[124px] sm:bottom-[144px] z-20 pointer-events-none flex flex-col items-start gap-1.5">
        {/* Human Seat Plate (clickable to toggle score diff mode) */}
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleScoreDisplayMode?.();
          }}
          title="クリックで他家の点差表示を切り替え"
          className={`pointer-events-auto text-left rounded-[4px] border px-2.5 py-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.58)] transition-colors cursor-pointer min-w-[164px] ${
            isHumanTurn
              ? 'border-[#d9b25a] bg-[#101c16]/95'
              : 'border-[#d9b25a]/25 bg-[#080c0a]/92 hover:border-[#d9b25a]/50'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5">
              <span
                className={`px-1.5 py-0.5 rounded-[2px] text-[10px] font-bold leading-none ${
                  isDealer
                    ? 'bg-[#8f1d1b] text-[#fdebe8] border border-[#e06d66]/45'
                    : 'bg-[#122e23] text-[#e5dfd2] border border-white/12'
                }`}
              >
                {humanWind}
                {isDealer ? '親' : ''}
              </span>
              <span className="font-medium text-[#ede6d6]">{human.name}</span>
            </div>
            <span className="text-[10px] text-[#aca696]">
              {scoreDisplayMode === 'diff' ? '点差表示' : isHumanTurn ? '手番' : '点数'}
            </span>
          </div>

          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span className="font-mono font-bold text-base text-[#f7f3ea] tabular-nums">
              {human.score.toLocaleString()}
            </span>
            <div className="flex items-center gap-1">
              {human.isRiichi && (
                <span className="px-1.5 py-0.5 rounded-[2px] bg-[#d9b25a] text-[#090e0c] text-[10px] font-bold leading-none">
                  リーチ
                </span>
              )}
              {isFuriten && (
                <span
                  className="px-1.5 py-0.5 rounded-[2px] bg-[#8f1d1b] text-white text-[10px] font-bold leading-none"
                  title="待ち牌を捨てているためロンできません（ツモは可能）"
                >
                  フリテン
                </span>
              )}
            </div>
          </div>

          {waitHintText && (
            <div className="mt-1 pt-1 border-t border-white/10 text-[11px] font-medium text-[#e6c26e] truncate max-w-[200px]">
              {waitHintText}
            </div>
          )}
        </button>

        {/* Auto-Toggles Grid + Tenpai Wait Trigger */}
        <div className="pointer-events-auto flex items-end gap-2">
          <div
            data-testid="auto-toggles"
            className="grid grid-cols-2 gap-1 p-1.5 rounded-[4px] border border-[#d9b25a]/28 bg-[#080c0a]/92 text-[11px] text-[#dcd5c5] shadow-[0_8px_22px_rgba(0,0,0,0.58)]"
          >
            {[
              { label: 'アシスト', checked: assistEnabled, onChange: onToggleAssist },
              { label: '鳴きなし', checked: noCall, onChange: onToggleNoCall },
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
              className={`h-[56px] px-3 rounded-[4px] border flex flex-col items-center justify-center leading-tight cursor-pointer shadow-[0_8px_22px_rgba(0,0,0,0.6)] transition-colors ${
                tenpaiPinned || tenpaiHovered
                  ? 'border-[#e6c26e] bg-[#142d22] text-[#faf3e0]'
                  : 'border-[#d9b25a]/70 bg-[#0a1a13]/95 text-[#e6c26e] hover:bg-[#122a1f]'
              }`}
              title="ホバーまたはクリックで聴牌の待ち牌一覧を表示"
            >
              <span className="font-serif-jp text-sm font-extrabold tracking-widest">聴牌</span>
              <span className="font-mono text-[10px] font-bold text-[#f2e2b8] tabular-nums mt-0.5">
                残{currentTenpaiPopup.totalRemaining}枚
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Center Above Human Hand: Visual Wait Popup & Compact Assist Readout */}
      <div className="fixed left-1/2 -translate-x-1/2 bottom-[168px] sm:bottom-[194px] z-20 pointer-events-none flex flex-col items-center gap-1.5 w-max max-w-[92vw]">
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

      {/* Right Above Human Hand: Mahjong Soul Circular Action Medal Buttons + Sub-Choices */}
      {(activePrompt || subChoices) && (
        <div
          data-testid="circular-actions"
          className="fixed right-3 sm:right-6 bottom-[162px] sm:bottom-[190px] z-20 pointer-events-none flex flex-col items-end gap-2.5 max-w-[94vw]"
        >
          {subChoices && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2 px-3 py-2 rounded-md border border-[#e5b84b] bg-[#091611]/96 shadow-[0_12px_28px_rgba(0,0,0,0.68)]">
              <span className="text-xs font-semibold text-[#f5e3af]">
                {subChoices.type === 'chi' ? 'チー' : 'ポン'}の組み合わせ:
              </span>
              {subChoices.candidates.map((tiles, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onResolvePrompt({ type: subChoices.type, tiles })}
                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-[#183b2e] hover:bg-[#235442] border border-white/25 hover:border-[#e5b84b] cursor-pointer transition-colors"
                >
                  {tiles.map((t) => (
                    <TileSvg key={t.uid} tile={t} className="w-[22px] h-[31px]" />
                  ))}
                </button>
              ))}
            </div>
          )}

          {activePrompt && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2.5">
              {activePrompt.type === 'self' && (
                <>
                  {activePrompt.legal.ankans.map((tid) => (
                    <CircularActionButton
                      key={`ankan-${tid}`}
                      label="暗槓"
                      subLabel={idToLabel(tid)}
                      variant="call"
                      onClick={() => onResolvePrompt({ type: 'ankan', tileId: tid })}
                    />
                  ))}

                  {activePrompt.legal.kakans.map((tid) => (
                    <CircularActionButton
                      key={`kakan-${tid}`}
                      label="加槓"
                      subLabel={idToLabel(tid)}
                      variant="call"
                      onClick={() => onResolvePrompt({ type: 'kakan', tileId: tid })}
                    />
                  ))}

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
