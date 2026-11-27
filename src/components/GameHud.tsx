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
} from '../mahjong/advisor';
import type { HumanPromptPayload } from '../mahjong/runtime';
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
// 2. Title Overlay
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
    <div className="fixed inset-0 z-20 flex flex-col justify-between pointer-events-none bg-[radial-gradient(ellipse_at_50%_48%,rgba(5,12,9,0.06)_0%,rgba(5,11,8,0.46)_66%,rgba(4,9,7,0.74)_100%)]">
      <div className="h-6" />

      <div className="mx-auto flex flex-col items-center px-6 text-center pointer-events-auto">
        <svg
          viewBox="0 0 420 124"
          className="w-[310px] sm:w-[400px] h-auto mb-3 drop-shadow-[0_10px_28px_rgba(0,0,0,0.65)]"
          role="img"
          aria-label="四麻 3D 立体手牌麻雀"
        >
          <rect
            x="16"
            y="10"
            width="388"
            height="104"
            rx="8"
            fill="rgba(10, 14, 13, 0.92)"
            stroke="#b89348"
            strokeWidth="2"
          />
          <rect
            x="23"
            y="17"
            width="374"
            height="90"
            rx="5"
            fill="none"
            stroke="rgba(184, 147, 72, 0.32)"
            strokeWidth="1"
          />
          <g transform="translate(46, 33)">
            <path d="M0 10 L18 4 L34 10 L34 46 L16 52 L0 46 Z" fill="#0c4c36" />
            <path d="M0 10 L18 4 L29 8 L29 44 L11 50 L0 46 Z" fill="#e5dcc5" />
            <path d="M18 4 L34 10 L29 12 L13 6 Z" fill="#cfc3a6" />
            <text
              x="14"
              y="34"
              textAnchor="middle"
              fontSize="18"
              fontWeight="800"
              fill="#a31616"
              fontFamily="Hiragino Mincho ProN, Yu Mincho, serif"
            >
              中
            </text>
          </g>
          <text
            x="224"
            y="64"
            textAnchor="middle"
            fontSize="42"
            fontWeight="800"
            letterSpacing="0.14em"
            fill="#ede6d4"
            fontFamily="Hiragino Mincho ProN, Yu Mincho, serif"
          >
            四麻 3D
          </text>
          <text
            x="224"
            y="92"
            textAnchor="middle"
            fontSize="13.5"
            fontWeight="600"
            letterSpacing="0.22em"
            fill="#d4ad58"
          >
            立体手牌・高級和モダン四人麻雀
          </text>
        </svg>

        <div className="flex flex-wrap items-center justify-center gap-3 px-4 py-3 rounded-lg border border-[#b89348]/35 bg-[#0b0f0d]/92 mb-5">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span className="whitespace-nowrap">対局形式</span>
            <select
              aria-label="対局形式"
              value={mode}
              onChange={(e) => onChangeMode(e.target.value as GameMode)}
              className="rounded border border-white/15 bg-[#151c19] px-2.5 py-1.5 text-xs font-semibold text-[#ede6d4] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d4ad58]"
            >
              <option value="hanchan">半荘戦（東南）</option>
              <option value="tonpuu">東風戦</option>
            </select>
          </label>

          <span className="text-white/20" aria-hidden="true">
            |
          </span>

          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span className="whitespace-nowrap">CPU 強さ</span>
            <select
              aria-label="CPU 強さ"
              value={aiLevel}
              onChange={(e) => onChangeAiLevel(Number(e.target.value))}
              className="rounded border border-white/15 bg-[#151c19] px-2.5 py-1.5 text-xs font-semibold text-[#ede6d4] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d4ad58]"
            >
              <option value={3}>Lv.3 押し引き</option>
              <option value={2}>Lv.2 牌効率</option>
              <option value={1}>Lv.1 ランダム</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            data-start="true"
            onClick={onStart}
            className="px-9 py-3 rounded-md font-bold text-base tracking-[0.12em] text-[#0c110f] bg-[#d8b159] hover:bg-[#e5c270] active:translate-y-[1px] transition-colors shadow-[0_8px_24px_rgba(0,0,0,0.55)] cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            対局開始
          </button>

          <button
            type="button"
            onClick={onOpenPractice}
            className="px-6 py-3 rounded-md font-bold text-sm text-[#f7e7be] bg-[#142c22] hover:bg-[#1b3d2f] border border-[#e5b84b]/65 transition-colors shadow-[0_6px_18px_rgba(0,0,0,0.45)] cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e5b84b]"
          >
            練習モード
          </button>

          <button
            type="button"
            onClick={onOpenRules}
            className="px-5 py-3 rounded-md font-semibold text-sm text-[#f3dfb0] bg-[#14211b] hover:bg-[#1e3128] border border-[#d4ad58]/45 transition-colors cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d4ad58]"
          >
            ルール・役を見る
          </button>

          <button
            type="button"
            onClick={onOpenStats}
            className="px-5 py-3 rounded-md font-semibold text-sm text-[#ede6d4] bg-[#131917] hover:bg-[#1c2522] border border-[#b89348]/30 transition-colors cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d4ad58]"
          >
            戦績を見る
          </button>
        </div>
      </div>

      <div className="pb-5 px-4 text-center text-xs text-slate-200/90 tracking-wide">
        立体手牌をクリックで打牌 · 矢印キー＋Enter操作可 · V 視点切替 · ? ルール一覧 · P ポーズ · M 音声
      </div>
    </div>
  );
};

// ============================================================================
// 3. Active Playing HUD
// ============================================================================

interface PlayingHudProps {
  state: GameState;
  statusText: string;
  lastDiscardText: string;
  waitHintText: string;
  waitTooltipText: string;
  isFuriten: boolean;
  callBanner: string | null;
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
  standard: '視点: 標準卓上',
  closeup: '視点: 手牌立体',
  overhead: '視点: 俯瞰',
};

function getPromptAssistMessage(
  prompt: HumanPromptPayload,
  riichiSelectMode: boolean,
): string {
  if (prompt.type === 'self') {
    if (prompt.legal.canTsumo) {
      return 'ツモ和了できます！「ツモ和了」ボタンを押すとアガリです';
    }
    if (riichiSelectMode) {
      return 'リーチ宣言：捨てる牌を1枚選んでください（以降、手牌は変えられません）';
    }
    if (prompt.legal.riichiDiscards.length > 0) {
      return 'リーチ可能！鳴いていない聴牌なので「リーチ」で1,000点払って宣言できます';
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

interface SeatBadgeProps {
  state: GameState;
  seat: number;
  compact?: boolean;
}

const SeatBadge: React.FC<SeatBadgeProps> = ({ state, seat, compact = false }) => {
  const p = state.players[seat];
  const wind = WIND_LABELS[getSeatWind(state, seat)];
  const isTurn = state.turn === seat;
  const isDealer = state.dealer === seat;

  return (
    <div
      className={`rounded-md border px-2.5 py-1.5 shadow-[0_6px_18px_rgba(0,0,0,0.48)] transition-colors ${
        isTurn ? 'border-[#e5b84b] bg-[#141d18]/94' : 'border-white/15 bg-[#0b0f0d]/88'
      } ${compact ? 'flex items-center gap-2' : 'flex flex-col gap-0.5 min-w-[104px]'}`}
    >
      <div className="flex items-center justify-between gap-1.5 text-[11px]">
        <div className="flex items-center gap-1.5">
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold leading-none ${
              isDealer
                ? 'bg-red-800 text-red-100 border border-red-400/50'
                : 'bg-[#173a2c] text-slate-100 border border-white/15'
            }`}
          >
            {wind}
          </span>
          <span className="font-semibold text-slate-200 whitespace-nowrap">{p.name}</span>
        </div>
        {isTurn && <span className="text-[10px] font-bold text-[#f2cc6c]">手番</span>}
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="font-mono font-bold text-sm text-white tabular-nums">
          {p.score.toLocaleString()}
        </span>
        {p.isRiichi && (
          <span className="px-1.5 py-0.5 rounded bg-[#e5b84b] text-[#091913] text-[10px] font-extrabold leading-none">
            リーチ
          </span>
        )}
      </div>
    </div>
  );
};

export const PlayingHud: React.FC<PlayingHudProps> = ({
  state,
  statusText,
  lastDiscardText,
  waitHintText,
  waitTooltipText,
  isFuriten,
  callBanner,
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
  const human = state.players[0];
  const doraIndicators = getDoraIndicators(state);
  const actualDoraTiles: Tile[] = doraIndicators.map((t, i) => ({
    id: NEXT_TILE[t.id],
    isRed: false,
    uid: 9000 + i,
  }));
  const humanWind = WIND_LABELS[getSeatWind(state, 0)];
  const isDealer = state.dealer === 0;
  const promptAssistText =
    assistEnabled && activePrompt ? getPromptAssistMessage(activePrompt, riichiSelectMode) : '';

  const utilityBtnClass =
    'px-2.5 py-1.5 rounded text-xs font-semibold text-[#ebe4d4] bg-[#0c100e]/92 hover:bg-[#1a221f] transition-colors cursor-pointer whitespace-nowrap';

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 sm:p-4">
      {/* Top Perimeter Row */}
      <div className="flex items-start justify-between gap-3">
        {/* Top-Left Compact Lacquered Ebony Info Panel */}
        <div className="pointer-events-auto rounded-md border border-[#d4ad58]/40 bg-[#0b0f0d]/92 px-3 py-2 flex flex-col gap-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.55)]">
          <div className="flex items-baseline gap-2.5 text-xs">
            <span className="text-base font-extrabold text-white tracking-wide">
              {getRoundLabel(state)}
            </span>
            <span className="text-slate-200 tabular-nums">
              {state.honba}本場 · 供託 {state.riichiSticks}
            </span>
            <span className="font-mono font-bold text-[#f2cc6c] tabular-nums">
              残 {getRemainingDraws(state)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-300">表示</span>
              <div className="flex items-center gap-0.5">
                {doraIndicators.map((t, idx) => (
                  <TileSvg key={`ind-${idx}`} tile={t} className="w-[21px] h-[30px]" />
                ))}
              </div>
            </div>

            <span className="text-xs font-bold text-[#e5b84b]" aria-hidden="true">
              →
            </span>

            <div className="flex items-center gap-1">
              <span className="text-[11px] font-bold text-[#f2cc6c]">ドラ</span>
              <div className="flex items-center gap-1">
                {actualDoraTiles.map((t, idx) => (
                  <div key={`dora-${idx}`} className="flex items-center gap-1">
                    <TileSvg tile={t} className="w-[21px] h-[30px]" />
                    <span className="text-[11px] font-bold text-amber-100">
                      {idToLabel(t.id)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10 text-xs">
            <span
              className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                isDealer
                  ? 'bg-red-800 text-red-100 border border-red-400/50'
                  : 'bg-[#153629] text-white border border-white/15'
              }`}
            >
              {humanWind}
              {isDealer ? '（親）' : ''}
            </span>
            <span className="font-mono font-bold text-white tabular-nums">
              {human.score.toLocaleString()}
            </span>
            {human.isRiichi && (
              <span className="px-1.5 py-0.5 rounded bg-[#e5b84b] text-[#091913] text-[10px] font-extrabold">
                リーチ
              </span>
            )}
            {isFuriten && (
              <span
                className="px-1.5 py-0.5 rounded bg-red-700 text-white text-[10px] font-bold"
                title="待ち牌を捨てているためロンできません（ツモは可能）"
              >
                フリテン
              </span>
            )}
            {waitHintText && (
              <span className="text-[#f2cc6c] font-semibold truncate max-w-[230px]">
                · {waitHintText}
              </span>
            )}
          </div>
          {isPracticeMatch && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10 text-[11px] text-emerald-200 tabular-nums">
              <span className="font-bold text-[#e5b84b]">練習対局</span>
              <span className="text-white/30" aria-hidden="true">
                ·
              </span>
              {practiceStats && practiceStats.totalDiscards > 0 ? (
                <span>
                  最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards} (
                  {Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%)
                </span>
              ) : (
                <span>打牌ごとに牌効率・理由を即時採点</span>
              )}
              <span className="text-white/30" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-300">公式戦績外</span>
            </div>
          )}
        </div>

        {/* Top-Center: Facing Seat + Latest Discard & Status + Practice Feedback */}
        <div className="hidden md:flex flex-col items-center gap-1.5 max-w-[540px]">
          <SeatBadge state={state} seat={2} compact />
          <div className="flex items-center gap-2.5 px-3.5 py-1 rounded border border-[#d4ad58]/30 bg-[#0b0f0d]/90 text-xs font-semibold text-[#f5e3af] tracking-wide shadow-md">
            <span>{statusText}</span>
            {lastDiscardText && (
              <>
                <span className="text-white/25" aria-hidden="true">
                  |
                </span>
                <span className="text-slate-200 font-normal">{lastDiscardText}</span>
              </>
            )}
          </div>

          {isPracticeMatch && lastDiscardFeedback && (
            <div
              data-testid="practice-feedback-bar"
              className={`pointer-events-auto w-full rounded-md border px-3 py-2 text-xs shadow-xl bg-[#0a120f]/95 ${
                lastDiscardFeedback.grade === 'optimal'
                  ? 'border-emerald-400/60'
                  : lastDiscardFeedback.grade === 'good'
                    ? 'border-[#e5b84b]/65'
                    : 'border-rose-400/65'
              }`}
              aria-live="polite"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span
                    className={`font-extrabold ${
                      lastDiscardFeedback.grade === 'optimal'
                        ? 'text-emerald-300'
                        : lastDiscardFeedback.grade === 'good'
                          ? 'text-[#f2cc6c]'
                          : 'text-rose-300'
                    }`}
                  >
                    {lastDiscardFeedback.gradeLabel}
                  </span>
                  <span className="text-white/25" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-white font-semibold">
                    打 {tileToLabel(lastDiscardFeedback.chosenTile)}
                    {lastDiscardFeedback.chosenTile.id !== lastDiscardFeedback.bestTile.id && (
                      <span className="text-amber-200 ml-1.5">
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
              <p className="mt-1 text-[11px] leading-relaxed text-slate-200">
                {lastDiscardFeedback.reason}
              </p>
            </div>
          )}
        </div>

        {/* Top-Right Compact Utility Controls + Toggle Strip */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {isPracticeMatch && onOpenPractice && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenPractice();
                }}
                className="px-2.5 py-1.5 rounded text-xs font-bold text-[#f7e7be] bg-[#143025] hover:bg-[#1c4233] border border-[#e5b84b]/60 transition-colors cursor-pointer whitespace-nowrap shadow-md"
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
              className="px-2.5 py-1.5 rounded text-xs font-bold text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] border border-amber-200 transition-colors cursor-pointer whitespace-nowrap shadow-md"
              title="麻雀ルールと役一覧を見る (?)"
            >
              ルール・役
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              className={`${utilityBtnClass} border border-[#b89348]/40`}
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
              className={`${utilityBtnClass} border border-white/15`}
            >
              {muted ? '音声 OFF' : '音声 ON'}
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenStats();
              }}
              className={`${utilityBtnClass} border border-white/15`}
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
              className={`${utilityBtnClass} border border-white/15`}
            >
              メニュー
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1 px-2 py-1 rounded border border-[#b89348]/30 bg-[#0b0f0d]/92 text-[11px] text-slate-200 shadow-lg">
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
                onClick={() => item.onChange(!item.checked)}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded cursor-pointer whitespace-nowrap transition-colors select-none ${
                  item.checked
                    ? 'bg-[#e5b84b]/20 text-[#f5d57a] border border-[#e5b84b]/55'
                    : 'text-slate-300 border border-transparent hover:bg-white/5'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-3 h-3 rounded-[2px] flex items-center justify-center border text-[9px] font-bold leading-none ${
                    item.checked
                      ? 'bg-[#e5b84b] border-[#f2cc6c] text-[#091913]'
                      : 'bg-[#07140f] border-slate-400/50 text-transparent'
                  }`}
                >
                  ✓
                </span>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Left & Right Outer Perimeter Opponent Scorecards */}
      <div className="hidden xl:block fixed left-3 top-[46%] -translate-y-1/2 z-10 pointer-events-none">
        <SeatBadge state={state} seat={3} />
      </div>
      <div className="hidden xl:block fixed right-3 top-[46%] -translate-y-1/2 z-10 pointer-events-none">
        <SeatBadge state={state} seat={1} />
      </div>

      <div className="xl:hidden flex justify-between px-1 pointer-events-none">
        <SeatBadge state={state} seat={3} compact />
        <SeatBadge state={state} seat={1} compact />
      </div>

      {/* Cut-in Call Banner */}
      {callBanner && (
        <div
          className="fixed top-[42%] left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 px-9 py-2.5 rounded-md border-2 border-[#e5b84b] bg-[#081610]/94 text-3xl sm:text-4xl font-extrabold tracking-[0.18em] text-[#e5b84b] shadow-[0_12px_36px_rgba(0,0,0,0.65)] font-serif-jp"
          aria-live="polite"
        >
          {callBanner}
        </div>
      )}

      {/* Lower Floating Assist & Action Bar */}
      <div className="flex flex-col items-center gap-2 pb-[155px] sm:pb-[180px] relative">
        {assistEnabled && recommendation && activePrompt?.type === 'self' && (
          <div className="flex flex-wrap items-center justify-center gap-2 px-3.5 py-1.5 rounded border border-[#e5b84b]/70 bg-[#091510]/95 shadow-lg text-xs font-semibold">
            <span className="px-1.5 py-0.5 rounded bg-[#e5b84b] text-[#091913] text-[10px] font-extrabold tracking-wide">
              打牌推奨
            </span>
            <span className="text-[#f5eedb]">{recommendation.headline}</span>
            {recommendation.targetYaku.length > 0 && (
              <>
                <span className="text-white/25" aria-hidden="true">
                  |
                </span>
                <span className="text-amber-200/90 font-normal">
                  狙い役: {recommendation.targetYaku.join('・')}
                </span>
              </>
            )}
          </div>
        )}

        {waitTooltipText && (
          <div className="px-4 py-1.5 rounded border border-[#e5b84b]/75 bg-[#0a1612]/94 text-xs font-semibold text-amber-50 shadow-lg">
            {waitTooltipText}
          </div>
        )}

        {promptAssistText && (
          <div className="px-3.5 py-1 rounded border border-white/20 bg-[#0c1210]/92 text-[11px] sm:text-xs font-medium text-slate-100 shadow-md">
            {promptAssistText}
          </div>
        )}

        {activePrompt && (
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
            {activePrompt.type === 'self' && (
              <>
                {activePrompt.legal.canTsumo && (
                  <button
                    type="button"
                    onClick={() => onResolvePrompt({ type: 'tsumo' })}
                    className="px-5 py-2 rounded font-bold text-sm text-white bg-red-700 hover:bg-red-600 border border-red-400 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    ツモ和了
                  </button>
                )}

                {activePrompt.legal.riichiDiscards.length > 0 &&
                  (riichiSelectMode ? (
                    <button
                      type="button"
                      onClick={() => onToggleRiichiSelect(false)}
                      className="px-4 py-2 rounded font-semibold text-sm text-white bg-[#1a3c2f] hover:bg-[#245140] border border-white/30 shadow-lg cursor-pointer whitespace-nowrap"
                    >
                      リーチ解除
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onToggleRiichiSelect(true)}
                      className="px-5 py-2 rounded font-extrabold text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] border border-amber-200 shadow-lg cursor-pointer whitespace-nowrap"
                    >
                      リーチ
                    </button>
                  ))}

                {activePrompt.legal.ankans.map((tid) => (
                  <button
                    key={`ankan-${tid}`}
                    type="button"
                    onClick={() => onResolvePrompt({ type: 'ankan', tileId: tid })}
                    className="px-4 py-2 rounded font-bold text-sm text-white bg-teal-700 hover:bg-teal-600 border border-teal-400 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    暗槓 {idToLabel(tid)}
                  </button>
                ))}

                {activePrompt.legal.kakans.map((tid) => (
                  <button
                    key={`kakan-${tid}`}
                    type="button"
                    onClick={() => onResolvePrompt({ type: 'kakan', tileId: tid })}
                    className="px-4 py-2 rounded font-bold text-sm text-white bg-teal-700 hover:bg-teal-600 border border-teal-400 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    加槓 {idToLabel(tid)}
                  </button>
                ))}
              </>
            )}

            {activePrompt.type === 'claim' && (
              <>
                {activePrompt.options.canRon && (
                  <button
                    type="button"
                    onClick={() => onResolvePrompt({ type: 'ron' })}
                    className="px-5 py-2 rounded font-bold text-sm text-white bg-red-700 hover:bg-red-600 border border-red-400 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    ロン
                  </button>
                )}

                {activePrompt.options.ponOptions.length > 0 && (
                  <button
                    type="button"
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
                    className="px-5 py-2 rounded font-extrabold text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] border border-amber-200 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    ポン
                  </button>
                )}

                {activePrompt.options.minkanOptions.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onResolvePrompt({
                        type: 'minkan',
                        tiles: activePrompt.options.minkanOptions[0],
                      })
                    }
                    className="px-4 py-2 rounded font-bold text-sm text-white bg-teal-700 hover:bg-teal-600 border border-teal-400 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    カン
                  </button>
                )}

                {activePrompt.options.chiOptions.length > 0 && (
                  <button
                    type="button"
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
                    className="px-5 py-2 rounded font-bold text-sm text-white bg-teal-700 hover:bg-teal-600 border border-teal-400 shadow-lg cursor-pointer whitespace-nowrap"
                  >
                    チー
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onResolvePrompt({ type: 'pass' })}
                  className="px-4 py-2 rounded font-semibold text-sm text-slate-100 bg-[#18382b] hover:bg-[#23503e] border border-white/25 shadow-lg cursor-pointer whitespace-nowrap"
                >
                  パス
                </button>
              </>
            )}
          </div>
        )}

        {subChoices && (
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 px-3.5 py-2 rounded-md border border-[#e5b84b] bg-[#091812]/95 shadow-xl">
            <span className="text-xs text-slate-300">
              {subChoices.type === 'chi' ? 'チー' : 'ポン'}の組み合わせ:
            </span>
            {subChoices.candidates.map((tiles, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onResolvePrompt({ type: subChoices.type, tiles })}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-[#183b2e] hover:bg-[#235442] border border-white/25 hover:border-[#e5b84b] cursor-pointer"
              >
                {tiles.map((t) => (
                  <TileSvg key={t.uid} tile={t} className="w-[22px] h-[31px]" />
                ))}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
