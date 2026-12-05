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
import {
  FourPlayerRulePreset,
  LocalStats,
  LocalStats3p,
  MatchTempo,
  audio,
  resetStats,
  resetStats3p,
} from '../mahjong/runtime';
import {
  RankMotif,
  WinPerspective,
  WinTier,
  detectReducedMotion,
  resolveWinVfxPreset,
} from '../mahjong/vfx';
import { TileSvg } from './GameHud';
import { CornerFiligree as ModalCornerFiligree, WashiPatternOverlay } from './GameOrnament';
import type { RoundEndSyncState } from '../multiplayer/protocol';

function useCountdownSec(sync: RoundEndSyncState | null | undefined): number {
  const anchorRef = useRef<{ refObj: RoundEndSyncState | null | undefined; deadlineAt: number }>({
    refObj: undefined,
    deadlineAt: 0,
  });
  if (anchorRef.current.refObj !== sync) {
    anchorRef.current = {
      refObj: sync,
      deadlineAt: sync ? Date.now() + sync.remainingMs : 0,
    };
  }
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!sync) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [sync]);
  if (!sync) return 0;
  return Math.max(0, Math.ceil((anchorRef.current.deadlineAt - now) / 1000));
}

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
    className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#050814]/86"
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
  >
    <div
      className={`relative w-full ${maxWidthClass} max-h-[88vh] flex flex-col overflow-hidden rounded-[6px] mjs-panel-lacquer border border-[#d9b25a]/55 text-[#f3ecdc] shadow-[0_26px_70px_rgba(0,0,0,0.85)]`}
    >
      <WashiPatternOverlay tone="lacquer" />
      <ModalCornerFiligree color="#d9b25a" sizeClass="w-5 h-5 sm:w-6 sm:h-6" opacityClass="opacity-65" />

      <div className="relative z-10 flex items-center justify-between gap-3 px-6 py-4 shrink-0 border-b border-[#d9b25a]/28 bg-[#0b1124]/65">
        <div>
          <h2
            id={titleId}
            className="font-wa-title text-lg sm:text-xl font-bold tracking-[0.16em] text-[#f9f3e3]"
          >
            {title}
          </h2>
          {subtitle && <p className="text-xs text-[#c5bca8] mt-1">{subtitle}</p>}
        </div>
        {headerAction}
      </div>

      {scrollable ? (
        <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
      ) : (
        <div className="relative z-10 flex-1 min-h-0 overflow-y-auto px-6 py-5">{children}</div>
      )}

      {footer && (
        <div className="relative z-10 flex flex-wrap justify-end gap-2.5 px-6 py-3.5 shrink-0 border-t border-[#d9b25a]/25 bg-[#090e1d]/85">
          {footer}
        </div>
      )}
    </div>
  </div>
);

const HandAndMeldsRow: React.FC<{
  hand: Tile[];
  melds: Meld[];
  kitaTiles?: Tile[];
  tileClass?: string;
  meldTileClass?: string;
  centered?: boolean;
  winTileUid?: number;
}> = ({
  hand,
  melds,
  kitaTiles,
  tileClass = 'w-6 h-[34px]',
  meldTileClass = 'w-6 h-[34px]',
  centered = false,
  winTileUid,
}) => (
  <div
    className={`flex flex-wrap items-center gap-1 rounded bg-black/35 border border-white/10 p-2.5 ${
      centered ? 'justify-center sm:gap-1.5' : ''
    }`}
  >
    {hand.map((t) => {
      const isWinTile = winTileUid !== undefined && t.uid === winTileUid;
      return (
        <span
          key={t.uid}
          className={
            isWinTile
              ? 'relative inline-flex ml-1.5 -translate-y-1 rounded-[3px] ring-2 ring-[#f8d97c]/90 shadow-[0_0_16px_rgba(246,204,96,0.55)]'
              : 'inline-flex'
          }
        >
          <TileSvg tile={t} className={tileClass} />
        </span>
      );
    })}
    {melds.length > 0 && <span className="inline-block w-2.5" aria-hidden="true" />}
    {melds.map((m, mi) => (
      <div
        key={mi}
        aria-label={m.type === 'ankan' ? '暗槓' : undefined}
        className="inline-flex gap-0.5 mr-1 px-1 py-0.5 rounded bg-black/25 border border-white/10"
      >
        {m.tiles.map((t, ti) => (
          <TileSvg
            key={t.uid}
            tile={t}
            faceDown={m.type === 'ankan' && (ti === 0 || ti === 3)}
            className={meldTileClass}
          />
        ))}
      </div>
    ))}
    {kitaTiles && kitaTiles.length > 0 && (
      <div
        aria-label="抜きドラ"
        className="inline-flex items-center gap-0.5 ml-1.5 px-1.5 py-0.5 rounded bg-[#0c2b25]/80 border border-[#7de3cb]/45"
      >
        <span className="text-[10px] font-bold text-[#9ef3e0] mr-0.5">抜</span>
        {kitaTiles.map((t) => (
          <TileSvg key={t.uid} tile={t} className={meldTileClass} />
        ))}
      </div>
    )}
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
  onlineRoundEndSync?: RoundEndSyncState | null;
  onlineReadySent?: boolean;
}

export const RoundResultModal: React.FC<RoundResultModalProps> = ({
  state,
  result,
  onContinue,
  isPracticeMatch = false,
  practiceStats,
  onlineRoundEndSync = null,
  onlineReadySent = false,
}) => {
  const isWin = result.type === 'win';
  const onlineRemainingSec = useCountdownSec(onlineRoundEndSync);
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
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          {onlineRoundEndSync ? (
            <span className="text-xs text-[#cbbda0] tabular-nums">
              確認 {onlineRoundEndSync.readySeats.length}/{onlineRoundEndSync.totalHumans}人 · 自動進行まで {onlineRemainingSec}秒
            </span>
          ) : (
            <span />
          )}
          <button
            type="button"
            disabled={Boolean(onlineRoundEndSync && onlineReadySent)}
            onClick={onContinue}
            className="px-5 py-2 rounded font-bold text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] disabled:opacity-65 disabled:cursor-default cursor-pointer"
          >
            {onlineRoundEndSync && onlineReadySent
              ? '確認済・他プレイヤー待機中…'
              : state.gameOver
                ? '最終結果へ'
                : '次の局へ'}
          </button>
        </div>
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
                  <div className="text-sm font-bold text-white flex flex-wrap items-center gap-2">
                    <span>{w.name}</span>
                    {result.loserSeat >= 0 && state.players[result.loserSeat] && (
                      <span className="text-xs font-normal text-slate-300">
                        （放銃: {state.players[result.loserSeat].name}）
                      </span>
                    )}
                    {w.paoLiability && state.players[w.paoLiability.seat] && (
                      <span className="px-2 py-0.5 rounded-[2px] text-[11px] font-bold bg-[#4e1c0e] text-[#ffd7b3] border border-[#f59e0b]/60">
                        責任払い（パオ）: {state.players[w.paoLiability.seat].name}
                        {w.paoLiability.isFullLiability ? ' 全額' : ' 折半'}
                      </span>
                    )}
                  </div>

                  <HandAndMeldsRow hand={w.hand} melds={w.melds} kitaTiles={w.kitaTiles} />

                  <table className="w-full border-collapse text-xs sm:text-sm">
                    <tbody>
                      {sc.yakuList.map((y, yi) => (
                        <tr key={yi} className="border-b border-white/10">
                          <td className="py-1.5 text-slate-100">{y.name}</td>
                          <td className="py-1.5 text-right font-score tabular-nums text-slate-200">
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
                    <td className="py-2 text-right font-score tabular-nums">
                      {d > 0 ? `+${d}` : String(d)}
                    </td>
                    <td className="py-2 text-right font-score tabular-nums">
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
  isOnline?: boolean;
  isOnlineHost?: boolean;
  onLeaveOnline?: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  state,
  onPlayAgain,
  onReturnTitle,
  isPracticeMatch = false,
  practiceStats,
  isOnline = false,
  isOnlineHost = false,
  onLeaveOnline,
}) => {
  const rankings = getRankings(state);
  return (
    <ModalShell
      titleId="gameover-title"
      title="終局 — 最終順位"
      maxWidthClass="max-w-[540px]"
      footer={
        isOnline ? (
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={onLeaveOnline ?? onReturnTitle}
              className="px-4 py-2 rounded-[4px] font-semibold text-sm bg-[#141e36] hover:bg-[#1e2d4f] border border-[#d9b25a]/35 text-[#f3ecdc] cursor-pointer transition-colors"
            >
              ルームを退出
            </button>
            {isOnlineHost ? (
              <button
                type="button"
                data-start="true"
                onClick={onPlayAgain}
                className="px-5 py-2 rounded-[4px] mjs-btn-bevel font-bold text-sm text-[#141008] bg-gradient-to-b from-[#eed07c] to-[#cfa346] hover:from-[#f6dd96] hover:to-[#dbb052] cursor-pointer transition-colors"
              >
                同じメンバーでもう一戦
              </button>
            ) : (
              <span className="text-xs text-[#cbbda0]">
                ホストの再戦開始を待機中…
              </span>
            )}
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onReturnTitle}
              className="px-4 py-2 rounded-[4px] font-semibold text-sm bg-[#141e36] hover:bg-[#1e2d4f] border border-[#d9b25a]/35 text-[#f3ecdc] cursor-pointer transition-colors"
            >
              タイトルへ
            </button>
            <button
              type="button"
              data-start="true"
              onClick={onPlayAgain}
              className="px-5 py-2 rounded-[4px] mjs-btn-bevel font-bold text-sm text-[#141008] bg-gradient-to-b from-[#eed07c] to-[#cfa346] hover:from-[#f6dd96] hover:to-[#dbb052] cursor-pointer transition-colors"
            >
              もう一度対局
            </button>
          </>
        )
      }
    >
      <div className="mb-3 text-[11px] text-slate-300/90 flex flex-wrap items-center justify-between gap-2">
        <span>
          {state.players.length === 3
            ? '三人麻雀ルール'
            : state.rules.headBump
              ? 'Mリーグ公式ルール'
              : '一般段位戦ルール'}
          （{state.rules.initialScore.toLocaleString()}点持ち・
          {state.rules.returnScore.toLocaleString()}点返し）
        </span>
        <span className="font-score text-[#e5b84b]/90">
          {(() => {
            const n = state.players.length;
            const oka = ((state.rules.returnScore - state.rules.initialScore) * n) / 1000;
            const pts = state.rules.uma.slice(0, n).map((u, i) => {
              const v = u + (i === 0 ? oka : 0);
              return `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
            });
            return `順位点 ${pts.join(' / ')} · ${state.rules.tieBreaker === 'split' ? '同点折半' : '同点起家優先'}`;
          })()}
        </span>
      </div>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-white/20 text-xs text-slate-300">
            <th className="py-2 text-left">順位</th>
            <th className="py-2 text-left">プレイヤー</th>
            <th className="py-2 text-right">最終点</th>
            <th className="py-2 text-right">ポイント</th>
          </tr>
        </thead>
        <tbody>
          {rankings.map((r) => {
            const ptStr = `${r.finalPoints >= 0 ? '+' : ''}${r.finalPoints.toFixed(1)}`;
            return (
              <tr
                key={r.seat}
                className={`border-b border-white/10 ${r.seat === 0 ? 'text-[#f2cc6c] font-bold' : ''}`}
              >
                <td className="py-2">{r.rank}位</td>
                <td className="py-2">{r.name}</td>
                <td className="py-2 text-right font-score tabular-nums">
                  {r.score.toLocaleString()}
                </td>
                <td
                  className={`py-2 text-right font-score tabular-nums font-semibold ${
                    r.finalPoints > 0
                      ? 'text-emerald-300'
                      : r.finalPoints < 0
                        ? 'text-rose-300'
                        : 'text-slate-200'
                  }`}
                >
                  {ptStr}
                </td>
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
  stats3p: LocalStats3p;
  initialPlayerCount?: 3 | 4;
  onReset: (next: LocalStats) => void;
  onReset3p: (next: LocalStats3p) => void;
  onOpenDriveSync?: () => void;
  onClose: () => void;
}

export const StatsModal: React.FC<StatsModalProps> = ({
  stats,
  stats3p,
  initialPlayerCount = 4,
  onReset,
  onReset3p,
  onOpenDriveSync,
  onClose,
}) => {
  const [activeMode, setActiveMode] = useState<3 | 4>(initialPlayerCount);
  const [confirmReset, setConfirmReset] = useState(false);

  const curStats: { games: number; ranks: number[]; bestScore: number } =
    activeMode === 3 ? stats3p : stats;

  const avgRank =
    curStats.games > 0
      ? (
          curStats.ranks.reduce((acc, cnt, idx) => acc + cnt * (idx + 1), 0) / curStats.games
        ).toFixed(2)
      : '—';

  const handleSwitchMode = (next: 3 | 4) => {
    setActiveMode(next);
    setConfirmReset(false);
  };

  return (
    <ModalShell
      titleId="stats-title"
      title="ローカル戦績"
      maxWidthClass="max-w-[480px]"
      headerAction={
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 text-xs rounded-[3px] bg-[#141d36] hover:bg-[#1d2a4d] border border-[#d9b25a]/35 text-[#efe8d8] cursor-pointer"
        >
          閉じる
        </button>
      }
      footer={
        <>
          {onOpenDriveSync && (
            <button
              type="button"
              onClick={onOpenDriveSync}
              className="px-3.5 py-1.5 rounded-[3px] text-xs font-semibold border border-[#d9b25a]/45 bg-[#1b1710] hover:bg-[#272115] text-[#f5dfa3] cursor-pointer"
            >
              Googleドライブ同期
            </button>
          )}
          {confirmReset ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="btn-stats-reset-confirm"
                onClick={() => {
                  if (activeMode === 3) {
                    onReset3p(resetStats3p());
                  } else {
                    onReset(resetStats());
                  }
                  setConfirmReset(false);
                }}
                className="px-3 py-1.5 rounded-[3px] text-xs font-bold bg-[#7a1e24] hover:bg-[#96262e] border border-rose-400/55 text-rose-50 cursor-pointer"
              >
                {activeMode === 3 ? '三麻戦績をリセット' : '四麻戦績をリセット'}
              </button>
              <button
                type="button"
                data-testid="btn-stats-reset-cancel"
                onClick={() => setConfirmReset(false)}
                className="px-2.5 py-1.5 rounded-[3px] text-xs font-medium bg-[#141d36] hover:bg-[#1e2a4a] border border-white/20 text-[#e8e1d1] cursor-pointer"
              >
                キャンセル
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="btn-stats-reset"
              disabled={curStats.games === 0}
              onClick={() => setConfirmReset(true)}
              className="px-3.5 py-1.5 rounded-[3px] text-xs font-semibold bg-[#141d36] hover:bg-[#1d2a4d] border border-white/20 text-[#e8e1d1] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              戦績リセット
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-[3px] text-xs font-bold text-[#141008] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer"
          >
            閉じる
          </button>
        </>
      }
    >
      {/* 4p / 3p Mode Segmented Tabs */}
      <div
        className="grid grid-cols-2 gap-1 p-1 mb-4 rounded-[4px] border border-white/12 bg-[#0a1020]"
        role="tablist"
        aria-label="戦績モード切替"
      >
        {(
          [
            { value: 4, label: '四人麻雀', testId: 'stats-tab-4p' },
            { value: 3, label: '三人麻雀', testId: 'stats-tab-3p' },
          ] as Array<{ value: 3 | 4; label: string; testId: string }>
        ).map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            data-testid={tab.testId}
            aria-selected={activeMode === tab.value}
            onClick={() => handleSwitchMode(tab.value)}
            className={`py-1.5 rounded-[3px] text-xs font-bold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
              activeMode === tab.value
                ? 'bg-[#e5b84b] text-[#141008]'
                : 'text-[#d8d1c1] hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <table className="w-full border-collapse text-sm">
        <tbody>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">総対局数</td>
            <td className="py-2 text-right font-score tabular-nums">{curStats.games}戦</td>
          </tr>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">
              {activeMode === 3 ? '1位 / 2位 / 3位' : '1位 / 2位 / 3位 / 4位'}
            </td>
            <td className="py-2 text-right font-score tabular-nums">
              {curStats.ranks.join(' / ')}
            </td>
          </tr>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">平均順位</td>
            <td className="py-2 text-right font-score tabular-nums">{avgRank}</td>
          </tr>
          <tr className="border-b border-white/10">
            <td className="py-2 text-slate-300">最高持ち点</td>
            <td className="py-2 text-right font-score tabular-nums">
              {curStats.games > 0 ? `${curStats.bestScore.toLocaleString()}点` : '—'}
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
  playerCount: 3 | 4;
  rulePreset?: FourPlayerRulePreset;
  aiLevel: number;
  tempo: MatchTempo;
  volume: number;
  muted: boolean;
  onChangeMode: (m: GameMode) => void;
  onChangePlayerCount: (n: 3 | 4) => void;
  onChangeRulePreset?: (r: FourPlayerRulePreset) => void;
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
  isOnline?: boolean;
  onLeaveOnline?: () => void;
}

const PAUSE_AI_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 3, label: '押し引き' },
  { value: 2, label: '牌効率' },
  { value: 1, label: '気まぐれ' },
];

export const PauseModal: React.FC<PauseModalProps> = ({
  mode,
  playerCount,
  rulePreset = 'mleague',
  aiLevel,
  tempo,
  volume,
  muted,
  onChangeMode,
  onChangePlayerCount,
  onChangeRulePreset,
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
  isOnline = false,
  onLeaveOnline,
}) => {
  const segWrap = 'inline-flex rounded-[3px] border border-[#d9b25a]/28 bg-[#0b1022] p-0.5';
  const segBtn = (active: boolean) =>
    `px-3 py-1 rounded-[2px] text-xs font-medium tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
      active ? 'bg-[#d9b25a] text-[#141008] font-bold' : 'text-[#dcd5c5] hover:text-white'
    }`;

  return (
    <ModalShell
      titleId="pause-title"
      title={isOnline ? 'オンライン対局メニュー' : '対局メニュー'}
      maxWidthClass="max-w-[560px]"
      headerAction={
        <button
          type="button"
          onClick={onResume}
          className="px-3 py-1 text-xs rounded-[3px] bg-[#141d36] hover:bg-[#1d2a4d] border border-[#d9b25a]/35 text-[#efe8d8] cursor-pointer"
        >
          戻る
        </button>
      }
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {!isOnline && (
              <button
                type="button"
                onClick={onOpenPractice}
                className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#18213d] hover:bg-[#222f56] border border-[#d9b25a]/42 text-[#f4e2b4] cursor-pointer whitespace-nowrap"
              >
                何切る
              </button>
            )}
            <button
              type="button"
              onClick={onOpenRules}
              className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#121930] hover:bg-[#1a2445] border border-white/15 text-[#e8e1d1] cursor-pointer whitespace-nowrap"
            >
              役とルール
            </button>
            {isOnline ? (
              <button
                type="button"
                onClick={onLeaveOnline ?? onReturnTitle}
                className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#2e1218] hover:bg-[#411a22] border border-rose-400/35 text-rose-200 cursor-pointer whitespace-nowrap"
              >
                ルームから退出
              </button>
            ) : (
              <button
                type="button"
                onClick={onReturnTitle}
                className="px-3 py-2 rounded-[3px] text-xs font-medium bg-[#121930] hover:bg-[#1a2445] border border-white/15 text-[#e8e1d1] cursor-pointer whitespace-nowrap"
              >
                タイトルへ
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isOnline && (
              <button
                type="button"
                onClick={onNewGame}
                className="px-3.5 py-2 rounded-[3px] text-xs font-semibold bg-[#182a45] hover:bg-[#223b60] border border-[#d9b25a]/45 text-[#f6f1e4] cursor-pointer whitespace-nowrap"
              >
                新規対局
              </button>
            )}
            <button
              type="button"
              onClick={onResume}
              className="px-4 py-2 rounded-[3px] text-xs font-bold text-[#141008] bg-[#d9b25a] hover:bg-[#e5c270] cursor-pointer whitespace-nowrap"
            >
              対局に戻る
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        {isOnline && (
          <div className="rounded-[4px] bg-[#111933] border border-[#d9b25a]/32 px-3.5 py-2 text-xs text-[#e8e1d1]">
            オンライン対局中はメニューを開いていても対局タイマーが進行します。ルームから退出すると残りの局はCPUが代打ちします。
          </div>
        )}

        {isPracticeMatch && practiceStats && (
          <div className="rounded-[4px] bg-[#111933] border border-[#d9b25a]/32 px-3.5 py-2 text-xs text-[#e8e1d1] tabular-nums">
            <span className="font-bold text-[#e6c26e]">練習対局中</span>
            <span className="mx-2 text-white/25">·</span>
            最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards}
            {practiceStats.totalDiscards > 0 &&
              ` (${Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%)`}
          </div>
        )}

        {!isOnline && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[#cfc8b6] tracking-wider">対局人数（次回から適用）</span>
              <div className={segWrap} role="group" aria-label="対局人数">
                <button
                  type="button"
                  aria-pressed={playerCount === 4}
                  onClick={() => onChangePlayerCount(4)}
                  className={segBtn(playerCount === 4)}
                >
                  四人
                </button>
                <button
                  type="button"
                  aria-pressed={playerCount === 3}
                  onClick={() => onChangePlayerCount(3)}
                  className={segBtn(playerCount === 3)}
                >
                  三人
                </button>
              </div>
            </div>

            {playerCount === 4 && onChangeRulePreset && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[#cfc8b6] tracking-wider">ルール（次回から適用）</span>
                <div className={segWrap} role="group" aria-label="4人打ちルール">
                  <button
                    type="button"
                    data-testid="pause-rule-mleague"
                    aria-pressed={rulePreset === 'mleague'}
                    onClick={() => onChangeRulePreset('mleague')}
                    className={segBtn(rulePreset === 'mleague')}
                  >
                    Mリーグ
                  </button>
                  <button
                    type="button"
                    data-testid="pause-rule-dan"
                    aria-pressed={rulePreset === 'standard_dan'}
                    onClick={() => onChangeRulePreset('standard_dan')}
                    className={segBtn(rulePreset === 'standard_dan')}
                  >
                    段位戦
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-[#cfc8b6] tracking-wider">対局形式（次回から適用）</span>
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
              <span className="text-xs text-[#cfc8b6] tracking-wider">CPU 強さ（次回から適用）</span>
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
          </>
        )}

        <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/10">
          <span className="text-xs text-[#cfc8b6] tracking-wider">対局テンポ</span>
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
          <label htmlFor="pause-volume-slider" className="text-xs text-[#cfc8b6] tracking-wider">
            効果音ボリューム
          </label>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleMute}
              className={`px-2 py-1 rounded-[3px] text-[11px] font-medium border cursor-pointer transition-colors ${
                muted
                  ? 'border-rose-400/50 bg-rose-950/40 text-rose-200'
                  : 'border-white/15 bg-[#0d1428] text-[#e5dfd2] hover:border-[#d9b25a]/45'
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
            <span className="w-9 text-right font-score text-xs text-[#e6c26e] tabular-nums">
              {muted ? '0%' : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>

        <div className="pt-3 border-t border-white/10 text-[11px] text-[#a7a194] tracking-wide text-center">
          操作キー: ←→＋Enter 打牌 · N 抜北 · V 視点 · M 消音 · ? 役一覧 · P ポーズ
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
  initialSkipAct2?: boolean;
  act2HoldMsOverride?: number;
  audioCueAlreadyPlayed?: boolean;
  onlineRoundEndSync?: RoundEndSyncState | null;
  onlineReadySent?: boolean;
}

// Deterministic floating particle positions behind the solid lacquer core
const FOIL_FLAKES: ReadonlyArray<{
  left: string;
  top: string;
  size: number;
  diamond: boolean;
  dx: string;
  rot: string;
  dur: string;
  delay: string;
}> = Array.from({ length: 48 }, (_, i) => {
  const leftPct = ((i * 37 + 7) % 94) + 3;
  const topPct = ((i * 29 + 13) % 82) + 10;
  const size = 5.5 + (i % 5) * 2.2;
  const diamond = i % 3 === 0;
  const dx = `${((i % 7) - 3) * 20}px`;
  const rot = `${135 + (i % 6) * 50}deg`;
  const dur = `${2.2 + (i % 6) * 0.42}s`;
  const delay = `${(i % 9) * 0.18}s`;
  return {
    left: `${leftPct}%`,
    top: `${topPct}%`,
    size,
    diamond,
    dx,
    rot,
    dur,
    delay,
  };
});

// Deterministic Act 2 Climax particle layouts (sakura petals / embers / aurora shards)
const ACT2_PARTICLES: ReadonlyArray<{
  left: string;
  top: string;
  size: number;
  sx: string;
  dx: string;
  dx2: string;
  rot: string;
  dur: string;
  delay: string;
}> = Array.from({ length: 32 }, (_, i) => ({
  left: `${((i * 31 + 5) % 92) + 4}%`,
  top: `${((i * 23 + 9) % 78) + 8}%`,
  size: 14 + (i % 5) * 4,
  sx: `${-36 - (i % 4) * 20}px`,
  dx: `${100 + (i % 6) * 34}px`,
  dx2: `${((i % 5) - 2) * 36}px`,
  rot: `${160 + (i % 7) * 42}deg`,
  dur: `${1.35 + (i % 5) * 0.24}s`,
  delay: `${-0.12 - (i % 10) * 0.14}s`,
}));

interface RankClimaxConfig {
  bgClass: string;
  bandBgClass: string;
  bandBorderClass: string;
  stampTextClass: string;
  stampShadow: string;
  subtitleClass: string;
  sealChar: string;
  sealBgClass: string;
  ringColor: string;
  secondaryRingColor: string;
  shake: boolean;
  soundIntensity: 1 | 2 | 3;
}

function getRankClimaxConfig(motif: RankMotif): RankClimaxConfig {
  switch (motif) {
    case 'sakura':
      return {
        bgClass:
          'bg-[radial-gradient(ellipse_at_50%_48%,rgba(116,32,64,0.88)_0%,rgba(28,10,20,0.94)_54%,rgba(6,4,8,0.97)_100%)]',
        bandBgClass: 'from-transparent via-[#2b0e1c]/95 to-transparent',
        bandBorderClass: 'via-[#f8a5c2]',
        stampTextClass: 'text-[#fff1f6]',
        stampShadow:
          '0 0 38px rgba(248,165,194,0.92), 0 0 74px rgba(245,207,110,0.58), 0 8px 24px rgba(0,0,0,0.92)',
        subtitleClass: 'text-[#ffd8e7]',
        sealChar: '桜',
        sealBgClass: 'bg-[#be2d58] border-[#ffd8e7]/80 text-[#fff6f9]',
        ringColor: 'border-[#f8a5c2]/85',
        secondaryRingColor: 'border-[#f5cf6e]/75',
        shake: false,
        soundIntensity: 1,
      };
    case 'lightning':
      return {
        bgClass:
          'bg-[radial-gradient(ellipse_at_50%_48%,rgba(26,54,116,0.9)_0%,rgba(10,16,38,0.95)_54%,rgba(4,6,14,0.98)_100%)]',
        bandBgClass: 'from-transparent via-[#0b1838]/95 to-transparent',
        bandBorderClass: 'via-[#7de8ff]',
        stampTextClass: 'text-[#eefcff]',
        stampShadow:
          '0 0 42px rgba(125,232,255,0.96), 0 0 84px rgba(167,139,250,0.72), 0 8px 26px rgba(0,0,0,0.94)',
        subtitleClass: 'text-[#b7f3ff]',
        sealChar: '雷',
        sealBgClass: 'bg-[#3b2f8f] border-[#7de8ff]/85 text-[#eefcff]',
        ringColor: 'border-[#7de8ff]/90',
        secondaryRingColor: 'border-[#a78bfa]/80',
        shake: true,
        soundIntensity: 2,
      };
    case 'inferno':
      return {
        bgClass:
          'bg-[radial-gradient(ellipse_at_50%_48%,rgba(136,30,14,0.9)_0%,rgba(34,8,6,0.95)_54%,rgba(8,3,3,0.98)_100%)]',
        bandBgClass: 'from-transparent via-[#2c0905]/95 to-transparent',
        bandBorderClass: 'via-[#ff7846]',
        stampTextClass: 'text-[#fff4d4]',
        stampShadow:
          '0 0 44px rgba(255,90,54,0.96), 0 0 88px rgba(255,209,102,0.74), 0 8px 26px rgba(0,0,0,0.94)',
        subtitleClass: 'text-[#ffd894]',
        sealChar: '炎',
        sealBgClass: 'bg-[#b92414] border-[#ffd166]/85 text-[#fff6dc]',
        ringColor: 'border-[#ff6b42]/90',
        secondaryRingColor: 'border-[#ffd166]/85',
        shake: true,
        soundIntensity: 2,
      };
    case 'twin_dragon':
      return {
        bgClass:
          'bg-[radial-gradient(ellipse_at_50%_48%,rgba(14,76,84,0.9)_0%,rgba(6,24,30,0.95)_54%,rgba(3,9,12,0.98)_100%)]',
        bandBgClass: 'from-transparent via-[#07242b]/95 to-transparent',
        bandBorderClass: 'via-[#5ce1e6]',
        stampTextClass: 'text-[#f2ffff]',
        stampShadow:
          '0 0 46px rgba(92,225,230,0.96), 0 0 92px rgba(255,223,115,0.76), 0 8px 26px rgba(0,0,0,0.94)',
        subtitleClass: 'text-[#ffeb9e]',
        sealChar: '龍',
        sealBgClass: 'bg-[#0f6b72] border-[#ffdf73]/90 text-[#fff8dc]',
        ringColor: 'border-[#5ce1e6]/90',
        secondaryRingColor: 'border-[#ffdf73]/85',
        shake: true,
        soundIntensity: 3,
      };
    case 'golden_dragon':
    default:
      return {
        bgClass:
          'bg-[radial-gradient(ellipse_at_50%_48%,rgba(114,76,12,0.92)_0%,rgba(22,16,32,0.96)_54%,rgba(5,5,10,0.98)_100%)]',
        bandBgClass: 'from-transparent via-[#1c1306]/95 to-transparent',
        bandBorderClass: 'via-[#ffea8a]',
        stampTextClass: 'text-[#fff7cf]',
        stampShadow:
          '0 0 54px rgba(255,224,102,1), 0 0 110px rgba(239,68,68,0.72), 0 10px 30px rgba(0,0,0,0.96)',
        subtitleClass: 'text-[#ffea9a]',
        sealChar: '極',
        sealBgClass: 'bg-[#b91c1c] border-[#ffea8a]/95 text-[#fff7cf]',
        ringColor: 'border-[#ffea8a]/95',
        secondaryRingColor: 'border-[#ef5a48]/85',
        shake: true,
        soundIntensity: 3,
      };
  }
}

/**
 * Act 2: Full-Screen Mahjong Soul-Inspired Rank Climax Splash
 * Dedicated procedural artwork per tier: Sakura (満貫), Lightning (跳満),
 * Inferno Phoenix (倍満), Twin Dragons (三倍満), Imperial Golden Dragon (役満).
 */
const RankClimaxSplash: React.FC<{
  motif: RankMotif;
  tierLabel: string;
  tierSubtitle: string;
  winnerName: string;
  hanText: string;
  durationMs: number;
  onSkip: () => void;
}> = ({ motif, tierLabel, tierSubtitle, winnerName, hanText, durationMs, onSkip }) => {
  const cfg = getRankClimaxConfig(motif);

  return (
    <div
      data-testid="rank-climax-splash"
      data-win-stage="rank_splash"
      data-win-motif={motif}
      onClick={onSkip}
      style={{ '--climax-dur': `${durationMs}ms` } as React.CSSProperties}
      className={`animate-rank-backdrop fixed inset-0 z-50 flex items-center justify-center overflow-hidden cursor-pointer select-none ${cfg.bgClass}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${tierLabel} 演出`}
    >
      {/* Initial Full-Screen Flash Pulse */}
      <div
        aria-hidden="true"
        className="animate-cutin-flash pointer-events-none fixed inset-0"
        style={{
          background:
            motif === 'lightning'
              ? 'radial-gradient(circle, rgba(210,248,255,0.68) 0%, rgba(125,232,255,0.22) 48%, transparent 78%)'
              : motif === 'inferno'
                ? 'radial-gradient(circle, rgba(255,214,132,0.65) 0%, rgba(255,90,54,0.28) 48%, transparent 78%)'
                : motif === 'sakura'
                  ? 'radial-gradient(circle, rgba(255,224,236,0.58) 0%, rgba(248,165,194,0.22) 48%, transparent 78%)'
                  : motif === 'twin_dragon'
                    ? 'radial-gradient(circle, rgba(224,255,255,0.62) 0%, rgba(92,225,230,0.25) 48%, transparent 78%)'
                    : 'radial-gradient(circle, rgba(255,246,196,0.78) 0%, rgba(255,204,76,0.32) 48%, transparent 78%)',
        }}
      />

      {/* Soft Radial-Faded Radiant Sunburst behind all high-tier crests */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -ml-[720px] -mt-[720px] w-[1440px] h-[1440px] opacity-45"
      >
        <svg viewBox="0 0 600 600" className="w-full h-full animate-sunburst">
          <defs>
            <radialGradient id={`act2RayPrimary-${motif}`} cx="50%" cy="50%" r="50%" gradientUnits="userSpaceOnUse">
              <stop
                offset="0%"
                stopColor={
                  motif === 'sakura'
                    ? '#f8a5c2'
                    : motif === 'lightning'
                      ? '#7de8ff'
                      : motif === 'inferno'
                        ? '#ff6b42'
                        : motif === 'twin_dragon'
                          ? '#5ce1e6'
                          : '#ffea8a'
                }
                stopOpacity="0.65"
              />
              <stop
                offset="58%"
                stopColor={
                  motif === 'sakura'
                    ? '#f8a5c2'
                    : motif === 'lightning'
                      ? '#7de8ff'
                      : motif === 'inferno'
                        ? '#ff6b42'
                        : motif === 'twin_dragon'
                          ? '#5ce1e6'
                          : '#ffcf54'
                }
                stopOpacity="0.32"
              />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={`act2RaySecondary-${motif}`} cx="50%" cy="50%" r="50%" gradientUnits="userSpaceOnUse">
              <stop
                offset="0%"
                stopColor={
                  motif === 'sakura'
                    ? '#f5cf6e'
                    : motif === 'lightning'
                      ? '#a78bfa'
                      : motif === 'inferno'
                        ? '#ffd166'
                        : motif === 'twin_dragon'
                          ? '#ffdf73'
                          : '#ef5a48'
                }
                stopOpacity="0.45"
              />
              <stop offset="65%" stopColor="#ffd166" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
          </defs>
          <g transform="translate(300 300)">
            {Array.from({ length: 24 }, (_, idx) => (
              <polygon
                key={idx}
                points="0,0 -15,-298 15,-298"
                fill={idx % 2 === 0 ? `url(#act2RayPrimary-${motif})` : `url(#act2RaySecondary-${motif})`}
                transform={`rotate(${idx * 15})`}
              />
            ))}
          </g>
        </svg>
      </div>

      {/* Motif-Specific Hero Procedural Artwork Layer */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 overflow-hidden ${cfg.shake ? 'animate-climax-shake' : ''}`}
      >
        {/* 1) MANGAN: Sakura Blizzard, 5-Petal Cherry Blossoms & Golden Wave Brushstroke */}
        {motif === 'sakura' && (
          <>
            <svg viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 w-full h-full opacity-85">
              <defs>
                <linearGradient id="sakuraWaveGold" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#f5cf6e" stopOpacity="0.05" />
                  <stop offset="35%" stopColor="#ffe18c" stopOpacity="0.72" />
                  <stop offset="70%" stopColor="#f8a5c2" stopOpacity="0.68" />
                  <stop offset="100%" stopColor="#f5cf6e" stopOpacity="0.08" />
                </linearGradient>
              </defs>
              <path
                d="M-60,480 C240,340 440,570 760,330 C960,190 1120,255 1260,165"
                fill="none"
                stroke="url(#sakuraWaveGold)"
                strokeWidth="16"
                strokeLinecap="round"
              />
              <path
                d="M-40,530 C280,410 510,600 830,380 C1020,250 1140,315 1280,220"
                fill="none"
                stroke="#f8a5c2"
                strokeWidth="26"
                strokeOpacity="0.34"
                strokeLinecap="round"
              />
              <circle cx="600" cy="350" r="228" fill="none" stroke="#f8a5c2" strokeWidth="2.5" strokeOpacity="0.55" strokeDasharray="16 10" />
              <circle cx="600" cy="350" r="192" fill="none" stroke="#f5cf6e" strokeWidth="1.8" strokeOpacity="0.6" />
              {/* Framed 5-Petal Cherry Blossom Clusters */}
              {[
                { x: 175, y: 155, s: 1.45, r: -14 },
                { x: 255, y: 225, s: 0.92, r: 22 },
                { x: 1025, y: 150, s: 1.5, r: 18 },
                { x: 950, y: 230, s: 0.88, r: -26 },
                { x: 165, y: 540, s: 1.25, r: 28 },
                { x: 1035, y: 535, s: 1.32, r: -18 },
              ].map((b, bi) => (
                <g key={bi} transform={`translate(${b.x} ${b.y}) rotate(${b.r}) scale(${b.s})`} opacity="0.88">
                  {[0, 72, 144, 216, 288].map((deg) => (
                    <path
                      key={deg}
                      d="M0,-4 C12,-14 14,-34 4,-40 L0,-34 L-4,-40 C-14,-34 -12,-14 0,-4 Z"
                      fill={bi % 2 === 0 ? '#ffc4dc' : '#f8a5c2'}
                      stroke="#fff4f9"
                      strokeWidth="1"
                      strokeOpacity="0.6"
                      transform={`rotate(${deg})`}
                    />
                  ))}
                  <circle cx="0" cy="0" r="6" fill="#ffe18c" />
                </g>
              ))}
            </svg>
            {ACT2_PARTICLES.slice(0, 28).map((p, i) => (
              <svg
                key={i}
                viewBox="0 0 32 32"
                className="animate-sakura-drift absolute"
                style={
                  {
                    left: p.left,
                    top: p.top,
                    width: `${p.size + 10}px`,
                    height: `${p.size + 10}px`,
                    '--sakura-sx': p.sx,
                    '--sakura-dx': p.dx,
                    '--sakura-rot': p.rot,
                    '--sakura-dur': p.dur,
                    '--sakura-delay': p.delay,
                  } as React.CSSProperties
                }
              >
                <path
                  d="M16 3 C23 8 26 17 16 29 C6 17 9 8 16 3 Z"
                  fill={i % 3 === 0 ? '#ffd8e8' : i % 3 === 1 ? '#f8a5c2' : '#f7d77e'}
                  opacity="0.95"
                />
                <path d="M16 3 L13.5 9 L16 7.5 L18.5 9 Z" fill="#fff6fa" opacity="0.9" />
              </svg>
            ))}
          </>
        )}

        {/* 2) HANEMAN: Forked Azure-Violet Lightning Storm */}
        {motif === 'lightning' && (
          <>
            <svg viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 w-full h-full">
              {[
                {
                  d: 'M155,-20 L245,145 L195,165 L325,355 L265,375 L435,680',
                  sub: 'M245,145 L380,245 M325,355 L190,480 M195,165 L95,250',
                  delay: '-0.12s',
                  dur: '920ms',
                },
                {
                  d: 'M1045,-20 L940,155 L995,178 L845,372 L905,395 L740,695',
                  sub: 'M940,155 L805,250 M845,372 L990,505 M995,178 L1115,270',
                  delay: '-0.48s',
                  dur: '860ms',
                },
                {
                  d: 'M535,-20 L585,135 L535,160 L635,330 L585,358 L675,715',
                  sub: 'M585,135 L455,225 M635,330 L765,425',
                  delay: '-0.28s',
                  dur: '980ms',
                },
                {
                  d: 'M-20,255 L255,295 L290,242 L535,328 L575,278 L905,342 L945,292 L1220,365',
                  sub: 'M290,242 L415,155 M575,278 L715,185 M905,342 L785,465',
                  delay: '-0.66s',
                  dur: '840ms',
                },
              ].map((bolt, idx) => (
                <g
                  key={idx}
                  className="animate-lightning-flash"
                  style={{ '--bolt-delay': bolt.delay, '--bolt-dur': bolt.dur } as React.CSSProperties}
                >
                  <path d={bolt.d} fill="none" stroke="#a78bfa" strokeWidth="18" strokeOpacity="0.48" strokeLinejoin="miter" />
                  <path d={bolt.d} fill="none" stroke="#7de8ff" strokeWidth="7.5" strokeOpacity="0.96" strokeLinejoin="miter" />
                  <path d={bolt.d} fill="none" stroke="#ffffff" strokeWidth="2.8" strokeLinejoin="miter" />
                  <path d={bolt.sub} fill="none" stroke="#7de8ff" strokeWidth="4.2" strokeOpacity="0.9" />
                  <path d={bolt.sub} fill="none" stroke="#ffffff" strokeWidth="1.5" strokeOpacity="0.88" />
                </g>
              ))}
            </svg>
            {ACT2_PARTICLES.slice(0, 24).map((p, i) => (
              <span
                key={i}
                className="animate-flame-rise absolute block"
                style={
                  {
                    left: p.left,
                    top: p.top,
                    width: '5px',
                    height: `${p.size + 18}px`,
                    backgroundColor: i % 2 === 0 ? '#7de8ff' : '#c4b5fd',
                    clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)',
                    '--flame-dx': p.dx2,
                    '--flame-dx2': p.dx,
                    '--flame-dur': '1.05s',
                    '--flame-delay': p.delay,
                  } as React.CSSProperties
                }
              />
            ))}
          </>
        )}

        {/* 3) BAIMAN: Crimson Maki-e Phoenix Plumes & Sweeping Flame Brushwork */}
        {motif === 'inferno' && (
          <>
            <svg
              viewBox="0 0 1200 700"
              preserveAspectRatio="xMidYMid slice"
              className="animate-dragon-sweep absolute inset-0 w-full h-full"
            >
              <defs>
                <linearGradient id="phoenixGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fff4c4" stopOpacity="0.96" />
                  <stop offset="40%" stopColor="#ff8a42" stopOpacity="0.88" />
                  <stop offset="100%" stopColor="#991b1b" stopOpacity="0.28" />
                </linearGradient>
                <linearGradient id="phoenixGoldEdge" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#ff5a36" stopOpacity="0.4" />
                  <stop offset="50%" stopColor="#ffe89c" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#ff5a36" stopOpacity="0.4" />
                </linearGradient>
              </defs>
              {/* Sweeping Sumi-e / Maki-e Phoenix Wing Feathers */}
              <g opacity="0.88">
                <path
                  d="M600,350 C470,310 315,180 70,90 C195,215 315,285 450,322 C280,312 165,255 30,200 C170,320 315,375 475,382 C330,405 220,402 105,375 C255,468 425,478 585,402 Z"
                  fill="url(#phoenixGrad)"
                />
                <path
                  d="M600,350 C730,310 885,180 1130,90 C1005,215 885,285 750,322 C920,312 1035,255 1170,200 C1030,320 885,375 725,382 C870,405 980,402 1095,375 C945,468 775,478 615,402 Z"
                  fill="url(#phoenixGrad)"
                />
                {/* Delicate Gold-Leaf Feather Veins */}
                <path
                  d="M120,128 C280,218 420,295 575,342 M95,230 C260,305 405,345 568,364 M1080,128 C920,218 780,295 625,342 M1105,230 C940,305 795,345 632,364"
                  fill="none"
                  stroke="url(#phoenixGoldEdge)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  opacity="0.78"
                />
                {/* Radiant Crest Ring */}
                <circle cx="600" cy="350" r="196" fill="none" stroke="#ffd27a" strokeWidth="1.6" strokeOpacity="0.45" strokeDasharray="10 12" />
                <circle cx="600" cy="350" r="244" fill="none" stroke="#ff7c4c" strokeWidth="1.2" strokeOpacity="0.34" />
              </g>
            </svg>
            {ACT2_PARTICLES.slice(0, 30).map((p, i) => (
              <svg
                key={i}
                viewBox="0 0 24 36"
                className="animate-flame-rise absolute"
                style={
                  {
                    left: p.left,
                    top: `${54 + (i % 5) * 10}%`,
                    width: `${p.size + 10}px`,
                    height: `${Math.round((p.size + 10) * 1.45)}px`,
                    '--flame-dx': p.dx2,
                    '--flame-dx2': `${((i % 7) - 3) * 26}px`,
                    '--flame-dur': p.dur,
                    '--flame-delay': p.delay,
                  } as React.CSSProperties
                }
              >
                <path
                  d="M12 2 C20 12 22 23 12 34 C2 23 4 12 12 2 Z"
                  fill={i % 3 === 0 ? '#ffd166' : i % 3 === 1 ? '#ff6b35' : '#ff3d24'}
                  opacity="0.9"
                />
                <path d="M12 12 C16 18 16 25 12 31 C8 25 8 18 12 12 Z" fill="#fff3c4" opacity="0.78" />
              </svg>
            ))}
          </>
        )}

        {/* 4) SANBAIMAN: Twin Maki-e Brushwork Dragon Currents (Azure & Imperial Gold) + Zuiun Clouds */}
        {motif === 'twin_dragon' && (
          <>
            <svg
              viewBox="0 0 1200 700"
              preserveAspectRatio="xMidYMid slice"
              className="animate-dragon-sweep absolute inset-0 w-full h-full"
            >
              <defs>
                <linearGradient id="cyanCurrentGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#0891b2" stopOpacity="0.08" />
                  <stop offset="35%" stopColor="#22d3ee" stopOpacity="0.65" />
                  <stop offset="72%" stopColor="#a5f3fc" stopOpacity="0.92" />
                  <stop offset="100%" stopColor="#ecfeff" stopOpacity="0.15" />
                </linearGradient>
                <linearGradient id="goldCurrentGrad" x1="100%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#b45309" stopOpacity="0.08" />
                  <stop offset="35%" stopColor="#f59e0b" stopOpacity="0.68" />
                  <stop offset="72%" stopColor="#fde68a" stopOpacity="0.94" />
                  <stop offset="100%" stopColor="#fffbeb" stopOpacity="0.15" />
                </linearGradient>
                <radialGradient id="sanbaiCrestGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#a5f3fc" stopOpacity="0.28" />
                  <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.12" />
                  <stop offset="100%" stopColor="#050814" stopOpacity="0" />
                </radialGradient>
              </defs>

              <circle cx="600" cy="350" r="320" fill="url(#sanbaiCrestGlow)" />

              {/* Twin Intertwining Calligraphic Brush Currents (陰陽双龍の筆致) */}
              <path
                d="M-60,640 C130,520 190,260 390,155 C555,68 745,105 935,195 C1065,256 1150,210 1260,120 C1155,260 1035,315 895,245 C725,160 555,142 425,212 C255,302 215,545 15,690 Z"
                fill="url(#cyanCurrentGrad)"
              />
              <path
                d="M1260,60 C1070,180 1010,440 810,545 C645,632 455,595 265,505 C135,444 50,490 -60,580 C45,440 165,385 305,455 C475,540 645,558 775,488 C945,398 985,155 1185,10 Z"
                fill="url(#goldCurrentGrad)"
              />

              {/* Fine Gold & Cyan Ink-Wash Filaments */}
              <path
                d="M-30,610 C175,485 235,235 430,138 C600,52 795,108 1190,165"
                fill="none"
                stroke="#cffafe"
                strokeWidth="2.5"
                strokeOpacity="0.72"
                strokeLinecap="round"
              />
              <path
                d="M1230,90 C1025,215 965,465 770,562 C600,648 405,592 10,535"
                fill="none"
                stroke="#fef08a"
                strokeWidth="2.5"
                strokeOpacity="0.72"
                strokeLinecap="round"
              />

              {/* Traditional Auspicious Clouds (瑞雲) framing corners */}
              <g fill="none" strokeWidth="2.2" strokeLinecap="round" opacity="0.58">
                <path d="M55,155 C95,120 165,122 195,152 C228,128 288,136 310,168 L365,168" stroke="#67e8f9" />
                <path d="M84,186 C135,164 202,168 242,192 L322,192" stroke="#a5f3fc" />
                <path d="M1145,545 C1105,580 1035,578 1005,548 C972,572 912,564 890,532 L835,532" stroke="#fcd34d" />
                <path d="M1116,514 C1065,536 998,532 958,508 L878,508" stroke="#fef08a" />
              </g>
            </svg>
            {/* Refined Hexagonal Geometric Crest Rings */}
            <svg
              viewBox="0 0 600 600"
              className="animate-prism-burst pointer-events-none absolute left-1/2 top-1/2 -ml-[280px] -mt-[280px] w-[560px] h-[560px] opacity-75"
              style={{ '--prism-delay': '-0.35s' } as React.CSSProperties}
            >
              <polygon points="300,34 530,167 530,433 300,566 70,433 70,167" fill="none" stroke="#67e8f9" strokeWidth="2.5" strokeOpacity="0.82" />
              <polygon points="300,72 498,186 498,414 300,528 102,414 102,186" fill="none" stroke="#fde047" strokeWidth="1.8" strokeOpacity="0.8" />
            </svg>
            {ACT2_PARTICLES.map((p, i) => (
              <span
                key={i}
                className="animate-flame-rise absolute block"
                style={
                  {
                    left: p.left,
                    top: p.top,
                    width: `${p.size}px`,
                    height: `${p.size}px`,
                    backgroundColor: i % 2 === 0 ? '#67e8f9' : '#fde047',
                    clipPath: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)',
                    '--flame-dx': p.dx2,
                    '--flame-dx2': p.dx,
                    '--flame-dur': p.dur,
                    '--flame-delay': p.delay,
                  } as React.CSSProperties
                }
              />
            ))}
          </>
        )}

        {/* 5) YAKUMAN: Imperial Maki-e Gold-Leaf Brushwork, Sacred Sunburst, Zuiun Clouds & Golden Lightning */}
        {motif === 'golden_dragon' && (
          <>
            <svg
              viewBox="0 0 1200 700"
              preserveAspectRatio="xMidYMid slice"
              className="animate-dragon-sweep absolute inset-0 w-full h-full"
            >
              <defs>
                <linearGradient id="imperialMakiGold" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#7c1d13" stopOpacity="0.18" />
                  <stop offset="28%" stopColor="#d97706" stopOpacity="0.72" />
                  <stop offset="62%" stopColor="#f7d560" stopOpacity="0.96" />
                  <stop offset="86%" stopColor="#fff8d6" stopOpacity="0.92" />
                  <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.12" />
                </linearGradient>
                <linearGradient id="imperialCrimsonGold" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#991b1b" stopOpacity="0.12" />
                  <stop offset="45%" stopColor="#dc2626" stopOpacity="0.58" />
                  <stop offset="82%" stopColor="#f59e0b" stopOpacity="0.78" />
                  <stop offset="100%" stopColor="#fef3c7" stopOpacity="0.1" />
                </linearGradient>
                <radialGradient id="imperialCrestHalo" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#fff4bf" stopOpacity="0.34" />
                  <stop offset="48%" stopColor="#e5a934" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#090608" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Soft Imperial Aureole behind Centerpiece */}
              <circle cx="600" cy="350" r="350" fill="url(#imperialCrestHalo)" />

              {/* Concentric Japanese Gold-Leaf Enso & Geometric Rim (金箔円相) */}
              <g transform="translate(600 350)" opacity="0.72">
                <circle cx="0" cy="0" r="248" fill="none" stroke="#f7d560" strokeWidth="2.2" strokeOpacity="0.52" />
                <circle cx="0" cy="0" r="264" fill="none" stroke="#f59e0b" strokeWidth="1.2" strokeOpacity="0.38" strokeDasharray="12 10" />
                <circle cx="0" cy="0" r="198" fill="none" stroke="#fff3c4" strokeWidth="1.5" strokeOpacity="0.36" strokeDasharray="4 8" />
              </g>

              {/* Sweeping Sumi-e / Maki-e Ascendant Gold Brush Ribbon (昇龍の筆勢) */}
              <path
                d="M-80,685 C105,600 175,380 325,220 C465,70 660,55 865,135 C995,186 1110,160 1265,65 C1155,215 1015,265 845,205 C655,138 495,168 380,295 C255,432 200,618 20,720 Z"
                fill="url(#imperialMakiGold)"
              />
              {/* Secondary Counter-Sweep Crimson-Gold Ribbon */}
              <path
                d="M-60,490 C135,440 275,525 465,575 C675,630 895,605 1245,455 C1085,605 845,675 565,632 C345,598 165,515 -40,565 Z"
                fill="url(#imperialCrimsonGold)"
              />

              {/* Crisp Maki-e Gold Hairline Accents & Dry-Brush Splatter Trails */}
              <path
                d="M-20,655 C155,548 220,340 365,200 C505,65 715,82 1195,112"
                fill="none"
                stroke="#fff7cf"
                strokeWidth="3.2"
                strokeOpacity="0.82"
                strokeLinecap="round"
              />
              <path
                d="M95,670 C245,575 310,372 448,242 C578,120 770,140 1165,172"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="1.8"
                strokeOpacity="0.62"
                strokeLinecap="round"
              />

              {/* Traditional Layered Auspicious Clouds (金箔瑞雲) in Upper-Left & Lower-Right */}
              <g fill="none" strokeLinecap="round" opacity="0.68">
                <path d="M38,142 C85,102 162,106 198,142 C238,112 312,122 338,158 L412,158" stroke="#fde68a" strokeWidth="2.6" />
                <path d="M68,176 C125,150 205,154 252,182 L352,182" stroke="#f59e0b" strokeWidth="1.8" />
                <path d="M1162,556 C1115,596 1038,592 1002,556 C962,586 888,576 862,540 L788,540" stroke="#fde68a" strokeWidth="2.6" />
                <path d="M1132,522 C1075,548 995,544 948,516 L848,516" stroke="#f59e0b" strokeWidth="1.8" />
              </g>

              {/* Corner Japanese Gold-Leaf Sparkle Stars */}
              <g fill="#fff8d6" opacity="0.85">
                <polygon points="1030,130 1035,146 1051,151 1035,156 1030,172 1025,156 1009,151 1025,146" />
                <polygon points="182,535 186,548 199,552 186,556 182,569 178,556 165,552 178,548" />
                <polygon points="945,212 948,221 957,224 948,227 945,236 942,227 933,224 942,221" />
              </g>
            </svg>

            {/* Twin Refined Imperial Gold-White Lightning Slash Accents */}
            <svg viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 w-full h-full opacity-82">
              <g className="animate-lightning-flash" style={{ '--bolt-delay': '-0.18s', '--bolt-dur': '1100ms' } as React.CSSProperties}>
                <path d="M145,-20 L235,185 L192,206 L338,435 L298,458 L455,715" fill="none" stroke="#f59e0b" strokeWidth="10" strokeOpacity="0.42" />
                <path d="M145,-20 L235,185 L192,206 L338,435 L298,458 L455,715" fill="none" stroke="#ffea8a" strokeWidth="3.5" strokeOpacity="0.92" />
                <path d="M145,-20 L235,185 L192,206 L338,435 L298,458 L455,715" fill="none" stroke="#ffffff" strokeWidth="1.6" />
              </g>
              <g className="animate-lightning-flash" style={{ '--bolt-delay': '-0.58s', '--bolt-dur': '1040ms' } as React.CSSProperties}>
                <path d="M1055,-20 L965,185 L1008,206 L862,435 L902,458 L745,715" fill="none" stroke="#dc2626" strokeWidth="10" strokeOpacity="0.38" />
                <path d="M1055,-20 L965,185 L1008,206 L862,435 L902,458 L745,715" fill="none" stroke="#ffea8a" strokeWidth="3.5" strokeOpacity="0.92" />
                <path d="M1055,-20 L965,185 L1008,206 L862,435 L902,458 L745,715" fill="none" stroke="#ffffff" strokeWidth="1.6" />
              </g>
            </svg>
            {ACT2_PARTICLES.map((p, i) => (
              <span
                key={i}
                className="animate-sakura-drift absolute block"
                style={
                  {
                    left: p.left,
                    top: p.top,
                    width: `${p.size}px`,
                    height: `${Math.round(p.size * 1.25)}px`,
                    backgroundColor: i % 4 === 0 ? '#fff7cf' : i % 4 === 1 ? '#ffdf6e' : i % 4 === 2 ? '#ef5a48' : '#ffd0e0',
                    clipPath: i % 2 === 0 ? 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)' : undefined,
                    borderRadius: i % 2 === 1 ? '60% 0 60% 0' : undefined,
                    '--sakura-sx': p.sx,
                    '--sakura-dx': p.dx,
                    '--sakura-rot': p.rot,
                    '--sakura-dur': p.dur,
                    '--sakura-delay': p.delay,
                  } as React.CSSProperties
                }
              />
            ))}
          </>
        )}
      </div>

      {/* Expanding Double Shockwave Rings behind Giant Brush Stamp */}
      <div
        aria-hidden="true"
        className={`animate-tsumo-ring pointer-events-none absolute left-1/2 top-1/2 -ml-44 -mt-44 w-88 h-88 rounded-full border-[3px] ${cfg.ringColor}`}
      />
      <div
        aria-hidden="true"
        className={`animate-tsumo-ring-delayed pointer-events-none absolute left-1/2 top-1/2 -ml-44 -mt-44 w-88 h-88 rounded-full border-2 ${cfg.secondaryRingColor}`}
      />

      {/* Horizontal Theatrical Brush-Ink Ribbon Band + Monumental Calligraphy Stamp */}
      <div className="relative z-10 w-full flex flex-col items-center justify-center">
        <div
          className={`relative w-full py-10 sm:py-14 bg-gradient-to-r ${cfg.bandBgClass} flex flex-col items-center justify-center`}
        >
          <div className={`absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent ${cfg.bandBorderClass} to-transparent`} />
          <div className={`absolute bottom-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent ${cfg.bandBorderClass} to-transparent`} />

          {/* Sumi-e Calligraphy Ink-Splash Accent Behind Center Rank Kanji */}
          <svg
            aria-hidden="true"
            viewBox="0 0 760 220"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[560px] sm:w-[760px] h-[180px] sm:h-[220px] opacity-75"
          >
            <path
              d="M42,126 C115,58 245,38 380,46 C515,54 640,34 722,102 C670,164 535,188 382,178 C228,168 112,186 42,126 Z"
              fill="#05060a"
              opacity="0.78"
            />
            <circle cx="96" cy="64" r="7" fill="#05060a" opacity="0.62" />
            <circle cx="678" cy="158" r="9" fill="#05060a" opacity="0.62" />
            <circle cx="652" cy="52" r="5" fill="#05060a" opacity="0.58" />
          </svg>

          {/* Sweeping Diagonal Specular Glare */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="animate-slash-sweep absolute inset-y-0 left-0 w-72 bg-gradient-to-r from-transparent via-white/35 to-transparent" />
          </div>

          {/* Poetic Subtitle Kicker */}
          <div className="mb-3 flex items-center gap-3.5">
            <span className={`h-[1.5px] w-12 sm:w-20 bg-gradient-to-r from-transparent ${cfg.bandBorderClass} to-transparent`} />
            <span className={`font-wa-title text-xs sm:text-base font-bold tracking-[0.38em] pl-[0.38em] ${cfg.subtitleClass}`}>
              {tierSubtitle}
            </span>
            <span className={`h-[1.5px] w-12 sm:w-20 bg-gradient-to-r from-transparent ${cfg.bandBorderClass} to-transparent`} />
          </div>

          {/* Giant Japanese Brush-Calligraphy Rank Stamp + Echo + Hanko Seal */}
          <div className="relative inline-flex items-center justify-center">
            {/* Ghost Echo Expansion */}
            <span
              aria-hidden="true"
              className={`animate-rank-echo pointer-events-none absolute inset-0 flex items-center justify-center font-brush whitespace-nowrap ${
                tierLabel.length >= 4
                  ? 'text-[4.8rem] sm:text-[7.5rem]'
                  : tierLabel.length === 3
                    ? 'text-[5.4rem] sm:text-[8.6rem]'
                    : 'text-[6.2rem] sm:text-[10rem]'
              } tracking-[0.16em] pl-[0.16em] ${cfg.stampTextClass} opacity-65`}
            >
              {tierLabel}
            </span>

            {/* Main Slamming Kanji */}
            <div
              className={`animate-rank-stamp relative font-brush leading-none whitespace-nowrap ${
                tierLabel.length >= 4
                  ? 'text-[4.8rem] sm:text-[7.5rem]'
                  : tierLabel.length === 3
                    ? 'text-[5.4rem] sm:text-[8.6rem]'
                    : 'text-[6.2rem] sm:text-[10rem]'
              } tracking-[0.16em] pl-[0.16em] ${cfg.stampTextClass}`}
              style={{
                textShadow: `0 3px 0 rgba(8,6,10,0.94), 0 -2px 0 rgba(8,6,10,0.84), 2px 0 0 rgba(8,6,10,0.88), -2px 0 0 rgba(8,6,10,0.88), ${cfg.stampShadow}`,
              }}
            >
              {tierLabel}
            </div>

            {/* Traditional Japanese Hanko Seal slamming beside the rank */}
            <div
              className={`animate-seal-slam ml-3 sm:ml-5 w-12 h-12 sm:w-16 sm:h-16 rounded-[4px] border-2 flex items-center justify-center font-wa-title font-extrabold text-2xl sm:text-3xl shadow-[0_8px_28px_rgba(0,0,0,0.65)] ${cfg.sealBgClass}`}
            >
              {cfg.sealChar}
            </div>
          </div>

          {/* Winner & Han Meta Line */}
          <div className="mt-4 flex items-center gap-3 text-sm sm:text-base font-semibold tracking-[0.22em] text-[#f5efe0]/92">
            <span>{winnerName}</span>
            {hanText && (
              <>
                <span className="text-[#d9b25a]/65">·</span>
                <span className="font-score tabular-nums text-[#ffe696]">{hanText}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Subtle Skip Prompt at Bottom */}
      <div className="pointer-events-none fixed bottom-6 inset-x-0 text-center text-xs tracking-[0.2em] text-[#ebe3cf]/72">
        クリックまたは Enter で結果へ
      </div>
    </div>
  );
};

// Corner Kazarikanagu (飾り金具) Japanese filigree bracket SVG for luxurious lacquer framing
const CornerFiligree: React.FC<{ color: string }> = ({ color }) => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-[5px]">
    {[
      'top-2 left-2',
      'top-2 right-2 -scale-x-100',
      'bottom-2 left-2 -scale-y-100',
      'bottom-2 right-2 -scale-x-100 -scale-y-100',
    ].map((pos, idx) => (
      <svg
        key={idx}
        viewBox="0 0 36 36"
        className={`absolute ${pos} w-7 h-7 sm:w-8 sm:h-8 opacity-85`}
      >
        <path
          d="M2 24 L2 2 L24 2"
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="square"
        />
        <path
          d="M7 18 L7 7 L18 7"
          fill="none"
          stroke={color}
          strokeOpacity="0.58"
          strokeWidth="1.2"
        />
        <polygon points="7,7 12,9.5 9.5,12" fill={color} opacity="0.85" />
      </svg>
    ))}
  </div>
);

type FoilShape = 'gold' | 'sakura' | 'bolt' | 'ember' | 'prism';

function getTierVisualTheme(tier: WinTier, perspective: WinPerspective) {
  if (perspective === 'deal_in') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(68,12,12,0.9)_0%,rgba(14,4,5,0.96)_60%,rgba(4,2,3,0.98)_100%)]',
      panelBorderClass: 'border-[#d6433b]/75 shadow-[0_0_54px_rgba(148,22,20,0.52),0_28px_90px_rgba(92,12,12,0.58)]',
      accentLineClass: 'via-[#ef5a4e]',
      titleColorClass: 'text-[#ffaca4] drop-shadow-[0_0_22px_rgba(220,52,44,0.68)]',
      subtitleColorClass: 'text-[#e8a39b]/90',
      filigreeColor: '#e0584e',
      stampRingColor: 'border-[#ef5a4e]/80',
      foilColors: ['#d93f36', '#9e201b', '#d99848'],
      foilShape: 'ember' as FoilShape,
      showSunburst: tier === 'baiman' || tier === 'sanbaiman' || tier === 'yakuman',
      showCounterSunburst: tier === 'sanbaiman' || tier === 'yakuman',
      sunburstColor: '#c92e28',
      counterSunburstColor: '#e68c48',
      showSheen: false,
      showCornerFiligree: true,
      showSparkles: false,
      foilCount: tier === 'standard' ? 10 : 18,
    };
  }

  if (perspective === 'other_win') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(16,24,20,0.88)_0%,rgba(5,9,7,0.95)_65%,rgba(3,6,5,0.97)_100%)]',
      panelBorderClass: 'border-[#d9b25a]/45 shadow-[0_24px_75px_rgba(0,0,0,0.82)]',
      accentLineClass: tier === 'yakuman' ? 'via-[#f8da84]' : 'via-[#cca95e]/85',
      titleColorClass: tier === 'yakuman' ? 'text-[#f8da84]' : 'text-[#ece4d3]',
      subtitleColorClass: 'text-[#c9b990]/85',
      filigreeColor: '#d9b25a',
      stampRingColor: 'border-[#e6c26e]/65',
      foilColors: ['#e3be68', '#f5e2ad'],
      foilShape: 'gold' as FoilShape,
      showSunburst: tier === 'yakuman',
      showCounterSunburst: false,
      sunburstColor: '#d9b25a',
      counterSunburstColor: '#f8da84',
      showSheen: tier === 'yakuman',
      showCornerFiligree: tier === 'baiman' || tier === 'sanbaiman' || tier === 'yakuman',
      showSparkles: tier === 'yakuman',
      foilCount: tier === 'yakuman' ? 24 : tier === 'sanbaiman' || tier === 'baiman' ? 12 : 0,
    };
  }

  // self_win — 6 dedicated Mahjong Soul-inspired rank themes behind the razor-sharp opaque #080d0b lacquer panel
  if (tier === 'yakuman') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(104,70,14,0.84)_0%,rgba(16,12,20,0.95)_56%,rgba(4,5,8,0.98)_100%)]',
      panelBorderClass:
        'border-[#ffea8a]/95 shadow-[0_0_96px_rgba(250,206,84,0.48),0_0_32px_rgba(255,236,158,0.3),0_28px_90px_rgba(0,0,0,0.92)]',
      accentLineClass: 'via-[#fff6cc]',
      titleColorClass: 'text-[#ffefae] drop-shadow-[0_0_34px_rgba(255,214,96,0.92)]',
      subtitleColorClass: 'text-[#ffea9a]',
      filigreeColor: '#ffea8a',
      stampRingColor: 'border-[#ffea9e]/92',
      foilColors: ['#ffedaa', '#f5c246', '#fff8dc', '#ef614c'],
      foilShape: 'gold' as FoilShape,
      showSunburst: true,
      showCounterSunburst: true,
      sunburstColor: '#f8d36a',
      counterSunburstColor: '#fff2be',
      showSheen: true,
      showCornerFiligree: true,
      showSparkles: true,
      foilCount: 48,
    };
  }
  if (tier === 'sanbaiman') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(16,74,84,0.84)_0%,rgba(8,18,22,0.95)_58%,rgba(3,7,9,0.98)_100%)]',
      panelBorderClass:
        'border-[#5ce1e6]/88 shadow-[0_0_78px_rgba(92,225,230,0.38),0_0_24px_rgba(255,223,115,0.24),0_28px_86px_rgba(0,0,0,0.9)]',
      accentLineClass: 'via-[#7ef4f8]',
      titleColorClass: 'text-[#d8ffff] drop-shadow-[0_0_28px_rgba(92,225,230,0.84)]',
      subtitleColorClass: 'text-[#ffea9e]',
      filigreeColor: '#66e4e8',
      stampRingColor: 'border-[#5ce1e6]/88',
      foilColors: ['#5ce1e6', '#ffdf73', '#a5f3fc', '#fff7d6'],
      foilShape: 'prism' as FoilShape,
      showSunburst: true,
      showCounterSunburst: true,
      sunburstColor: '#5ce1e6',
      counterSunburstColor: '#ffdf73',
      showSheen: true,
      showCornerFiligree: true,
      showSparkles: true,
      foilCount: 42,
    };
  }
  if (tier === 'baiman') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(104,26,14,0.84)_0%,rgba(18,8,7,0.95)_58%,rgba(5,4,4,0.98)_100%)]',
      panelBorderClass:
        'border-[#ff7c4c]/88 shadow-[0_0_68px_rgba(255,96,52,0.4),0_28px_84px_rgba(0,0,0,0.88)]',
      accentLineClass: 'via-[#ffd166]',
      titleColorClass: 'text-[#ffe094] drop-shadow-[0_0_28px_rgba(255,96,52,0.82)]',
      subtitleColorClass: 'text-[#ffc982]',
      filigreeColor: '#ff8a54',
      stampRingColor: 'border-[#ff7c4c]/88',
      foilColors: ['#ff5a36', '#ff9b3d', '#ffd166', '#fff3c8'],
      foilShape: 'ember' as FoilShape,
      showSunburst: true,
      showCounterSunburst: true,
      sunburstColor: '#ff6438',
      counterSunburstColor: '#ffd166',
      showSheen: true,
      showCornerFiligree: true,
      showSparkles: true,
      foilCount: 36,
    };
  }
  if (tier === 'haneman') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(24,44,98,0.84)_0%,rgba(10,13,26,0.95)_58%,rgba(4,6,12,0.98)_100%)]',
      panelBorderClass:
        'border-[#7de8ff]/82 shadow-[0_0_58px_rgba(125,232,255,0.34),0_26px_82px_rgba(0,0,0,0.88)]',
      accentLineClass: 'via-[#92edff]',
      titleColorClass: 'text-[#dffbff] drop-shadow-[0_0_26px_rgba(125,232,255,0.8)]',
      subtitleColorClass: 'text-[#b7e8ff]',
      filigreeColor: '#7de8ff',
      stampRingColor: 'border-[#7de8ff]/82',
      foilColors: ['#7de8ff', '#a78bfa', '#e8fbff', '#ffe494'],
      foilShape: 'bolt' as FoilShape,
      showSunburst: true,
      showCounterSunburst: false,
      sunburstColor: '#7de8ff',
      counterSunburstColor: '#a78bfa',
      showSheen: true,
      showCornerFiligree: true,
      showSparkles: true,
      foilCount: 30,
    };
  }
  if (tier === 'mangan') {
    return {
      backdropClass:
        'bg-[radial-gradient(ellipse_at_50%_45%,rgba(84,26,52,0.82)_0%,rgba(14,10,14,0.95)_60%,rgba(5,6,7,0.98)_100%)]',
      panelBorderClass:
        'border-[#f8a5c2]/80 shadow-[0_0_50px_rgba(248,165,194,0.32),0_26px_80px_rgba(0,0,0,0.86)]',
      accentLineClass: 'via-[#ffc2d8]',
      titleColorClass: 'text-[#ffe6f0] drop-shadow-[0_0_22px_rgba(248,165,194,0.72)]',
      subtitleColorClass: 'text-[#ffd0e2]',
      filigreeColor: '#f8a5c2',
      stampRingColor: 'border-[#f8a5c2]/80',
      foilColors: ['#f8a5c2', '#ffd6e6', '#f5cf6e', '#fff3c8'],
      foilShape: 'sakura' as FoilShape,
      showSunburst: true,
      showCounterSunburst: false,
      sunburstColor: '#f8a5c2',
      counterSunburstColor: '#f5cf6e',
      showSheen: true,
      showCornerFiligree: true,
      showSparkles: false,
      foilCount: 24,
    };
  }
  return {
    backdropClass:
      'bg-[radial-gradient(ellipse_at_50%_45%,rgba(22,34,26,0.86)_0%,rgba(5,9,7,0.94)_64%,rgba(3,6,5,0.97)_100%)]',
    panelBorderClass: 'border-[#e3be68]/58 shadow-[0_0_28px_rgba(217,178,90,0.16),0_28px_80px_rgba(0,0,0,0.85)]',
    accentLineClass: 'via-[#e8c674]',
    titleColorClass: 'text-[#faf2df] drop-shadow-[0_0_14px_rgba(228,192,106,0.35)]',
    subtitleColorClass: 'text-[#d9c48d]/90',
    filigreeColor: '#d9b25a',
    stampRingColor: 'border-[#d9b25a]/65',
    foilColors: ['#f0cd76', '#fff2c2'],
    foilShape: 'gold' as FoilShape,
    showSunburst: false,
    showCounterSunburst: false,
    sunburstColor: '#d9b25a',
    counterSunburstColor: '#f0cd76',
    showSheen: true,
    showCornerFiligree: false,
    showSparkles: false,
    foilCount: 10,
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
  initialSkipAct2 = false,
  act2HoldMsOverride,
  audioCueAlreadyPlayed = false,
  onlineRoundEndSync = null,
  onlineReadySent = false,
}) => {
  const onlineRemainingSec = useCountdownSec(onlineRoundEndSync);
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

  const effectiveAct2Ms =
    initialSkipAct2 || preset.act2SplashMs <= 0
      ? 0
      : typeof act2HoldMsOverride === 'number' && act2HoldMsOverride > 0
        ? act2HoldMsOverride
        : preset.act2SplashMs;

  const [stage, setStage] = useState<'rank_splash' | 'result'>(() =>
    effectiveAct2Ms > 0 ? 'rank_splash' : 'result',
  );
  const stageRef = useRef<'rank_splash' | 'result'>(stage);
  stageRef.current = stage;

  const openedAtRef = useRef<number>(performance.now());
  const [uraRevealed, setUraRevealed] = useState(
    () => uraList.length === 0 || preset.uraRevealMs === 0,
  );
  const [revealedCount, setRevealedCount] = useState(reducedMotion ? yakuCount : 0);
  const [displayScore, setDisplayScore] = useState(reducedMotion ? targetGain : 0);
  const [stampLocked, setStampLocked] = useState(reducedMotion);

  const revealDone =
    stage === 'result' &&
    uraRevealed &&
    revealedCount >= yakuCount &&
    displayScore >= targetGain;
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

  // Reset stage whenever result changes
  useEffect(() => {
    openedAtRef.current = performance.now();
    const startStage = effectiveAct2Ms > 0 ? 'rank_splash' : 'result';
    setStage(startStage);
    stageRef.current = startStage;
    if (!audioCueAlreadyPlayed) {
      audio.playWinCue(preset.audioCue);
    }
  }, [result, effectiveAct2Ms, preset.audioCue, audioCueAlreadyPlayed]);

  // Act 2 Climax Timer + Rank Stamp Slam Audio
  useEffect(() => {
    if (stage !== 'rank_splash' || effectiveAct2Ms <= 0) return;
    openedAtRef.current = performance.now();
    const cfg = getRankClimaxConfig(preset.motif);
    const impactTimer = window.setTimeout(() => {
      audio.playRankStampImpact(cfg.soundIntensity);
    }, 85);
    const doneTimer = window.setTimeout(() => {
      openedAtRef.current = performance.now();
      setStage('result');
    }, effectiveAct2Ms);
    return () => {
      window.clearTimeout(impactTimer);
      window.clearTimeout(doneTimer);
    };
  }, [stage, effectiveAct2Ms, preset.motif]);

  // 2-stage skip with initial input debounce (Act 2 -> Act 3 -> Fast-forward -> Dismiss)
  const fastForwardOrDismiss = useCallback(() => {
    const elapsed = performance.now() - openedAtRef.current;
    if (elapsed < preset.skipGuardMs) return;

    if (stageRef.current === 'rank_splash') {
      openedAtRef.current = performance.now();
      setStage('result');
      return;
    }

    if (!revealDoneRef.current) {
      setUraRevealed(true);
      setRevealedCount(yakuCount);
      setDisplayScore(targetGain);
      setStampLocked(true);
      return;
    }
    onDismiss();
  }, [onDismiss, preset.skipGuardMs, targetGain, yakuCount]);

  // Act 3: Ura-Dora flip + sequential yaku reveal (starts once stage === 'result')
  useEffect(() => {
    if (stage !== 'result') return;
    openedAtRef.current = performance.now();
    setUraRevealed(uraList.length === 0 || preset.uraRevealMs === 0);
    setRevealedCount(reducedMotion ? yakuCount : 0);
    setStampLocked(reducedMotion);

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
      const stepMs = tempo === 'fast' ? 125 : 220;
      for (let i = 0; i < yakuCount; i++) {
        const id = window.setTimeout(() => {
          setRevealedCount((prev) => Math.max(prev, i + 1));
          audio.playYakuStep(i);
        }, 200 + uraDelayOffset + i * stepMs);
        timers.push(id);
      }
      const stampTimer = window.setTimeout(() => {
        setStampLocked(true);
      }, 170 + uraDelayOffset);
      timers.push(stampTimer);
    }

    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [stage, result, preset.uraRevealMs, reducedMotion, tempo, uraList.length, yakuCount]);

  // Smooth score count-up (starts once stage === 'result' and syncs cleanly with final yaku beat)
  useEffect(() => {
    if (stage !== 'result') return;
    if (reducedMotion || targetGain <= 0) {
      setDisplayScore(targetGain);
      return;
    }
    setDisplayScore(0);
    let rafId = 0;
    const stepMs = tempo === 'fast' ? 125 : 220;
    const uraDelayOffset = uraList.length > 0 && preset.uraRevealMs > 0 ? Math.round(preset.uraRevealMs * 0.55) : 0;
    const startDelay = Math.min(
      240 + uraDelayOffset + Math.max(0, yakuCount - 1) * stepMs,
      tempo === 'fast' ? 820 : 1480,
    );
    const dur =
      tempo === 'fast'
        ? preset.tier === 'standard'
          ? 400
          : 540
        : preset.tier === 'standard'
          ? 760
          : 980;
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
  }, [stage, result, reducedMotion, targetGain, tempo, yakuCount, uraList.length, preset.uraRevealMs, preset.tier]);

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

  if (stage === 'rank_splash') {
    const winnerNames = isMultiRon ? result.winners.map((w) => w.name).join('・') : winner.name;
    const hanText = sc
      ? sc.isYakuman
        ? `${sc.yakuList[0]?.name || '役満'} · ${targetGain.toLocaleString()}点`
        : `${sc.han}翻 ${sc.fu}符 · ${targetGain.toLocaleString()}点`
      : '';
    return (
      <RankClimaxSplash
        motif={preset.motif}
        tierLabel={preset.tierLabel}
        tierSubtitle={preset.tierSubtitle}
        winnerName={winnerNames}
        hanText={hanText}
        durationMs={effectiveAct2Ms}
        onSkip={fastForwardOrDismiss}
      />
    );
  }

  const primaryCtaLabel = !unifiedSingleWin
    ? '詳細結果へ'
    : state.gameOver
      ? '最終結果へ'
      : '次の局へ';

  const activeFoilCount = reducedMotion ? 0 : theme.foilCount;

  return (
    <div
      data-testid="win-cinematic-overlay"
      data-win-stage="result"
      data-win-tier={preset.tier}
      data-win-motif={preset.motif}
      data-win-perspective={preset.perspective}
      data-reveal-done={revealDone ? 'true' : 'false'}
      onClick={fastForwardOrDismiss}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 overflow-hidden cursor-pointer select-none ${theme.backdropClass}`}
      role="dialog"
      aria-modal="true"
      aria-label="和了結果"
    >
      {/* Background Soft-Faded Celestial Sunburst Layer (Strictly BEHIND opaque lacquer card for legibility) */}
      {theme.showSunburst && !reducedMotion && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute left-1/2 top-1/2 -ml-[620px] -mt-[620px] w-[1240px] h-[1240px] ${
            preset.tier === 'yakuman'
              ? 'opacity-46'
              : preset.tier === 'sanbaiman'
                ? 'opacity-42'
                : preset.tier === 'baiman'
                  ? 'opacity-38'
                  : 'opacity-28'
          }`}
        >
          <svg viewBox="0 0 600 600" className="w-full h-full animate-sunburst">
            <defs>
              <radialGradient id="act3SunburstGrad" cx="50%" cy="50%" r="50%" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor={theme.sunburstColor} stopOpacity="0.72" />
                <stop offset="56%" stopColor={theme.sunburstColor} stopOpacity="0.34" />
                <stop offset="100%" stopColor={theme.sunburstColor} stopOpacity="0" />
              </radialGradient>
            </defs>
            <g transform="translate(300 300)">
              {Array.from({ length: 24 }, (_, idx) => (
                <polygon
                  key={idx}
                  points="0,0 -14,-298 14,-298"
                  fill="url(#act3SunburstGrad)"
                  opacity={idx % 2 === 0 ? 0.92 : 0.42}
                  transform={`rotate(${idx * 15})`}
                />
              ))}
            </g>
          </svg>
        </div>
      )}

      {/* Inner Counter-Rotating Incandescent Halo for Baiman / Sanbaiman / Yakuman */}
      {theme.showCounterSunburst && !reducedMotion && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -ml-[470px] -mt-[470px] w-[940px] h-[940px] opacity-34"
        >
          <svg viewBox="0 0 600 600" className="w-full h-full animate-sunburst-counter">
            <defs>
              <radialGradient id="act3CounterSunburstGrad" cx="50%" cy="50%" r="50%" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor={theme.counterSunburstColor} stopOpacity="0.65" />
                <stop offset="62%" stopColor={theme.counterSunburstColor} stopOpacity="0.22" />
                <stop offset="100%" stopColor={theme.counterSunburstColor} stopOpacity="0" />
              </radialGradient>
            </defs>
            <g transform="translate(300 300)">
              {Array.from({ length: 16 }, (_, idx) => (
                <polygon
                  key={idx}
                  points="0,0 -10,-290 10,-290"
                  fill="url(#act3CounterSunburstGrad)"
                  opacity={idx % 2 === 0 ? 0.85 : 0.35}
                  transform={`rotate(${idx * 22.5 + 11.25})`}
                />
              ))}
              <circle cx="0" cy="0" r="228" fill="none" stroke={theme.counterSunburstColor} strokeWidth="1.4" strokeOpacity="0.45" strokeDasharray="8 10" />
            </g>
          </svg>
        </div>
      )}

      {/* Background Drifting Motif-Shaped Particles (Sakura Petals / Electric Shards / Embers / Prism / Gold Leaf) */}
      {activeFoilCount > 0 && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
          {FOIL_FLAKES.slice(0, activeFoilCount).map((f, idx) => {
            const shape = theme.foilShape;
            const isSakura = shape === 'sakura';
            const isBolt = shape === 'bolt';
            const isEmber = shape === 'ember';
            const isPrism = shape === 'prism';
            const clipPath = isBolt
              ? 'polygon(50% 0%, 82% 45%, 58% 45%, 70% 100%, 22% 52%, 46% 52%)'
              : isPrism || f.diamond
                ? 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)'
                : undefined;
            const borderRadius = isSakura
              ? '70% 0 70% 0'
              : isEmber
                ? '50% 50% 50% 50%'
                : f.diamond
                  ? '1px'
                  : '0.5px';
            return (
              <span
                key={idx}
                className="animate-foil-float absolute block"
                style={
                  {
                    left: f.left,
                    top: f.top,
                    width: `${Math.round(isSakura ? f.size * 1.25 : f.size)}px`,
                    height: `${Math.round(
                      isBolt ? f.size * 1.9 : isSakura ? f.size * 1.25 : f.diamond ? f.size : f.size * 1.42,
                    )}px`,
                    borderRadius,
                    clipPath,
                    backgroundColor: theme.foilColors[idx % theme.foilColors.length],
                    '--foil-dx': f.dx,
                    '--foil-rot': f.rot,
                    '--foil-dur': f.dur,
                    '--foil-delay': f.delay,
                  } as React.CSSProperties
                }
              />
            );
          })}
        </div>
      )}

      {/* Solid High-Contrast Deep Indigo Lacquer Core Panel */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-10 w-full max-w-[730px] max-h-[92vh] overflow-y-auto rounded-[5px] bg-[#0a101d] border text-[#f3ecdc] ${theme.panelBorderClass} ${
          preset.stampImpact && stampLocked ? 'animate-panel-impact' : ''
        }`}
      >
        {/* Top gold / crimson hairline accent */}
        <div
          className={`h-[2px] w-full bg-gradient-to-r from-transparent ${theme.accentLineClass} to-transparent`}
        />

        {/* Ornate Japanese Kazarikanagu Corner Filigree */}
        {theme.showCornerFiligree && <CornerFiligree color={theme.filigreeColor} />}

        {/* Twinkling Diamond Corner Glints on Baiman / Yakuman */}
        {theme.showSparkles && !reducedMotion && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-[5px]">
            {[
              { pos: 'top-14 left-10', delay: '0s', size: 12 },
              { pos: 'top-14 right-10', delay: '0.55s', size: 14 },
              { pos: 'top-28 left-5', delay: '1.05s', size: 10 },
              { pos: 'top-28 right-6', delay: '0.3s', size: 11 },
              { pos: 'bottom-16 left-6', delay: '0.8s', size: 10 },
              { pos: 'bottom-16 right-7', delay: '1.35s', size: 12 },
            ].map((sp, idx) => (
              <svg
                key={idx}
                viewBox="0 0 24 24"
                style={{ width: sp.size, height: sp.size, '--sparkle-delay': sp.delay } as React.CSSProperties}
                className={`animate-sparkle absolute ${sp.pos}`}
              >
                <polygon
                  points="12,0 14.8,9.2 24,12 14.8,14.8 12,24 9.2,14.8 0,12 9.2,9.2"
                  fill={idx % 2 === 0 ? '#fff5cc' : '#f7cf68'}
                />
              </svg>
            ))}
          </div>
        )}

        {/* Twin Sweeping Diagonal Glare Sheens on Celebrated Self Wins */}
        {theme.showSheen && !reducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-[5px]"
          >
            <div className="animate-gold-sheen absolute inset-y-0 left-0 w-48 bg-gradient-to-r from-transparent via-[#fff2be]/22 to-transparent" />
            {(preset.tier === 'baiman' || preset.tier === 'sanbaiman' || preset.tier === 'yakuman') && (
              <div className="animate-gold-sheen-second absolute inset-y-0 left-0 w-28 bg-gradient-to-r from-transparent via-[#ffe494]/18 to-transparent" />
            )}
          </div>
        )}

        <div className="relative p-5 sm:p-6">
          {/* Header Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d9b25a]/22 pb-3 mb-3.5">
            <div className="flex items-center gap-2.5">
              <span
                className={`px-2.5 py-1 rounded-[3px] text-xs font-bold leading-none ${
                  winner.seat === 0
                    ? 'bg-[#143728] text-[#f5dfa3] border border-[#d9b25a]/50'
                    : preset.perspective === 'deal_in'
                      ? 'bg-[#361111] text-[#f8c4be] border border-[#d94d44]/60'
                      : 'bg-[#131b18] text-[#e4ddd0] border border-white/15'
                }`}
              >
                {isMultiRon ? result.winners.map((w) => w.name).join('・') : winner.name}
              </span>
              <span className="text-sm font-semibold text-[#efe8d8] tracking-wider">
                {winActionLabel}
                {result.loserSeat >= 0 && state.players[result.loserSeat] && (
                  <span className="text-xs text-[#aca696] font-normal ml-2">
                    放銃: {state.players[result.loserSeat].name}
                  </span>
                )}
              </span>
              {perspectiveBadge === '放銃' && (
                <span className="px-2 py-0.5 rounded-[2px] text-[11px] font-bold bg-[#6e1614] text-[#fde3e0] border border-[#e35a50]/60">
                  振込
                </span>
              )}
              {winner?.paoLiability && state.players[winner.paoLiability.seat] && (
                <span className="px-2 py-0.5 rounded-[2px] text-[11px] font-bold bg-[#4e1c0e] text-[#ffd7b3] border border-[#f59e0b]/60">
                  パオ: {state.players[winner.paoLiability.seat].name}
                  {winner.paoLiability.isFullLiability ? ' 全額' : ' 折半'}
                </span>
              )}
            </div>

            <div className="text-xs text-[#d9b25a]/85 font-score tracking-wider tabular-nums">
              {getRoundLabel(state)}
              {state.honba > 0 ? ` · ${state.honba}本場` : ''}
            </div>
          </div>

          {/* Poetic Japanese Subtitle Kicker (unboxed refined hairline typography) */}
          {preset.tierSubtitle && (
            <div className="flex items-center justify-center gap-3 mb-1">
              <span className="h-[1px] w-10 bg-gradient-to-r from-transparent to-[#e8c674]/60" aria-hidden="true" />
              <span className={`font-wa-title text-[11px] sm:text-xs font-semibold tracking-[0.28em] pl-[0.28em] ${theme.subtitleColorClass}`}>
                {preset.tierSubtitle}
              </span>
              <span className="h-[1px] w-10 bg-gradient-to-l from-transparent to-[#e8c674]/60" aria-hidden="true" />
            </div>
          )}

          {/* Centerpiece Tier Stamp, Expanding Shockwave Ring & Count-up Score */}
          <div className="relative flex flex-col sm:flex-row sm:items-baseline sm:justify-center gap-2 sm:gap-6 my-2 text-center">
            <div className="relative inline-flex items-center justify-center">
              {!reducedMotion && stampLocked && (preset.tier !== 'standard' || preset.perspective === 'deal_in') && (
                <span
                  aria-hidden="true"
                  className={`animate-stamp-ring pointer-events-none absolute left-1/2 top-1/2 -ml-10 -mt-10 w-20 h-20 rounded-full border-2 ${theme.stampRingColor}`}
                />
              )}
              <div
                className={`relative text-4xl sm:text-5xl tracking-[0.2em] pl-[0.2em] font-brush ${theme.titleColorClass} ${
                  !reducedMotion
                    ? stampLocked
                      ? 'animate-win-stamp'
                      : 'opacity-0'
                    : ''
                }`}
              >
                {preset.tierLabel}
              </div>
            </div>
            <div
              className={`flex items-baseline justify-center gap-2 ${
                !reducedMotion && revealDone ? 'animate-score-pop' : ''
              }`}
            >
              <span className="text-3xl sm:text-4xl font-bold font-score text-[#faf5ea] tabular-nums drop-shadow-[0_2px_12px_rgba(240,204,116,0.28)]">
                {displayScore.toLocaleString()}
              </span>
              <span className="text-sm text-[#e6c26e] font-semibold">点</span>
              {sc && !sc.isYakuman && (
                <span className="text-xs sm:text-sm text-[#c4beae] font-score ml-1.5">
                  ({sc.han}翻 {sc.fu}符)
                </span>
              )}
            </div>
          </div>

          {/* Winning Hand + Melds + Kita (with golden spotlight on winning tile) */}
          <div className="my-4">
            <HandAndMeldsRow
              hand={winner.hand}
              melds={winner.melds}
              kitaTiles={winner.kitaTiles}
              tileClass="w-[27px] h-[38px] sm:w-[31px] sm:h-[43px]"
              meldTileClass="w-[23px] h-[32px] sm:w-[27px] sm:h-[38px]"
              centered
              winTileUid={winner.winTile?.uid}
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
            <div className="rounded-[4px] border border-[#d9b25a]/25 bg-[#0f1728] p-3.5 mb-4">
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
                      <span className="font-score text-[#f0cc74] font-bold tabular-nums">
                        {sc.isYakuman ? '役満' : `${y.han}翻`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3- or 4-Seat Score Delta Strip (unified single-win view) */}
          {unifiedSingleWin && (
            <div
              className={`grid grid-cols-2 ${
                state.players.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4'
              } gap-2 mb-4`}
            >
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
                        ? 'border-[#d9b25a]/55 bg-[#15223b]'
                        : p.seat === result.loserSeat
                          ? 'border-[#c43b35]/50 bg-[#221015]'
                          : 'border-white/12 bg-[#0e1524]'
                    }`}
                  >
                    <div className="text-[11px] text-[#c7c0b0] truncate">{p.name}</div>
                    <div className="mt-0.5 flex items-baseline justify-between gap-1 font-score tabular-nums">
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
            <div className="mb-4 px-3 py-2 rounded-[4px] border border-[#d9b25a]/25 bg-[#0f182a] flex flex-wrap items-center justify-between gap-2 text-xs text-[#d8d2c3] tabular-nums">
              <span className="font-semibold text-[#e6c26e]">練習対局レポート</span>
              <span>
                最善打 {practiceStats.optimalCount}/{practiceStats.totalDiscards} (
                {Math.round((practiceStats.optimalCount / practiceStats.totalDiscards) * 100)}%) ·
                平均受け入れロス{' '}
                {(practiceStats.totalUkeireLoss / practiceStats.totalDiscards).toFixed(1)}枚
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#d9b25a]/18">
            <span className="text-xs text-[#9b9587] tabular-nums">
              {onlineRoundEndSync
                ? `確認 ${onlineRoundEndSync.readySeats.length}/${onlineRoundEndSync.totalHumans}人 · 自動進行まで ${onlineRemainingSec}秒`
                : revealDone
                  ? 'Enter またはクリックで次へ'
                  : 'クリックで全表示'}
            </span>
            <button
              type="button"
              disabled={Boolean(onlineRoundEndSync && revealDone && onlineReadySent)}
              onClick={fastForwardOrDismiss}
              className="px-6 py-2 rounded-[4px] font-bold text-sm tracking-wider text-[#090e0c] bg-[#e0ba60] hover:bg-[#edd080] disabled:opacity-65 disabled:cursor-default transition-colors cursor-pointer shadow-md"
            >
              {!revealDone
                ? '全表示'
                : onlineRoundEndSync && onlineReadySent
                  ? '確認済・待機中…'
                  : primaryCtaLabel}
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
