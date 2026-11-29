import {
  GameState,
  RoundResult,
  RoundWinner,
  Tile,
  canRiichiAnkan,
  getDoraIndicators,
  getRankings,
  getRemainingDraws,
  getRoundWindTileId,
  getSeatWindTileId,
  getUraDoraIndicators,
  getWaitingTiles,
  isDiscardFuriten,
  isMenzen,
  isNumberTile,
  sortTiles,
  startNewRound,
  toCounts,
} from './rules';
import { ScoreResult, YakuContext, evaluateBestScore } from './scoring';
import {
  ClaimAction,
  ClaimOptions,
  SelfAction,
  SelfLegalActions,
  SourceWorldPos,
  decideClaimAction,
  decideSelfAction,
} from './advisor';

// ============================================================================
// 1. Engine Event & Callback Types
// ============================================================================

export type HumanPromptPayload =
  | { type: 'self'; seat: number; legal: SelfLegalActions }
  | { type: 'claim'; seat: number; options: ClaimOptions };

export type VisualEvent =
  | { type: 'draw'; seat: number; tile: Tile; isRinshan?: boolean }
  | {
      type: 'discard';
      seat: number;
      tile: Tile;
      discardIndex: number;
      isRiichiDeclare: boolean;
      sourceWorldPos?: SourceWorldPos | null;
    }
  | { type: 'riichi_declare'; seat: number; isDoubleRiichi?: boolean }
  | { type: 'riichi'; seat: number; isDoubleRiichi?: boolean }
  | { type: 'call_banner'; label: string; seat: number; seats?: number[] }
  | { type: 'round_end'; result: RoundResult | null };

export interface RenderExtra {
  event?: string;
  seat?: number;
  from?: number;
  tile?: Tile;
  tileId?: number;
  isRiichiDeclare?: boolean;
  prompt?: 'self' | 'claim';
  result?: RoundResult | null;
}

export interface EngineCallbacks {
  headless?: boolean;
  cpuDelayMs?: number;
  isNoCallMode?: () => boolean;
  isAutoTsumogiri?: () => boolean;
  isPaused?: () => boolean;
  onRender?: (state: GameState, extra: RenderExtra) => void;
  onAnimate?: (event: VisualEvent, signal: AbortSignal | null) => Promise<void>;
  onCancelAnimations?: () => void;
  onHumanPrompt?: (
    state: GameState,
    prompt: HumanPromptPayload,
    resolve: (action: SelfAction | ClaimAction) => void,
  ) => void;
  onRoundEnd?: (state: GameState, result: RoundResult) => Promise<void> | void;
  onGameEnd?: (state: GameState) => void;
  onAiTiming?: (ms: number) => void;
}

// ============================================================================
// 2. Game Engine State Machine
// ============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type MatchTempo = 'normal' | 'fast';

export function getTempoDelayMs(tempo: MatchTempo): number {
  return tempo === 'fast' ? 95 : 220;
}

export class GameEngine {
  state: GameState;
  cb: EngineCallbacks;
  headless: boolean;
  cpuDelayMs: number;
  sessionId = 1;
  private _pendingResolve: ((action: SelfAction | ClaimAction) => void) | null = null;
  private _abortCtrl: AbortController | null =
    typeof AbortController !== 'undefined' ? new AbortController() : null;

  constructor(state: GameState, callbacks: EngineCallbacks = {}) {
    this.state = state;
    this.cb = callbacks;
    this.headless = !!callbacks.headless;
    this.cpuDelayMs =
      typeof callbacks.cpuDelayMs === 'number'
        ? callbacks.cpuDelayMs
        : this.headless
          ? 0
          : 220;
  }

  setTempo(tempo: MatchTempo): void {
    if (this.headless) return;
    this.cpuDelayMs = getTempoDelayMs(tempo);
  }

  stop(): void {
    this.sessionId++;
    if (this._abortCtrl) {
      try {
        this._abortCtrl.abort();
      } catch {
        // ignore abort error
      }
      this._abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    }
    if (typeof this.cb.onCancelAnimations === 'function') {
      this.cb.onCancelAnimations();
    }
    if (this._pendingResolve) {
      const r = this._pendingResolve;
      this._pendingResolve = null;
      r({ type: '__ABORT__' });
    }
  }

  isActive(sid: number): boolean {
    return this.sessionId === sid;
  }

  private async waitWhilePaused(sid: number): Promise<void> {
    if (this.headless || typeof this.cb.isPaused !== 'function') return;
    while (this.cb.isPaused() && this.isActive(sid)) {
      await sleep(60);
    }
  }

  emitRender(extra: RenderExtra = {}): void {
    if (!this.headless && typeof this.cb.onRender === 'function') {
      this.cb.onRender(this.state, extra);
    }
  }

  async emitVisualEvent(sid: number, event: VisualEvent): Promise<void> {
    if (this.headless || typeof this.cb.onAnimate !== 'function') return;
    if (!this.isActive(sid)) return;
    const signal = this._abortCtrl ? this._abortCtrl.signal : null;
    await this.cb.onAnimate(event, signal);
  }

  buildWinContext(
    seat: number,
    opts: {
      isTsumo?: boolean;
      isRinshan?: boolean;
      isChankan?: boolean;
      receivesBonus?: boolean;
    },
  ): YakuContext {
    const st = this.state;
    const p = st.players[seat];
    const isTsumo = !!opts.isTsumo;
    const rem = getRemainingDraws(st);
    const isDealer = seat === st.dealer;

    return {
      isTsumo,
      isDealer,
      isRiichi: p.isRiichi,
      isDoubleRiichi: p.isDoubleRiichi,
      ippatsu: p.ippatsu,
      isRinshan: !!opts.isRinshan,
      isChankan: !!opts.isChankan,
      isHaitei: isTsumo && rem === 0 && !opts.isRinshan,
      isHoutei: !isTsumo && rem === 0 && !opts.isChankan,
      isTenhou:
        isTsumo && isDealer && p.discards.length === 0 && !st.anyCallOccurred && p.melds.length === 0,
      isChiihou:
        isTsumo && !isDealer && p.discards.length === 0 && !st.anyCallOccurred && p.melds.length === 0,
      seatWindTileId: getSeatWindTileId(st, seat),
      roundWindTileId: getRoundWindTileId(st),
      doraIndicators: getDoraIndicators(st),
      uraDoraIndicators: getUraDoraIndicators(st),
      honba: st.honba,
      riichiSticks: st.riichiSticks,
      receivesBonus: opts.receivesBonus !== false,
      rules: st.rules,
    };
  }

  getSelfLegalActions(seat: number): SelfLegalActions {
    const st = this.state;
    const p = st.players[seat];
    const isFromCall = st.isFromCall;
    const rem = getRemainingDraws(st);
    const hand = p.hand;

    let discards: Tile[] = [];
    if (p.isRiichi && p.drawnTile) {
      discards = [p.drawnTile];
    } else if (isFromCall && st.lastDiscard) {
      const forbiddenId = st.lastDiscard.tile.id;
      discards = hand.filter((t) => t.id !== forbiddenId);
      if (discards.length === 0) discards = hand.slice();
    } else {
      discards = hand.slice();
    }

    let canTsumo = false;
    let tsumoScore: ScoreResult | null = null;
    if (!isFromCall && p.drawnTile) {
      const ctx = this.buildWinContext(seat, { isTsumo: true, isRinshan: st.isRinshan });
      tsumoScore = evaluateBestScore(hand, p.melds, p.drawnTile, ctx);
      if (tsumoScore) canTsumo = true;
    }

    const riichiDiscards: Tile[] = [];
    if (!isFromCall && !p.isRiichi && isMenzen(p) && p.score >= 1000 && rem >= 4) {
      for (let i = 0; i < hand.length; i++) {
        const t = hand[i];
        const subHand = hand.slice(0, i).concat(hand.slice(i + 1));
        const waits = getWaitingTiles(subHand, p.melds);
        if (waits.length > 0) {
          riichiDiscards.push(t);
        }
      }
    }

    const ankans: number[] = [];
    const kakans: number[] = [];
    if (!isFromCall && st.kanCount < 4 && rem > 0) {
      const counts = toCounts(hand);
      if (p.isRiichi) {
        if (p.drawnTile && canRiichiAnkan(hand, p.melds, p.drawnTile.id)) {
          ankans.push(p.drawnTile.id);
        }
      } else {
        for (let id = 0; id < 34; id++) {
          if (counts[id] === 4) ankans.push(id);
        }
        for (let m = 0; m < p.melds.length; m++) {
          if (p.melds[m].type === 'pon') {
            const pid = p.melds[m].tiles[0].id;
            if (counts[pid] >= 1) kakans.push(pid);
          }
        }
      }
    }

    return {
      discards,
      canTsumo,
      tsumoScore,
      riichiDiscards,
      ankans,
      kakans,
    };
  }

  getClaimOptionsForSeat(
    seat: number,
    discardSeat: number,
    discardTile: Tile,
    isChankan: boolean,
  ): ClaimOptions {
    const st = this.state;
    const p = st.players[seat];
    const rem = getRemainingDraws(st);

    let canRon = false;
    let ronScore: ScoreResult | null = null;
    const isFuriten =
      p.isTempFuriten ||
      p.isRiichiFuriten ||
      isDiscardFuriten(p.hand, p.melds, p.discards);

    if (!isFuriten) {
      const testHand = p.hand.concat([discardTile]);
      const ctx = this.buildWinContext(seat, { isTsumo: false, isChankan });
      ronScore = evaluateBestScore(testHand, p.melds, discardTile, ctx);
      if (ronScore) canRon = true;
    }

    if (isChankan) {
      return { canRon, ronScore, ponOptions: [], minkanOptions: [], chiOptions: [] };
    }

    const ponOptions: Tile[][] = [];
    const minkanOptions: Tile[][] = [];
    const chiOptions: Tile[][] = [];

    if (!p.isRiichi && rem > 0) {
      const sameTiles = p.hand.filter((t) => t.id === discardTile.id);
      if (sameTiles.length >= 2) {
        const nonRed = sameTiles.filter((t) => !t.isRed);
        const reds = sameTiles.filter((t) => t.isRed);
        if (nonRed.length >= 2) ponOptions.push([nonRed[0], nonRed[1]]);
        if (reds.length >= 1 && nonRed.length >= 1) ponOptions.push([reds[0], nonRed[0]]);
        if (ponOptions.length === 0) ponOptions.push([sameTiles[0], sameTiles[1]]);
      }

      if (sameTiles.length >= 3 && st.kanCount < 4) {
        minkanOptions.push([sameTiles[0], sameTiles[1], sameTiles[2]]);
      }

      if ((discardSeat + 1) % 4 === seat && isNumberTile(discardTile.id)) {
        const id = discardTile.id;
        const num = id % 9;
        const patterns: Array<[number, number]> = [];
        if (num >= 2) patterns.push([id - 2, id - 1]);
        if (num >= 1 && num <= 7) patterns.push([id - 1, id + 1]);
        if (num <= 6) patterns.push([id + 1, id + 2]);

        for (let pi = 0; pi < patterns.length; pi++) {
          const [aId, bId] = patterns[pi];
          let aTile: Tile | null = null;
          let bTile: Tile | null = null;
          for (let hi = 0; hi < p.hand.length; hi++) {
            if (!aTile && p.hand[hi].id === aId) aTile = p.hand[hi];
            if (!bTile && p.hand[hi].id === bId) bTile = p.hand[hi];
          }
          if (aTile && bTile) {
            const remaining = p.hand.filter(
              (t) => t.uid !== aTile!.uid && t.uid !== bTile!.uid,
            );
            const hasNonKuikae = remaining.some((t) => t.id !== discardTile.id);
            if (hasNonKuikae) {
              chiOptions.push([aTile, bTile]);
            }
          }
        }
      }
    }

    return {
      canRon,
      ronScore,
      ponOptions,
      minkanOptions,
      chiOptions,
    };
  }

  clearAllIppatsu(): void {
    for (let i = 0; i < 4; i++) {
      this.state.players[i].ippatsu = false;
      this.state.players[i].firstTurnUninterrupted = false;
    }
  }

  private waitHumanAction<T extends SelfAction | ClaimAction>(
    sid: number,
    prompt: HumanPromptPayload,
  ): Promise<T> {
    return new Promise((resolve) => {
      if (!this.isActive(sid)) {
        resolve({ type: '__ABORT__' } as T);
        return;
      }
      this._pendingResolve = resolve as (a: SelfAction | ClaimAction) => void;
      if (typeof this.cb.onHumanPrompt === 'function') {
        this.cb.onHumanPrompt(this.state, prompt, (action) => {
          if (this._pendingResolve === resolve) {
            this._pendingResolve = null;
            resolve(action as T);
          }
        });
      } else {
        this._pendingResolve = null;
        resolve({ type: 'pass' } as T);
      }
    });
  }

  async requestSelfAction(
    sid: number,
    seat: number,
    legal: SelfLegalActions,
  ): Promise<SelfAction> {
    await this.waitWhilePaused(sid);
    if (!this.isActive(sid)) return { type: '__ABORT__' };

    const p = this.state.players[seat];
    const autoTsumogiri = p.isRiichi && !legal.canTsumo && legal.ankans.length === 0;

    if (p.isHuman && !this.headless) {
      if (
        autoTsumogiri ||
        (this.cb.isAutoTsumogiri && this.cb.isAutoTsumogiri() && !legal.canTsumo)
      ) {
        await sleep(Math.min(this.cpuDelayMs, 160));
        await this.waitWhilePaused(sid);
        if (!this.isActive(sid)) return { type: '__ABORT__' };
        const tsTile = p.drawnTile || legal.discards[legal.discards.length - 1];
        return { type: 'discard', tile: tsTile };
      }
      return await this.waitHumanAction<SelfAction>(sid, { type: 'self', seat, legal });
    }

    if (this.cpuDelayMs > 0) {
      await sleep(this.cpuDelayMs);
      await this.waitWhilePaused(sid);
      if (!this.isActive(sid)) return { type: '__ABORT__' };
    }

    const t0 = Date.now();
    const act = decideSelfAction(this.state, seat, legal);
    const dt = Date.now() - t0;
    if (typeof this.cb.onAiTiming === 'function') this.cb.onAiTiming(dt);
    return act;
  }

  async requestClaimAction(
    sid: number,
    seat: number,
    options: ClaimOptions,
  ): Promise<ClaimAction> {
    await this.waitWhilePaused(sid);
    if (!this.isActive(sid)) return { type: '__ABORT__' };

    const p = this.state.players[seat];
    const hasAny =
      options.canRon ||
      options.ponOptions.length > 0 ||
      options.minkanOptions.length > 0 ||
      options.chiOptions.length > 0;
    if (!hasAny) return { type: 'pass' };

    if (p.isHuman && !this.headless) {
      if (this.cb.isNoCallMode && this.cb.isNoCallMode() && !options.canRon) {
        return { type: 'pass' };
      }
      return await this.waitHumanAction<ClaimAction>(sid, { type: 'claim', seat, options });
    }

    const t0 = Date.now();
    const act = decideClaimAction(this.state, seat, options);
    const dt = Date.now() - t0;
    if (typeof this.cb.onAiTiming === 'function') this.cb.onAiTiming(dt);
    return act;
  }

  applyTsumoWin(winnerSeat: number, scoreRes: ScoreResult): RoundResult {
    const st = this.state;
    const beforeScores = st.players.map((p) => p.score);
    const winner = st.players[winnerSeat];
    const pay = scoreRes.payment;

    for (let s = 0; s < 4; s++) {
      if (s === winnerSeat) continue;
      const delta = s === st.dealer ? pay.fromDealer : pay.fromNonDealer;
      st.players[s].score -= delta;
      winner.score += delta;
    }
    winner.score += pay.riichiBonus;
    st.riichiSticks = 0;

    return {
      type: 'win',
      winType: 'tsumo',
      winners: [
        {
          seat: winnerSeat,
          name: winner.name,
          hand: winner.hand.slice(),
          melds: winner.melds.slice(),
          winTile: winner.drawnTile,
          score: scoreRes,
        },
      ],
      loserSeat: -1,
      deltas: st.players.map((p, idx) => p.score - beforeScores[idx]),
      dealerKept: winnerSeat === st.dealer,
    };
  }

  applyRonWins(
    ronSeats: number[],
    loserSeat: number,
    winTile: Tile,
    isChankan: boolean,
  ): RoundResult {
    const st = this.state;
    const beforeScores = st.players.map((p) => p.score);
    ronSeats.sort(
      (a, b) => ((a - loserSeat + 4) % 4) - ((b - loserSeat + 4) % 4),
    );

    const winners: RoundWinner[] = [];
    let dealerWon = false;

    for (let i = 0; i < ronSeats.length; i++) {
      const wSeat = ronSeats[i];
      const receivesBonus = i === 0;
      const wp = st.players[wSeat];
      const testHand = wp.hand.concat([winTile]);
      const ctx = this.buildWinContext(wSeat, {
        isTsumo: false,
        isChankan,
        receivesBonus,
      });
      const scoreRes = evaluateBestScore(testHand, wp.melds, winTile, ctx);
      if (!scoreRes) continue;

      st.players[loserSeat].score -= scoreRes.payment.fromDiscard;
      wp.score += scoreRes.payment.fromDiscard + scoreRes.payment.riichiBonus;
      if (receivesBonus) {
        st.riichiSticks = 0;
      }
      if (wSeat === st.dealer) dealerWon = true;

      winners.push({
        seat: wSeat,
        name: wp.name,
        hand: testHand,
        melds: wp.melds.slice(),
        winTile,
        score: scoreRes,
      });
    }

    return {
      type: 'win',
      winType: isChankan ? 'chankan' : 'ron',
      winners,
      loserSeat,
      deltas: st.players.map((p, idx) => p.score - beforeScores[idx]),
      dealerKept: dealerWon,
    };
  }

  applyExhaustiveDraw(): RoundResult {
    const st = this.state;
    const tenpaiSeats: number[] = [];
    const notenSeats: number[] = [];
    const waitsBySeat: Record<number, number[]> = {};

    for (let s = 0; s < 4; s++) {
      const p = st.players[s];
      const waits = getWaitingTiles(p.hand, p.melds);
      waitsBySeat[s] = waits;
      if (waits.length > 0) tenpaiSeats.push(s);
      else notenSeats.push(s);
    }

    const deltas = [0, 0, 0, 0];
    if (tenpaiSeats.length > 0 && tenpaiSeats.length < 4) {
      const gain = 3000 / tenpaiSeats.length;
      const loss = 3000 / notenSeats.length;
      for (let t = 0; t < tenpaiSeats.length; t++) {
        st.players[tenpaiSeats[t]].score += gain;
        deltas[tenpaiSeats[t]] = gain;
      }
      for (let n = 0; n < notenSeats.length; n++) {
        st.players[notenSeats[n]].score -= loss;
        deltas[notenSeats[n]] = -loss;
      }
    }

    const dealerTenpai = tenpaiSeats.indexOf(st.dealer) !== -1;
    return {
      type: 'draw',
      reason: '荒牌流局',
      tenpaiSeats,
      notenSeats,
      waitsBySeat,
      deltas,
      dealerKept: dealerTenpai,
    };
  }

  advanceAfterRound(result: RoundResult): void {
    const st = this.state;
    const maxWind = st.rules.mode === 'tonpuu' ? 0 : 1;
    const isOorasu = st.roundWind === maxWind && st.roundNumber === 3;

    let hasTobi = false;
    if (st.rules.tobi) {
      for (let i = 0; i < 4; i++) {
        if (st.players[i].score < 0) {
          hasTobi = true;
          break;
        }
      }
    }

    let gameOver = hasTobi;

    if (!gameOver && isOorasu) {
      const rankings = getRankings(st);
      const dealerIsTop = rankings[0].seat === st.dealer;

      if (result.type === 'win') {
        if (!result.dealerKept) {
          gameOver = true;
        } else if (st.rules.agariYame && dealerIsTop) {
          gameOver = true;
        }
      } else {
        if (!result.dealerKept) {
          gameOver = true;
        } else if (st.rules.tenpaiYame && dealerIsTop) {
          gameOver = true;
        }
      }
    }

    if (gameOver) {
      if (st.riichiSticks > 0) {
        const finalRanks = getRankings(st);
        st.players[finalRanks[0].seat].score += st.riichiSticks * 1000;
        st.riichiSticks = 0;
      }
      st.gameOver = true;
      return;
    }

    if (result.type === 'draw') {
      st.honba++;
      if (!result.dealerKept) {
        st.dealer = (st.dealer + 1) % 4;
        st.roundNumber++;
        if (st.roundNumber >= 4) {
          st.roundNumber = 0;
          st.roundWind++;
        }
      }
    } else if (result.dealerKept) {
      st.honba++;
    } else {
      st.honba = 0;
      st.dealer = (st.dealer + 1) % 4;
      st.roundNumber++;
      if (st.roundNumber >= 4) {
        st.roundNumber = 0;
        st.roundWind++;
      }
    }

    if (st.roundWind > maxWind) {
      if (st.riichiSticks > 0) {
        const ranks = getRankings(st);
        st.players[ranks[0].seat].score += st.riichiSticks * 1000;
        st.riichiSticks = 0;
      }
      st.gameOver = true;
    }
  }

  async runRound(sid: number): Promise<RoundResult | null> {
    const st = this.state;
    startNewRound(st);
    this.emitRender({ event: 'round_start' });

    let roundResult: RoundResult | null = null;
    let guardSteps = 0;

    while (!st.roundOver && this.isActive(sid)) {
      if (++guardSteps > 500) {
        throw new Error('FSM infinite loop guard triggered');
      }

      if (st.phase === 'TURN_START') {
        st.canSelfKan = true;
        st.isFromCall = false;
        st.isRinshan = false;
        st.phase = 'DRAW';
      } else if (st.phase === 'DRAW') {
        if (getRemainingDraws(st) <= 0) {
          roundResult = this.applyExhaustiveDraw();
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }
        const pDraw = st.players[st.turn];
        const drawn = st.wall[st.drawCursor++];
        pDraw.drawnTile = drawn;
        pDraw.hand.push(drawn);
        st.phase = 'SELF_ACTION_WAIT';
        this.emitRender({ event: 'draw', seat: st.turn });
        await this.emitVisualEvent(sid, { type: 'draw', seat: st.turn, tile: drawn });
        if (!this.isActive(sid)) return null;
      } else if (st.phase === 'RINSHAN_DRAW') {
        const pRin = st.players[st.turn];
        const rinTile = st.deadWall[st.kanCount];
        st.kanCount++;
        st.drawLimit--;
        st.isRinshan = true;
        st.isFromCall = false;
        pRin.drawnTile = rinTile;
        pRin.hand.push(rinTile);
        st.phase = 'SELF_ACTION_WAIT';
        this.emitRender({ event: 'rinshan_draw', seat: st.turn });
        await this.emitVisualEvent(sid, {
          type: 'draw',
          seat: st.turn,
          tile: rinTile,
          isRinshan: true,
        });
        if (!this.isActive(sid)) return null;
      } else if (st.phase === 'SELF_ACTION_WAIT') {
        const seat = st.turn;
        const player = st.players[seat];
        const legal = this.getSelfLegalActions(seat);
        const action = await this.requestSelfAction(sid, seat, legal);
        if (!this.isActive(sid) || action.type === '__ABORT__') return null;

        if (action.type === 'tsumo' && legal.canTsumo && legal.tsumoScore) {
          await this.emitVisualEvent(sid, { type: 'call_banner', label: 'ツモ', seat });
          if (!this.isActive(sid)) return null;
          roundResult = this.applyTsumoWin(seat, legal.tsumoScore);
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }

        if (action.type === 'ankan' && legal.ankans.indexOf(action.tileId) !== -1) {
          const kanTiles = player.hand.filter((t) => t.id === action.tileId);
          player.hand = sortTiles(player.hand.filter((t) => t.id !== action.tileId));
          player.drawnTile = null;
          player.melds.push({ type: 'ankan', tiles: kanTiles, calledTile: null, from: seat });
          st.anyCallOccurred = true;
          this.clearAllIppatsu();
          st.phase = 'RINSHAN_DRAW';
          this.emitRender({ event: 'ankan', seat, tileId: action.tileId });
          await this.emitVisualEvent(sid, { type: 'call_banner', label: 'カン', seat });
          if (!this.isActive(sid)) return null;
          continue;
        }

        if (action.type === 'kakan' && legal.kakans.indexOf(action.tileId) !== -1) {
          let addIdx = -1;
          for (let ki = 0; ki < player.hand.length; ki++) {
            if (player.hand[ki].id === action.tileId) {
              addIdx = ki;
              break;
            }
          }
          const addTile = player.hand.splice(addIdx, 1)[0];
          player.hand = sortTiles(player.hand);
          player.drawnTile = null;
          for (let mi = 0; mi < player.melds.length; mi++) {
            if (player.melds[mi].type === 'pon' && player.melds[mi].tiles[0].id === action.tileId) {
              player.melds[mi].type = 'kakan';
              player.melds[mi].tiles.push(addTile);
              break;
            }
          }
          st.lastDiscard = { seat, tile: addTile, isRiichiDeclare: false, isKakan: true };
          st.phase = 'CHANKAN_CHECK';
          this.emitRender({ event: 'kakan', seat, tile: addTile });
          await this.emitVisualEvent(sid, { type: 'call_banner', label: 'カン', seat });
          if (!this.isActive(sid)) return null;
          continue;
        }

        const isRiichiDecl =
          action.type === 'riichi' &&
          legal.riichiDiscards.some((t) => t.uid === action.tile.uid);
        let chosenTile =
          (action.type === 'discard' || action.type === 'riichi') && action.tile
            ? action.tile
            : legal.discards[0];
        let hIdx = -1;
        for (let di = 0; di < player.hand.length; di++) {
          if (player.hand[di].uid === chosenTile.uid) {
            hIdx = di;
            break;
          }
        }
        if (hIdx === -1) {
          chosenTile = legal.discards[0];
          hIdx = player.hand.indexOf(chosenTile);
        }

        const isTsumogiri = !!(player.drawnTile && player.drawnTile.uid === chosenTile.uid);
        player.hand.splice(hIdx, 1);
        player.hand = sortTiles(player.hand);
        player.drawnTile = null;

        if (player.isRiichi) {
          player.ippatsu = false;
        }

        const isSideways = isRiichiDecl || !!player.riichiSidewaysPending;
        if (player.riichiSidewaysPending) player.riichiSidewaysPending = false;

        const discardIndex = player.discards.length;
        const sourceWorldPos =
          (action.type === 'discard' || action.type === 'riichi')
            ? action.sourceWorldPos || null
            : null;

        if (isRiichiDecl) {
          const isDoubleRiichi = player.discards.length === 0 && !st.anyCallOccurred;
          await this.emitVisualEvent(sid, {
            type: 'riichi_declare',
            seat,
            isDoubleRiichi,
          });
          if (!this.isActive(sid)) return null;
        }

        this.emitRender({ event: 'discard_flight_start', seat, tile: chosenTile });

        await this.emitVisualEvent(sid, {
          type: 'discard',
          seat,
          tile: chosenTile,
          discardIndex,
          isRiichiDeclare: isSideways,
          sourceWorldPos,
        });
        if (!this.isActive(sid)) return null;

        player.discards.push({
          tile: chosenTile,
          isTsumogiri,
          isRiichiDeclare: isSideways,
          calledBy: null,
        });
        st.discardSequence.push({
          seat,
          tileId: chosenTile.id,
          roundDiscardIdx: st.discardSequence.length,
        });
        st.lastDiscard = {
          seat,
          tile: chosenTile,
          index: discardIndex,
          isRiichiDeclare: isRiichiDecl,
          isSideways,
          isKakan: false,
        };
        st.isFromCall = false;
        st.isRinshan = false;
        st.phase = 'DISCARD_CLAIM_CHECK';
        this.emitRender({ event: 'discard', seat, tile: chosenTile, isRiichiDeclare: isRiichiDecl });
      } else if (st.phase === 'CHANKAN_CHECK' && st.lastDiscard) {
        const kSeat = st.lastDiscard.seat;
        const kTile = st.lastDiscard.tile;
        const chankanRons: number[] = [];
        for (let cs = 1; cs <= 3; cs++) {
          const tSeat = (kSeat + cs) % 4;
          const cOpt = this.getClaimOptionsForSeat(tSeat, kSeat, kTile, true);
          if (!cOpt.canRon) continue;
          const cAct = await this.requestClaimAction(sid, tSeat, cOpt);
          if (!this.isActive(sid) || cAct.type === '__ABORT__') return null;
          if (cAct.type === 'ron') {
            chankanRons.push(tSeat);
          } else {
            if (st.players[tSeat].isRiichi) st.players[tSeat].isRiichiFuriten = true;
            else st.players[tSeat].isTempFuriten = true;
          }
        }
        if (chankanRons.length > 0) {
          await this.emitVisualEvent(sid, {
            type: 'call_banner',
            label: 'ロン',
            seat: chankanRons[0],
            seats: chankanRons.slice(),
          });
          if (!this.isActive(sid)) return null;
          roundResult = this.applyRonWins(chankanRons, kSeat, kTile, true);
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
        } else {
          st.anyCallOccurred = true;
          this.clearAllIppatsu();
          st.phase = 'RINSHAN_DRAW';
        }
      } else if (st.phase === 'DISCARD_CLAIM_CHECK' && st.lastDiscard) {
        const dSeat = st.lastDiscard.seat;
        const dTile = st.lastDiscard.tile;
        const dIndex = st.lastDiscard.index ?? 0;
        const wasRiichiDecl = st.lastDiscard.isRiichiDeclare;
        const wasSideways = !!st.lastDiscard.isSideways;

        const claimResponses: Array<{
          seat: number;
          resp: ClaimAction;
          opts: ClaimOptions;
        }> = [];

        for (let offset = 1; offset <= 3; offset++) {
          const oSeat = (dSeat + offset) % 4;
          const opts = this.getClaimOptionsForSeat(oSeat, dSeat, dTile, false);
          const hasAnyOpt =
            opts.canRon ||
            opts.ponOptions.length > 0 ||
            opts.minkanOptions.length > 0 ||
            opts.chiOptions.length > 0;
          if (!hasAnyOpt) continue;

          const resp = await this.requestClaimAction(sid, oSeat, opts);
          if (!this.isActive(sid) || resp.type === '__ABORT__') return null;

          if (opts.canRon && resp.type !== 'ron') {
            if (st.players[oSeat].isRiichi) st.players[oSeat].isRiichiFuriten = true;
            else st.players[oSeat].isTempFuriten = true;
          }
          claimResponses.push({ seat: oSeat, resp, opts });
        }

        const ronSeats = claimResponses
          .filter((c) => c.resp.type === 'ron' && c.opts.canRon)
          .map((c) => c.seat);

        if (ronSeats.length > 0) {
          await this.emitVisualEvent(sid, {
            type: 'call_banner',
            label: 'ロン',
            seat: ronSeats[0],
            seats: ronSeats.slice(),
          });
          if (!this.isActive(sid)) return null;
          roundResult = this.applyRonWins(ronSeats, dSeat, dTile, false);
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }

        const discarder = st.players[dSeat];
        discarder.isTempFuriten = false;
        if (wasRiichiDecl) {
          discarder.score -= 1000;
          st.riichiSticks++;
          discarder.isRiichi = true;
          discarder.ippatsu = true;
          discarder.riichiDiscardsSnapshot = st.discardSequence.length;
          if (discarder.discards.length === 1 && !st.anyCallOccurred) {
            discarder.isDoubleRiichi = true;
          }
          this.emitRender({ event: 'riichi_confirmed', seat: dSeat });
          await this.emitVisualEvent(sid, {
            type: 'riichi',
            seat: dSeat,
            isDoubleRiichi: discarder.isDoubleRiichi,
          });
          if (!this.isActive(sid)) return null;
        }

        let ponOrKan: { seat: number; resp: ClaimAction } | null = null;
        let chiClaim: { seat: number; resp: ClaimAction } | null = null;
        for (let cr = 0; cr < claimResponses.length; cr++) {
          const item = claimResponses[cr];
          if ((item.resp.type === 'pon' || item.resp.type === 'minkan') && !ponOrKan) {
            ponOrKan = item;
          } else if (item.resp.type === 'chi' && !chiClaim) {
            chiClaim = item;
          }
        }

        const chosenClaim = ponOrKan || chiClaim;
        if (
          chosenClaim &&
          (chosenClaim.resp.type === 'pon' ||
            chosenClaim.resp.type === 'minkan' ||
            chosenClaim.resp.type === 'chi')
        ) {
          const cSeat = chosenClaim.seat;
          const cPlayer = st.players[cSeat];
          const cType = chosenClaim.resp.type;
          const consume = chosenClaim.resp.tiles;
          const uids: Record<number, boolean> = {};
          for (let u = 0; u < consume.length; u++) uids[consume[u].uid] = true;
          cPlayer.hand = sortTiles(cPlayer.hand.filter((t) => !uids[t.uid]));
          cPlayer.melds.push({
            type: cType,
            tiles: sortTiles(consume.concat([dTile])),
            calledTile: dTile,
            from: dSeat,
          });
          discarder.discards[dIndex].calledBy = cSeat;
          if (wasSideways) {
            discarder.riichiSidewaysPending = true;
          }

          st.anyCallOccurred = true;
          this.clearAllIppatsu();
          st.turn = cSeat;
          if (cType === 'minkan') {
            st.phase = 'RINSHAN_DRAW';
          } else {
            st.isFromCall = true;
            st.phase = 'SELF_ACTION_WAIT';
          }
          const callLabel = cType === 'pon' ? 'ポン' : cType === 'chi' ? 'チー' : 'カン';
          this.emitRender({ event: cType, seat: cSeat, from: dSeat, tile: dTile });
          await this.emitVisualEvent(sid, {
            type: 'call_banner',
            label: callLabel,
            seat: cSeat,
          });
          if (!this.isActive(sid)) return null;
        } else {
          st.turn = (dSeat + 1) % 4;
          st.phase = 'TURN_START';
        }
      }
    }

    if (!this.isActive(sid) || !roundResult) return null;

    st.lastRoundResult = roundResult;
    this.advanceAfterRound(roundResult);
    this.emitRender({ event: 'round_end', result: roundResult });
    await this.emitVisualEvent(sid, { type: 'round_end', result: roundResult });
    if (!this.isActive(sid)) return null;

    if (typeof this.cb.onRoundEnd === 'function') {
      await this.cb.onRoundEnd(st, roundResult);
    }

    return roundResult;
  }

  async runGame(): Promise<GameState> {
    const sid = this.sessionId;
    let guardRounds = 0;
    while (!this.state.gameOver && this.isActive(sid)) {
      if (++guardRounds > 120) {
        throw new Error('Game round limit guard triggered');
      }
      await this.runRound(sid);
    }
    if (this.isActive(sid) && typeof this.cb.onGameEnd === 'function') {
      this.cb.onGameEnd(this.state);
    }
    return this.state;
  }
}

// ============================================================================
// 6. Web Audio Procedural Foley & Parlor Sound Synthesis
// ============================================================================

class MahjongAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private volume = 0.78;
  private noiseBuffer: AudioBuffer | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private cinematicBus: GainNode | null = null;

  private ensureContext(): { ctx: AudioContext; out: AudioNode } | null {
    if (this.muted || this.volume <= 0.001 || typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-8, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(8, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(12, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.14, this.ctx.currentTime);
        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume();
      } catch {
        // ignore
      }
    }
    if (!this.masterGain) {
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
      if (this.compressor) {
        this.masterGain.connect(this.compressor);
      } else {
        this.masterGain.connect(this.ctx.destination);
      }
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  /**
   * Fade out any currently-ringing dramatic cinematic SFX over 50ms and allocate
   * a fresh sub-bus so high-priority events (e.g., Riichi -> immediate Ron) stay clean.
   */
  private acquireCinematicBus(c: AudioContext, masterOut: AudioNode): GainNode {
    const now = c.currentTime;
    if (this.cinematicBus) {
      const oldBus = this.cinematicBus;
      try {
        oldBus.gain.cancelScheduledValues(now);
        oldBus.gain.setValueAtTime(Math.max(oldBus.gain.value, 0.0001), now);
        oldBus.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
        window.setTimeout(() => {
          try {
            oldBus.disconnect();
          } catch {
            // ignore
          }
        }, 70);
      } catch {
        // ignore
      }
    }
    const fresh = c.createGain();
    fresh.gain.setValueAtTime(1, now);
    fresh.connect(masterOut);
    this.cinematicBus = fresh;
    return fresh;
  }

  stopCinematicSfx(): void {
    if (!this.ctx || !this.cinematicBus) return;
    const now = this.ctx.currentTime;
    const oldBus = this.cinematicBus;
    this.cinematicBus = null;
    try {
      oldBus.gain.cancelScheduledValues(now);
      oldBus.gain.setValueAtTime(Math.max(oldBus.gain.value, 0.0001), now);
      oldBus.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      window.setTimeout(() => {
        try {
          oldBus.disconnect();
        } catch {
          // ignore
        }
      }, 70);
    } catch {
      // ignore
    }
  }

  unlock(): void {
    const res = this.ensureContext();
    if (res && res.ctx.state === 'suspended') {
      try {
        void res.ctx.resume();
      } catch {
        // ignore
      }
    }
  }

  private getNoiseBuffer(c: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === c.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(c.sampleRate * 0.14);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  playHoverTick(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1750 + Math.random() * 140, now);
    o.frequency.exponentialRampToValueAtTime(1180, now + 0.015);
    const g = c.createGain();
    g.gain.setValueAtTime(0.026, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.018);
    o.connect(g);
    g.connect(out);
    o.start(now);
    o.stop(now + 0.02);
  }

  /** Soft velvet-brush + subtle tile-finger tap on draw */
  playDraw(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650 * jitter, now);
    bp.Q.setValueAtTime(1.4, now);
    const gNoise = c.createGain();
    gNoise.gain.setValueAtTime(0.001, now);
    gNoise.gain.linearRampToValueAtTime(0.07, now + 0.014);
    gNoise.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
    src.connect(bp);
    bp.connect(gNoise);
    gNoise.connect(out);
    src.start(now);
    src.stop(now + 0.06);

    const tap = c.createOscillator();
    tap.type = 'triangle';
    tap.frequency.setValueAtTime(980 * jitter, now + 0.012);
    tap.frequency.exponentialRampToValueAtTime(640 * jitter, now + 0.036);
    const gTap = c.createGain();
    gTap.gain.setValueAtTime(0.055, now + 0.012);
    gTap.gain.exponentialRampToValueAtTime(0.0008, now + 0.042);
    tap.connect(gTap);
    gTap.connect(out);
    tap.start(now + 0.012);
    tap.stop(now + 0.046);
  }

  /** Layered porcelain-resin tile clack + felt thump with subtle micro-variation */
  playDiscard(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const jitter = 1 + (Math.random() * 0.09 - 0.045);

    // Layer 1: Hard crisp porcelain click (3.0-4.4kHz bandpass transient)
    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3550 * jitter, now);
    bp.Q.setValueAtTime(2.6, now);
    const g1 = c.createGain();
    g1.gain.setValueAtTime(0.36, now);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.011);
    src.connect(bp);
    bp.connect(g1);
    g1.connect(out);
    src.start(now);
    src.stop(now + 0.014);

    // Layer 2: Dense tile body resonance (1.2kHz -> 820Hz)
    const oscTile = c.createOscillator();
    oscTile.type = 'triangle';
    oscTile.frequency.setValueAtTime(1240 * jitter, now);
    oscTile.frequency.exponentialRampToValueAtTime(810 * jitter, now + 0.028);
    const g2 = c.createGain();
    g2.gain.setValueAtTime(0.21, now);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.034);
    oscTile.connect(g2);
    g2.connect(out);
    oscTile.start(now);
    oscTile.stop(now + 0.038);

    // Layer 3: Felt mat wooden core low thump (210Hz -> 128Hz)
    const oscMat = c.createOscillator();
    oscMat.type = 'sine';
    oscMat.frequency.setValueAtTime(215 * jitter, now);
    oscMat.frequency.exponentialRampToValueAtTime(126 * jitter, now + 0.052);
    const g3 = c.createGain();
    g3.gain.setValueAtTime(0.28, now);
    g3.gain.exponentialRampToValueAtTime(0.001, now + 0.058);
    oscMat.connect(g3);
    g3.connect(out);
    oscMat.start(now);
    oscMat.stop(now + 0.062);
  }

  /** Stage 1 Riichi declaration: deep taiko thump + sharp call accent */
  playRiichiDeclare(isDoubleRiichi = false): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, isDoubleRiichi ? 0.85 : 0.72, isDoubleRiichi ? 112 : 126);
    if (isDoubleRiichi) {
      this.synthTaikoOn(c, bus, now + 0.13, 0.88, 98);
    }

    // Crisp metallic suzu / kane glint (D5 + A5 + D6 harmonic shimmer)
    const tones = isDoubleRiichi ? [587.33, 880.0, 1174.66] : [587.33, 880.0];
    for (let i = 0; i < tones.length; i++) {
      const t = now + 0.03 + i * 0.055;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(tones[i], t);
      const oHarm = c.createOscillator();
      oHarm.type = 'triangle';
      oHarm.frequency.setValueAtTime(tones[i] * 2.01, t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.34);
      const gH = c.createGain();
      gH.gain.setValueAtTime(0.045, t);
      gH.gain.exponentialRampToValueAtTime(0.0008, t + 0.18);
      o.connect(g);
      oHarm.connect(gH);
      g.connect(bus);
      gH.connect(bus);
      o.start(t);
      oHarm.start(t);
      o.stop(t + 0.36);
      oHarm.stop(t + 0.2);
    }
  }

  /** Stage 2 Riichi confirmation: tenbou stick snap on felt + resonant golden fifth */
  playRiichi(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;

    // Tenbou stick snap
    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const hp = c.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2950, now);
    hp.Q.setValueAtTime(3.4, now);
    const gSnap = c.createGain();
    gSnap.gain.setValueAtTime(0.34, now);
    gSnap.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    src.connect(hp);
    hp.connect(gSnap);
    gSnap.connect(out);
    src.start(now);
    src.stop(now + 0.032);

    // Subtle secondary body clink of the tenbou stick landing
    const clink = c.createOscillator();
    clink.type = 'triangle';
    clink.frequency.setValueAtTime(1480, now + 0.01);
    clink.frequency.exponentialRampToValueAtTime(920, now + 0.055);
    const gClink = c.createGain();
    gClink.gain.setValueAtTime(0.14, now + 0.01);
    gClink.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    clink.connect(gClink);
    gClink.connect(out);
    clink.start(now + 0.01);
    clink.stop(now + 0.065);

    // Warm resonant harmonic fifth (A5) confirmation bell
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(880.0, now + 0.03);
    const g = c.createGain();
    g.gain.setValueAtTime(0.11, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);
    o.connect(g);
    g.connect(out);
    o.start(now + 0.03);
    o.stop(now + 0.32);
  }

  /** Dry wooden hyoshigi-like clack for Pon / Chi / Kan */
  playCall(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;

    const partials = [
      { f: 1460, amp: 0.22, decay: 0.055 },
      { f: 2240, amp: 0.15, decay: 0.042 },
      { f: 700, amp: 0.13, decay: 0.075 },
    ];
    for (const p of partials) {
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(p.f, now);
      o.frequency.exponentialRampToValueAtTime(p.f * 0.92, now + p.decay);
      const g = c.createGain();
      g.gain.setValueAtTime(p.amp, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + p.decay);
      o.connect(g);
      g.connect(out);
      o.start(now);
      o.stop(now + p.decay + 0.01);
    }

    const src = c.createBufferSource();
    src.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2450, now);
    bp.Q.setValueAtTime(2.0, now);
    const gn = c.createGain();
    gn.gain.setValueAtTime(0.24, now);
    gn.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    src.connect(bp);
    bp.connect(gn);
    gn.connect(out);
    src.start(now);
    src.stop(now + 0.022);
  }

  /** Phase 1 Ron / Tsumo immediate dramatic impact strike */
  playWinImpact(kind: 'ron' | 'tsumo', isDealIn = false): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    if (isDealIn) {
      // Heavy solemn dark taiko drop + tense minor second shimmer
      this.synthTaikoOn(c, bus, now, 0.95, 92);
      this.synthTaikoOn(c, bus, now + 0.18, 0.72, 74);
      const dreadFreqs = [220.0, 233.08];
      for (const f of dreadFreqs) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f, now + 0.02);
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(520, now + 0.02);
        lp.frequency.exponentialRampToValueAtTime(180, now + 0.55);
        const g = c.createGain();
        g.gain.setValueAtTime(0.09, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.58);
        o.connect(lp);
        lp.connect(g);
        g.connect(bus);
        o.start(now + 0.02);
        o.stop(now + 0.6);
      }
      return;
    }

    if (kind === 'ron') {
      // Sharp shamisen/hyoshigi crack + booming taiko hit
      this.synthTaikoOn(c, bus, now, 0.9, 118);
      const crack = c.createBufferSource();
      crack.buffer = this.getNoiseBuffer(c);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2100, now);
      bp.Q.setValueAtTime(1.8, now);
      const gc = c.createGain();
      gc.gain.setValueAtTime(0.32, now);
      gc.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      crack.connect(bp);
      bp.connect(gc);
      gc.connect(bus);
      crack.start(now);
      crack.stop(now + 0.055);

      const chord = [587.33, 880.0];
      for (const f of chord) {
        const o = c.createOscillator();
        o.type = 'triangle';
        o.frequency.setValueAtTime(f, now + 0.02);
        const g = c.createGain();
        g.gain.setValueAtTime(0.14, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
        o.connect(g);
        g.connect(bus);
        o.start(now + 0.02);
        o.stop(now + 0.36);
      }
    } else {
      // Tsumo: resonant taiko + luminous rising koto arpeggio
      this.synthTaikoOn(c, bus, now, 0.82, 128);
      const notes = [440.0, 587.33, 783.99, 1174.66];
      for (let i = 0; i < notes.length; i++) {
        const t = now + 0.03 + i * 0.045;
        const o = c.createOscillator();
        o.type = 'triangle';
        o.frequency.setValueAtTime(notes[i], t);
        const g = c.createGain();
        g.gain.setValueAtTime(0.13, t);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);
        o.connect(g);
        g.connect(bus);
        o.start(t);
        o.stop(t + 0.34);
      }
    }
  }

  /** Crisp porcelain flip sound for Riichi Ura-Dora reveal */
  playUraFlip(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1046.5, now);
    o.frequency.exponentialRampToValueAtTime(1567.98, now + 0.09);
    const g = c.createGain();
    g.gain.setValueAtTime(0.085, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    o.connect(g);
    g.connect(out);
    o.start(now);
    o.stop(now + 0.17);
  }

  /** Subtle ceremonial chime when a new round opens */
  playRoundStart(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const notes = [440, 659.25];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.07;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(notes[i], t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.075, t);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.34);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + 0.36);
    }
  }

  /** Crisp incremental koto-pluck tick for sequential yaku reveal */
  playYakuStep(stepIndex = 0): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const now = c.currentTime;
    const scale = [587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66];
    const freq = scale[Math.min(stepIndex, scale.length - 1)];

    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, now);
    const g = c.createGain();
    g.gain.setValueAtTime(0.095, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
    o.connect(g);
    g.connect(out);
    o.start(now);
    o.stop(now + 0.15);
  }

  /** Warm Japanese pentatonic pluck cadence for standard wins */
  playWin(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;
    this.synthTaikoOn(c, bus, now, 0.48, 128);
    const notes = [587.33, 659.25, 880.0, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      const t = now + 0.04 + i * 0.075;
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(notes[i], t);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2800, t);
      lp.frequency.exponentialRampToValueAtTime(900, t + 0.32);
      const g = c.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.34);
      o.connect(lp);
      lp.connect(g);
      g.connect(bus);
      o.start(t);
      o.stop(t + 0.36);
    }
  }

  /** Multi-layered Taiko drum optimized for both studio headphones and small laptop speakers */
  private synthTaikoOn(
    c: AudioContext,
    target: AudioNode,
    atTime: number,
    volume = 0.6,
    basePitch = 122,
  ): void {
    // Layer 1: Low chest body resonance (sub/low sweep)
    const low = c.createOscillator();
    low.type = 'sine';
    low.frequency.setValueAtTime(basePitch, atTime);
    low.frequency.exponentialRampToValueAtTime(Math.max(42, basePitch * 0.38), atTime + 0.32);
    const gLow = c.createGain();
    gLow.gain.setValueAtTime(volume * 0.78, atTime);
    gLow.gain.exponentialRampToValueAtTime(0.0008, atTime + 0.52);
    low.connect(gLow);
    gLow.connect(target);
    low.start(atTime);
    low.stop(atTime + 0.55);

    // Layer 2: Mid-low harmonic warmth (150-230Hz) so small laptop/tablet speakers feel rich punch
    const mid = c.createOscillator();
    mid.type = 'triangle';
    mid.frequency.setValueAtTime(basePitch * 1.82, atTime);
    mid.frequency.exponentialRampToValueAtTime(basePitch * 1.18, atTime + 0.16);
    const lpMid = c.createBiquadFilter();
    lpMid.type = 'lowpass';
    lpMid.frequency.setValueAtTime(620, atTime);
    const gMid = c.createGain();
    gMid.gain.setValueAtTime(volume * 0.42, atTime);
    gMid.gain.exponentialRampToValueAtTime(0.0008, atTime + 0.24);
    mid.connect(lpMid);
    lpMid.connect(gMid);
    gMid.connect(target);
    mid.start(atTime);
    mid.stop(atTime + 0.26);

    // Layer 3: Bachi stick skin slap transient (bandpass noise)
    const slap = c.createBufferSource();
    slap.buffer = this.getNoiseBuffer(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920, atTime);
    bp.Q.setValueAtTime(1.1, atTime);
    const gSlap = c.createGain();
    gSlap.gain.setValueAtTime(volume * 0.48, atTime);
    gSlap.gain.exponentialRampToValueAtTime(0.001, atTime + 0.055);
    slap.connect(bp);
    bp.connect(gSlap);
    gSlap.connect(target);
    slap.start(atTime);
    slap.stop(atTime + 0.065);

    // Layer 4: Short resonant wooden hall tail
    const tail = c.createBufferSource();
    tail.buffer = this.getNoiseBuffer(c);
    const lpTail = c.createBiquadFilter();
    lpTail.type = 'lowpass';
    lpTail.frequency.setValueAtTime(310, atTime + 0.015);
    const gTail = c.createGain();
    gTail.gain.setValueAtTime(volume * 0.16, atTime + 0.015);
    gTail.gain.exponentialRampToValueAtTime(0.0008, atTime + 0.18);
    tail.connect(lpTail);
    lpTail.connect(gTail);
    gTail.connect(target);
    tail.start(atTime + 0.015);
    tail.stop(atTime + 0.2);
  }

  playTaiko(timeOffset = 0, volume = 0.55): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    this.synthTaikoOn(c, out, c.currentTime + timeOffset, volume);
  }

  playManganFanfare(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.62, 122);
    this.synthTaikoOn(c, bus, now + 0.16, 0.76, 108);

    const notes = [293.66, 329.63, 440.0, 587.33, 659.25];
    for (let i = 0; i < notes.length; i++) {
      const t = now + 0.24 + i * 0.088;
      const osc = c.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, t);
      lp.frequency.exponentialRampToValueAtTime(780, t + 0.52);
      const g = c.createGain();
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.54);
      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.58);
    }
  }

  playBaimanFanfare(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.72, 118);
    this.synthTaikoOn(c, bus, now + 0.14, 0.82, 104);
    this.synthTaikoOn(c, bus, now + 0.29, 0.9, 96);

    const chord = [293.66, 440.0, 587.33, 659.25, 880.0];
    for (let i = 0; i < chord.length; i++) {
      const t = now + 0.34 + i * 0.075;
      const osc = c.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(chord[i], t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.19, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.65);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.68);
    }
  }

  playYakumanSpecial(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.68, 122);
    this.synthTaikoOn(c, bus, now + 0.13, 0.78, 106);
    this.synthTaikoOn(c, bus, now + 0.26, 0.92, 92);

    // Ceremonial temple gong chord
    const gongFreqs = [293.66, 440.0, 587.33, 880.0];
    for (let i = 0; i < gongFreqs.length; i++) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(gongFreqs[i], now + 0.32);
      const g = c.createGain();
      g.gain.setValueAtTime(0.13 / (i + 1), now + 0.32);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);
      o.connect(g);
      g.connect(bus);
      o.start(now + 0.32);
      o.stop(now + 1.6);
    }

    // Imperial pentatonic ascent
    const fanfare = [440.0, 587.33, 659.25, 880.0, 1174.66];
    for (let i = 0; i < fanfare.length; i++) {
      const t = now + 0.38 + i * 0.1;
      const osc = c.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(fanfare[i], t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.7);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.74);
    }
  }

  /** Solemn heavy low-taiko resonance when the player deals into an opponent's Ron */
  playDealInImpact(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.82, 86);
    const sub = c.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(146.83, now + 0.08);
    sub.frequency.exponentialRampToValueAtTime(110.0, now + 0.72);
    const g = c.createGain();
    g.gain.setValueAtTime(0.14, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.76);
    sub.connect(g);
    g.connect(bus);
    sub.start(now + 0.08);
    sub.stop(now + 0.8);
  }

  /** Understated neutral bell cadence when two opponents resolve a hand */
  playOtherWinChime(): void {
    const res = this.ensureContext();
    if (!res || res.ctx.state !== 'running') return;
    const { ctx: c, out } = res;
    const bus = this.acquireCinematicBus(c, out);
    const now = c.currentTime;

    this.synthTaikoOn(c, bus, now, 0.38, 124);
    const notes = [440.0, 587.33];
    for (let i = 0; i < notes.length; i++) {
      const t = now + 0.05 + i * 0.09;
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(notes[i], t);
      const g = c.createGain();
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.32);
      o.connect(g);
      g.connect(bus);
      o.start(t);
      o.stop(t + 0.35);
    }
  }

  playWinCue(cue: 'win' | 'mangan' | 'baiman' | 'yakuman' | 'deal_in' | 'other_win'): void {
    switch (cue) {
      case 'yakuman':
        this.playYakumanSpecial();
        break;
      case 'baiman':
        this.playBaimanFanfare();
        break;
      case 'mangan':
        this.playManganFanfare();
        break;
      case 'deal_in':
        this.playDealInImpact();
        break;
      case 'other_win':
        this.playOtherWinChime();
        break;
      default:
        this.playWin();
        break;
    }
  }

  setVolume(val: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(val) ? val : 0.78));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  setMuted(val: boolean): void {
    this.muted = val;
  }

  isMuted(): boolean {
    return this.muted;
  }
}

export const audio = new MahjongAudio();

if (typeof window !== 'undefined') {
  const onGesture = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
}

// ============================================================================
// 6b. Local User Preferences Persistence (Volume / Mute / Tempo)
// ============================================================================

export interface UserPrefs {
  volume: number;
  muted: boolean;
  tempo: MatchTempo;
}

const PREFS_STORAGE_KEY = 'mj4p_3d_prefs_v1';
const DEFAULT_PREFS: UserPrefs = { volume: 0.78, muted: false, tempo: 'normal' };
let memoryPrefs: UserPrefs = { ...DEFAULT_PREFS };

export function normalizePrefs(raw: Partial<UserPrefs> | null | undefined): UserPrefs {
  const vol =
    typeof raw?.volume === 'number' && Number.isFinite(raw.volume)
      ? Math.max(0, Math.min(1, raw.volume))
      : DEFAULT_PREFS.volume;
  const muted = typeof raw?.muted === 'boolean' ? raw.muted : DEFAULT_PREFS.muted;
  const tempo: MatchTempo = raw?.tempo === 'fast' ? 'fast' : 'normal';
  return { volume: vol, muted, tempo };
}

export function loadPrefs(): UserPrefs {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        memoryPrefs = normalizePrefs(JSON.parse(raw) as Partial<UserPrefs>);
        return { ...memoryPrefs };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...memoryPrefs };
}

export function savePrefs(next: Partial<UserPrefs>): UserPrefs {
  memoryPrefs = normalizePrefs({ ...memoryPrefs, ...next });
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(memoryPrefs));
    }
  } catch {
    // ignore storage errors
  }
  return { ...memoryPrefs };
}

// ============================================================================
// 7. Local Stats Persistence (localStorage)
// ============================================================================

export interface LocalStats {
  games: number;
  ranks: [number, number, number, number];
  bestScore: number;
}

const STORAGE_KEY = 'mj4p_3d_stats_v1';
let memoryStats: LocalStats = { games: 0, ranks: [0, 0, 0, 0], bestScore: 25000 };

export function loadStats(): LocalStats {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalStats>;
      if (
        parsed &&
        typeof parsed.games === 'number' &&
        Array.isArray(parsed.ranks) &&
        parsed.ranks.length === 4
      ) {
        memoryStats = {
          games: parsed.games,
          ranks: [
            Number(parsed.ranks[0]) || 0,
            Number(parsed.ranks[1]) || 0,
            Number(parsed.ranks[2]) || 0,
            Number(parsed.ranks[3]) || 0,
          ],
          bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : 25000,
        };
        return memoryStats;
      }
    }
  } catch {
    // ignore storage errors
  }
  return memoryStats;
}

export function saveStats(stats: LocalStats): void {
  memoryStats = stats;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // ignore storage errors
  }
}

export function resetStats(): LocalStats {
  const empty: LocalStats = { games: 0, ranks: [0, 0, 0, 0], bestScore: 25000 };
  saveStats(empty);
  return empty;
}

export function recordGameStats(state: GameState): LocalStats {
  const rankings = getRankings(state);
  const stats = loadStats();
  const next: LocalStats = {
    games: stats.games + 1,
    ranks: [...stats.ranks] as [number, number, number, number],
    bestScore: stats.bestScore,
  };
  for (let i = 0; i < rankings.length; i++) {
    if (rankings[i].isHuman) {
      next.ranks[i] = (next.ranks[i] || 0) + 1;
      if (rankings[i].score > next.bestScore) next.bestScore = rankings[i].score;
      break;
    }
  }
  saveStats(next);
  return next;
}
