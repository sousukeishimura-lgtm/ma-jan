import React from 'react';
import { Volume2, VolumeX, Eye, BookOpen, BarChart3, Menu, Compass } from 'lucide-react';
import {
  GameMode,
  GameState,
  HONOR_LABELS,
  KANJI_NUMS,
  Tile,
  WIND_LABELS,
  getDoraIndicators,
  getNextDoraTileId,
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
import type {
  FourPlayerRulePreset,
  HumanPromptPayload,
  LocalStats,
  LocalStats3p,
} from '../mahjong/runtime';
import type { CutInEvent } from '../mahjong/vfx';
import type { CameraPreset } from '../renderer3d/MahjongScene3D';
import type { ClientRoomState, TurnTimerInfo } from '../multiplayer/protocol';
import type { WsConnectionStatus } from '../multiplayer/clientAdapter';
import {
  BrushSplashBg,
  CornerFiligree,
  HankoStamp,
  TenbouIcon,
  WashiPatternOverlay,
  WindMedal,
} from './GameOrnament';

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
        <rect x="1" y="1" width="38" height="54" rx="4" fill="#176246" stroke="#092d1f" strokeWidth="2" />
        <rect
          x="5"
          y="5"
          width="30"
          height="46"
          rx="2"
          fill="none"
          stroke="rgba(244,218,144,0.34)"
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
      <rect x="1" y="1" width="38" height="54" rx="4" fill="#faf6ec" stroke="#8a7a5c" strokeWidth="1.5" />
      {id < 9 && (
        <>
          <text
            x="20"
            y="24"
            textAnchor="middle"
            fontSize="18"
            fontWeight="800"
            fontFamily='"Kaisei Tokumin", "Hiragino Mincho ProN", serif'
            fill={isRed ? '#dc2626' : '#181410'}
          >
            {KANJI_NUMS[id]}
          </text>
          <text
            x="20"
            y="45"
            textAnchor="middle"
            fontSize="16"
            fontWeight="800"
            fontFamily='"Kaisei Tokumin", "Hiragino Mincho ProN", serif'
            fill="#b91c1c"
          >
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
              <circle cx={cx} cy={cy} r={Number((r * 0.38).toFixed(1))} fill="#faf6ec" />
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
                fontWeight="800"
                fontFamily='"Barlow Condensed", "M PLUS 1p", sans-serif'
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
            fontWeight="800"
            fontFamily='"Kaisei Tokumin", "Hiragino Mincho ProN", serif'
            fill={id === 32 ? '#15803d' : id === 33 ? '#b91c1c' : '#181410'}
          >
            {HONOR_LABELS[id - 27]}
          </text>
        ))}
      {isRed && <circle cx="33" cy="8" r="2.6" fill="#dc2626" />}
    </svg>
  );
};

// ============================================================================
// 2. Title Overlay — Mahjong Soul Asymmetric Japanese Game Home Screen
// ============================================================================

interface TitleOverlayProps {
  mode: GameMode;
  playerCount: 3 | 4;
  rulePreset: FourPlayerRulePreset;
  aiLevel: number;
  stats?: LocalStats;
  stats3p?: LocalStats3p;
  onChangeMode: (m: GameMode) => void;
  onChangePlayerCount: (n: 3 | 4) => void;
  onChangeRulePreset: (r: FourPlayerRulePreset) => void;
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
  playerCount,
  rulePreset,
  aiLevel,
  stats,
  stats3p,
  onChangeMode,
  onChangePlayerCount,
  onChangeRulePreset,
  onChangeAiLevel,
  onStart,
  onOpenOnline,
  onOpenPractice,
  onOpenRules,
  onOpenStats,
  onOpenDriveSync,
  driveConnected = false,
}) => {
  const activeStats: { games: number; ranks: number[]; bestScore: number } | undefined =
    playerCount === 3 ? stats3p : stats;
  const avgRank =
    activeStats && activeStats.games > 0
      ? (
          activeStats.ranks.reduce((acc, cnt, idx) => acc + cnt * (idx + 1), 0) /
          activeStats.games
        ).toFixed(2)
      : '—';

  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 sm:p-8 lg:p-10 bg-[radial-gradient(ellipse_at_48%_52%,rgba(7,12,22,0.18)_0%,rgba(7,12,22,0.44)_54%,rgba(5,9,18,0.82)_100%)] overflow-y-auto">
      {/* Main Asymmetric Stage: Left Brand Emblem + Right Game Menu */}
      <div className="my-auto mx-auto w-full max-w-[1180px] grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
        {/* Left Column: Vertical-accent Brush Title Logo + Red Hanko + Lacquer Record Plaque */}
        <div className="lg:col-span-6 pointer-events-auto flex flex-col items-center lg:items-start text-center lg:text-left">
          <div className="inline-flex items-center gap-2.5 px-3 py-1 mb-3 mjs-wood-tag mjs-plate-chamfer-sm">
            <TenbouIcon type="riichi" className="w-8 h-2.5" />
            <span className="font-wa-title text-xs sm:text-[13px] font-bold tracking-[0.22em] text-[#fae3a0]">
              {playerCount === 3
                ? '三人麻雀公式準拠 · 北抜きドラ立体卓'
                : rulePreset === 'standard_dan'
                  ? '雀魂・一般段位戦準拠 · 立体卓上麻雀'
                  : 'Mリーグ公式準拠 · 立体卓上麻雀'}
            </span>
          </div>

          {/* Monumental Brush Calligraphy Title + Hanko */}
          <div className="relative inline-flex items-center gap-3 sm:gap-4">
            <div className="relative">
              <span
                aria-hidden="true"
                className="font-brush text-7xl sm:text-8xl lg:text-[6.8rem] leading-[0.95] tracking-[0.12em] text-[#140d07] mjs-stroke-dark select-none"
              >
                {playerCount === 3 ? '三麻' : '四麻'}
              </span>
              <h1 className="absolute inset-0 font-brush text-7xl sm:text-8xl lg:text-[6.8rem] leading-[0.95] tracking-[0.12em] mjs-text-gold">
                {playerCount === 3 ? '三麻' : '四麻'}
              </h1>
            </div>
            <div className="flex flex-col items-center gap-1.5 -mt-2">
              <HankoStamp text={playerCount === 3 ? '北' : '中'} tone="crimson" size="lg" tilted />
              <span className="font-wa-title text-[11px] font-extrabold tracking-[0.26em] text-[#fae094] mjs-stroke-dark-sm">
                立体卓
              </span>
            </div>
          </div>

          <p className="mt-2.5 font-wa-title text-sm sm:text-base font-bold tracking-[0.28em] text-[#f5ecd6] mjs-stroke-dark-sm">
            {playerCount === 3 ? '三人打ち リーチ麻雀（北抜きドラ）' : '四人打ち リーチ麻雀'}
          </p>

          {/* Opaque Deep Indigo Lacquer Mini Record Plaque */}
          <div className="mt-5 relative mjs-panel-lacquer mjs-plate-chamfer px-4 py-3 w-full max-w-[330px] overflow-hidden">
            <WashiPatternOverlay tone="lacquer" />
            <CornerFiligree sizeClass="w-4 h-4" />
            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <WindMedal wind="東" isDealer size="sm" />
                <div className="text-left">
                  <div className="text-[10px] font-bold tracking-[0.18em] text-[#e4b853]">
                    {playerCount === 3 ? '三麻戦績' : '四麻戦績'}
                  </div>
                  <div className="font-wa-title text-xs font-bold text-[#f7efdc]">
                    {activeStats && activeStats.games > 0 ? 'ローカル戦績記録中' : '初陣待機中'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 text-right">
                <div>
                  <div className="text-[10px] text-[#b7c2d6]">対局</div>
                  <div className="font-score tabular-nums text-lg font-extrabold leading-none text-[#fae094]">
                    {activeStats?.games ?? 0}
                  </div>
                </div>
                <div className="w-px h-6 bg-[#c99e49]/35" aria-hidden="true" />
                <div>
                  <div className="text-[10px] text-[#b7c2d6]">平均順位</div>
                  <div className="font-score tabular-nums text-lg font-extrabold leading-none text-[#f7efdc]">
                    {avgRank}
                  </div>
                </div>
                <div className="w-px h-6 bg-[#c99e49]/35" aria-hidden="true" />
                <div>
                  <div className="text-[10px] text-[#b7c2d6]">最高点</div>
                  <div className="font-score tabular-nums text-lg font-extrabold leading-none text-[#fae094]">
                    {activeStats && activeStats.games > 0
                      ? activeStats.bestScore.toLocaleString()
                      : '—'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Commercial Game Chamfered Menu Deck */}
        <div className="lg:col-span-6 pointer-events-auto flex flex-col items-center lg:items-end">
          <div className="w-full max-w-[430px] flex flex-col gap-3">
            {/* Primary Match Launch CTA — Imperial Crimson x Brass Gold */}
            <button
              type="button"
              data-start="true"
              onClick={onStart}
              className="group relative w-full mjs-plate-chamfer mjs-btn-bevel overflow-hidden border-2 border-[#fae094] bg-gradient-to-b from-[#d83834] via-[#b51f24] to-[#7c1116] px-6 py-4 text-left cursor-pointer"
            >
              <WashiPatternOverlay tone="lacquer" />
              <div className="relative z-10 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold tracking-[0.22em] text-[#ffe5a3]">
                    {playerCount === 3
                      ? '三人打ち'
                      : rulePreset === 'standard_dan'
                        ? '四人打ち（段位戦）'
                        : '四人打ち（Mリーグ）'}{' '}
                    · {mode === 'hanchan' ? '半荘戦' : '東風戦'} · CPU{' '}
                    {AI_LEVEL_OPTIONS.find((o) => o.value === aiLevel)?.label ?? '押し引き'}
                  </div>
                  <div className="mt-0.5 font-brush text-3xl sm:text-[2.15rem] leading-tight tracking-[0.14em] text-[#fff8e6] mjs-stroke-dark">
                    対局を始める
                  </div>
                </div>
                <HankoStamp text="開局" tone="gold" size="sm" />
              </div>
            </button>

            {/* Online Friend Match CTA — Deep Cobalt Lacquer x Brass Gold */}
            {onOpenOnline && (
              <button
                type="button"
                data-testid="open-online-btn"
                onClick={onOpenOnline}
                className="group relative w-full mjs-plate-chamfer mjs-btn-bevel overflow-hidden border-2 border-[#d4aa52] bg-gradient-to-b from-[#244c84] via-[#19355e] to-[#10223e] px-6 py-3.5 text-left cursor-pointer"
              >
                <WashiPatternOverlay tone="lacquer" />
                <div className="relative z-10 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-bold tracking-[0.18em] text-[#b9d4ff]">
                      合言葉・招待URL · 四麻 / 三麻対応
                    </div>
                    <div className="mt-0.5 font-wa-title text-xl sm:text-2xl font-extrabold tracking-[0.12em] text-[#fff4d4] mjs-stroke-dark-sm">
                      フレンド対戦
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-[2px] border border-[#f2cc6c]/80 bg-[#0d182b] text-[11px] font-bold tracking-wider text-[#fae094]">
                    友人戦
                  </span>
                </div>
              </button>
            )}

            {/* Match Rules Wooden-Tag Selector Panel */}
            <div className="relative mjs-panel-lacquer mjs-plate-chamfer px-4 py-3 overflow-hidden">
              <WashiPatternOverlay tone="lacquer" />
              <div className="relative z-10 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2" role="group" aria-label="対局人数">
                  <span className="font-wa-title text-xs font-bold tracking-[0.14em] text-[#e4b853] shrink-0">
                    対局人数
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 flex-1 max-w-[230px]">
                    {(
                      [
                        { value: 4, label: '四人麻雀', testId: 'btn-players-4' },
                        { value: 3, label: '三人麻雀', testId: 'btn-players-3' },
                      ] as Array<{ value: 3 | 4; label: string; testId: string }>
                    ).map((opt) => {
                      const active = playerCount === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          data-testid={opt.testId}
                          aria-pressed={active}
                          onClick={() => onChangePlayerCount(opt.value)}
                          className={`py-1.5 px-2.5 rounded-[3px] text-xs font-bold tracking-wider cursor-pointer transition-colors border ${
                            active
                              ? 'bg-gradient-to-b from-[#f6d984] to-[#c99532] text-[#1a1207] border-[#fff0be] shadow-[0_2px_0_#593d0e]'
                              : 'bg-[#1a2740] text-[#d5deee] border-[#c99e49]/35 hover:border-[#e4b853]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {playerCount === 4 && (
                  <>
                    <div className="h-px bg-[#c99e49]/25" />

                    <div className="flex items-center justify-between gap-2" role="group" aria-label="ルール形式">
                      <span className="font-wa-title text-xs font-bold tracking-[0.14em] text-[#e4b853] shrink-0">
                        ルール
                      </span>
                      <div className="grid grid-cols-2 gap-1.5 flex-1 max-w-[230px]">
                        {(
                          [
                            { value: 'mleague', label: 'Mリーグ', testId: 'btn-rule-mleague' },
                            { value: 'standard_dan', label: '段位戦', testId: 'btn-rule-dan' },
                          ] as Array<{ value: FourPlayerRulePreset; label: string; testId: string }>
                        ).map((opt) => {
                          const active = rulePreset === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              data-testid={opt.testId}
                              aria-pressed={active}
                              onClick={() => onChangeRulePreset(opt.value)}
                              className={`py-1.5 px-2.5 rounded-[3px] text-xs font-bold tracking-wider cursor-pointer transition-colors border ${
                                active
                                  ? 'bg-gradient-to-b from-[#f6d984] to-[#c99532] text-[#1a1207] border-[#fff0be] shadow-[0_2px_0_#593d0e]'
                                  : 'bg-[#1a2740] text-[#d5deee] border-[#c99e49]/35 hover:border-[#e4b853]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                <div className="h-px bg-[#c99e49]/25" />

                <div className="flex items-center justify-between gap-2" role="group" aria-label="対局形式">
                  <span className="font-wa-title text-xs font-bold tracking-[0.14em] text-[#e4b853] shrink-0">
                    対局形式
                  </span>
                  <div className="grid grid-cols-2 gap-1.5 flex-1 max-w-[230px]">
                    {(
                      [
                        { value: 'hanchan', label: '半荘戦' },
                        { value: 'tonpuu', label: '東風戦' },
                      ] as Array<{ value: GameMode; label: string }>
                    ).map((opt) => {
                      const active = mode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangeMode(opt.value)}
                          className={`py-1.5 px-2.5 rounded-[3px] text-xs font-bold tracking-wider cursor-pointer transition-colors border ${
                            active
                              ? 'bg-gradient-to-b from-[#f6d984] to-[#c99532] text-[#1a1207] border-[#fff0be] shadow-[0_2px_0_#593d0e]'
                              : 'bg-[#1a2740] text-[#d5deee] border-[#c99e49]/35 hover:border-[#e4b853]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="h-px bg-[#c99e49]/25" />

                <div className="flex items-center justify-between gap-2" role="group" aria-label="CPU強さ">
                  <span className="font-wa-title text-xs font-bold tracking-[0.14em] text-[#e4b853] shrink-0">
                    相手雀士
                  </span>
                  <div className="grid grid-cols-3 gap-1.5 flex-1 max-w-[230px]">
                    {AI_LEVEL_OPTIONS.map((opt) => {
                      const active = aiLevel === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangeAiLevel(opt.value)}
                          className={`py-1.5 px-1.5 rounded-[3px] text-xs font-bold tracking-wide cursor-pointer transition-colors whitespace-nowrap border ${
                            active
                              ? 'bg-gradient-to-b from-[#f6d984] to-[#c99532] text-[#1a1207] border-[#fff0be] shadow-[0_2px_0_#593d0e]'
                              : 'bg-[#1a2740] text-[#d5deee] border-[#c99e49]/35 hover:border-[#e4b853]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Secondary Opaque Washi Game Menu Grid */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onOpenPractice}
                className="mjs-panel-washi mjs-plate-chamfer-sm mjs-btn-bevel px-3.5 py-2.5 text-left cursor-pointer flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-wa-title text-sm font-extrabold text-[#1e1710]">
                    練習・何切る
                  </div>
                  <div className="text-[10px] font-bold text-[#6e5a3e]">牌効率ドリル</div>
                </div>
                <Compass className="w-4 h-4 text-[#9e6e1f] shrink-0" />
              </button>

              <button
                type="button"
                onClick={onOpenRules}
                className="mjs-panel-washi mjs-plate-chamfer-sm mjs-btn-bevel px-3.5 py-2.5 text-left cursor-pointer flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-wa-title text-sm font-extrabold text-[#1e1710]">
                    役とルール
                  </div>
                  <div className="text-[10px] font-bold text-[#6e5a3e]">
                    {playerCount === 3
                      ? '三麻・北抜き仕様'
                      : rulePreset === 'standard_dan'
                        ? '段位戦・W役満対応'
                        : 'Mリーグ仕様'}
                  </div>
                </div>
                <BookOpen className="w-4 h-4 text-[#9e6e1f] shrink-0" />
              </button>

              <button
                type="button"
                onClick={onOpenStats}
                className="mjs-panel-washi mjs-plate-chamfer-sm mjs-btn-bevel px-3.5 py-2.5 text-left cursor-pointer flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-wa-title text-sm font-extrabold text-[#1e1710]">
                    戦績帳
                  </div>
                  <div className="text-[10px] font-bold text-[#6e5a3e]">順位・記録</div>
                </div>
                <BarChart3 className="w-4 h-4 text-[#9e6e1f] shrink-0" />
              </button>

              {onOpenDriveSync && (
                <button
                  type="button"
                  data-testid="open-drive-sync-btn"
                  onClick={onOpenDriveSync}
                  className="mjs-panel-washi mjs-plate-chamfer-sm mjs-btn-bevel px-3.5 py-2.5 text-left cursor-pointer flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-wa-title text-sm font-extrabold text-[#1e1710] flex items-center gap-1.5">
                      <span>ドライブ同期</span>
                      {driveConnected && (
                        <span
                          aria-hidden="true"
                          className="inline-block w-2 h-2 rounded-full bg-[#1b6f58] border border-[#0f4536]"
                        />
                      )}
                    </div>
                    <div className="text-[10px] font-bold text-[#6e5a3e]">
                      {driveConnected ? '連携済み' : '記録バックアップ'}
                    </div>
                  </div>
                </button>
              )}
            </div>
          </div>
        </div>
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
  standard: '標準',
  closeup: '手牌',
  overhead: '俯瞰',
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
    if (prompt.legal.canKita) {
      return '抜北（北抜きドラ）可能！門前を維持したまま「北」を抜いてドラ+1＆嶺上牌を1枚補充できます';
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
  if (diff > 0) return { text: `+${diff.toLocaleString()}`, colorClass: 'text-[#6ee7b7]' };
  if (diff < 0) return { text: diff.toLocaleString(), colorClass: 'text-[#fda4af]' };
  return { text: '±0', colorClass: 'text-[#b7c2d6]' };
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
  if (!p) return null;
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
      className={`pointer-events-auto relative text-left mjs-plate-chamfer-sm px-1.5 sm:px-2.5 py-1 sm:py-1.5 transition-all duration-150 cursor-pointer min-w-0 sm:min-w-[130px] border-2 ${
        isTurn
          ? 'border-[#ffe28a] bg-gradient-to-b from-[#283c63] to-[#142038] shadow-[0_0_22px_rgba(246,210,114,0.38),0_6px_16px_rgba(3,6,14,0.72)]'
          : isSelf
            ? 'border-[#cfa34b] bg-gradient-to-b from-[#1b2a46] to-[#101a2c] shadow-[0_6px_14px_rgba(3,6,14,0.62)] hover:border-[#f0c766]'
            : 'border-[#7c6537] bg-gradient-to-b from-[#152035] to-[#0d1423] shadow-[0_5px_12px_rgba(3,6,14,0.58)] hover:border-[#c99e49]'
      } flex items-center gap-1.5 sm:gap-2`}
    >
      {/* Active Turn Top Brass Highlight Bar */}
      {isTurn && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-2.5 h-[2.5px] bg-gradient-to-r from-transparent via-[#fff5c4] to-transparent"
        />
      )}

      <WindMedal wind={wind} isDealer={isDealer} size="sm" />

      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-1 leading-none">
          <span
            className={`text-[10px] sm:text-[11px] font-bold whitespace-nowrap truncate ${
              isSelf ? 'text-[#fce6a6]' : 'text-[#e5ebf5]'
            }`}
          >
            {p.name}
          </span>
          {onlineSeatStatus === 'grace_wait' ? (
            <span className="text-[9px] font-extrabold text-[#fcd34d] shrink-0 whitespace-nowrap">
              再接続待
            </span>
          ) : onlineSeatStatus === 'cpu_takeover' ? (
            <span className="text-[9px] font-extrabold text-[#fca5a5] shrink-0 whitespace-nowrap">
              CPU代打
            </span>
          ) : (
            <div className="flex items-center gap-1 shrink-0">
              {isSelf && scoreDisplayMode === 'diff' && (
                <span className="text-[9px] font-extrabold text-[#93c5fd] whitespace-nowrap">
                  点差中
                </span>
              )}
              {isTurn && (
                <span className="hidden sm:inline-block px-1 py-[1px] rounded-[2px] bg-[#e4b853]/22 border border-[#fae094]/60 text-[9px] font-extrabold tracking-wider text-[#fff2bc] whitespace-nowrap">
                  手番
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-1 sm:gap-1.5 leading-none">
          {scoreDisplayMode === 'diff' && !isSelf ? (
            <span className={`font-score font-extrabold text-[14px] sm:text-[17px] leading-none ${diffInfo.colorClass}`}>
              {diffInfo.text}
            </span>
          ) : (
            <span className="font-score font-extrabold text-[14px] sm:text-[17px] leading-none text-[#fff8e6]">
              {p.score.toLocaleString()}
            </span>
          )}

          <div className="flex items-center gap-1 shrink-0">
            {p.kitaTiles && p.kitaTiles.length > 0 && (
              <span
                data-testid={`seat-kita-${seat}`}
                className="inline-flex items-center px-1 py-0.5 rounded-[2px] bg-[#124d40] border border-[#7de3cb]/75 text-[#e6fff9] text-[9px] font-extrabold leading-none whitespace-nowrap"
                title={`北抜きドラ ${p.kitaTiles.length}枚`}
              >
                北×{p.kitaTiles.length}
              </span>
            )}
            {p.isRiichi && (
              <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-[2px] bg-[#a81c21] border border-[#f8d880]/85 text-[#fff4d2] text-[9px] font-extrabold leading-none whitespace-nowrap">
                立直
              </span>
            )}
            {isSelf && isFuriten && (
              <span
                className="px-1 py-0.5 rounded-[2px] bg-[#c01e24] border border-[#fecaca]/80 text-white text-[9px] font-extrabold leading-none whitespace-nowrap"
                title="待ち牌を捨てているためロンできません（ツモは可能）"
              >
                !フリテン
              </span>
            )}
            {isSelf && waitHintText && !isFuriten && (
              <span className="text-[10px] font-bold text-[#fae094] whitespace-nowrap">
                {waitHintText}
              </span>
            )}
          </div>
        </div>
      </div>
    </button>
  );
};

interface ActionCallButtonProps {
  label: string;
  subLabel?: string;
  shortcutKey?: string;
  variant: 'win' | 'riichi' | 'chi' | 'pon' | 'kan' | 'ankan' | 'kita' | 'cancel' | 'pass';
  previewTile?: Tile;
  ariaLabel?: string;
  testId?: string;
  onClick: () => void;
}

const ActionCallButton: React.FC<ActionCallButtonProps> = ({
  label,
  subLabel,
  shortcutKey,
  variant,
  previewTile,
  ariaLabel,
  testId,
  onClick,
}) => {
  const sizeClass =
    variant === 'pass'
      ? 'min-w-[68px] h-[48px] sm:min-w-[76px] sm:h-[52px] px-3'
      : variant === 'win'
        ? 'min-w-[100px] h-[66px] sm:min-w-[114px] sm:h-[72px] px-4'
        : variant === 'riichi'
          ? 'min-w-[88px] h-[60px] sm:min-w-[98px] sm:h-[66px] px-3.5'
          : 'min-w-[78px] h-[56px] sm:min-w-[88px] sm:h-[62px] px-3.5';

  const toneClass =
    variant === 'win'
      ? 'bg-gradient-to-b from-[#ea3b36] via-[#be1c22] to-[#7d0e14] border-2 border-[#fff0b0] text-[#fff9e8] shadow-[0_0_24px_rgba(234,59,54,0.45)]'
      : variant === 'riichi'
        ? 'bg-gradient-to-b from-[#f8d970] via-[#da9c24] to-[#986411] border-2 border-[#fff4c6] text-[#fff9e8] shadow-[0_0_20px_rgba(244,207,114,0.34)]'
        : variant === 'kita'
          ? 'bg-gradient-to-b from-[#1a8a78] via-[#105f53] to-[#093c35] border-2 border-[#f7df8c] text-[#f2fffb] shadow-[0_0_18px_rgba(74,218,194,0.32)]'
          : variant === 'chi'
            ? 'bg-gradient-to-b from-[#1f967b] via-[#136d57] to-[#0c4638] border-2 border-[#9cf0d9] text-[#f2fffb]'
            : variant === 'pon'
              ? 'bg-gradient-to-b from-[#de7c1a] via-[#b4580c] to-[#793807] border-2 border-[#fcd692] text-[#fff8eb]'
              : variant === 'ankan' || variant === 'kan'
                ? 'bg-gradient-to-b from-[#2b69c4] via-[#1d468a] to-[#112a56] border-2 border-[#f7d478] text-[#f5f9ff]'
                : variant === 'cancel'
                  ? 'bg-gradient-to-b from-[#334c6b] via-[#21334a] to-[#142030] border-2 border-[#d4aa52] text-[#f5ecd6]'
                  : 'bg-gradient-to-b from-[#223048] via-[#162034] to-[#0e1523] border-2 border-[#8c7852] text-[#d5deee] hover:border-[#e4b853] hover:text-white';

  const textSize =
    variant === 'pass'
      ? 'text-base sm:text-lg'
      : variant === 'win'
        ? 'text-3xl sm:text-[2.2rem]'
        : label.length >= 3
          ? 'text-xl sm:text-2xl'
          : 'text-2xl sm:text-[1.72rem]';

  return (
    <div className="relative inline-flex shrink-0">
      <button
        type="button"
        data-testid={testId}
        aria-label={ariaLabel ?? (subLabel ? `${label}（${subLabel}）` : label)}
        onClick={(e) => {
          e.currentTarget.blur();
          onClick();
        }}
        className={`relative ${sizeClass} ${toneClass} mjs-plate-chamfer mjs-btn-bevel flex flex-col items-center justify-center leading-none cursor-pointer select-none shrink-0 whitespace-nowrap`}
      >
        {shortcutKey && (
          <span
            aria-hidden="true"
            className="hidden sm:inline-flex pointer-events-none absolute top-1.5 right-2 px-1 py-[1px] rounded-[2px] bg-[#0b111d]/85 border border-[#f4cf72]/55 text-[9px] font-score font-bold tracking-wider text-[#fae6ab] leading-none"
          >
            {shortcutKey}
          </span>
        )}
        <span className={`font-call tracking-[0.06em] mjs-stroke-dark leading-none ${textSize}`}>
          {label}
        </span>
        {subLabel && (
          <span className="mt-0.5 text-[10px] font-ui font-extrabold tracking-wide text-[#fff2cc] mjs-stroke-dark-sm">
            {subLabel}
          </span>
        )}
      </button>
      {previewTile && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-2.5 -left-2 z-10 rounded-[3px] border border-[#f2cc6c] bg-[#0e1626] p-[1px] shadow-[0_4px_10px_rgba(0,0,0,0.72)]"
        >
          <TileSvg tile={previewTile} className="w-[18px] h-[25px]" />
        </span>
      )}
    </div>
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
      className="pointer-events-auto relative mjs-panel-washi mjs-plate-chamfer px-4 py-2.5 max-w-[92vw] overflow-hidden"
      aria-live="polite"
    >
      <WashiPatternOverlay tone="washi" />
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2 pb-1.5 border-b border-[#b89146]/45 text-xs">
        <div className="flex items-center gap-2">
          {info.mode === 'discard_preview' && info.discardTile ? (
            <span className="inline-flex items-center gap-1.5 font-wa-title font-extrabold text-[#1e1710]">
              <TileSvg tile={info.discardTile} className="w-[17px] h-[23px]" />
              <span>
                {tileToLabel(info.discardTile)} 切りで
                {riichiSelectMode ? 'リーチ聴牌' : '聴牌'}
              </span>
            </span>
          ) : (
            <span className="font-wa-title font-extrabold text-[#1e1710]">現在の聴牌待ち</span>
          )}
          <span className="text-[#8d744a]" aria-hidden="true">
            ·
          </span>
          <span className="font-score text-sm font-extrabold text-[#9e1b20]">
            計 残{info.totalRemaining}枚
          </span>
        </div>

        {info.isFuriten && (
          <span className="px-2 py-0.5 rounded-[2px] bg-[#b31b20] border border-[#f5cf72]/80 text-[#fff5eb] text-[10px] font-extrabold whitespace-nowrap">
            ! フリテン（ロン不可）
          </span>
        )}
      </div>

      <div className="relative z-10 flex flex-wrap items-end justify-center gap-2">
        {info.waits.map((w) => {
          const fakeTile: Tile = { id: w.tileId, isRed: false, uid: 96000 + w.tileId };
          const isZero = w.remaining <= 0;
          const statusLabel = !w.hasAnyYaku
            ? { text: '✕ 役なし', cls: 'text-[#b51f24] bg-[#fee2e2]/80 border-[#fca5a5]/70' }
            : !w.hasRonYaku && w.hasTsumoYaku
              ? { text: '△ ツモのみ', cls: 'text-[#9a4d08] bg-[#fef3c7]/85 border-[#fcd34d]/80' }
              : { text: '✓ 役あり', cls: 'text-[#11634d] bg-[#d1fae5]/80 border-[#6ee7b7]/80' };

          return (
            <div
              key={w.tileId}
              className={`flex flex-col items-center gap-0.5 px-1.5 py-1 rounded-[3px] border min-w-[54px] shadow-xs transition-opacity ${
                isZero
                  ? 'bg-[#e7decb] border-[#b8944f]/35 opacity-60'
                  : 'bg-[#fbf6ea] border-[#b8944f]/70'
              }`}
            >
              <TileSvg tile={fakeTile} className="w-[28px] h-[39px]" />
              <span
                className={`font-score text-xs font-extrabold leading-tight ${
                  isZero ? 'text-[#8c7a61]' : 'text-[#1e1710]'
                }`}
              >
                残{w.remaining}
              </span>
              <span
                className={`px-1 py-[1px] rounded-[2px] border text-[9px] font-extrabold leading-none whitespace-nowrap ${statusLabel.cls}`}
              >
                {statusLabel.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

// Theatrical Non-Blocking Cut-In Banner (Mahjong Soul Brush Calligraphy + Dark Outline + Hanko)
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
    const isKita = event.label === '抜北';
    return (
      <div
        key={event.id}
        data-testid="theatrical-cutin"
        data-cutin-kind={isAnkan ? 'ankan' : isKita ? 'kita' : 'call'}
        className="fixed inset-x-0 top-[41%] -translate-y-1/2 z-30 pointer-events-none flex justify-center px-4"
        aria-live="polite"
      >
        <div
          style={bandStyle}
          className={`animate-cutin-band relative overflow-hidden w-full max-w-[470px] py-3.5 px-9 text-center border-y-2 shadow-[0_14px_40px_rgba(3,6,14,0.75)] ${
            isKita
              ? 'border-[#7eead6] bg-gradient-to-r from-transparent via-[#0a2623]/96 to-transparent'
              : isAnkan
                ? 'border-[#f4cf72] bg-gradient-to-r from-transparent via-[#10203a]/96 to-transparent'
                : 'border-[#e4b853] bg-gradient-to-r from-transparent via-[#141d30]/96 to-transparent'
          }`}
        >
          <BrushSplashBg
            fill={isKita ? '#092420' : isAnkan ? '#0d1e38' : '#121a2c'}
            accent={isKita ? '#7ef3e2' : isAnkan ? '#7dd3fc' : '#f4cf72'}
          />

          {!event.reducedMotion && (
            <div className="animate-slash-sweep absolute inset-y-0 left-0 w-28 bg-gradient-to-r from-transparent via-[#fff0b8]/45 to-transparent" />
          )}

          <div className="relative z-10 flex items-center justify-center">
            <span className="px-3 py-0.5 rounded-[2px] border border-[#c99e49]/75 bg-[#0b111d] text-[11px] tracking-[0.2em] text-[#fae094] font-bold">
              {event.seatRelation} · {event.actorName}
            </span>
          </div>
          <div className="relative z-10 flex items-center justify-center gap-3 mt-1">
            {!event.reducedMotion && (
              <span
                aria-hidden="true"
                className="animate-cutin-echo pointer-events-none absolute font-call text-4xl sm:text-5xl tracking-[0.14em] pl-[0.14em] text-[#ffe79c]/65"
              >
                {event.label}
              </span>
            )}
            <div style={bandStyle} className="animate-cutin-text relative">
              <span
                aria-hidden="true"
                className="font-call text-4xl sm:text-5xl tracking-[0.14em] pl-[0.14em] text-[#140e09] mjs-stroke-dark"
              >
                {event.label}
              </span>
              <span className="absolute inset-0 font-call text-4xl sm:text-5xl tracking-[0.14em] pl-[0.14em] mjs-text-gold">
                {event.label}
              </span>
            </div>
            <HankoStamp
              text={isKita ? '北抜' : isAnkan ? '門前' : '副露'}
              tone={isKita || isAnkan ? 'jade' : 'crimson'}
              size="xs"
              className={!event.reducedMotion ? 'animate-seal-slam' : ''}
            />
          </div>
        </div>
      </div>
    );
  }

  const bandBgClass = isRon
    ? 'bg-gradient-to-r from-transparent via-[#2b090c]/96 to-transparent border-y-2 border-[#f25d4e] shadow-[0_0_52px_rgba(206,36,42,0.48)]'
    : isTsumo
      ? 'bg-gradient-to-r from-transparent via-[#0b2526]/96 to-transparent border-y-2 border-[#7ae8d5] shadow-[0_0_52px_rgba(45,198,176,0.4)]'
      : isDouble
        ? 'bg-gradient-to-r from-transparent via-[#27150a]/96 to-transparent border-y-2 border-[#ffd066] shadow-[0_0_56px_rgba(244,174,64,0.48)]'
        : 'bg-gradient-to-r from-transparent via-[#131d32]/96 to-transparent border-y-2 border-[#f4cf72] shadow-[0_0_46px_rgba(232,188,82,0.38)]';

  const gradientTextClass = isRon
    ? 'mjs-text-crimson'
    : isTsumo
      ? 'mjs-text-jade'
      : 'mjs-text-gold';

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
          <BrushSplashBg
            fill={isRon ? '#2a080a' : isTsumo ? '#092422' : '#0f182a'}
            accent={isRon ? '#ff7d66' : isTsumo ? '#7ef3e2' : '#f7d87c'}
          />

          {/* Ron Diagonal Katana Slashes / Tsumo Halo */}
          <svg
            viewBox="0 0 980 180"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            {isRon && (
              <g>
                <polygon points="118,178 408,2 478,2 198,178" fill="#ef5a48" opacity="0.34" />
                <polygon points="432,178 696,2 732,2 476,178" fill="#fae08c" opacity="0.42" />
                <line x1="94" y1="172" x2="848" y2="8" stroke="#fff7d6" strokeWidth="3" strokeOpacity="0.9" />
              </g>
            )}
            {isTsumo && (
              <g transform="translate(490 90)">
                <circle cx="0" cy="0" r="64" fill="none" stroke="#c4fff8" strokeOpacity="0.65" strokeWidth="2" />
                <circle cx="0" cy="0" r="98" fill="none" stroke="#f8dc82" strokeOpacity="0.44" strokeWidth="1.2" strokeDasharray="6 6" />
              </g>
            )}
            {isRiichi && (
              <g>
                <line x1="20" y1="24" x2="960" y2="24" stroke="#fae08c" strokeOpacity="0.56" strokeWidth="1.8" />
                <line x1="20" y1="156" x2="960" y2="156" stroke="#fae08c" strokeOpacity="0.56" strokeWidth="1.8" />
              </g>
            )}
          </svg>

          {isTsumo && !event.reducedMotion && (
            <>
              <div className="animate-tsumo-ring absolute left-1/2 top-1/2 -ml-16 -mt-16 w-32 h-32 rounded-full border-2 border-[#b8fff6]/85 pointer-events-none" />
              <div className="animate-tsumo-ring-delayed absolute left-1/2 top-1/2 -ml-14 -mt-14 w-28 h-28 rounded-full border-2 border-[#fae292]/75 pointer-events-none" />
            </>
          )}

          {!event.reducedMotion && (
            <div
              className={`animate-slash-sweep absolute inset-y-0 left-0 w-40 pointer-events-none bg-gradient-to-r from-transparent ${
                isTsumo
                  ? 'via-[#d4fff9]/65'
                  : isRon
                    ? 'via-[#ffebb0]/68'
                    : 'via-[#fff0ba]/60'
              } to-transparent`}
            />
          )}

          <div className="relative z-10 flex flex-col items-center justify-center">
            <div className="px-3.5 py-0.5 rounded-[2px] border border-[#c99e49]/80 bg-[#0b111d] text-[11px] sm:text-xs tracking-[0.22em] text-[#fae094] font-bold mb-1.5">
              {kickerLabel}
            </div>

            <div
              style={bandStyle}
              className="animate-cutin-text relative flex items-center justify-center gap-3.5 sm:gap-4"
            >
              {!event.reducedMotion && (
                <span
                  aria-hidden="true"
                  className={`animate-cutin-echo pointer-events-none absolute font-call text-6xl sm:text-7xl tracking-[0.14em] pl-[0.14em] leading-none ${echoColorClass}`}
                >
                  {event.label}
                </span>
              )}
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="font-call text-6xl sm:text-7xl tracking-[0.14em] pl-[0.14em] leading-none text-[#140e09] mjs-stroke-dark"
                >
                  {event.label}
                </span>
                <span
                  className={`absolute inset-0 font-call text-6xl sm:text-7xl tracking-[0.14em] pl-[0.14em] leading-none ${gradientTextClass}`}
                >
                  {event.label}
                </span>
              </div>
              <HankoStamp
                text={hankoText}
                tone={isTsumo ? 'jade' : 'crimson'}
                size="sm"
                tilted
                className={!event.reducedMotion ? 'animate-seal-slam' : ''}
              />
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
  const playerCount: 3 | 4 = state.players.length === 3 ? 3 : 4;
  const actualDoraTiles: Tile[] = doraIndicators.map((t, idx) => {
    const nextId = getNextDoraTileId(t.id, playerCount);
    return {
      id: nextId,
      isRed: false,
      uid: 95000 + idx * 40 + nextId,
    };
  });
  const actualDoraLabels = actualDoraTiles.map((t) => idToLabel(t.id));
  const promptAssistText =
    assistEnabled && activePrompt ? getPromptAssistMessage(activePrompt, riichiSelectMode) : '';
  const isHumanSelfTurn = activePrompt?.type === 'self';
  const isHumanRiichiAuto = state.players[0].isRiichi && state.turn === 0 && !activePrompt;

  const activeWaitPopup: WaitPopupInfo | null =
    hoverWaitPopup ?? (tenpaiHovered || tenpaiPinned ? currentTenpaiPopup : null);

  const sysBtnClass =
    'inline-flex items-center justify-center gap-1 h-[36px] px-2.5 rounded-[4px] border-2 border-[#a88542] bg-gradient-to-b from-[#1e2d48] to-[#111a2c] hover:border-[#f4cf72] hover:from-[#263a5c] text-[#f5ecd6] text-xs font-bold transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 shadow-[0_4px_12px_rgba(3,6,14,0.62)]';

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-2.5 sm:p-4">
      {/* Subtle Luxury Parlor Peripheral Vignette (pure radial-gradient, zero backdrop-filter) */}
      <div
        aria-hidden="true"
        className="mjs-playing-vignette fixed inset-0 pointer-events-none"
      />
      {/* Non-Blocking Online Reconnect Banner */}
      {isOnline && onlineConnectionStatus === 'reconnecting' && (
        <div
          data-testid="online-reconnect-banner"
          role="status"
          aria-live="polite"
          className="fixed top-2 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-4 py-1.5 mjs-plate-chamfer-sm border-2 border-[#f4cf72] bg-[#2a1908] text-xs font-bold text-[#ffe8a3] shadow-[0_8px_24px_rgba(0,0,0,0.72)] whitespace-nowrap"
        >
          サーバーへ再接続中…（15秒間は席が保持されます）
        </div>
      )}

      {/* Top Perimeter: Round/Dora Lacquer Unit + 4 Player Chamfered Plates + Lacquer System Bar */}
      <div className="flex flex-col gap-1.5 w-full">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {/* Top-Left: Deep Indigo Lacquer Round + 5-Slot Dora Unit */}
          <div
            data-testid="dora-board"
            className="order-1 pointer-events-auto relative mjs-panel-lacquer mjs-plate-chamfer-sm px-3 py-2 flex flex-col gap-1.5 overflow-hidden"
          >
            <WashiPatternOverlay tone="lacquer" />
            <div className="relative z-10 flex items-center gap-2">
              <span className="font-wa-title text-base sm:text-lg font-extrabold text-[#fff4d6] tracking-wider leading-none">
                {getRoundLabel(state)}
              </span>

              <span
                data-testid="active-rule-badge"
                className="px-1.5 py-[2px] rounded-[2px] bg-[#1e2d48] border border-[#d4aa52]/55 text-[9px] font-extrabold tracking-wider text-[#f4d88a] leading-none whitespace-nowrap"
              >
                {state.players.length === 3
                  ? '三麻'
                  : state.rules.tobi
                    ? '段位戦'
                    : 'Mリーグ'}
              </span>

              <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-[#0b111d] border border-[#c99e49]/55">
                <span className="text-[10px] font-bold text-[#b7c2d6]">残</span>
                <span className="font-score text-base font-extrabold leading-none text-[#fae094]">
                  {getRemainingDraws(state)}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[11px] font-score font-bold text-[#e5ebf5]">
                <span className="inline-flex items-center gap-1" title={`${state.honba}本場`}>
                  <TenbouIcon type="honba" className="w-7 h-2" />
                  <span>×{state.honba}</span>
                </span>
                <span className="inline-flex items-center gap-1" title={`供託 ${state.riichiSticks}本`}>
                  <TenbouIcon type="riichi" className="w-7 h-2" />
                  <span>×{state.riichiSticks}</span>
                </span>
              </div>
            </div>

            {/* Always-5-Slot Dora Indicator Tray + Live Actual Dora Preview */}
            <div className="relative z-10 flex items-center gap-2">
              <div className="flex items-center gap-1 px-1.5 py-1 rounded-[3px] bg-[#09231a] border border-[#c99e49]/55 shadow-inner">
                {Array.from({ length: 5 }).map((_, slotIdx) => {
                  const ind = doraIndicators[slotIdx] ?? null;
                  return (
                    <TileSvg
                      key={`dora-slot-${slotIdx}`}
                      tile={ind}
                      faceDown={!ind}
                      className="w-[20px] h-[28px]"
                    />
                  );
                })}
              </div>

              <span className="text-[#e4b853] text-xs font-extrabold select-none" aria-hidden="true">
                →
              </span>

              <div
                className="flex items-center gap-1.5 px-1.5 py-0.5 rounded-[3px] bg-[#1e2b44] border border-[#f4cf72]/75 shadow-[0_0_10px_rgba(244,207,114,0.18)]"
                title={`現在のドラ：${actualDoraLabels.join('・')}`}
              >
                <div className="flex items-center gap-0.5">
                  {actualDoraTiles.map((dt) => (
                    <TileSvg
                      key={dt.uid}
                      tile={dt}
                      className="w-[18px] h-[25px]"
                    />
                  ))}
                </div>
                <div className="flex flex-col leading-none pr-0.5">
                  <span className="text-[9px] font-extrabold text-[#f7d87c] tracking-widest">ドラ</span>
                  <span className="font-wa-title text-[11px] font-extrabold text-[#fff6dc] whitespace-nowrap mt-0.5">
                    {actualDoraLabels.join('・')}
                  </span>
                </div>
              </div>
            </div>

            {isPracticeMatch && (
              <div className="relative z-10 flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#c99e49]/28 text-[11px] text-[#a7f3d0]">
                <span className="font-wa-title font-extrabold text-[#fae094]">練習対局</span>
                <span className="text-[#c99e49]/50" aria-hidden="true">
                  ·
                </span>
                {practiceStats && practiceStats.totalDiscards > 0 ? (
                  <span className="font-score text-xs font-bold">
                    最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards} (
                    {Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%)
                  </span>
                ) : (
                  <span>打牌ごとに牌効率を採点</span>
                )}
              </div>
            )}

            {isOnline && onlineRoom && (
              <div className="relative z-10 flex items-center justify-between gap-2 pt-1 border-t border-[#c99e49]/28 text-[11px] text-[#d5deee]">
                <span className="font-score text-xs font-extrabold tracking-widest text-[#fae094]">
                  ROOM {onlineRoom.roomCode}
                </span>
                {onlineTimer && !isMyTimerActive && (
                  <span className="font-score text-xs font-bold text-[#fcd34d]">
                    思考中 {timerRemainingSec}秒
                  </span>
                )}
              </div>
            )}
          </div>

          {/* 3 or 4 Chamfered Player Score Plates */}
          <div
            data-testid="player-score-strip"
            className={`order-3 xl:order-2 w-full xl:w-auto grid ${
              state.players.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
            } sm:flex sm:flex-nowrap items-stretch justify-center gap-1 sm:gap-1.5`}
          >
            {state.players.map((pl) => {
              const seat = pl.seat;
              const roomSeat =
                isOnline && onlineRoom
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

          {/* Top-Right: Single-Row Compact Deep Indigo Lacquer System Bar */}
          <div className="order-2 xl:order-3 pointer-events-auto flex items-center justify-end gap-1.5 shrink-0">
            {isPracticeMatch && onOpenPractice && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenPractice();
                }}
                className="inline-flex items-center justify-center gap-1 h-[36px] px-2.5 rounded-[4px] border-2 border-[#f4cf72] bg-gradient-to-b from-[#215946] to-[#113529] text-[#fff4d6] text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 shadow-[0_4px_12px_rgba(3,6,14,0.62)]"
                title="何切るドリルを開く"
              >
                <Compass className="w-3.5 h-3.5 text-[#fae094]" />
                <span>何切る</span>
              </button>
            )}

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              aria-label={`カメラ視点切替（現在：${CAMERA_LABELS[cameraPreset]}）`}
              className={sysBtnClass}
              title="カメラ視点を切り替え (V)"
            >
              <Eye className="w-3.5 h-3.5 text-[#e4b853]" />
              <span>{CAMERA_LABELS[cameraPreset]}</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              aria-label={muted ? '音声オンにする' : '音声をミュートにする'}
              title={muted ? '消音中 (Mで解除)' : '音声オン (Mで消音)'}
              className={sysBtnClass}
            >
              {muted ? (
                <VolumeX className="w-3.5 h-3.5 text-[#fca5a5]" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-[#e4b853]" />
              )}
              <span className="hidden 2xl:inline">{muted ? '消音' : '音声'}</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenRules();
              }}
              aria-label="役とルールを開く"
              className={sysBtnClass}
              title="麻雀ルールと役一覧を見る (?)"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#e4b853]" />
              <span className="hidden md:inline">役</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenStats();
              }}
              aria-label="戦績を見る"
              className={sysBtnClass}
              title="戦績を見る"
            >
              <BarChart3 className="w-3.5 h-3.5 text-[#e4b853]" />
              <span className="hidden lg:inline">戦績</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenPause();
              }}
              aria-label="メニューを開く"
              title="メニューを開く (Esc / P)"
              className={sysBtnClass}
            >
              <Menu className="w-3.5 h-3.5 text-[#e4b853]" />
              <span>メニュー</span>
            </button>
          </div>
        </div>

        {/* Fixed-Slot Table-Hover Same-Tile Counter (zero layout shift) */}
        {hoveredTableTile && (
          <div className="fixed top-[84px] sm:top-[90px] left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <div
              data-testid="table-hover-chip"
              className="mjs-panel-washi mjs-plate-chamfer-sm flex items-center gap-2 px-3 py-1 text-xs font-bold text-[#1e1710] whitespace-nowrap"
            >
              <TileSvg
                tile={{ id: hoveredTableTile.tileId, isRed: false, uid: 97000 + hoveredTableTile.tileId }}
                className="w-[18px] h-[25px]"
              />
              <span className="font-wa-title font-extrabold">{idToLabel(hoveredTableTile.tileId)}</span>
              <span className="text-[#8d744a]" aria-hidden="true">
                ·
              </span>
              <span className="font-score text-sm">見え {hoveredTableTile.visibleCount}/4</span>
              <span className="text-[#8d744a]" aria-hidden="true">
                ·
              </span>
              <span className="font-score text-sm font-extrabold text-[#9e1b20]">
                残 {hoveredTableTile.remaining}枚
              </span>
            </div>
          </div>
        )}

        {/* Practice Feedback Plaque */}
        {isPracticeMatch && lastDiscardFeedback && (
          <div className="flex flex-col items-center gap-1.5 mx-auto max-w-[540px] w-full">
            <div
              data-testid="practice-feedback-bar"
                className={`pointer-events-auto w-full mjs-panel-washi mjs-plate-chamfer-sm px-3.5 py-2 text-xs ${
                  lastDiscardFeedback.grade === 'optimal'
                    ? 'border-[#1b6f58]'
                    : lastDiscardFeedback.grade === 'good'
                      ? 'border-[#b89146]'
                      : 'border-[#c2282d]'
                }`}
                aria-live="polite"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={`font-wa-title font-extrabold ${
                        lastDiscardFeedback.grade === 'optimal'
                          ? 'text-[#146c54]'
                          : lastDiscardFeedback.grade === 'good'
                            ? 'text-[#9c6314]'
                            : 'text-[#b51f24]'
                      }`}
                    >
                      {lastDiscardFeedback.gradeLabel}
                    </span>
                    <span className="text-[#8d744a]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#1e1710] font-bold">
                      打 {tileToLabel(lastDiscardFeedback.chosenTile)}
                      {lastDiscardFeedback.chosenTile.id !== lastDiscardFeedback.bestTile.id && (
                        <span className="text-[#9e1b20] ml-1.5 font-extrabold">
                          （推奨: {tileToLabel(lastDiscardFeedback.bestTile)}）
                        </span>
                      )}
                    </span>
                    <span className="text-[#8d744a]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-score text-sm font-bold text-[#3a2f22]">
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
                      className="text-[#6e5a3e] hover:text-[#1e1710] font-bold px-1 leading-none cursor-pointer shrink-0"
                    >
                      ×
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] font-medium leading-relaxed text-[#4d3f2f]">
                  {lastDiscardFeedback.reason}
                </p>
              </div>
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
          <div className="animate-wa-splash relative w-full max-w-[500px] py-4 px-8 text-center bg-gradient-to-r from-transparent via-[#121c30]/96 to-transparent border-y-2 border-[#e4b853] shadow-[0_14px_36px_rgba(3,6,14,0.75)]">
            <div className="relative inline-block">
              <span
                aria-hidden="true"
                className="font-brush text-4xl sm:text-5xl tracking-[0.22em] pl-[0.22em] text-[#140e09] mjs-stroke-dark"
              >
                {roundSplash.label}
              </span>
              <span className="absolute inset-0 font-brush text-4xl sm:text-5xl tracking-[0.22em] pl-[0.22em] mjs-text-gold">
                {roundSplash.label}
              </span>
            </div>
            <div className="mt-1 font-score text-sm font-bold tracking-[0.16em] text-[#f4e5c2]">
              {roundSplash.sub}
            </div>
          </div>
        </div>
      )}

      {/* Theatrical Calligraphic Cut-In Banner */}
      {cutInEvent && <TheatricalCutIn event={cutInEvent} />}

      {/* Bottom-Left: Compact 2x2 Lacquer Auto Toggles + Tenpai Seal Button (Anchored clear of 3D hand & dead wall) */}
      <div
        style={{ bottom: `${handSafeBottomPx}px` }}
        className="fixed left-2 sm:left-3 right-2 sm:right-auto z-20 pointer-events-none flex items-end justify-center sm:justify-start gap-2"
      >
        <div
          data-testid="auto-toggles"
          className="pointer-events-auto flex flex-row flex-wrap sm:grid sm:grid-cols-2 justify-center sm:justify-start gap-1 p-1 sm:p-1.5 rounded-[4px] border-2 border-[#9e7c3d] bg-[#101829] shadow-[0_8px_22px_rgba(3,6,14,0.72)]"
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
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-[3px] text-[10px] sm:text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors select-none border ${
                item.checked
                  ? 'bg-gradient-to-b from-[#6e4a27] to-[#4b3119] text-[#fff2c6] border-[#f4cf72]'
                  : 'bg-[#1a263e] text-[#c4cfe2] border-[#64748b]/40 hover:border-[#c99e49]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-[2px] flex items-center justify-center border text-[8px] sm:text-[9px] font-extrabold leading-none ${
                  item.checked
                    ? 'bg-[#c2282d] border-[#fae094] text-[#fff8e6]'
                    : 'bg-[#0c1220] border-[#8c7852]/70 text-transparent'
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
            className={`pointer-events-auto h-[34px] sm:h-[38px] px-2.5 sm:px-3.5 mjs-plate-chamfer-sm mjs-btn-bevel border-2 flex items-center gap-1.5 sm:gap-2 leading-tight cursor-pointer shrink-0 ${
              tenpaiPinned || tenpaiHovered
                ? 'border-[#fff0be] bg-gradient-to-b from-[#c82d30] to-[#871419] text-[#fff8e6]'
                : 'border-[#f4cf72] bg-gradient-to-b from-[#9e1d22] to-[#681014] text-[#fff4d6]'
            }`}
            title="ホバーまたはクリックで聴牌の待ち牌一覧を表示"
          >
            <span className="font-wa-title text-xs sm:text-sm font-extrabold tracking-widest">聴牌</span>
            <span className="font-score text-xs sm:text-sm font-extrabold text-[#fae094]">
              残{currentTenpaiPopup.totalRemaining}枚
            </span>
          </button>
        )}
      </div>

      {/* Center Above Human Hand: Opaque Washi Wait Popup & Assist Readout (elevated above auto-toggles on mobile) */}
      <div
        style={{ bottom: `${handSafeBottomPx + 8}px` }}
        className="fixed left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center gap-1.5 w-max max-w-[92vw] mb-10 md:mb-0"
      >
        {activeWaitPopup ? (
          <WaitPopupCard info={activeWaitPopup} riichiSelectMode={riichiSelectMode} />
        ) : (
          <>
            {riichiSelectMode && !assistEnabled && (
              <div className="mjs-panel-washi mjs-plate-chamfer-sm px-4 py-1.5 text-xs font-extrabold text-[#9e1b20] tracking-wide">
                リーチ宣言牌を選択してください（Rで解除）
              </div>
            )}

            {!riichiSelectMode &&
              !waitTooltipText &&
              !promptAssistText &&
              !(assistEnabled && recommendation && isHumanSelfTurn) &&
              (isHumanSelfTurn ? (
                <div
                  data-testid="turn-guide-pill"
                  className="mjs-panel-lacquer mjs-plate-chamfer-sm px-3.5 py-1 text-[11px] font-bold text-[#fae6ab] tracking-wide whitespace-nowrap"
                >
                  あなたの手番 · 牌をクリックして打牌
                </div>
              ) : isHumanRiichiAuto ? (
                <div className="mjs-panel-lacquer mjs-plate-chamfer-sm px-3.5 py-1 text-[11px] font-bold text-[#fca5a5] tracking-wide whitespace-nowrap">
                  立直中 · 自動ツモ切り
                </div>
              ) : null)}

            {assistEnabled && recommendation && activePrompt?.type === 'self' && (
              <div className="mjs-panel-washi mjs-plate-chamfer-sm flex flex-wrap items-center justify-center gap-2 px-3.5 py-1.5 text-xs font-bold text-[#1e1710]">
                <span className="px-1.5 py-0.5 rounded-[2px] bg-[#a81c20] text-[#fff5e8] text-[10px] font-extrabold tracking-wide">
                  推奨
                </span>
                <span>{recommendation.headline}</span>
                {recommendation.targetYaku.length > 0 && (
                  <>
                    <span className="text-[#8d744a]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#7d5214] font-extrabold">
                      {recommendation.targetYaku.join('・')}
                    </span>
                  </>
                )}
              </div>
            )}

            {waitTooltipText && (
              <div className="mjs-panel-washi mjs-plate-chamfer-sm px-3.5 py-1 text-xs font-bold text-[#1e1710]">
                {waitTooltipText}
              </div>
            )}

            {promptAssistText && (
              <div className="mjs-panel-washi mjs-plate-chamfer-sm px-3.5 py-1 text-[11px] sm:text-xs font-bold text-[#3d3122]">
                {promptAssistText}
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom-Right Above Human Hand: Online Countdown + Washi Sub-Choices + Chamfered Role Action Buttons */}
      {(activePrompt || subChoices || isMyTimerActive) && (
        <div
          data-testid="circular-actions"
          style={{ bottom: `${handSafeBottomPx}px` }}
          className="fixed right-2.5 sm:right-6 z-20 pointer-events-none flex flex-col items-end gap-2.5 max-w-[94vw] mb-[84px] md:mb-0"
        >
          {isMyTimerActive && onlineTimer && (
            <div
              data-testid="online-turn-timer"
              className={`pointer-events-none w-52 mjs-panel-lacquer mjs-plate-chamfer-sm px-3 py-1.5 ${
                timerRemainingSec <= 5 ? 'border-[#ef4444]' : 'border-[#e4b853]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] leading-none mb-1.5">
                <span className="font-wa-title font-bold text-[#e4b853] tracking-wider">
                  {onlineTimer.kind === 'claim' ? '鳴き応答' : '打牌残り'}
                </span>
                <span
                  className={`font-score font-extrabold text-base leading-none ${
                    timerRemainingSec <= 5 ? 'text-[#fca5a5]' : 'text-[#fae094]'
                  }`}
                >
                  {timerRemainingSec}秒
                </span>
              </div>
              <div className="h-1.5 w-full rounded-[2px] bg-[#090f1b] border border-[#c99e49]/35 overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-200 ${
                    timerRemainingSec <= 5 ? 'bg-[#df3532]' : 'bg-[#e4b853]'
                  }`}
                  style={{ width: `${Math.round(timerRatio * 100)}%` }}
                />
              </div>
            </div>
          )}

          {subChoices && (
            <div
              data-testid="sub-choices-picker"
              className="pointer-events-auto mjs-panel-washi mjs-plate-chamfer-sm flex flex-wrap items-center justify-end gap-2 px-3.5 py-2"
            >
              <span className="font-wa-title text-xs font-extrabold text-[#1e1710]">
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
                    aria-label={isAnkanChoice ? `暗槓（${idToLabel(ankanTid)}）` : undefined}
                    onClick={() => {
                      if (subChoices.type === 'ankan') {
                        onResolvePrompt({ type: 'ankan', tileId: ankanTid });
                      } else {
                        onResolvePrompt({ type: subChoices.type, tiles });
                      }
                    }}
                    className={`inline-flex items-center gap-0.5 px-2 py-1 rounded-[3px] border-2 cursor-pointer transition-colors ${
                      isAnkanChoice
                        ? 'bg-[#19355e] border-[#c99e49] hover:bg-[#244c84]'
                        : 'bg-[#165947] border-[#c99e49] hover:bg-[#1e755e]'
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
                className="px-2 py-1 rounded-[3px] text-xs font-extrabold text-[#1e1710] bg-[#e5d6b8] hover:bg-[#d7c29c] border border-[#b89146] cursor-pointer transition-colors"
              >
                ×
              </button>
            </div>
          )}

          {activePrompt && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2.5">
              {activePrompt.type === 'self' && (
                <>
                  {!riichiSelectMode && activePrompt.legal.canKita && (() => {
                    const northPreview =
                      state.players[0].hand.find((t) => t.id === 30) ?? {
                        uid: -430,
                        id: 30,
                        isRed: false,
                      };
                    return (
                      <ActionCallButton
                        key="kita-north"
                        testId="btn-kita"
                        label="抜北"
                        subLabel="北ドラ"
                        shortcutKey="N"
                        previewTile={northPreview}
                        ariaLabel="北抜きドラ（抜北）"
                        variant="kita"
                        onClick={() => onResolvePrompt({ type: 'kita' })}
                      />
                    );
                  })()}

                  {!riichiSelectMode && activePrompt.legal.ankans.length === 1 && (() => {
                    const tid = activePrompt.legal.ankans[0];
                    const matching = state.players[0].hand.filter((t) => t.id === tid);
                    const previewTile =
                      matching.find((t) => t.isRed) ??
                      matching[0] ?? { uid: -100 - tid, id: tid, isRed: false };
                    return (
                      <ActionCallButton
                        key={`ankan-${tid}`}
                        testId="btn-ankan"
                        label="暗槓"
                        subLabel={idToLabel(tid)}
                        shortcutKey="K"
                        previewTile={previewTile}
                        ariaLabel={`暗槓（${idToLabel(tid)}）`}
                        variant="ankan"
                        onClick={() => onResolvePrompt({ type: 'ankan', tileId: tid })}
                      />
                    );
                  })()}

                  {!riichiSelectMode && activePrompt.legal.ankans.length > 1 && (
                    <ActionCallButton
                      testId="btn-ankan"
                      label="暗槓"
                      subLabel={`${activePrompt.legal.ankans.length}種`}
                      shortcutKey="K"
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
                    activePrompt.legal.kakans.map((tid, kIdx) => {
                      const previewTile =
                        state.players[0].hand.find((t) => t.id === tid) ?? {
                          uid: -300 - tid,
                          id: tid,
                          isRed: false,
                        };
                      return (
                        <ActionCallButton
                          key={`kakan-${tid}`}
                          testId={`btn-kakan-${tid}`}
                          label="加槓"
                          subLabel={idToLabel(tid)}
                          shortcutKey={
                            activePrompt.legal.ankans.length === 0 &&
                            activePrompt.legal.kakans.length === 1 &&
                            kIdx === 0
                              ? 'K'
                              : undefined
                          }
                          previewTile={previewTile}
                          ariaLabel={`加槓（${idToLabel(tid)}）`}
                          variant="kan"
                          onClick={() => onResolvePrompt({ type: 'kakan', tileId: tid })}
                        />
                      );
                    })}

                  {activePrompt.legal.riichiDiscards.length > 0 &&
                    (riichiSelectMode ? (
                      <ActionCallButton
                        label="解除"
                        subLabel="リーチ"
                        shortcutKey="R"
                        variant="cancel"
                        onClick={() => onToggleRiichiSelect(false)}
                      />
                    ) : (
                      <ActionCallButton
                        label="リーチ"
                        shortcutKey="R"
                        variant="riichi"
                        onClick={() => onToggleRiichiSelect(true)}
                      />
                    ))}

                  {activePrompt.legal.canKyushu && (
                    <ActionCallButton
                      label="流局"
                      subLabel="九種九牌"
                      variant="cancel"
                      onClick={() => onResolvePrompt({ type: 'kyushu' })}
                    />
                  )}

                  {activePrompt.legal.canTsumo && (
                    <ActionCallButton
                      label="ツモ"
                      shortcutKey="Space"
                      variant="win"
                      onClick={() => onResolvePrompt({ type: 'tsumo' })}
                    />
                  )}
                </>
              )}

              {activePrompt.type === 'claim' && (
                <>
                  <ActionCallButton
                    label="パス"
                    shortcutKey="X"
                    variant="pass"
                    onClick={() => onResolvePrompt({ type: 'pass' })}
                  />

                  {activePrompt.options.chiOptions.length > 0 && (
                    <ActionCallButton
                      label="チー"
                      shortcutKey="C"
                      variant="chi"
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
                    <ActionCallButton
                      label="ポン"
                      variant="pon"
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
                    <ActionCallButton
                      label="カン"
                      shortcutKey="K"
                      variant="kan"
                      onClick={() =>
                        onResolvePrompt({
                          type: 'minkan',
                          tiles: activePrompt.options.minkanOptions[0],
                        })
                      }
                    />
                  )}

                  {activePrompt.options.canRon && (
                    <ActionCallButton
                      label="ロン"
                      shortcutKey="Space"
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
