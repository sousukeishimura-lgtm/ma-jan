import React, { useMemo, useState } from 'react';
import {
  GameMode,
  NEXT_TILE,
  Tile,
  idToLabel,
  tileToLabel,
} from '../mahjong/rules';
import {
  DiscardFeedback,
  NanikiruProblem,
  evaluateHandDiscardFeedback,
  generateRandomNanikiruProblem,
  getCuratedNanikiruProblems,
} from '../mahjong/advisor';
import { TileSvg } from './GameHud';
import { ModalShell } from './GameOverlays';

type PracticeTab = 'nanikiru' | 'match';
type DrillSource = 'curated' | 'random';

interface PracticeModeModalProps {
  defaultMode: GameMode;
  defaultAiLevel: number;
  onStartPracticeMatch: (mode: GameMode, aiLevel: number) => void;
  onClose: () => void;
}

const WIND_NAME_BY_ID: Record<number, string> = {
  27: '東',
  28: '南',
  29: '西',
  30: '北',
};

function formatShantenLabel(shanten: number): string {
  return shanten === 0 ? '聴牌（0向聴）' : `${shanten}向聴`;
}

export const PracticeModeModal: React.FC<PracticeModeModalProps> = ({
  defaultMode,
  defaultAiLevel,
  onStartPracticeMatch,
  onClose,
}) => {
  const [tab, setTab] = useState<PracticeTab>('nanikiru');
  const [drillSource, setDrillSource] = useState<DrillSource>('curated');
  const curatedList = useMemo(() => getCuratedNanikiruProblems(), []);
  const [curatedIndex, setCuratedIndex] = useState(0);
  const [randomSeed, setRandomSeed] = useState(202611);
  const [randomProblem, setRandomProblem] = useState<NanikiruProblem>(() =>
    generateRandomNanikiruProblem(202611),
  );

  const [feedback, setFeedback] = useState<DiscardFeedback | null>(null);
  const [solvedCount, setSolvedCount] = useState(0);
  const [optimalCount, setOptimalCount] = useState(0);
  const [streak, setStreak] = useState(0);

  const [practiceMode, setPracticeMode] = useState<GameMode>(
    defaultMode === 'hanchan' ? 'tonpuu' : defaultMode,
  );
  const [practiceAiLevel, setPracticeAiLevel] = useState<number>(defaultAiLevel);

  const problem = drillSource === 'curated' ? curatedList[curatedIndex] : randomProblem;
  const actualDoraTile: Tile = {
    id: NEXT_TILE[problem.doraIndicator.id],
    isRed: false,
    uid: 99001,
  };

  const handleChooseTile = (tile: Tile) => {
    if (feedback) return;
    const res = evaluateHandDiscardFeedback(problem.hand, tile, {
      doraIndicators: [problem.doraIndicator],
      seatWindTileId: problem.seatWindTileId,
      roundWindTileId: problem.roundWindTileId,
    });
    if (!res) return;
    setFeedback(res);
    setSolvedCount((c) => c + 1);
    if (res.grade === 'optimal') {
      setOptimalCount((c) => c + 1);
      setStreak((s) => s + 1);
    } else {
      setStreak(0);
    }
  };

  const handleNextProblem = () => {
    setFeedback(null);
    if (drillSource === 'curated') {
      setCuratedIndex((idx) => (idx + 1) % curatedList.length);
    } else {
      const nextSeed = randomSeed + 37;
      setRandomSeed(nextSeed);
      setRandomProblem(generateRandomNanikiruProblem(nextSeed));
    }
  };

  const handleSwitchSource = (src: DrillSource) => {
    setDrillSource(src);
    setFeedback(null);
  };

  return (
    <ModalShell
      titleId="practice-modal-title"
      title="練習モード"
      subtitle="何切るドリルと打牌フィードバック付き練習対局（完全ローカル判定）"
      maxWidthClass="max-w-[820px]"
      scrollable
      headerAction={
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 text-xs font-semibold rounded-[4px] bg-[#141e36] hover:bg-[#1e2d4f] border border-[#d9b25a]/35 text-[#f3ecdc] cursor-pointer whitespace-nowrap transition-colors"
        >
          閉じる
        </button>
      }
      footer={
        tab === 'nanikiru' ? (
          <>
            <button
              type="button"
              onClick={() => setTab('match')}
              className="px-4 py-2 rounded-[4px] text-xs font-semibold bg-[#141e36] hover:bg-[#1e2d4f] border border-[#d9b25a]/45 text-[#f7e7be] cursor-pointer whitespace-nowrap transition-colors"
            >
              練習対局へ切替
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-[4px] mjs-btn-bevel font-bold text-xs text-[#141008] bg-gradient-to-b from-[#eed07c] to-[#cfa346] hover:from-[#f6dd96] hover:to-[#dbb052] cursor-pointer whitespace-nowrap transition-colors"
            >
              戻る
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-[4px] text-xs font-semibold bg-[#141e36] hover:bg-[#1e2d4f] border border-[#d9b25a]/35 text-[#f3ecdc] cursor-pointer whitespace-nowrap transition-colors"
            >
              閉じる
            </button>
            <button
              type="button"
              data-start-practice="true"
              onClick={() => onStartPracticeMatch(practiceMode, practiceAiLevel)}
              className="px-6 py-2 rounded-[4px] mjs-btn-bevel font-bold text-xs text-[#141008] bg-gradient-to-b from-[#eed07c] to-[#cfa346] hover:from-[#f6dd96] hover:to-[#dbb052] cursor-pointer whitespace-nowrap transition-colors"
            >
              練習対局を開始
            </button>
          </>
        )
      }
    >
      {/* Primary Mode Tabs */}
      <div
        className="flex gap-1.5 px-5 py-2.5 border-b border-white/10 shrink-0 bg-[#0a100e]"
        role="tablist"
        aria-label="練習モード切替"
      >
        {(
          [
            ['nanikiru', '何切るドリル（牌効率）'],
            ['match', '練習対局（3D実戦フィードバック）'],
          ] as Array<[PracticeTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`px-3.5 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              tab === key
                ? 'bg-[#e5b84b] text-[#091913]'
                : 'bg-[#14201b] text-slate-200 hover:bg-[#1e3028] border border-white/15'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Scrollable Body */}
      <div className="p-5 overflow-y-auto flex-1 text-sm leading-relaxed">
        {tab === 'nanikiru' ? (
          <div className="flex flex-col gap-4">
            <div
              data-testid="nanikiru-4p-note"
              className="rounded-[3px] border border-white/12 bg-[#111c18] px-3 py-1.5 text-[11px] text-[#cbbda0]"
            >
              ※何切る練習は四人麻雀（136牌）基準です
            </div>
            {/* Source Toggle & Unboxed Metadata Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-md bg-[#121a17] border border-white/10">
                <button
                  type="button"
                  onClick={() => handleSwitchSource('curated')}
                  className={`px-3 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    drillSource === 'curated'
                      ? 'bg-[#21362d] text-[#f5d57a]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  厳選10問
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchSource('random')}
                  className={`px-3 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    drillSource === 'random'
                      ? 'bg-[#21362d] text-[#f5d57a]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  ランダム出題
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 tabular-nums">
                <span>
                  {drillSource === 'curated'
                    ? `問題 ${curatedIndex + 1} / ${curatedList.length}`
                    : 'ランダム問題'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {WIND_NAME_BY_ID[problem.roundWindTileId] ?? '東'}場 /{' '}
                  {WIND_NAME_BY_ID[problem.seatWindTileId] ?? '南'}家
                </span>
                <span aria-hidden="true">·</span>
                <span>連続最善 {streak}</span>
                {solvedCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      最善率 {optimalCount}/{solvedCount} (
                      {Math.round((optimalCount / solvedCount) * 100)}%)
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Problem Header + Dora Context */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
              <div>
                <div className="text-xs text-[#e5b84b] font-semibold">{problem.category}</div>
                <h3 className="text-base font-bold text-white mt-0.5">{problem.title}</h3>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-300">表示牌</span>
                <TileSvg tile={problem.doraIndicator} className="w-[24px] h-[34px]" />
                <span className="text-[#e5b84b] font-bold" aria-hidden="true">
                  →
                </span>
                <span className="text-[#f2cc6c] font-bold">ドラ</span>
                <TileSvg tile={actualDoraTile} className="w-[24px] h-[34px]" />
                <span className="text-amber-100 font-semibold">{idToLabel(actualDoraTile.id)}</span>
              </div>
            </div>

            {/* Interactive 14-Tile Hand */}
            <div>
              <div className="text-xs text-slate-300 mb-2">
                {feedback
                  ? '回答結果：選択した牌とおすすめ打牌を比較できます'
                  : '14枚の手牌から、最も効率よく切れる1枚をクリックしてください'}
              </div>

              <div
                data-testid="nanikiru-hand"
                className="flex flex-wrap items-end justify-center gap-1 sm:gap-1.5 rounded-md bg-[#0a2219] border border-[#d4ad58]/30 px-3 py-4"
              >
                {problem.hand.map((tile, idx) => {
                  const isChosen = feedback?.chosenTile.uid === tile.uid;
                  const isBest = feedback !== null && feedback.bestTile.id === tile.id;
                  const isDrawnGap = idx === problem.hand.length - 1;
                  return (
                    <button
                      key={tile.uid}
                      type="button"
                      disabled={feedback !== null}
                      onClick={() => handleChooseTile(tile)}
                      aria-label={`${tileToLabel(tile)}を切る`}
                      className={`group relative flex flex-col items-center rounded transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-[#e5b84b] ${
                        isDrawnGap ? 'ml-2 sm:ml-3' : ''
                      } ${
                        feedback === null
                          ? 'hover:-translate-y-2 cursor-pointer'
                          : 'cursor-default'
                      } ${
                        isChosen
                          ? '-translate-y-2 ring-2 ring-sky-400'
                          : isBest
                            ? '-translate-y-1.5 ring-2 ring-[#e5b84b]'
                            : ''
                      }`}
                    >
                      <TileSvg tile={tile} className="w-[34px] h-[48px] sm:w-[42px] sm:h-[58px]" />
                      {feedback && (isChosen || isBest) && (
                        <span
                          className={`mt-1 text-[10px] font-bold leading-none ${
                            isChosen && isBest
                              ? 'text-emerald-300'
                              : isChosen
                                ? 'text-sky-300'
                                : 'text-[#f2cc6c]'
                          }`}
                        >
                          {isChosen && isBest ? '最善' : isChosen ? '選択' : '推奨'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Post-Discard Reason & Tile-Efficiency Feedback Panel */}
            {feedback && (
              <div
                data-testid="nanikiru-feedback"
                className={`rounded-md border p-4 flex flex-col gap-3.5 bg-[#101815] ${
                  feedback.grade === 'optimal'
                    ? 'border-emerald-400/55'
                    : feedback.grade === 'good'
                      ? 'border-[#e5b84b]/60'
                      : 'border-rose-400/60'
                }`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-white/10 pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`text-base font-extrabold ${
                        feedback.grade === 'optimal'
                          ? 'text-emerald-300'
                          : feedback.grade === 'good'
                            ? 'text-[#f2cc6c]'
                            : 'text-rose-300'
                      }`}
                    >
                      {feedback.gradeLabel}
                    </span>
                    <span className="text-xs text-slate-300">
                      あなたの打牌: <strong className="text-white">{tileToLabel(feedback.chosenTile)}</strong>
                      {' / '}
                      おすすめ: <strong className="text-[#f2cc6c]">{tileToLabel(feedback.bestTile)}</strong>
                    </span>
                  </div>
                  {feedback.targetYaku.length > 0 && (
                    <span className="text-xs text-amber-200">
                      狙い役: {feedback.targetYaku.join('・')}
                    </span>
                  )}
                </div>

                {/* Reason Explanation */}
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm text-white font-medium">{feedback.reason}</p>
                  <p className="text-xs text-slate-300">ポイント: {problem.tip}</p>
                </div>

                {/* Efficiency Comparison Table */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs tabular-nums">
                  <div className="rounded bg-[#0a110e] border border-white/10 p-3">
                    <div className="text-slate-300 mb-1">
                      あなたの選択（{tileToLabel(feedback.chosenTile)}切り）
                    </div>
                    <div className="text-sm font-bold text-white">
                      {formatShantenLabel(feedback.chosenShanten)} · 有効牌{' '}
                      {feedback.chosenUkeire}枚
                    </div>
                  </div>
                  <div className="rounded bg-[#0a110e] border border-[#e5b84b]/35 p-3">
                    <div className="text-[#f2cc6c] mb-1">
                      おすすめ打牌（{tileToLabel(feedback.bestTile)}切り）
                    </div>
                    <div className="text-sm font-bold text-white">
                      {formatShantenLabel(feedback.bestShanten)} · 有効牌 {feedback.bestUkeire}枚
                      {feedback.ukeireLoss > 0 && (
                        <span className="ml-1.5 text-emerald-300">
                          (+{feedback.ukeireLoss}枚)
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Accepting Tiles (Ukeire) Preview */}
                {feedback.bestUkeireTiles.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <div className="text-xs text-slate-300">
                      {tileToLabel(feedback.bestTile)}切り時の有効牌（受け入れ一覧）
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {feedback.bestUkeireTiles.slice(0, 12).map((u) => (
                        <div
                          key={u.id}
                          className="inline-flex items-center gap-1 rounded bg-[#0a110e] border border-white/10 px-1.5 py-1"
                        >
                          <TileSvg
                            tile={{ id: u.id, isRed: false, uid: 80000 + u.id }}
                            className="w-[20px] h-[28px]"
                          />
                          <span className="text-[11px] font-score text-slate-200 tabular-nums">
                            {u.remain}
                          </span>
                        </div>
                      ))}
                      {feedback.bestUkeireTiles.length > 12 && (
                        <span className="text-xs text-slate-300">
                          ほか {feedback.bestUkeireTiles.length - 12}種
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Top 3 Candidates */}
                {feedback.alternatives.length > 1 && (
                  <div className="text-xs">
                    <div className="text-slate-300 mb-1">上位候補の牌効率比較</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 tabular-nums">
                      {feedback.alternatives.map((alt, i) => (
                        <div
                          key={alt.tile.uid}
                          className="flex items-center justify-between rounded bg-[#0a110e] border border-white/10 px-2.5 py-1.5"
                        >
                          <span className="font-semibold text-white">
                            {i + 1}. {tileToLabel(alt.tile)}切り
                          </span>
                          <span className="text-slate-300">
                            {alt.shanten === 0 ? '聴牌' : `${alt.shanten}向聴`} / {alt.ukeire}枚
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Drill Navigation Buttons */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    className="px-3.5 py-1.5 rounded text-xs font-semibold bg-[#182721] hover:bg-[#22382f] border border-white/20 text-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    もう一度解く
                  </button>
                  <button
                    type="button"
                    onClick={handleNextProblem}
                    className="px-5 py-1.5 rounded text-xs font-bold text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer whitespace-nowrap"
                  >
                    {drillSource === 'curated' ? '次の問題へ' : '新しいランダム問題'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2 pb-4 border-b border-white/10">
              <h3 className="text-base font-bold text-white">
                3D卓で実戦しながら、1打ごとに牌効率と理由を確認
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                通常の4人麻雀と同じ操作で打ち進めると、あなたが牌を切った直後に「最善打・悪くない選択・改善の余地あり」の判定と、向聴数・有効牌の差・判断理由を画面上部へ即時表示します。練習対局の結果は公式戦績に記録されないため、安心して試せます。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                <span>練習対局の形式</span>
                <select
                  aria-label="練習対局の形式"
                  value={practiceMode}
                  onChange={(e) => setPracticeMode(e.target.value as GameMode)}
                  className="rounded border border-white/20 bg-[#132920] px-3 py-2 text-sm font-semibold text-white cursor-pointer"
                >
                  <option value="tonpuu">東風戦（短時間で練習）</option>
                  <option value="hanchan">半荘戦（じっくり練習）</option>
                </select>
              </label>

              <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                <span>CPU 強さ</span>
                <select
                  aria-label="練習対局のCPU強さ"
                  value={practiceAiLevel}
                  onChange={(e) => setPracticeAiLevel(Number(e.target.value))}
                  className="rounded border border-white/20 bg-[#132920] px-3 py-2 text-sm font-semibold text-white cursor-pointer"
                >
                  <option value={1}>Lv.1 ランダム（入門向け）</option>
                  <option value={2}>Lv.2 牌効率（標準練習）</option>
                  <option value={3}>Lv.3 押し引き（実戦向け）</option>
                </select>
              </label>
            </div>

            <div className="rounded-md border border-[#d4ad58]/30 bg-[#0d1914] p-4 flex flex-col gap-2 text-xs text-slate-200">
              <div className="font-bold text-[#f2cc6c]">練習対局で有効になるサポート</div>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong>打牌後フィードバック：</strong>
                  1枚切るたびに有効牌枚数・最善打との差・理由を表示
                </li>
                <li>
                  <strong>最善打率レポート：</strong>
                  局終了時と終局時にセッション中の最善打率・平均受け入れロスを集計
                </li>
                <li>
                  <strong>公式戦績から分離：</strong>
                  ローカル戦績の勝率・平均順位には影響しません
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
};
