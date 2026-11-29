import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GameMode,
  GameState,
  Meld,
  RoundResult,
  Tile,
  getRankings,
  getRoundLabel,
  getUraDoraIndicators,
} from '../mahjong/rules';
import type { PracticeSessionStats } from '../mahjong/advisor';
import { LocalStats, MatchTempo, audio, resetStats } from '../mahjong/runtime';
import {
  WinPerspective,
  WinTier,
  detectReducedMotion,
  resolveWinVfxPreset,
} from '../mahjong/vfx';
import { TileSvg } from './GameHud';

// ============================================================================
// 1. Shared Modal Shell & Tile Display Helpers
// ============================================================================

export interface ModalShellProps {
  titleId: string;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  scrollable?: boolean;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  titleId,
  title,
  subtitle,
  maxWidthClass = 'max-w-[540px]',
  headerAction,
  children,
  footer,
  scrollable = false,
}) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#040806]/84"
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
  >
    <div
      className={`w-full ${maxWidthClass} ${
        scrollable ? 'max-h-[88vh] flex flex-col' : 'max-h-[88vh] overflow-y-auto p-6'
      } rounded-[5px] border border-[#d9b25a]/38 bg-[#090d0b] text-[#ede6d6] shadow-[0_24px_64px_rgba(0,0,0,0.78)]`}
    >
      <div
        className={`flex items-center justify-between gap-3 border-b border-[#d9b25a]/20 ${
          scrollable ? 'px-6 py-4 shrink-0' : 'pb-3.5 mb-5'
        }`}
      >
        <div>
          <h2
            id={titleId}
            className="font-serif-jp text-lg sm:text-xl font-bold tracking-[0.14em] text-[#f7f2e6]"
          >
            {title}
          </h2>
          {subtitle && <p className="text-xs text-[#b7b1a1] mt-1">{subtitle}</p>}
        </div>
        {headerAction}
      </div>

      {children}

      {footer && (
        <div
          className={`flex flex-wrap justify-end gap-2.5 border-t border-[#d9b25a]/18 ${
            scrollable ? 'px-6 py-3.5 shrink-0 bg-[#070b09]' : 'mt-6 pt-4'
          }`}
        >
          {footer}
        </div>
      )}
    </div>
  </div>
);

const HandAndMeldsRow: React.FC<{
  hand: Tile[];
  melds: Meld[];
  tileClass?: string;
  meldTileClass?: string;
  centered?: boolean;
}> = ({
  hand,
  melds,
  tileClass = 'w-6 h-[34px]',
  meldTileClass = 'w-6 h-[34px]',
  centered = false,
}) => (
  <div
    className={`flex flex-wrap items-center gap-1 rounded bg-black/35 border border-white/10 p-2.5 ${
      centered ? 'justify-center sm:gap-1.5' : ''
    }`}
  >
    {hand.map((t) => (
      <TileSvg key={t.uid} tile={t} className={tileClass} />
    ))}
    {melds.length > 0 && <span className="inline-block w-2.5" aria-hidden="true" />}
    {melds.map((m, mi) => (
      <div key={mi} className="inline-flex gap-0.5 mr-1 px-1 py-0.5 rounded bg-black/25 border border-white/10">
        {m.tiles.map((t) => (
          <TileSvg key={t.uid} tile={t} className={meldTileClass} />
        ))}
      </div>
    ))}
  </div>
);

const UraDoraRow: React.FC<{
  tiles: Tile[];
  highlighted?: boolean;
  revealed?: boolean;
  revealMs?: number;
}> = ({ tiles, highlighted = false, revealed = true, revealMs = 0 }) => {
  if (tiles.length === 0) return null;
  const tileAnimStyle =
    revealMs > 0 ? ({ '--ura-dur': `${revealMs}ms` } as React.CSSProperties) : undefined;
  return (
    <div
      className={`flex items-center gap-2 text-xs ${
        highlighted
          ? 'justify-center text-amber-200 mb-4 bg-amber-950/25 py-1.5 px-3 rounded border border-amber-500/25'
          : 'text-slate-300'
      }`}
    >
      <span className={highlighted ? 'font-semibold tracking-wider' : ''}>
        {highlighted ? '裏ドラ表示牌' : '裏ドラ表示'}
      </span>
      <div className="flex items-center gap-1.5">
        {tiles.map((t, i) => (
          <span
            key={i}
            style={tileAnimStyle}
            className={revealed && revealMs > 0 ? 'inline-flex animate-ura-flip' : 'inline-flex'}
          >
            <TileSvg
              tile={t}
              faceDown={!revealed}
              className={highlighted ? 'w-[22px] h-[31px]' : undefined}
            />
          </span>
        ))}
      </div>
    </div>
  );
};

// ============================================================================
// 2. Round Result Modal
// ============================================================================

interface RoundResultModalProps {
  state: GameState;
  result: RoundResult;
  onContinue: () => void;
  isPracticeMatch?: boolean;
  practiceStats?: PracticeSessionStats;
}

export const RoundResultModal: React.FC<RoundResultModalProps> = ({
  state,
  result,
  onContinue,
  isPracticeMatch = false,
  practiceStats,
}) => {
  const isWin = result.type === 'win';
  let title = '荒牌流局';
  if (isWin) {
    title =
      result.winners.length > 1
        ? `${result.winners.length}人同時ロン`
        : result.winType === 'tsumo'
          ? 'ツモ和了'
          : result.winType === 'chankan'
            ? '槍槓ロン'
            : 'ロン和了';
  }

  const anyRiichiWin = isWin && result.winners.some((w) => state.players[w.seat].isRiichi);
  const uraList = anyRiichiWin ? getUraDoraIndicators(state) : [];

  return (
    <ModalShell
      titleId="round-result-title"
      title={title}
      maxWidthClass="max-w-[640px]"
      footer={
        <button
          type="button"
          onClick={onContinue}
          className="px-5 py-2 rounded font-bold text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer"
        >
          {state.gameOver ? '最終結果へ' : '次の局へ'}
        </button>
      }
    >
      <div className="flex flex-col gap-4">
        {isWin ? (
          <>
            <UraDoraRow tiles={uraList} />
            {result.winners.map((w, idx) => {
              const sc = w.score;
              const scoreText = sc.isYakuman
                ? `役満 ${sc.payment.totalGain.toLocaleString()}点`
                : `${sc.han}翻 ${sc.fu}符 ${sc.limitLabel ? `${sc.limitLabel} ` : ''}${sc.payment.totalGain.toLocaleString()}点`;

              return (
                <div key={idx} className="flex flex-col gap-2">
                  <div className="text-sm font-bold text-white">
                    {w.name}
                    {result.loserSeat >= 0 && (
                      <span className="ml-2 text-xs font-normal text-slate-300">
                        （放銃: {state.players[result.loserSeat].name}）
                      </span>
                    )}
                  </div>

                  <HandAndMeldsRow hand={w.hand} melds={w.melds} />

                  <table className="w-full border-collapse text-xs sm:text-sm">
                    <tbody>
                      {sc.yakuList.map((y, yi) => (
                        <tr key={yi} className="border-b border-white/10">
                          <td className="py-1.5 text-slate-100">{y.name}</td>
                          <td className="py-1.5 text-right font-mono tabular-nums text-slate-200">
                            {y.han}翻
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="text-base font-bold text-[#e5b84b] tabular-nums">
                    {scoreText}
                  </div>
                </div>
              );
            })}
          </>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/20 text-xs text-slate-300">
                <th className="py-2 text-left">プレイヤー</th>
                <th className="py-2 text-left">状態</th>
                <th className="py-2 text-right">移動</th>
                <th className="py-2 text-right">持ち点</th>
              </tr>
            </thead>
            <tbody>
              {state.players.map((p) => {
                const isTenpai = result.tenpaiSeats.includes(p.seat);
                const d = result.deltas[p.seat];
                return (
                  <tr key={p.seat} className="border-b border-white/10">
                    <td className="py-2">{p.name}</td>
                    <td className="py-2">{isTenpai ? '聴牌' : 'ノーテン'}</td>
                    <td className="py-2 text-right font-mono tabular-nums">
                      {d > 0 ? `+${d}` : String(d)}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums">
                      {p.score.toLocaleString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {isPracticeMatch && practiceStats && practiceStats.totalDiscards > 0 && (
          <div className="pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 tabular-nums">
            <span className="font-bold text-[#e5b84b]">練習対局レポート</span>
            <span>
              最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards} (
              {Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%) ·
              平均受け入れロス{' '}
              {(practiceStats.totalUkeireLoss / practiceStats.totalDiscards).toFixed(1)}枚
            </span>
          </div>
        )}
      </div>
    </ModalShell>
  );
};

// ============================================================================
// 3. Game Over Modal
// ============================================================================

interface GameOverModalProps {
  state: GameState;
  onPlayAgain: () => void;
  onReturnTitle: () => void;
  isPracticeMatch?: boolean;
  practiceStats?: PracticeSessionStats;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  state,
  onPlayAgain,
  onReturnTitle,
  isPracticeMatch = false,
  practiceStats,
}) => {
  const rankings = getRankings(state);
  return (
    <ModalShell
      titleId="gameover-title"
      title="終局 — 最終順位"
      maxWidthClass="max-w-[540px]"
      footer={
        <>
          <button
            type="button"
            onClick={onReturnTitle}
            className="px-4 py-2 rounded font-semibold text-sm bg-[#16362a] hover:bg-[#1e4a39] border border-white/20 text-slate-100 cursor-pointer"
          >
            タイトルへ
          </button>
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="px-5 py-2 rounded font-bold text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer"
          >
            もう一度対局
          </button>
        </>
      }
    >
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-white/20 text-xs text-slate-300">
            <th className="py-2 text-left">順位</th>
            <th className="py-2 text-left">プレイヤー</th>
            <th className="py-2 text-right">最終点</th>
            <th className="py-2 text-right">収支</th>
          </tr>
        </thead>
        <tbody>
          {rankings.map((r, idx) => {
            const diff = r.score - state.rules.initialScore;
            const diffStr = `${diff >= 0 ? '+' : ''}${diff.toLocaleString()}`;
            return (
              <tr
                key={r.seat}
                className={`border-b border-white/10 ${r.isHuman ? 'text-[#f2cc6c] font-bold' : ''}`}
              >
                <td className="py-2">{idx + 1}位</td>
                <td className="py-2">{r.name}</td>
                <td className="py-2 text-right font-mono tabular-nums">
                  {r.score.toLocaleString()}
                </td>
                <td className="py-2 text-right font-mono tabular-nums">{diffStr}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {isPracticeMatch && practiceStats && (
        <div className="mt-4 pt-3 border-t border-white/15 flex flex-col gap-1 text-xs text-slate-200 tabular-nums">
          <div className="font-bold text-[#e5b84b]">練習対局サマリー（公式戦績には非記録）</div>
          <div>
            評価打牌 {practiceStats.totalDiscards}回 · 最善打 {practiceStats.optimalCount}回（
            {practiceStats.totalDiscards > 0
              ? Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)
              : 0}
            %）· 平均受け入れロス{' '}
            {practiceStats.totalDiscards > 0
              ? (practiceStats.totalUkeireLoss / practiceStats.totalDiscards).toFixed(1)
              : '0.0'}
            枚
          </div>
        </div>
      )}
    </ModalShell>
  );
};

// ============================================================================
// 4. Local Stats Modal
// ============================================================================

interface StatsModalProps {
  stats: LocalStats;
  onReset: (next: LocalStats) => void;
  onClose: () => void;
}

export const StatsModal: React.FC<StatsModalProps> = ({ stats, onReset, onClose }) => {
  const avgRank =
    stats.games > 0
      ? (
          (stats.ranks[0] * 1 +
            stats.ranks[1] * 2 +
            stats.ranks[2] * 3 +
            stats.ranks[3] * 4) /
          stats.games
        ).toFixed(2)
      : '-';

  return (
    <ModalShell
      titleId="stats-title"
      title="ローカル戦績"
      maxWidthClass="max-w-[460px]"
      headerAction={
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 text-xs rounded bg-[#16362a] hover:bg-[#1f4b3b] border border-white/20 cursor-pointer"
        >
          閉じる
        </button>
      }
      footer={
        <>
          <button
            type="button"
            onClick={() => onReset(resetStats())}
            className="px-3.5 py-1.5 rounded text-xs font-semibold bg-[#16362a] hover:bg-[#1f4b3b] border border-white/20 cursor-pointer"
          >
            戦績リセット
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded text-xs font-bold text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer"
          >
            閉じる
          </button>
        </>
      }
    >
      <table className="w-full border-collapse text-sm">
        <tbody>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">総対局数</td>
            <td className="py-2 text-right font-mono tabular-nums">{stats.games}戦</td>
          </tr>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">1位 / 2位 / 3位 / 4位</td>
            <td className="py-2 text-right font-mono tabular-nums">{stats.ranks.join(' / ')}</td>
          </tr>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">平均順位</td>
            <td className="py-2 text-right font-mono tabular-nums">{avgRank}</td>
          </tr>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">最高持ち点</td>
            <td className="py-2 text-right font-mono tabular-nums">
              {stats.bestScore.toLocaleString()}点
            </td>
          </tr>
        </tbody>
      </table>
    </ModalShell>
  );
};

// ============================================================================
// 5. Pause & Match Settings Modal (Clean Production UI)
// ============================================================================

interface PauseModalProps {
  mode: GameMode;
  aiLevel: number;
  tempo: MatchTempo;
  volume: number;
  muted: boolean;
  onChangeMode: (m: GameMode) => void;
  onChangeAiLevel: (lv: number) => void;
  onChangeTempo: (t: MatchTempo) => void;
  onChangeVolume: (v: number) => void;
  onToggleMute: () => void;
  onResume: () => void;
  onNewGame: () => void;
  onReturnTitle: () => void;
  onOpenRules: () => void;
  onOpenPractice: () => void;
  isPracticeMatch?: boolean;
  practiceStats?: PracticeSessionStats;
}

const PAUSE_AI_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 3, label: '押し引き' },
  { value: 2, label: '牌効率' },
  { value: 1, label: '気まぐれ' },
];

export const PauseModal: React.FC<PauseModalProps> = ({
  mode,
  aiLevel,
  tempo,
  volume,
  muted,
  onChangeMode,
  onChangeAiLevel,
  onChangeTempo,
  onChangeVolume,
  onToggleMute,
  onResume,
  onNewGame,
  onReturnTitle,
  onOpenRules,
  onOpenPractice,
  isPracticeMatch = false,
  practiceStats,
}) => {
  const segWrap = 'inline-flex rounded-[3px] border border-white/12 bg-[#0e1613] p-0.5';
  const segBtn = (active: boolean) =>
    `px-3 py-1 rounded-[2px] text-xs font-medium tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
      active ? 'bg-[#d9b25a] text-[#090e0c] font-bold' : 'text-[#d7d0c0] hover:text-white'
    }`;

  return (
    <ModalShell
      titleId="pause-title"
      title="対局メニュー"
      maxWidthClass="max-w-[560px]"
      headerAction={
        <button
          type="button"
          onClick={onResume}
          className="px-3 py-1 text-xs rounded-[3px] bg-[#121f19] hover:bg-[#1a2e25] border border-[#d9b25a]/30 text-[#e8e1d1] cursor-pointer"
        >
          再開
        </button>
      }
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenPractice}
              className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#11231b] hover:bg-[#193428] border border-[#d9b25a]/38 text-[#f2dfb0] cursor-pointer whitespace-nowrap"
            >
              何切る
            </button>
            <button
              type="button"
              onClick={onOpenRules}
              className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#121b17] hover:bg-[#1a2721] border border-white/15 text-[#e5dfd2] cursor-pointer whitespace-nowrap"
            >
              役とルール
            </button>
            <button
              type="button"
              onClick={onReturnTitle}
              className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#121b17] hover:bg-[#1a2721] border border-white/15 text-[#e5dfd2] cursor-pointer whitespace-nowrap"
            >
              タイトルへ
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onNewGame}
              className="px-3.5 py-2 rounded-[3px] text-xs font-semibold bg-[#133b2d] hover:bg-[#1a4f3d] border border-[#3a8063]/55 text-[#f2efe6] cursor-pointer whitespace-nowrap"
            >
              新規対局
            </button>
            <button
              type="button"
              onClick={onResume}
              className="px-4 py-2 rounded-[3px] text-xs font-bold text-[#090e0c] bg-[#d9b25a] hover:bg-[#e5c270] cursor-pointer whitespace-nowrap"
            >
              対局を再開
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        {isPracticeMatch && practiceStats && (
          <div className="rounded-[4px] bg-[#0e1b15] border border-[#d9b25a]/30 px-3.5 py-2 text-xs text-[#e5dfd2] tabular-nums">
            <span className="font-bold text-[#e6c26e]">練習対局中</span>
            <span className="mx-2 text-white/25">·</span>
            最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards}
            {practiceStats.totalDiscards > 0 &&
              ` (${Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%)`}
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[#c7c0b0] tracking-wider">対局形式（次回から適用）</span>
          <div className={segWrap} role="group" aria-label="対局形式">
            <button
              type="button"
              aria-pressed={mode === 'hanchan'}
              onClick={() => onChangeMode('hanchan')}
              className={segBtn(mode === 'hanchan')}
            >
              半荘
            </button>
            <button
              type="button"
              aria-pressed={mode === 'tonpuu'}
              onClick={() => onChangeMode('tonpuu')}
              className={segBtn(mode === 'tonpuu')}
            >
              東風
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-[#c7c0b0] tracking-wider">CPU 強さ（次回から適用）</span>
          <div className={segWrap} role="group" aria-label="CPU強さ">
            {PAUSE_AI_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={aiLevel === opt.value}
                onClick={() => onChangeAiLevel(opt.value)}
                className={segBtn(aiLevel === opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/10">
          <span className="text-xs text-[#c7c0b0] tracking-wider">対局テンポ</span>
          <div className={segWrap} role="group" aria-label="対局テンポ">
            <button
              type="button"
              aria-pressed={tempo === 'normal'}
              onClick={() => onChangeTempo('normal')}
              className={segBtn(tempo === 'normal')}
            >
              標準
            </button>
            <button
              type="button"
              aria-pressed={tempo === 'fast'}
              onClick={() => onChangeTempo('fast')}
              className={segBtn(tempo === 'fast')}
            >
              高速
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <label htmlFor="pause-volume-slider" className="text-xs text-[#c7c0b0] tracking-wider">
            効果音ボリューム
          </label>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleMute}
              className={`px-2 py-1 rounded-[3px] text-[11px] font-medium border cursor-pointer transition-colors ${
                muted
                  ? 'border-rose-400/50 bg-rose-950/40 text-rose-200'
                  : 'border-white/15 bg-[#0e1613] text-[#e5dfd2] hover:border-[#d9b25a]/45'
              }`}
            >
              {muted ? '消音' : '音声'}
            </button>
            <input
              id="pause-volume-slider"
              type="range"
              min={0}
              max={100}
              step={5}
              value={muted ? 0 : Math.round(volume * 100)}
              onChange={(e) => {
                const v = Number(e.target.value) / 100;
                onChangeVolume(v);
              }}
              className="w-28 sm:w-32 accent-[#d9b25a] cursor-pointer"
              aria-label="効果音ボリューム"
            />
            <span className="w-9 text-right font-mono text-xs text-[#e6c26e] tabular-nums">
              {muted ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>

        <div className="pt-3 border-t border-white/10 text-[11px] text-[#9b9587] tracking-wide text-center">
          操作キー: ←→＋Enter 打牌 · V 視点 · M 消音 · ? 役一覧 · P ポーズ
        </div>
      </div>
    </ModalShell>
  );
};

// ============================================================================
// 6. Ceremonial Unified Win Overlay (Tiered & Perspective-Aware VFX)
// ============================================================================

interface WinCinematicOverlayProps {
  state: GameState;
  result: RoundResult & { type: 'win' };
  onDismiss: () => void;
  unifiedSingleWin?: boolean;
  tempo?: MatchTempo;
  isPracticeMatch?: boolean;
  practiceStats?: PracticeSessionStats;
}

// Deterministic floating gold/crimson foil flake positions behind the solid lacquer core
const FOIL_FLAKES: ReadonlyArray<{
  left: string;
  top: string;
  size: number;
  dx: string;
  rot: string;
  dur: string;
  delay: string;
}> = Array.from({ length: 28 }, (_, i) => {
  const leftPct = ((i * 37 + 11) % 92) + 4;
  const topPct = ((i * 29 + 18) % 78) + 14;
  const size = 6 + (i % 4) * 2.5;
  const dx = `${((i % 5) - 2) * 22}px`;
  const rot = `${120 + (i % 6) * 45}deg`;
  const dur = `${2.5 + (i % 5) * 0.45}s`;
  const delay = `${(i % 7) * 0.22}s`;
  return {
    left: `${leftPct}%`,
    top: `${topPct}%`,
    size,
    dx,
    rot,
    dur,
    delay,
  };
});

function getTierVisualTheme(tier: WinTier, perspective: WinPerspective) {
  if (perspective === 'deal_in') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(54,10,10,0.88)_0%,rgba(12,4,5,0.95)_62%,rgba(4,2,3,0.98)_100%)]',
      panelBorderClass: 'border-[#c43b35]/65 shadow-[0_28px_90px_rgba(92,12,12,0.55)]',
      accentLineClass: 'via-[#e04f46]',
      titleColorClass: 'text-[#f29c94]',
      foilColors: ['#c73a32', '#8f1f1b', '#c98e46'],
      showSunburst: tier === 'baiman' || tier === 'yakuman',
      sunburstColor: '#b92b27',
      showSheen: false,
      foilCount: tier === 'standard' ? 6 : 14,
    };
  }

  if (perspective === 'other_win') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(14,20,17,0.88)_0%,rgba(5,9,7,0.95)_65%,rgba(3,6,5,0.97)_100%)]',
      panelBorderClass: 'border-[#d9b25a]/38 shadow-[0_24px_75px_rgba(0,0,0,0.82)]',
      accentLineClass: tier === 'yakuman' ? 'via-[#f6d379]' : 'via-[#c4a25a]/80',
      titleColorClass: tier === 'yakuman' ? 'text-[#f6d379]' : 'text-[#ece4d3]',
      foilColors: ['#d9b25a', '#f2dea3'],
      showSunburst: tier === 'yakuman',
      sunburstColor: '#d9b25a',
      showSheen: tier === 'yakuman',
      foilCount: tier === 'yakuman' ? 16 : tier === 'baiman' ? 8 : 0,
    };
  }

  // self_win — Escalates across 4 tiers while preserving a razor-sharp lacquer core
  if (tier === 'yakuman') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(74,52,14,0.72)_0%,rgba(14,11,6,0.94)_58%,rgba(4,6,5,0.98)_100%)]',
      panelBorderClass: 'border-[#f7d87c]/85 shadow-[0_0_64px_rgba(230,185,78,0.34),0_28px_90px_rgba(0,0,0,0.9)]',
      accentLineClass: 'via-[#fff0b5]',
      titleColorClass: 'text-[#ffe696] drop-shadow-[0_0_24px_rgba(246,204,96,0.72)]',
      foilColors: ['#ffe696', '#f2be4b', '#fff5d1', '#e85a47'],
      showSunburst: true,
      sunburstColor: '#f3cb68',
      showSheen: true,
      foilCount: 28,
    };
  }
  if (tier === 'baiman') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(66,24,14,0.78)_0%,rgba(12,9,7,0.94)_60%,rgba(4,7,5,0.97)_100%)]',
      panelBorderClass: 'border-[#efbd5a]/75 shadow-[0_0_44px_rgba(222,132,62,0.28),0_28px_84px_rgba(0,0,0,0.88)]',
      accentLineClass: 'via-[#f5cb6e]',
      titleColorClass: 'text-[#f7d47c] drop-shadow-[0_0_20px_rgba(229,122,62,0.55)]',
      foilColors: ['#f5d276', '#e85a47', '#fff0be'],
      showSunburst: true,
      sunburstColor: '#e09e48',
      showSheen: true,
      foilCount: 20,
    };
  }
  if (tier === 'mangan') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(42,35,14,0.72)_0%,rgba(8,12,10,0.94)_62%,rgba(4,8,6,0.97)_100%)]',
      panelBorderClass: 'border-[#e6be63]/65 shadow-[0_0_32px_rgba(217,178,90,0.22),0_26px_80px_rgba(0,0,0,0.86)]',
      accentLineClass: 'via-[#f0cc74]',
      titleColorClass: 'text-[#f3cf76] drop-shadow-[0_0_16px_rgba(217,178,90,0.48)]',
      foilColors: ['#f3cf76', '#fff0be', '#d9a742'],
      showSunburst: false,
      sunburstColor: '#d9b25a',
      showSheen: true,
      foilCount: 12,
    };
  }
  return {
    backdropClass: 'bg-[#040806]/90',
    panelBorderClass: 'border-[#d9b25a]/45 shadow-[0_28px_80px_rgba(0,0,0,0.85)]',
    accentLineClass: 'via-[#d9b25a]/85',
    titleColorClass: 'text-[#f6f0e2]',
    foilColors: ['#e6c26e'],
    showSunburst: false,
    sunburstColor: '#d9b25a',
    showSheen: false,
    foilCount: 0,
  };
}

export const WinCinematicOverlay: React.FC<WinCinematicOverlayProps> = ({
  state,
  result,
  onDismiss,
  unifiedSingleWin = true,
  tempo = 'normal',
  isPracticeMatch = false,
  practiceStats,
}) => {
  const winner = result.winners[0];
  const sc = winner?.score;
  const yakuCount = sc?.yakuList.length ?? 0;
  const targetGain = sc?.payment.totalGain ?? 0;
  const reducedMotion = useMemo(() => detectReducedMotion(), []);
  const anyRiichiWin = result.winners.some((w) => state.players[w.seat]?.isRiichi);
  const uraList = anyRiichiWin ? getUraDoraIndicators(state) : [];

  const preset = useMemo(
    () => resolveWinVfxPreset(result, tempo, reducedMotion, anyRiichiWin, 0),
    [result, tempo, reducedMotion, anyRiichiWin],
  );
  const theme = useMemo(
    () => getTierVisualTheme(preset.tier, preset.perspective),
    [preset.tier, preset.perspective],
  );

  const openedAtRef = useRef<number>(performance.now());
  const [uraRevealed, setUraRevealed] = useState(
    () => uraList.length === 0 || preset.uraRevealMs === 0,
  );
  const [revealedCount, setRevealedCount] = useState(reducedMotion ? yakuCount : 0);
  const [displayScore, setDisplayScore] = useState(reducedMotion ? targetGain : 0);
  const [stampLocked, setStampLocked] = useState(reducedMotion);

  const revealDone =
    uraRevealed && revealedCount >= yakuCount && displayScore >= targetGain;
  const revealDoneRef = useRef(false);
  revealDoneRef.current = revealDone;

  const isMultiRon = result.winners.length > 1;
  const winActionLabel = isMultiRon
    ? `${result.winners.length}人同時ロン`
    : result.winType === 'tsumo'
      ? 'ツモ和了'
      : result.winType === 'chankan'
        ? '槍槓ロン'
        : 'ロン和了';

  const perspectiveBadge =
    preset.perspective === 'deal_in'
      ? '放銃'
      : preset.perspective === 'self_win'
        ? '和了'
        : null;

  // 2-stage skip with initial input debounce (prevents accidental double-click skip)
  const fastForwardOrDismiss = useCallback(() => {
    const elapsed = performance.now() - openedAtRef.current;
    if (elapsed < preset.skipGuardMs) return;

    if (!revealDoneRef.current) {
      setUraRevealed(true);
      setRevealedCount(yakuCount);
      setDisplayScore(targetGain);
      setStampLocked(true);
      return;
    }
    onDismiss();
  }, [onDismiss, preset.skipGuardMs, targetGain, yakuCount]);

  // Initial perspective-matched fanfare + Ura-Dora flip + sequential yaku reveal
  useEffect(() => {
    openedAtRef.current = performance.now();
    setUraRevealed(uraList.length === 0 || preset.uraRevealMs === 0);
    setRevealedCount(reducedMotion ? yakuCount : 0);
    setStampLocked(reducedMotion);
    audio.playWinCue(preset.audioCue);

    const timers: number[] = [];
    const uraDelayOffset = uraList.length > 0 && preset.uraRevealMs > 0 ? Math.round(preset.uraRevealMs * 0.55) : 0;

    if (uraList.length > 0 && preset.uraRevealMs > 0) {
      const uraTimer = window.setTimeout(() => {
        setUraRevealed(true);
        audio.playUraFlip();
      }, 90);
      timers.push(uraTimer);
    }

    if (!reducedMotion) {
      const stepMs = tempo === 'fast' ? 88 : 132;
      for (let i = 0; i < yakuCount; i++) {
        const id = window.setTimeout(() => {
          setRevealedCount((prev) => Math.max(prev, i + 1));
          audio.playYakuStep(i);
        }, 140 + uraDelayOffset + i * stepMs);
        timers.push(id);
      }
      const stampTimer = window.setTimeout(() => {
        setStampLocked(true);
      }, 120 + uraDelayOffset);
      timers.push(stampTimer);
    }

    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [result, preset.audioCue, preset.uraRevealMs, reducedMotion, tempo, uraList.length, yakuCount]);

  // Smooth score count-up
  useEffect(() => {
    if (reducedMotion || targetGain <= 0) {
      setDisplayScore(targetGain);
      return;
    }
    setDisplayScore(0);
    let rafId = 0;
    const startDelay = Math.min(180 + yakuCount * (tempo === 'fast' ? 60 : 88), 580);
    const dur = tempo === 'fast' ? 280 : 420;
    const delayTimer = window.setTimeout(() => {
      const t0 = performance.now();
      const tick = (now: number) => {
        const u = Math.min((now - t0) / dur, 1);
        const eased = 1 - Math.pow(1 - u, 3);
        const nextVal = Math.round((targetGain * eased) / 100) * 100;
        setDisplayScore(u >= 1 ? targetGain : nextVal);
        if (u < 1) {
          rafId = window.requestAnimationFrame(tick);
        }
      };
      rafId = window.requestAnimationFrame(tick);
    }, startDelay);

    return () => {
      window.clearTimeout(delayTimer);
      window.cancelAnimationFrame(rafId);
    };
  }, [result, reducedMotion, targetGain, tempo, yakuCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        fastForwardOrDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fastForwardOrDismiss]);

  const primaryCtaLabel = !unifiedSingleWin
    ? '詳細結果へ'
    : state.gameOver
      ? '最終結果へ'
      : '次の局へ';

  const activeFoilCount = reducedMotion ? 0 : theme.foilCount;

  return (
    <div
      data-testid="win-cinematic-overlay"
      data-win-tier={preset.tier}
      data-win-perspective={preset.perspective}
      data-reveal-done={revealDone ? 'true' : 'false'}
      onClick={fastForwardOrDismiss}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 overflow-hidden cursor-pointer select-none ${theme.backdropClass}`}
      role="dialog"
      aria-modal="true"
      aria-label="和了結果"
    >
      {/* Background Sunburst Layer (Strictly BEHIND opaque lacquer card for legibility) */}
      {theme.showSunburst && !reducedMotion && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -ml-[460px] -mt-[460px] w-[920px] h-[920px] opacity-30"
        >
          <svg
            viewBox="0 0 600 600"
            className="w-full h-full animate-sunburst"
          >
            <g transform="translate(300 300)">
              {Array.from({ length: 16 }, (_, idx) => (
                <polygon
                  key={idx}
                  points="0,0 -18,-295 18,-295"
                  fill={theme.sunburstColor}
                  opacity={idx % 2 === 0 ? 0.55 : 0.25}
                  transform={`rotate(${idx * 22.5})`}
                />
              ))}
            </g>
          </svg>
        </div>
      )}

      {/* Background Drifting Gold / Crimson Foil Flakes (Pure CSS transform/opacity) */}
      {activeFoilCount > 0 && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          {FOIL_FLAKES.slice(0, activeFoilCount).map((f, idx) => (
            <span
              key={idx}
              className="animate-foil-float absolute block rounded-[1px]"
              style={
                {
                  left: f.left,
                  top: f.top,
                  width: `${f.size}px`,
                  height: `${Math.round(f.size * 1.35)}px`,
                  backgroundColor: theme.foilColors[idx % theme.foilColors.length],
                  '--foil-dx': f.dx,
                  '--foil-rot': f.rot,
                  '--foil-dur': f.dur,
                  '--foil-delay': f.delay,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      {/* Solid High-Contrast Lacquer Core Panel */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-10 w-full max-w-[720px] max-h-[92vh] overflow-y-auto rounded-[5px] bg-[#080d0b] border text-[#f3ecdc] ${theme.panelBorderClass} ${
          preset.stampImpact && stampLocked ? 'animate-panel-impact' : ''
        }`}
      >
        {/* Top gold / crimson hairline accent */}
        <div
          className={`h-[2px] w-full bg-gradient-to-r from-transparent ${theme.accentLineClass} to-transparent`}
        />

        {/* Sweeping Diagonal Glare Sheen on High-Tier Self Wins */}
        {theme.showSheen && !reducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-[5px]"
          >
            <div className="animate-gold-sheen absolute inset-y-0 left-0 w-44 bg-gradient-to-r from-transparent via-[#fff0b5]/18 to-transparent" />
          </div>
        )}

        <div className="relative p-5 sm:p-6">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d9b25a]/20 pb-3 mb-4">
            <div className="flex items-center gap-2.5">
              <span
                className={`px-2.5 py-1 rounded-[3px] text-xs font-bold leading-none ${
                  winner.seat === 0
                    ? 'bg-[#143728] text-[#f5dfa3] border border-[#d9b25a]/45'
                    : preset.perspective === 'deal_in'
                      ? 'bg-[#361111] text-[#f8c4be] border border-[#d94d44]/55'
                      : 'bg-[#131b18] text-[#e4ddd0] border border-white/15'
                }`}
              >
                {isMultiRon ? result.winners.map((w) => w.name).join('・') : winner.name}
              </span>
              <span className="text-sm font-semibold text-[#efe8d8] tracking-wider">
                {winActionLabel}
                {result.loserSeat >= 0 && (
                  <span className="text-xs text-[#aca696] font-normal ml-2">
                    放銃: {state.players[result.loserSeat].name}
                  </span>
                )}
              </span>
              {perspectiveBadge === '放銃' && (
                <span className="px-2 py-0.5 rounded-[2px] text-[11px] font-bold bg-[#6e1614] text-[#fde3e0] border border-[#e35a50]/55">
                  振込
                </span>
              )}
            </div>

            <div className="text-xs text-[#d9b25a]/85 font-mono tracking-wider tabular-nums">
              {getRoundLabel(state)}
              {state.honba > 0 ? ` · ${state.honba}本場` : ''}
            </div>
          </div>

          {/* Centerpiece Tier Stamp & Count-up Score */}
          <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-center gap-2 sm:gap-6 my-2 text-center">
            <div
              className={`text-4xl sm:text-5xl font-extrabold tracking-[0.22em] pl-[0.22em] font-serif-jp ${theme.titleColorClass} ${
                !reducedMotion && stampLocked ? 'animate-win-stamp' : ''
              }`}
            >
              {preset.tierLabel}
            </div>
            <div className="flex items-baseline justify-center gap-2">
              <span className="text-3xl sm:text-4xl font-bold font-mono text-[#faf5ea] tabular-nums">
                {displayScore.toLocaleString()}
              </span>
              <span className="text-sm text-[#d9b25a]">点</span>
              {sc && !sc.isYakuman && (
                <span className="text-xs sm:text-sm text-[#bfb9aa] font-mono ml-1.5">
                  ({sc.han}翻 {sc.fu}符)
                </span>
              )}
            </div>
          </div>

          {/* Winning Hand + Melds */}
          <div className="my-4">
            <HandAndMeldsRow
              hand={winner.hand}
              melds={winner.melds}
              tileClass="w-[27px] h-[38px] sm:w-[31px] sm:h-[43px]"
              meldTileClass="w-[23px] h-[32px] sm:w-[27px] sm:h-[38px]"
              centered
            />
          </div>

          <UraDoraRow
            tiles={uraList}
            highlighted
            revealed={uraRevealed}
            revealMs={preset.uraRevealMs}
          />

          {/* Sequential Yaku List */}
          {sc && sc.yakuList.length > 0 && (
            <div className="rounded-[4px] border border-[#d9b25a]/20 bg-[#0d1411] p-3.5 mb-4">
              <div
                className={`grid grid-cols-1 ${
                  sc.yakuList.length > 1 ? 'sm:grid-cols-2' : ''
                } gap-x-6 gap-y-1.5 text-xs sm:text-sm`}
              >
                {sc.yakuList.map((y, idx) => {
                  const shown = idx < revealedCount;
                  return (
                    <div
                      key={idx}
                      className={`flex items-center justify-between border-b border-white/8 py-1 transition-opacity ${
                        shown ? 'animate-wa-yaku opacity-100' : 'opacity-0'
                      }`}
                    >
                      <span className="text-[#f0eadc] font-medium tracking-wide">{y.name}</span>
                      <span className="font-mono text-[#e6c26e] font-bold tabular-nums">
                        {sc.isYakuman ? '役満' : `${y.han}翻`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4-Seat Score Delta Strip (unified single-win view) */}
          {unifiedSingleWin && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
              {state.players.map((p) => {
                const delta = result.deltas[p.seat] ?? 0;
                const deltaColor =
                  delta > 0
                    ? 'text-emerald-300'
                    : delta < 0
                      ? 'text-rose-300'
                      : 'text-[#8e887a]';
                return (
                  <div
                    key={p.seat}
                    className={`rounded-[4px] px-2.5 py-2 border text-xs ${
                      p.seat === winner.seat
                        ? 'border-[#d9b25a]/45 bg-[#121e18]'
                        : p.seat === result.loserSeat
                          ? 'border-[#c43b35]/40 bg-[#1a0d0e]'
                          : 'border-white/10 bg-[#0c1210]'
                    }`}
                  >
                    <div className="text-[11px] text-[#c7c0b0] truncate">{p.name}</div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                      <span className="font-bold text-[#f4efe3]">
                        {p.score.toLocaleString()}
                      </span>
                      <span className={`text-[11px] font-bold ${deltaColor}`}>
                        {delta > 0 ? `+${delta.toLocaleString()}` : delta === 0 ? '±0' : delta.toLocaleString()}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {unifiedSingleWin && isPracticeMatch && practiceStats && practiceStats.totalDiscards > 0 && (
            <div className="mb-4 px-3 py-2 rounded-[4px] border border-[#d9b25a]/22 bg-[#0c1611] flex flex-wrap items-center justify-between gap-2 text-xs text-[#d8d2c3] tabular-nums">
              <span className="font-semibold text-[#e6c26e]">練習対局レポート</span>
              <span>
                最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards} (
                {Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%) ·
                平均受け入れロス{' '}
                {(practiceStats.totalUkeireLoss / practiceStats.totalDiscards).toFixed(1)}枚
              </span>
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-[#d9b25a]/18">
            <span className="text-xs text-[#9b9587]">
              {revealDone ? 'Enter またはクリックで次へ' : 'クリックで全表示'}
            </span>
            <button
              type="button"
              onClick={fastForwardOrDismiss}
              className="px-6 py-2 rounded-[4px] font-bold text-sm tracking-wider text-[#090e0c] bg-[#d9b25a] hover:bg-[#e6c473] transition-colors cursor-pointer shadow-md"
            >
              {revealDone ? primaryCtaLabel : '全表示'}
            </button>
          </div>
        </div>

        {/* Bottom gold / crimson hairline accent */}
        <div
          className={`h-[2px] w-full bg-gradient-to-r from-transparent ${theme.accentLineClass} to-transparent`}
        />
      </div>
    </div>
  );
};
