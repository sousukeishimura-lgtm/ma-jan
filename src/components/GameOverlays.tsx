import React, { useEffect, useState } from 'react';
import {
  GameMode,
  GameState,
  Meld,
  RoundResult,
  Tile,
  createGameState,
  getRankings,
  getTotalPoints,
  getUraDoraIndicators,
  mapWallIndexToSlot,
} from '../mahjong/rules';
import type { PracticeSessionStats } from '../mahjong/advisor';
import { GameEngine, LocalStats, audio, resetStats } from '../mahjong/runtime';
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
    className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#050e0b]/82"
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
  >
    <div
      className={`w-full ${maxWidthClass} ${
        scrollable ? 'max-h-[88vh] flex flex-col' : 'max-h-[88vh] overflow-y-auto p-5'
      } rounded-lg border border-[#b89348]/45 bg-[#0d1210] text-[#ede6d4] shadow-2xl`}
    >
      <div
        className={`flex items-center justify-between gap-3 border-b border-white/15 ${
          scrollable ? 'px-5 py-3.5 shrink-0' : 'pb-3 mb-4'
        }`}
      >
        <div>
          <h2 id={titleId} className="text-base sm:text-lg font-bold tracking-wider text-white">
            {title}
          </h2>
          {subtitle && <p className="text-xs text-slate-300 mt-0.5">{subtitle}</p>}
        </div>
        {headerAction}
      </div>

      {children}

      {footer && (
        <div
          className={`flex flex-wrap justify-end gap-2 border-t border-white/15 ${
            scrollable ? 'px-5 py-3 shrink-0 bg-[#0a100e]' : 'mt-5 pt-3'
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

const UraDoraRow: React.FC<{ tiles: Tile[]; highlighted?: boolean }> = ({
  tiles,
  highlighted = false,
}) => {
  if (tiles.length === 0) return null;
  return (
    <div
      className={`flex items-center gap-2 text-xs ${
        highlighted
          ? 'justify-center text-amber-200 mb-4 bg-amber-950/25 py-1.5 rounded border border-amber-500/20'
          : 'text-slate-300'
      }`}
    >
      <span className={highlighted ? 'font-semibold' : ''}>
        {highlighted ? '裏ドラ表示牌:' : '裏ドラ表示'}
      </span>
      <div className="flex items-center gap-1">
        {tiles.map((t, i) => (
          <TileSvg key={i} tile={t} className={highlighted ? 'w-[22px] h-[31px]' : undefined} />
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
// 5. Pause & Local Verification Modal
// ============================================================================

interface PauseModalProps {
  mode: GameMode;
  aiLevel: number;
  onChangeMode: (m: GameMode) => void;
  onChangeAiLevel: (lv: number) => void;
  onResume: () => void;
  onNewGame: () => void;
  onReturnTitle: () => void;
  onOpenRules: () => void;
  onOpenPractice: () => void;
  isPracticeMatch?: boolean;
  practiceStats?: PracticeSessionStats;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  mode,
  aiLevel,
  onChangeMode,
  onChangeAiLevel,
  onResume,
  onNewGame,
  onReturnTitle,
  onOpenRules,
  onOpenPractice,
  isPracticeMatch = false,
  practiceStats,
}) => {
  const [simLog, setSimLog] = useState<string | null>(null);
  const [runningSim, setRunningSim] = useState(false);

  const runLocalVerification = async () => {
    setRunningSim(true);
    setSimLog('山牌136スロット検証 & CPU4人5半荘連続対局を実行中...');
    try {
      const seen = new Set<string>();
      for (let i = 0; i < 136; i++) {
        const sl = mapWallIndexToSlot(0, i);
        const key = `${sl.side}:${sl.stackIdx}:${sl.tier}`;
        if (seen.has(key)) throw new Error('Duplicate wall slot ' + key);
        seen.add(key);
      }

      let rounds = 0;
      let wins = 0;
      let draws = 0;
      let aiTotalMs = 0;
      let aiCount = 0;

      for (let g = 0; g < 5; g++) {
        const st = createGameState({
          seed: 9901 + g * 97,
          allCpu: true,
          aiLevel: 3,
          rules: { mode: 'hanchan' },
        });
        const eng = new GameEngine(st, {
          headless: true,
          onAiTiming: (ms) => {
            aiTotalMs += ms;
            aiCount++;
          },
          onRoundEnd: (s, res) => {
            rounds++;
            if (res.type === 'win') wins++;
            else draws++;
            if (getTotalPoints(s) !== 100000) {
              throw new Error('Points conservation failed');
            }
          },
        });
        await eng.runGame();
      }
      const avg = aiCount > 0 ? (aiTotalMs / aiCount).toFixed(2) : '0';
      setSimLog(
        `山牌136スロット全単射: PASS\nCPU4人5半荘 (${rounds}局 / 和了${wins}・流局${draws}): PASS\n総点数100,000点保存: 100% PASS / 平均思考: ${avg}ms`,
      );
    } catch (e) {
      setSimLog(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunningSim(false);
    }
  };

  return (
    <ModalShell
      titleId="pause-title"
      title="対局メニュー（ポーズ）"
      maxWidthClass="max-w-[480px]"
      headerAction={
        <button
          type="button"
          onClick={onResume}
          className="px-2.5 py-1 text-xs rounded bg-[#16362a] hover:bg-[#1f4b3b] border border-white/20 cursor-pointer"
        >
          再開
        </button>
      }
      footer={
        <>
          <button
            type="button"
            onClick={onOpenPractice}
            className="px-3.5 py-2 rounded text-xs font-semibold bg-[#142e23] hover:bg-[#1c4031] border border-[#e5b84b]/50 text-[#f7e7be] cursor-pointer whitespace-nowrap"
          >
            何切るドリル
          </button>
          <button
            type="button"
            onClick={onOpenRules}
            className="px-3.5 py-2 rounded text-xs font-semibold bg-[#182721] hover:bg-[#233a30] border border-[#d4ad58]/40 text-[#f2cc6c] cursor-pointer whitespace-nowrap"
          >
            ルール・役一覧
          </button>
          <button
            type="button"
            onClick={onReturnTitle}
            className="px-3.5 py-2 rounded text-xs font-semibold bg-[#16362a] hover:bg-[#1f4b3b] border border-white/20 cursor-pointer whitespace-nowrap"
          >
            タイトルへ
          </button>
          <button
            type="button"
            onClick={onNewGame}
            className="px-3.5 py-2 rounded text-xs font-semibold bg-[#0f766e] hover:bg-[#115e59] border border-teal-400/50 text-white cursor-pointer whitespace-nowrap"
          >
            新規対局
          </button>
          <button
            type="button"
            onClick={onResume}
            className="px-5 py-2 rounded text-xs font-bold text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer whitespace-nowrap"
          >
            対局を再開
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        {isPracticeMatch && practiceStats && (
          <div className="rounded bg-[#11231b] border border-[#e5b84b]/35 px-3 py-2 text-xs text-slate-200 tabular-nums">
            <span className="font-bold text-[#e5b84b]">練習対局中</span>
            <span className="mx-2 text-white/30">·</span>
            最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards}
            {practiceStats.totalDiscards > 0 &&
              ` (${Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%)`}
          </div>
        )}
        <div className="flex items-center justify-between">
          <label htmlFor="pause-mode" className="text-slate-300">
            対局形式
          </label>
          <select
            id="pause-mode"
            value={mode}
            onChange={(e) => onChangeMode(e.target.value as GameMode)}
            className="rounded border border-white/20 bg-[#133226] px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <option value="hanchan">半荘戦（東南）</option>
            <option value="tonpuu">東風戦</option>
          </select>
        </div>

        <div className="flex items-center justify-between">
          <label htmlFor="pause-ai" className="text-slate-300">
            CPU 強さ
          </label>
          <select
            id="pause-ai"
            value={aiLevel}
            onChange={(e) => onChangeAiLevel(Number(e.target.value))}
            className="rounded border border-white/20 bg-[#133226] px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <option value={3}>Lv.3 押し引き</option>
            <option value={2}>Lv.2 牌効率</option>
            <option value={1}>Lv.1 ランダム</option>
          </select>
        </div>

        <div className="pt-2 border-t border-white/10">
          <button
            type="button"
            disabled={runningSim}
            onClick={runLocalVerification}
            className="w-full py-2 rounded text-xs font-semibold bg-[#143327] hover:bg-[#1b4636] border border-white/20 text-slate-200 cursor-pointer disabled:opacity-50"
          >
            {runningSim ? '自動対局検証を実行中...' : 'ローカル対局エンジン自動検証（5半荘）'}
          </button>
          {simLog && (
            <pre className="mt-2 p-2.5 rounded bg-[#071510] border border-white/10 text-[11px] font-mono text-emerald-300 whitespace-pre-wrap">
              {simLog}
            </pre>
          )}
        </div>
      </div>
    </ModalShell>
  );
};

// ============================================================================
// 6. Win Cinematic Grand Cut-in Overlay (Mangan / Yakuman Fanfare)
// ============================================================================

interface WinCinematicOverlayProps {
  state: GameState;
  result: RoundResult & { type: 'win' };
  onDismiss: () => void;
}

export function getWinTier(
  isYakuman: boolean,
  han: number,
  limitLabel?: string,
): {
  tier: 'yakuman' | 'sanbaiman' | 'baiman' | 'haneman' | 'mangan' | 'standard';
  label: string;
  colorClass: string;
  glowClass: string;
} {
  if (isYakuman) {
    return {
      tier: 'yakuman',
      label: '役満',
      colorClass: 'text-amber-300',
      glowClass: 'shadow-[0_0_50px_rgba(245,158,11,0.6)] border-amber-400',
    };
  }
  if (han >= 11) {
    return {
      tier: 'sanbaiman',
      label: '三倍満',
      colorClass: 'text-amber-200',
      glowClass: 'shadow-[0_0_40px_rgba(245,158,11,0.5)] border-amber-300',
    };
  }
  if (han >= 8) {
    return {
      tier: 'baiman',
      label: '倍満',
      colorClass: 'text-amber-200',
      glowClass: 'shadow-[0_0_35px_rgba(217,119,6,0.5)] border-amber-400',
    };
  }
  if (han >= 6) {
    return {
      tier: 'haneman',
      label: '跳満',
      colorClass: 'text-amber-100',
      glowClass: 'shadow-[0_0_30px_rgba(202,138,4,0.45)] border-amber-300',
    };
  }
  if (han >= 5 || limitLabel === '満貫') {
    return {
      tier: 'mangan',
      label: '満貫',
      colorClass: 'text-[#f2cc6c]',
      glowClass: 'shadow-[0_0_25px_rgba(229,184,75,0.4)] border-[#e5b84b]',
    };
  }
  return {
    tier: 'standard',
    label: '和了',
    colorClass: 'text-white',
    glowClass: 'shadow-[0_0_20px_rgba(255,255,255,0.2)] border-white/20',
  };
}

export const WinCinematicOverlay: React.FC<WinCinematicOverlayProps> = ({
  state,
  result,
  onDismiss,
}) => {
  const winner = result.winners[0];
  const sc = winner?.score;
  const tierInfo = getWinTier(!!sc?.isYakuman, sc?.han || 0, sc?.limitLabel);

  const winActionLabel =
    result.winType === 'tsumo'
      ? 'ツモ和了'
      : result.winType === 'chankan'
        ? '槍槓ロン'
        : 'ロン和了';

  const anyRiichiWin = result.winners.some((w) => state.players[w.seat].isRiichi);
  const uraList = anyRiichiWin ? getUraDoraIndicators(state) : [];

  useEffect(() => {
    if (tierInfo.tier === 'yakuman') {
      audio.playYakumanSpecial();
    } else if (tierInfo.tier !== 'standard') {
      audio.playManganFanfare();
    } else {
      audio.playWin();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
        e.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tierInfo.tier, onDismiss]);

  return (
    <div
      onClick={onDismiss}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#050c09]/90 cursor-pointer select-none"
      role="dialog"
      aria-modal="true"
      aria-label="和了演出"
    >
      <div className="absolute inset-0 pointer-events-none opacity-40 mix-blend-screen bg-[radial-gradient(ellipse_at_50%_50%,rgba(229,184,75,0.28)_0%,rgba(184,20,20,0.15)_50%,transparent_80%)]" />

      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-[680px] max-h-[92vh] overflow-y-auto rounded-xl border-2 bg-[#0a100d]/96 p-6 text-[#f5eedb] ${tierInfo.glowClass}`}
      >
        <div className="flex items-center justify-between border-b border-white/15 pb-3 mb-4">
          <div className="flex items-center gap-2.5">
            <span
              className={`px-2.5 py-1 rounded text-xs font-bold leading-none ${
                winner.seat === 0
                  ? 'bg-[#1b4332] text-amber-100 border border-amber-300/40'
                  : 'bg-[#18231f] text-slate-200 border border-white/15'
              }`}
            >
              {winner.name}
            </span>
            <span className="text-sm font-semibold text-slate-200 tracking-wide">
              {winActionLabel}
              {result.loserSeat >= 0 && (
                <span className="text-xs text-slate-400 ml-1.5">
                  （放銃: {state.players[result.loserSeat].name}）
                </span>
              )}
            </span>
          </div>

          <div className="text-xs text-amber-200/80 font-mono tracking-wider">
            {state.honba > 0 && `${state.honba}本場 · `}
            供託 {state.riichiSticks * 1000}点
          </div>
        </div>

        <div className="flex flex-col items-center justify-center my-2 text-center">
          <div
            className={`text-5xl sm:text-6xl font-extrabold tracking-[0.2em] font-serif-jp drop-shadow-[0_4px_16px_rgba(0,0,0,0.85)] ${tierInfo.colorClass}`}
          >
            {tierInfo.label}
          </div>
          <div className="text-2xl sm:text-3xl font-bold font-mono text-white mt-1.5 tabular-nums">
            {sc?.payment.totalGain.toLocaleString()}
            <span className="text-base text-amber-200 font-normal ml-1">点</span>
          </div>
          {sc && !sc.isYakuman && (
            <div className="text-xs sm:text-sm text-slate-300 mt-1 font-mono">
              {sc.han}翻 {sc.fu}符
            </div>
          )}
        </div>

        <div className="my-4">
          <HandAndMeldsRow
            hand={winner.hand}
            melds={winner.melds}
            tileClass="w-[28px] h-[39px] sm:w-[32px] sm:h-[45px]"
            meldTileClass="w-[24px] h-[34px] sm:w-[28px] sm:h-[39px]"
            centered
          />
        </div>

        <UraDoraRow tiles={uraList} highlighted />

        {sc && sc.yakuList.length > 0 && (
          <div className="rounded-md border border-white/10 bg-[#121c17] p-3 mb-4">
            <div className="text-xs font-bold text-amber-300 border-b border-white/10 pb-1.5 mb-2">
              成立役一覧
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:text-sm">
              {sc.yakuList.map((y, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between border-b border-white/5 py-1"
                >
                  <span className="text-slate-200 font-medium">{y.name}</span>
                  <span className="font-mono text-amber-200 font-bold tabular-nums">{y.han}翻</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-white/15">
          <span className="text-xs text-slate-400">クリックまたは Enter キーで次へ</span>
          <button
            type="button"
            onClick={onDismiss}
            className="px-6 py-2 rounded-md font-bold text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] transition-colors cursor-pointer shadow-md"
          >
            対局結果へ
          </button>
        </div>
      </div>
    </div>
  );
};
