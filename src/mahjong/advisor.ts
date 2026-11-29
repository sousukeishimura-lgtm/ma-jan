import {
  DRAGON_IDS,
  GameState,
  Meld,
  Player,
  Tile,
  calcShanten,
  calcUkeire,
  createFullDeck,
  createMulberry32,
  getDoraIndicators,
  getRemainingDraws,
  getRoundWindTileId,
  getSeatWindTileId,
  getSuit,
  getWaitingTiles,
  isDiscardFuriten,
  isHonor,
  isSimple,
  isTerminal,
  isTileDora,
  parseTiles,
  shuffleDeck,
  sortTiles,
  tileToLabel,
  toCounts,
} from './rules';
import { ScoreResult, countDora, evaluateBestScore } from './scoring';

// ============================================================================
// 1. Action & Legal Option Types
// ============================================================================

export interface SelfLegalActions {
  discards: Tile[];
  canTsumo: boolean;
  tsumoScore: ScoreResult | null;
  riichiDiscards: Tile[];
  ankans: number[];
  kakans: number[];
}

export interface ClaimOptions {
  canRon: boolean;
  ronScore: ScoreResult | null;
  ponOptions: Tile[][];
  minkanOptions: Tile[][];
  chiOptions: Tile[][];
}

export interface SourceWorldPos {
  x: number;
  y: number;
  z: number;
}

export type SelfAction =
  | { type: 'tsumo' }
  | { type: 'ankan'; tileId: number }
  | { type: 'kakan'; tileId: number }
  | { type: 'riichi'; tile: Tile; sourceWorldPos?: SourceWorldPos | null }
  | { type: 'discard'; tile: Tile; sourceWorldPos?: SourceWorldPos | null }
  | { type: '__ABORT__' };

export type ClaimAction =
  | { type: 'ron' }
  | { type: 'pon'; tiles: Tile[] }
  | { type: 'minkan'; tiles: Tile[] }
  | { type: 'chi'; tiles: Tile[] }
  | { type: 'pass' }
  | { type: '__ABORT__' };

// ============================================================================
// 2. Shared Board Visibility, Safety & Isolation Heuristics (AI + Coach)
// ============================================================================

export function getVisibleCounts(state: GameState, seat: number): Int8Array {
  const counts = new Int8Array(34);
  const me = state.players[seat];

  for (let i = 0; i < me.hand.length; i++) counts[me.hand[i].id]++;

  for (let s = 0; s < 4; s++) {
    const p = state.players[s];
    for (let m = 0; m < p.melds.length; m++) {
      const mt = p.melds[m].tiles;
      for (let j = 0; j < mt.length; j++) counts[mt[j].id]++;
    }
    for (let d = 0; d < p.discards.length; d++) {
      counts[p.discards[d].tile.id]++;
    }
  }

  const indicators = getDoraIndicators(state);
  for (let k = 0; k < indicators.length; k++) {
    counts[indicators[k].id]++;
  }
  return counts;
}

export function calcSafetyScore(
  state: GameState,
  seat: number,
  tileId: number,
  visibleCounts: Int8Array,
): number {
  let minSafety = 1000;
  let hasRiichiOpp = false;

  for (let s = 0; s < 4; s++) {
    if (s === seat) continue;
    const opp = state.players[s];
    if (!opp.isRiichi) continue;
    hasRiichiOpp = true;

    const genbutsu: Record<number, boolean> = {};
    for (let d = 0; d < opp.discards.length; d++) {
      genbutsu[opp.discards[d].tile.id] = true;
    }
    if (opp.riichiDiscardsSnapshot >= 0) {
      for (let q = opp.riichiDiscardsSnapshot; q < state.discardSequence.length; q++) {
        genbutsu[state.discardSequence[q].tileId] = true;
      }
    }

    let safety = 100;
    if (genbutsu[tileId]) {
      safety = 1000;
    } else if (isHonor(tileId)) {
      if (visibleCounts[tileId] >= 3) safety = 800;
      else if (visibleCounts[tileId] === 2) safety = 520;
      else safety = 340;
    } else {
      const suitBase = Math.floor(tileId / 9) * 9;
      const num = (tileId % 9) + 1;

      let isNoChance = false;
      if (num === 1 && visibleCounts[suitBase + 1] >= 4) isNoChance = true;
      if (num === 2 && visibleCounts[suitBase + 2] >= 4) isNoChance = true;
      if (num === 9 && visibleCounts[suitBase + 7] >= 4) isNoChance = true;
      if (num === 8 && visibleCounts[suitBase + 6] >= 4) isNoChance = true;

      if (isNoChance) {
        safety = 750;
      } else {
        const sujiLow = num >= 4 ? !!genbutsu[tileId - 3] : false;
        const sujiHigh = num <= 6 ? !!genbutsu[tileId + 3] : false;

        if (num === 1 || num === 9) {
          safety = sujiLow || sujiHigh ? 650 : 260;
        } else if (num === 2 || num === 8) {
          safety = sujiLow || sujiHigh ? 550 : 180;
        } else if (num === 3 || num === 7) {
          safety = sujiLow || sujiHigh ? 480 : 120;
        } else {
          if (sujiLow && sujiHigh) safety = 620;
          else if (sujiLow || sujiHigh) safety = 420;
          else safety = 60;
        }
      }
    }

    if (safety < minSafety) minSafety = safety;
  }

  return hasRiichiOpp ? minSafety : 0;
}

/**
 * Shared isolation score (higher = safer/better to discard when tied on shanten & ukeire).
 * Expects `counts` AFTER decrementing the candidate tile.
 */
export function isolationPenalty(tileId: number, counts: Int8Array): number {
  if (isHonor(tileId)) {
    return counts[tileId] === 0 ? 52 : 14;
  }
  const num = (tileId % 9) + 1;
  let neighbors = 0;
  if (num > 1 && counts[tileId - 1] > 0) neighbors += 2;
  if (num < 9 && counts[tileId + 1] > 0) neighbors += 2;
  if (num > 2 && counts[tileId - 2] > 0) neighbors += 1;
  if (num < 8 && counts[tileId + 2] > 0) neighbors += 1;
  const edgeBonus = num === 1 || num === 9 ? 20 : num === 2 || num === 8 ? 9 : 0;
  return edgeBonus - neighbors * 5.5;
}

function countDoraInHand(state: GameState, player: Player): number {
  let all = player.hand.slice();
  for (let i = 0; i < player.melds.length; i++) {
    all = all.concat(player.melds[i].tiles);
  }
  const info = countDora(all, getDoraIndicators(state), [], false);
  return info.dora + info.red;
}

function hasRiichiOpponent(state: GameState, seat: number): boolean {
  for (let s = 0; s < 4; s++) {
    if (s !== seat && state.players[s].isRiichi) return true;
  }
  return false;
}

// ============================================================================
// 3. CPU AI Decision Making
// ============================================================================

function pickBestEfficiencyDiscard(
  state: GameState,
  seat: number,
  legalDiscards: Tile[],
  visibleCounts: Int8Array,
): { tile: Tile; shanten: number; ukeire: number } {
  const player = state.players[seat];
  const counts = toCounts(player.hand);
  const meldCount = player.melds.length;

  const uniqueById: Record<number, Tile> = {};
  for (let i = 0; i < legalDiscards.length; i++) {
    const t = legalDiscards[i];
    if (!uniqueById[t.id] || (uniqueById[t.id].isRed && !t.isRed)) {
      uniqueById[t.id] = t;
    }
  }

  let bestTile = legalDiscards[0];
  let bestShanten = 99;
  let bestUkeire = -1;
  let bestTieScore = -9999;

  for (const idKey of Object.keys(uniqueById)) {
    const tile = uniqueById[Number(idKey)];
    const id = tile.id;

    counts[id]--;
    const evalRes = calcUkeire(counts, meldCount, visibleCounts);
    const tieScore = isolationPenalty(id, counts) - (tile.isRed ? 30 : 0);
    counts[id]++;

    if (
      evalRes.shanten < bestShanten ||
      (evalRes.shanten === bestShanten && evalRes.ukeire > bestUkeire) ||
      (evalRes.shanten === bestShanten &&
        evalRes.ukeire === bestUkeire &&
        tieScore > bestTieScore)
    ) {
      bestShanten = evalRes.shanten;
      bestUkeire = evalRes.ukeire;
      bestTieScore = tieScore;
      bestTile = tile;
    }
  }

  return { tile: bestTile, shanten: bestShanten, ukeire: bestUkeire };
}

function pickBetaoriDiscard(
  state: GameState,
  seat: number,
  legalDiscards: Tile[],
  visibleCounts: Int8Array,
): Tile {
  let bestTile = legalDiscards[0];
  let bestSafety = -1;
  for (let i = 0; i < legalDiscards.length; i++) {
    const t = legalDiscards[i];
    const safety = calcSafetyScore(state, seat, t.id, visibleCounts) - (t.isRed ? 5 : 0);
    if (safety > bestSafety) {
      bestSafety = safety;
      bestTile = t;
    }
  }
  return bestTile;
}

function satisfiesCallYakuGuard(
  state: GameState,
  seat: number,
  postCallHand: Tile[],
  postCallMelds: Meld[],
): boolean {
  const seatWindId = getSeatWindTileId(state, seat);
  const roundWindId = getRoundWindTileId(state);

  let allTiles = postCallHand.slice();
  for (let m = 0; m < postCallMelds.length; m++) {
    const ml = postCallMelds[m];
    allTiles = allTiles.concat(ml.tiles);
    if (ml.type === 'pon' || ml.type === 'ankan' || ml.type === 'minkan' || ml.type === 'kakan') {
      const mid = ml.tiles[0].id;
      if ((mid >= 31 && mid <= 33) || mid === seatWindId || mid === roundWindId) {
        return true;
      }
    }
  }

  let allSimple = true;
  const suitCounts = [0, 0, 0, 0];
  for (let i = 0; i < allTiles.length; i++) {
    const tid = allTiles[i].id;
    if (!isSimple(tid)) allSimple = false;
    suitCounts[getSuit(tid)]++;
  }
  if (allSimple) return true;

  for (let su = 0; su < 3; su++) {
    if (suitCounts[su] + suitCounts[3] >= 11) return true;
  }

  const doraInfo = countDora(allTiles, getDoraIndicators(state), [], false);
  if (doraInfo.dora + doraInfo.red >= 2) return true;

  return false;
}

export function decideSelfAction(
  state: GameState,
  seat: number,
  legal: SelfLegalActions,
): SelfAction {
  const level = state.aiLevel || 3;
  const player = state.players[seat];

  if (legal.canTsumo) {
    return { type: 'tsumo' };
  }

  if (level <= 1) {
    const idx = Math.floor(state.rng() * legal.discards.length);
    return { type: 'discard', tile: legal.discards[idx] };
  }

  if (player.isRiichi) {
    if (legal.ankans.length > 0) {
      return { type: 'ankan', tileId: legal.ankans[0] };
    }
    return { type: 'discard', tile: legal.discards[0] };
  }

  const visibleCounts = getVisibleCounts(state, seat);

  if (legal.riichiDiscards.length > 0) {
    let bestRiichiTile: Tile | null = null;
    let bestWaitRemain = 0;
    const counts = toCounts(player.hand);
    for (let r = 0; r < legal.riichiDiscards.length; r++) {
      const rt = legal.riichiDiscards[r];
      counts[rt.id]--;
      const uk = calcUkeire(counts, player.melds.length, visibleCounts);
      counts[rt.id]++;
      if (uk.ukeire > bestWaitRemain) {
        bestWaitRemain = uk.ukeire;
        bestRiichiTile = rt;
      }
    }
    if (bestRiichiTile && bestWaitRemain > 0) {
      return { type: 'riichi', tile: bestRiichiTile };
    }
  }

  const eff = pickBestEfficiencyDiscard(state, seat, legal.discards, visibleCounts);

  if (level >= 3 && hasRiichiOpponent(state, seat)) {
    const doraCnt = countDoraInHand(state, player);
    const rem = getRemainingDraws(state);
    const shouldFold = eff.shanten >= 2 || (eff.shanten === 1 && doraCnt === 0 && rem < 20);
    if (shouldFold) {
      const safeTile = pickBetaoriDiscard(state, seat, legal.discards, visibleCounts);
      return { type: 'discard', tile: safeTile };
    }
  }

  if (legal.ankans.length > 0 && !hasRiichiOpponent(state, seat)) {
    return { type: 'ankan', tileId: legal.ankans[0] };
  }
  if (legal.kakans.length > 0 && !hasRiichiOpponent(state, seat)) {
    return { type: 'kakan', tileId: legal.kakans[0] };
  }

  return { type: 'discard', tile: eff.tile };
}

export function decideClaimAction(
  state: GameState,
  seat: number,
  options: ClaimOptions,
): ClaimAction {
  const level = state.aiLevel || 3;

  if (options.canRon) {
    return { type: 'ron' };
  }

  if (level <= 1) {
    return { type: 'pass' };
  }

  const player = state.players[seat];
  const lastDiscard = state.lastDiscard;
  if (!lastDiscard) return { type: 'pass' };

  if (level >= 3 && hasRiichiOpponent(state, seat)) {
    const curShCheck = calcShanten(toCounts(player.hand), player.melds.length);
    if (curShCheck >= 2) return { type: 'pass' };
  }

  const currentCounts = toCounts(player.hand);
  const currentShanten = calcShanten(currentCounts, player.melds.length);

  function evaluateCallOption(
    callType: 'pon' | 'chi',
    consumeTiles: Tile[],
    calledTile: Tile,
  ): { shanten: number } | null {
    const consumeUids: Record<number, boolean> = {};
    for (let i = 0; i < consumeTiles.length; i++) consumeUids[consumeTiles[i].uid] = true;
    const nextHand = player.hand.filter((t) => !consumeUids[t.uid]);
    const nextMeld: Meld = {
      type: callType,
      tiles: consumeTiles.concat([calledTile]),
      calledTile,
      from: lastDiscard!.seat,
    };
    const nextMelds = player.melds.concat([nextMeld]);

    if (!satisfiesCallYakuGuard(state, seat, nextHand, nextMelds)) {
      return null;
    }

    const nextCounts = toCounts(nextHand);
    let bestPostShanten = 99;
    for (let j = 0; j < nextHand.length; j++) {
      const dt = nextHand[j];
      if (dt.id === calledTile.id) continue;
      nextCounts[dt.id]--;
      const sh = calcShanten(nextCounts, nextMelds.length);
      nextCounts[dt.id]++;
      if (sh < bestPostShanten) bestPostShanten = sh;
    }

    if (bestPostShanten < currentShanten) {
      return { shanten: bestPostShanten };
    }
    return null;
  }

  if (options.ponOptions.length > 0) {
    const ponEval = evaluateCallOption('pon', options.ponOptions[0], lastDiscard.tile);
    if (ponEval) {
      return { type: 'pon', tiles: options.ponOptions[0] };
    }
  }

  if (options.chiOptions.length > 0) {
    let bestChi: Tile[] | null = null;
    let bestChiSh = 99;
    for (let c = 0; c < options.chiOptions.length; c++) {
      const ce = evaluateCallOption('chi', options.chiOptions[c], lastDiscard.tile);
      if (ce && ce.shanten < bestChiSh) {
        bestChiSh = ce.shanten;
        bestChi = options.chiOptions[c];
      }
    }
    if (bestChi) {
      return { type: 'chi', tiles: bestChi };
    }
  }

  return { type: 'pass' };
}

// ============================================================================
// 4. Real-Time Discard Coach, Feedback Evaluator & Nanikiru Generator
// ============================================================================

export interface RecommendationResult {
  tile: Tile;
  shanten: number;
  ukeire: number;
  headline: string;
  targetYaku: string[];
}

export type DiscardGrade = 'optimal' | 'good' | 'improve';

export interface DiscardCandidateEval {
  tile: Tile;
  shanten: number;
  ukeire: number;
  ukeireTiles: Array<{ id: number; remain: number }>;
  score: number;
  isDora: boolean;
}

export interface DiscardFeedback {
  chosenTile: Tile;
  bestTile: Tile;
  grade: DiscardGrade;
  gradeLabel: string;
  chosenShanten: number;
  bestShanten: number;
  chosenUkeire: number;
  bestUkeire: number;
  chosenUkeireTiles: Array<{ id: number; remain: number }>;
  bestUkeireTiles: Array<{ id: number; remain: number }>;
  ukeireLoss: number;
  reason: string;
  targetYaku: string[];
  alternatives: DiscardCandidateEval[];
}

export interface PracticeSessionStats {
  totalDiscards: number;
  optimalCount: number;
  goodCount: number;
  totalUkeireLoss: number;
}

export interface NanikiruProblem {
  id: string;
  title: string;
  category: string;
  roundWindTileId: number;
  seatWindTileId: number;
  doraIndicator: Tile;
  hand: Tile[];
  tip: string;
  isRandom?: boolean;
}

export interface WaitTileDetail {
  tileId: number;
  remaining: number;
  hasRonYaku: boolean;
  hasTsumoYaku: boolean;
  hasAnyYaku: boolean;
}

export interface WaitPopupInfo {
  mode: 'discard_preview' | 'current_tenpai';
  discardTile?: Tile;
  waits: WaitTileDetail[];
  totalRemaining: number;
  isFuriten: boolean;
}

/**
 * Computes Mahjong Soul-style wait popup details (each waiting tile ID,
 * remaining unseen count, furiten status, and local ron/tsumo yaku validity).
 */
export function computeWaitDetails(
  state: GameState,
  seat: number,
  hand13: Tile[],
  opts?: {
    mode?: 'discard_preview' | 'current_tenpai';
    discardTile?: Tile;
    simulateRiichi?: boolean;
  },
): WaitPopupInfo | null {
  const player = state.players[seat];
  if (!player) return null;
  const expectedLen = 13 - 3 * player.melds.length;
  if (hand13.length !== expectedLen) return null;

  const waitIds = getWaitingTiles(hand13, player.melds);
  if (waitIds.length === 0) return null;

  const visible = getVisibleCounts(state, seat);
  const doraIndicators = getDoraIndicators(state);
  const seatWindTileId = getSeatWindTileId(state, seat);
  const roundWindTileId = getRoundWindTileId(state);
  const isRiichi = player.isRiichi || !!opts?.simulateRiichi;
  const isDealer = state.dealer === seat;
  const mode = opts?.mode ?? (opts?.discardTile ? 'discard_preview' : 'current_tenpai');

  const isDiscardWaitFuriten =
    opts?.discardTile !== undefined && waitIds.includes(opts.discardTile.id);
  const isFuriten =
    player.isTempFuriten ||
    player.isRiichiFuriten ||
    isDiscardWaitFuriten ||
    isDiscardFuriten(hand13, player.melds, player.discards);

  const waits: WaitTileDetail[] = [];
  let totalRemaining = 0;

  for (let i = 0; i < waitIds.length; i++) {
    const wid = waitIds[i];
    const remaining = Math.max(0, 4 - visible[wid]);
    totalRemaining += remaining;

    const syntheticWinTile: Tile = { id: wid, isRed: false, uid: 95000 + wid };
    const fullHand = hand13.concat([syntheticWinTile]);

    const ronScore = evaluateBestScore(fullHand, player.melds, syntheticWinTile, {
      isTsumo: false,
      isDealer,
      isRiichi,
      seatWindTileId,
      roundWindTileId,
      doraIndicators,
      honba: state.honba,
      riichiSticks: state.riichiSticks,
      rules: state.rules,
    });
    const tsumoScore = evaluateBestScore(fullHand, player.melds, syntheticWinTile, {
      isTsumo: true,
      isDealer,
      isRiichi,
      seatWindTileId,
      roundWindTileId,
      doraIndicators,
      honba: state.honba,
      riichiSticks: state.riichiSticks,
      rules: state.rules,
    });

    const hasRonYaku = ronScore !== null;
    const hasTsumoYaku = tsumoScore !== null;

    waits.push({
      tileId: wid,
      remaining,
      hasRonYaku,
      hasTsumoYaku,
      hasAnyYaku: hasRonYaku || hasTsumoYaku,
    });
  }

  return {
    mode,
    discardTile: opts?.discardTile,
    waits,
    totalRemaining,
    isFuriten,
  };
}

export function evaluateTargetYaku(hand: Tile[], meldCount: number): string[] {
  const yaku: string[] = [];
  const counts = toCounts(hand);

  let simpleCount = 0;
  let terminalCount = 0;
  let honorCount = 0;
  const suitCounts = [0, 0, 0];

  for (let i = 0; i < hand.length; i++) {
    const t = hand[i];
    if (isSimple(t.id)) simpleCount++;
    if (isTerminal(t.id)) terminalCount++;
    if (isHonor(t.id)) honorCount++;
    if (t.id < 9) suitCounts[0]++;
    else if (t.id < 18) suitCounts[1]++;
    else if (t.id < 27) suitCounts[2]++;
  }

  const total = hand.length;

  if (simpleCount >= total - 2 && terminalCount + honorCount <= 2) {
    yaku.push('断么九');
  }

  if (DRAGON_IDS.some((dId) => counts[dId] >= 2)) {
    yaku.push('役牌');
  }

  for (let s = 0; s < 3; s++) {
    if (suitCounts[s] >= 9 && honorCount === 0) {
      yaku.push('清一色');
      break;
    } else if (suitCounts[s] >= 7 && suitCounts[s] + honorCount >= total - 2) {
      yaku.push('混一色');
      break;
    }
  }

  if (meldCount === 0) {
    let pairCount = 0;
    for (let id = 0; id < 34; id++) {
      if (counts[id] >= 2) pairCount++;
    }
    if (pairCount >= 4) {
      yaku.push('七対子');
    }
  }

  if (meldCount === 0 && honorCount <= 1 && simpleCount >= 7) {
    if (!yaku.includes('平和')) {
      yaku.push('平和');
    }
  }

  if (meldCount === 0 && !yaku.includes('立直')) {
    yaku.unshift('立直');
  }

  return yaku.slice(0, 3);
}

interface DiscardEvalContext {
  meldCount: number;
  visibleCounts: Int8Array;
  doraIndicators: Tile[];
  seatWindId: number;
  roundWindId: number;
  state?: GameState;
  seat?: number;
}

function compareCandidateEval(a: DiscardCandidateEval, b: DiscardCandidateEval): number {
  if (a.shanten !== b.shanten) return a.shanten - b.shanten;
  if (a.ukeire !== b.ukeire) return b.ukeire - a.ukeire;
  return b.score - a.score;
}

function rankDiscardCandidates(
  hand: Tile[],
  candidatesPool: Tile[],
  ctx: DiscardEvalContext,
): DiscardCandidateEval[] {
  const handCounts = toCounts(hand);
  const evals: DiscardCandidateEval[] = [];

  for (let i = 0; i < candidatesPool.length; i++) {
    const t = candidatesPool[i];
    const id = t.id;

    handCounts[id]--;
    const res = calcUkeire(handCounts, ctx.meldCount, ctx.visibleCounts);
    const iso = isolationPenalty(id, handCounts);
    handCounts[id]++;

    const isDora = isTileDora(t, ctx.doraIndicators);
    let score = -res.shanten * 1000 + res.ukeire * 15 + iso;

    if (t.isRed) score -= 90;
    else if (isDora) score -= 60;

    if (id === ctx.seatWindId || id === ctx.roundWindId || DRAGON_IDS.includes(id)) {
      if (handCounts[id] >= 2) score -= 45;
    }

    if (ctx.state && typeof ctx.seat === 'number') {
      const safety = calcSafetyScore(ctx.state, ctx.seat, id, ctx.visibleCounts);
      if (safety > 0 && res.shanten >= 2) {
        score += safety * 0.12;
      }
    }

    evals.push({
      tile: t,
      shanten: res.shanten,
      ukeire: res.ukeire,
      ukeireTiles: res.tiles,
      score,
      isDora,
    });
  }

  evals.sort(compareCandidateEval);
  return evals;
}

function formatShantenText(shanten: number): string {
  return shanten === 0 ? '聴牌' : `${shanten}向聴`;
}

function buildDiscardReason(
  chosen: DiscardCandidateEval,
  best: DiscardCandidateEval,
  grade: DiscardGrade,
  handAfterBest: Tile[],
  meldCount: number,
  seatWindId: number,
  roundWindId: number,
): string {
  const chosenLabel = tileToLabel(chosen.tile);
  const bestLabel = tileToLabel(best.tile);

  if (grade === 'optimal') {
    if (chosen.shanten === 0) {
      return `${chosenLabel}切りで聴牌をキープし、待ち受け入れ最大の${chosen.ukeire}枚を確保できる最善打です。`;
    }
    if (isHonor(chosen.tile.id)) {
      return `孤立した字牌の${chosenLabel}を先に整理し、${formatShantenText(chosen.shanten)}・有効牌${chosen.ukeire}枚の最大効率を残す最善打です。`;
    }
    if (isTerminal(chosen.tile.id)) {
      return `使いにくい端牌の${chosenLabel}を払い、中張牌の伸びと有効牌${chosen.ukeire}枚を最大化する最善打です。`;
    }
    return `${chosenLabel}切りは${formatShantenText(chosen.shanten)}・有効牌${chosen.ukeire}枚で、手牌の形と打点バランスが最も良い選択です。`;
  }

  const shantenDiff = chosen.shanten - best.shanten;
  const ukeireDiff = best.ukeire - chosen.ukeire;

  if (shantenDiff > 0) {
    return `${chosenLabel}切りだと${formatShantenText(chosen.shanten)}へ後退してしまいます。${bestLabel}を切れば${formatShantenText(best.shanten)}（有効牌${best.ukeire}枚）を保てます。`;
  }

  if (ukeireDiff > 0) {
    const extraNote =
      chosen.isDora && !best.isDora
        ? `さらに${chosenLabel}はドラなので温存すると打点も伸びます。`
        : isHonor(best.tile.id)
          ? `孤立した${bestLabel}を先に払うと面子候補を広く残せます。`
          : '';
    return `${chosenLabel}切りは有効牌${chosen.ukeire}枚ですが、${bestLabel}切りなら${best.ukeire}枚（+${ukeireDiff}枚）に広がります。${extraNote}`;
  }

  if (chosen.isDora && !best.isDora) {
    return `受け入れ枚数は同じ${chosen.ukeire}枚ですが、ドラの${chosenLabel}を残して${bestLabel}を切る方が打点面で有利です。`;
  }

  const isChosenYakuhai =
    chosen.tile.id === seatWindId ||
    chosen.tile.id === roundWindId ||
    DRAGON_IDS.includes(chosen.tile.id);
  if (isChosenYakuhai && !isHonor(best.tile.id)) {
    return `受け入れは同じ${chosen.ukeire}枚ですが、役牌の${chosenLabel}を残して${bestLabel}を切ると役を付けやすくなります。`;
  }

  const yaku = evaluateTargetYaku(handAfterBest, meldCount);
  const yakuHint = yaku.length > 0 ? `（狙い役: ${yaku.join('・')}）` : '';
  return `受け入れは同じ${chosen.ukeire}枚ですが、孤立度の高い${bestLabel}を先に切る方が良形変化を広く残せます${yakuHint}。`;
}

function buildFeedbackFromRanked(
  hand: Tile[],
  meldCount: number,
  chosenTile: Tile,
  ranked: DiscardCandidateEval[],
  seatWindId: number,
  roundWindId: number,
): DiscardFeedback {
  const best = ranked[0];
  const chosen =
    ranked.find((c) => c.tile.uid === chosenTile.uid) ??
    ranked.find((c) => c.tile.id === chosenTile.id) ??
    best;

  const shantenDiff = chosen.shanten - best.shanten;
  const ukeireLoss = Math.max(0, best.ukeire - chosen.ukeire);

  let grade: DiscardGrade;
  let gradeLabel: string;
  if (
    chosen.tile.id === best.tile.id ||
    (shantenDiff === 0 && ukeireLoss === 0 && (!chosen.isDora || best.isDora) && best.score - chosen.score <= 8)
  ) {
    grade = 'optimal';
    gradeLabel = '最善打';
  } else if (shantenDiff === 0 && ukeireLoss <= 4 && !(chosen.isDora && !best.isDora)) {
    grade = 'good';
    gradeLabel = '悪くない選択';
  } else {
    grade = 'improve';
    gradeLabel = '改善の余地あり';
  }

  const handAfterBest = hand.filter((t) => t.uid !== best.tile.uid);
  const targetYaku = evaluateTargetYaku(handAfterBest, meldCount);
  const reason = buildDiscardReason(
    chosen,
    best,
    grade,
    handAfterBest,
    meldCount,
    seatWindId,
    roundWindId,
  );

  // Deduplicate top 3 alternatives by tile id (keeping best variant per tile id)
  const alternatives: DiscardCandidateEval[] = [];
  const seenIds = new Set<number>();
  for (let i = 0; i < ranked.length; i++) {
    const c = ranked[i];
    if (seenIds.has(c.tile.id)) continue;
    seenIds.add(c.tile.id);
    alternatives.push(c);
    if (alternatives.length >= 3) break;
  }

  return {
    chosenTile: chosen.tile,
    bestTile: best.tile,
    grade,
    gradeLabel,
    chosenShanten: chosen.shanten,
    bestShanten: best.shanten,
    chosenUkeire: chosen.ukeire,
    bestUkeire: best.ukeire,
    chosenUkeireTiles: chosen.ukeireTiles,
    bestUkeireTiles: best.ukeireTiles,
    ukeireLoss,
    reason,
    targetYaku,
    alternatives,
  };
}

export function recommendDiscard(
  state: GameState,
  seat = 0,
  allowedTiles?: Tile[],
): RecommendationResult | null {
  const player = state.players[seat];
  if (!player || player.hand.length < 2) return null;

  const candidatesPool = allowedTiles && allowedTiles.length > 0 ? allowedTiles : player.hand;
  if (candidatesPool.length === 0) return null;

  const ranked = rankDiscardCandidates(player.hand, candidatesPool, {
    meldCount: player.melds.length,
    visibleCounts: getVisibleCounts(state, seat),
    doraIndicators: getDoraIndicators(state),
    seatWindId: getSeatWindTileId(state, seat),
    roundWindId: getRoundWindTileId(state),
    state,
    seat,
  });

  if (ranked.length === 0) return null;
  const best = ranked[0];
  const targetYaku = evaluateTargetYaku(
    player.hand.filter((t) => t.uid !== best.tile.uid),
    player.melds.length,
  );

  const headline =
    best.shanten === 0
      ? `推奨: ${tileToLabel(best.tile)}（聴牌 · 待ち受け入れ ${best.ukeire}枚）`
      : `推奨: ${tileToLabel(best.tile)}（${best.shanten}向聴 · 有効牌 ${best.ukeire}枚）`;

  return {
    tile: best.tile,
    shanten: best.shanten,
    ukeire: best.ukeire,
    headline,
    targetYaku,
  };
}

export function evaluateDiscardFeedback(
  state: GameState,
  chosenTile: Tile,
  seat = 0,
  allowedTiles?: Tile[],
): DiscardFeedback | null {
  const player = state.players[seat];
  if (!player || player.hand.length < 2) return null;

  const candidatesPool = allowedTiles && allowedTiles.length > 0 ? allowedTiles : player.hand;
  if (candidatesPool.length === 0) return null;

  const seatWindId = getSeatWindTileId(state, seat);
  const roundWindId = getRoundWindTileId(state);
  const ranked = rankDiscardCandidates(player.hand, candidatesPool, {
    meldCount: player.melds.length,
    visibleCounts: getVisibleCounts(state, seat),
    doraIndicators: getDoraIndicators(state),
    seatWindId,
    roundWindId,
    state,
    seat,
  });

  if (ranked.length === 0) return null;
  return buildFeedbackFromRanked(
    player.hand,
    player.melds.length,
    chosenTile,
    ranked,
    seatWindId,
    roundWindId,
  );
}

export function evaluateHandDiscardFeedback(
  hand: Tile[],
  chosenTile: Tile,
  opts: {
    doraIndicators?: Tile[];
    seatWindTileId?: number;
    roundWindTileId?: number;
    meldCount?: number;
  } = {},
): DiscardFeedback | null {
  if (hand.length < 2) return null;
  const doraIndicators = opts.doraIndicators ?? [];
  const seatWindId = opts.seatWindTileId ?? 28;
  const roundWindId = opts.roundWindTileId ?? 27;
  const meldCount = opts.meldCount ?? 0;

  const visibleCounts = toCounts(hand);
  for (let i = 0; i < doraIndicators.length; i++) {
    const id = doraIndicators[i].id;
    if (visibleCounts[id] < 4) visibleCounts[id]++;
  }

  const ranked = rankDiscardCandidates(hand, hand, {
    meldCount,
    visibleCounts,
    doraIndicators,
    seatWindId,
    roundWindId,
  });

  if (ranked.length === 0) return null;
  return buildFeedbackFromRanked(hand, meldCount, chosenTile, ranked, seatWindId, roundWindId);
}

interface CuratedNanikiruSpec {
  id: string;
  title: string;
  category: string;
  roundWindTileId: number;
  seatWindTileId: number;
  doraCode: string;
  handCode: string;
  tip: string;
}

const CURATED_NANIKIRU_SPECS: CuratedNanikiruSpec[] = [
  {
    id: 'curated-01',
    title: '孤立字牌を払って最速聴牌',
    category: '基礎・聴牌',
    roundWindTileId: 27,
    seatWindTileId: 28,
    doraCode: '3m',
    handCode: '123m456m789p23s55s1z',
    tip: '完成した面子と両面待ちを崩さず、孤立した字牌から切るのが基本です。',
  },
  {
    id: 'curated-02',
    title: '両面ターツ vs ペンチャンターツ',
    category: 'ターツ選択',
    roundWindTileId: 27,
    seatWindTileId: 27,
    doraCode: '6p',
    handCode: '234m567p66m45p23s89s',
    tip: '12・89の辺張（ペンチャン）より、23や45の両面（リャンメン）を残すと受け入れ枚数が倍になります。',
  },
  {
    id: 'curated-03',
    title: '孤立した端牌と中張牌の比較',
    category: '牌効率',
    roundWindTileId: 27,
    seatWindTileId: 29,
    doraCode: '2s',
    handCode: '234m456p34s67s88m1m5p',
    tip: '1・9の端牌はくっつき候補が少ないため、3〜7の中張牌を優先して残します。',
  },
  {
    id: 'curated-04',
    title: 'ドラを活かした1向聴キープ',
    category: 'ドラ活用',
    roundWindTileId: 27,
    seatWindTileId: 28,
    doraCode: '4p',
    handCode: '345m234p5p78s45s99m1s',
    tip: '受け入れ枚数が同等なら、ドラ（表示牌の次の牌）を切らずに温存するのが高打点のコツです。',
  },
  {
    id: 'curated-05',
    title: 'タンヤオ・平和を逃さない一打',
    category: '役作り',
    roundWindTileId: 27,
    seatWindTileId: 30,
    doraCode: '7s',
    handCode: '234m456p345s67s55m9p',
    tip: '2〜8の数牌だけで組めば断么九（タンヤオ）と平和が狙え、鳴き・リーチどちらも柔軟に対応できます。',
  },
  {
    id: 'curated-06',
    title: '役牌の対子を活かした手組み',
    category: '役牌',
    roundWindTileId: 27,
    seatWindTileId: 28,
    doraCode: '1m',
    handCode: '234m567p23s78s55z9m4p',
    tip: '白・發・中や自風・場風の対子はポンしても1翻付くため、不要な端牌から先に整理します。',
  },
  {
    id: 'curated-07',
    title: 'カンチャンより両面を残す整理',
    category: 'ターツ選択',
    roundWindTileId: 27,
    seatWindTileId: 28,
    doraCode: '9p',
    handCode: '345m13p45p67s78s22m9s',
    tip: 'ブロック数が多いときは、1種4枚しか受け入れがない嵌張（カンチャン）より両面を優先して残します。',
  },
  {
    id: 'curated-08',
    title: '赤5ドラを残す牌効率',
    category: 'ドラ活用',
    roundWindTileId: 28,
    seatWindTileId: 27,
    doraCode: '8m',
    handCode: '234m406p345s67s77p1p',
    tip: '赤5は持っているだけで1翻アップ。赤5を含む順子・両面を崩さないように孤立牌を払います。',
  },
  {
    id: 'curated-09',
    title: '完全1向聴を作る端牌整理',
    category: '1向聴',
    roundWindTileId: 27,
    seatWindTileId: 29,
    doraCode: '5s',
    handCode: '234m56m45p67p78s33s9m',
    tip: 'すでに十分なターツが揃っている場面では、孤立端牌を切ると両面×両面の広い1向聴になります。',
  },
  {
    id: 'curated-10',
    title: 'シャンポンと両面の聴牌選択',
    category: '待ち選択',
    roundWindTileId: 28,
    seatWindTileId: 28,
    doraCode: '2m',
    handCode: '345m678p234s56s88m6s',
    tip: '対子が2組ある形でも、両面受けに固定できる牌を選べば最大の待ち枚数でリーチできます。',
  },
];

export function getCuratedNanikiruProblems(): NanikiruProblem[] {
  return CURATED_NANIKIRU_SPECS.map((spec, idx) => {
    const hand = parseTiles(spec.handCode).map((t, i) => ({
      ...t,
      uid: 50000 + idx * 100 + i,
    }));
    const doraIndicator = {
      ...parseTiles(spec.doraCode)[0],
      uid: 50000 + idx * 100 + 99,
    };
    return {
      id: spec.id,
      title: spec.title,
      category: spec.category,
      roundWindTileId: spec.roundWindTileId,
      seatWindTileId: spec.seatWindTileId,
      doraIndicator,
      hand,
      tip: spec.tip,
    };
  });
}

export function generateRandomNanikiruProblem(seed: number): NanikiruProblem {
  const rng = createMulberry32((seed >>> 0) || 1);
  let fallbackHand: Tile[] = [];
  let fallbackDora: Tile = { id: 0, isRed: false, uid: 99900 };

  for (let attempt = 0; attempt < 45; attempt++) {
    const deck = shuffleDeck(createFullDeck(true), rng);
    const rawHand = deck.slice(0, 14);
    const doraIndicator = deck[14];
    const standing = sortTiles(rawHand.slice(0, 13));
    const hand = [...standing, rawHand[13]];

    if (attempt === 0) {
      fallbackHand = hand;
      fallbackDora = doraIndicator;
    }

    const vis = toCounts(hand);
    if (vis[doraIndicator.id] < 4) vis[doraIndicator.id]++;
    const ranked = rankDiscardCandidates(hand, hand, {
      meldCount: 0,
      visibleCounts: vis,
      doraIndicators: [doraIndicator],
      seatWindId: 27 + (attempt % 4),
      roundWindId: 27,
    });

    if (ranked.length >= 4) {
      const best = ranked[0];
      const mid = ranked[Math.floor(ranked.length / 2)];
      if (best.shanten >= 0 && best.shanten <= 2 && best.ukeire >= 12 && (mid.shanten > best.shanten || best.ukeire - mid.ukeire >= 4)) {
        return {
          id: `random-${seed}-${attempt}`,
          title: best.shanten === 0 ? 'ランダム実戦（聴牌の1打）' : `ランダム実戦（${best.shanten}向聴の牌効率）`,
          category: 'ランダム出題',
          roundWindTileId: 27,
          seatWindTileId: 27 + (attempt % 4),
          doraIndicator,
          hand,
          tip: '孤立牌・ターツの強さ・ドラの扱いを総合して、最も受け入れの広い1枚を選びましょう。',
          isRandom: true,
        };
      }
    }
  }

  return {
    id: `random-${seed}`,
    title: 'ランダム実戦（配牌からの1打）',
    category: 'ランダム出題',
    roundWindTileId: 27,
    seatWindTileId: 28,
    doraIndicator: fallbackDora,
    hand: fallbackHand,
    tip: 'まずは孤立した字牌や端牌を整理し、面子になりやすい中張牌を残すのが基本です。',
    isRandom: true,
  };
}
