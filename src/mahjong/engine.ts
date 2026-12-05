import {
  type GameState,
  type PaoLiability,
  type Player,
  type RoundResult,
  type RoundWinner,
  type Tile,
  canRiichiAnkan,
  countDistinctYaochu,
  getDoraIndicators,
  getKuikaeForbiddenIds,
  getRankings,
  getRemainingDraws,
  getRoundWindTileId,
  getSeatWindTileId,
  getUraDoraIndicators,
  getWaitingTiles,
  isDiscardFuriten,
  isKokushi,
  isMenzen,
  isNumberTile,
  isTerminalOrHonor,
  sortTiles,
  startNewRound,
  toCounts,
} from './rules.ts';
import {
  type ScoreResult,
  type YakuContext,
  calcPayment,
  ceil100,
  evaluateBestScore,
} from './scoring.ts';
import {
  type ClaimAction,
  type ClaimOptions,
  type SelfAction,
  type SelfLegalActions,
  type SourceWorldPos,
  decideClaimAction,
  decideSelfAction,
} from './advisor.ts';

// ============================================================================
// 1. Engine Event & Callback Types (Pure Node & Browser Safe)
// ============================================================================

export type HumanPromptPayload =
  | { type: 'self'; seat: number; legal: SelfLegalActions }
  | { type: 'claim'; seat: number; options: ClaimOptions };

export type ClaimPromptKind = 'discard' | 'kakan' | 'ankan' | 'kita';

export interface ParallelClaimCandidate {
  seat: number;
  options: ClaimOptions;
}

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
  riichiAutoDiscardMs?: number;
  yieldToEventLoop?: boolean;
  isHumanSeat?: (seat: number) => boolean;
  isNoCallMode?: () => boolean;
  isNoCallForSeat?: (seat: number) => boolean;
  isAutoTsumogiri?: () => boolean;
  isAutoTsumogiriForSeat?: (seat: number) => boolean;
  isAutoWinForSeat?: (seat: number) => boolean;
  isPaused?: () => boolean;
  onRender?: (state: GameState, extra: RenderExtra) => void;
  onAnimate?: (event: VisualEvent, signal: AbortSignal | null) => Promise<void>;
  onCancelAnimations?: () => void;
  onHumanPrompt?: (
    state: GameState,
    prompt: HumanPromptPayload,
    resolve: (action: SelfAction | ClaimAction) => void,
  ) => void;
  onSelfPrompt?: (
    state: GameState,
    seat: number,
    legal: SelfLegalActions,
  ) => Promise<SelfAction>;
  onParallelClaimPrompt?: (
    state: GameState,
    candidates: ParallelClaimCandidate[],
    kind: ClaimPromptKind,
  ) => Promise<Map<number, ClaimAction>>;
  onRoundEnd?: (state: GameState, result: RoundResult) => Promise<void> | void;
  onGameEnd?: (state: GameState) => void;
  onAiTiming?: (ms: number) => void;
}

// ============================================================================
// 2. Game Engine State Machine (Zero Browser Globals)
// ============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function yieldTick(): Promise<void> {
  if (typeof setImmediate === 'function') {
    return new Promise((resolve) => setImmediate(resolve));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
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

  private isSeatControlledByHuman(seat: number): boolean {
    if (this.headless) return false;
    if (typeof this.cb.isHumanSeat === 'function') {
      return this.cb.isHumanSeat(seat);
    }
    return !!this.state.players[seat]?.isHuman;
  }

  private isSeatNoCall(seat: number): boolean {
    if (typeof this.cb.isNoCallForSeat === 'function') {
      return this.cb.isNoCallForSeat(seat);
    }
    return !!(this.cb.isNoCallMode && this.cb.isNoCallMode());
  }

  private isSeatAutoTsumogiri(seat: number): boolean {
    if (typeof this.cb.isAutoTsumogiriForSeat === 'function') {
      return this.cb.isAutoTsumogiriForSeat(seat);
    }
    return !!(this.cb.isAutoTsumogiri && this.cb.isAutoTsumogiri());
  }

  private isSeatAutoWin(seat: number): boolean {
    if (typeof this.cb.isAutoWinForSeat === 'function') {
      return this.cb.isAutoWinForSeat(seat);
    }
    return false;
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

    // M-League: Delayed Kan Dora (from Minkan/Kakan) becomes active immediately upon 嶺上開花 (Rinshan Tsumo)
    const includePendingRinshanDora = isTsumo && !!opts.isRinshan && st.pendingKanDora > 0;
    const baseDoraCount =
      typeof st.revealedDoraCount === 'number'
        ? Math.max(1, Math.min(5, st.revealedDoraCount))
        : Math.max(1, Math.min(5, 1 + st.kanCount));
    const effectiveDoraCount = includePendingRinshanDora
      ? Math.min(5, baseDoraCount + st.pendingKanDora)
      : baseDoraCount;
    const doraIndicators = includePendingRinshanDora
      ? st.deadWall.slice(4, 4 + effectiveDoraCount)
      : getDoraIndicators(st);
    const uraDoraIndicators = includePendingRinshanDora
      ? st.deadWall.slice(9, 9 + effectiveDoraCount)
      : getUraDoraIndicators(st);

    return {
      kitaTiles: p.kitaTiles ? p.kitaTiles.slice() : [],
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
        isTsumo &&
        isDealer &&
        p.discards.length === 0 &&
        !st.anyCallOccurred &&
        p.melds.length === 0 &&
        p.kitaTiles.length === 0,
      isChiihou:
        isTsumo &&
        !isDealer &&
        p.discards.length === 0 &&
        !st.anyCallOccurred &&
        p.melds.length === 0 &&
        p.kitaTiles.length === 0,
      seatWindTileId: getSeatWindTileId(st, seat),
      roundWindTileId: getRoundWindTileId(st),
      doraIndicators,
      uraDoraIndicators,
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
    } else if (isFromCall) {
      const forbidden =
        st.forbiddenDiscardIds && st.forbiddenDiscardIds.length > 0
          ? st.forbiddenDiscardIds
          : st.lastDiscard
            ? [st.lastDiscard.tile.id]
            : [];
      discards = hand.filter((t) => !forbidden.includes(t.id));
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

    const n = st.players.length;
    const isSanma = n === 3;

    const canKyushu =
      st.rules.abortiveDraws !== false &&
      !isFromCall &&
      !st.anyCallOccurred &&
      p.discards.length === 0 &&
      p.melds.length === 0 &&
      p.kitaTiles.length === 0 &&
      countDistinctYaochu(hand) >= 9;

    const riichiDiscards: Tile[] = [];
    if (!isFromCall && !p.isRiichi && isMenzen(p) && p.score >= 1000 && rem >= n) {
      for (let i = 0; i < hand.length; i++) {
        const t = hand[i];
        const subHand = hand.slice(0, i).concat(hand.slice(i + 1));
        const waits = getWaitingTiles(subHand, p.melds, isSanma, p.kitaTiles);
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
        if (p.drawnTile && canRiichiAnkan(hand, p.melds, p.drawnTile.id, isSanma, p.kitaTiles)) {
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

    const canKita =
      st.rules.kitaDora === true &&
      !isFromCall &&
      rem > 0 &&
      (p.isRiichi ? p.drawnTile?.id === 30 : hand.some((t) => t.id === 30));

    return {
      discards,
      canTsumo,
      tsumoScore,
      riichiDiscards,
      ankans,
      kakans,
      canKyushu,
      canKita,
    };
  }

  getClaimOptionsForSeat(
    seat: number,
    discardSeat: number,
    discardTile: Tile,
    isChankan: boolean,
    kokushiOnly = false,
  ): ClaimOptions {
    const st = this.state;
    const p = st.players[seat];
    const rem = getRemainingDraws(st);
    const n = st.players.length;
    const isSanma = n === 3;

    let canRon = false;
    let ronScore: ScoreResult | null = null;
    const isFuriten =
      p.isTempFuriten ||
      p.isRiichiFuriten ||
      isDiscardFuriten(p.hand, p.melds, p.discards, isSanma, p.kitaTiles);

    if (!isFuriten) {
      const testHand = p.hand.concat([discardTile]);
      const allowRonEval =
        !kokushiOnly || (p.melds.length === 0 && isKokushi(toCounts(testHand)) !== -1);
      if (allowRonEval) {
        const ctx = this.buildWinContext(seat, { isTsumo: false, isChankan });
        ronScore = evaluateBestScore(testHand, p.melds, discardTile, ctx);
        if (ronScore) canRon = true;
      }
    }

    if (isChankan || kokushiOnly) {
      return { canRon, ronScore, ponOptions: [], minkanOptions: [], chiOptions: [] };
    }

    const ponOptions: Tile[][] = [];
    const minkanOptions: Tile[][] = [];
    const chiOptions: Tile[][] = [];

    if (!p.isRiichi && rem > 0) {
      const sameTiles = p.hand.filter((t) => t.id === discardTile.id);
      if (sameTiles.length >= 2) {
        const rawPonCands: Tile[][] = [];
        const nonRed = sameTiles.filter((t) => !t.isRed);
        const reds = sameTiles.filter((t) => t.isRed);
        if (nonRed.length >= 2) rawPonCands.push([nonRed[0], nonRed[1]]);
        if (reds.length >= 1 && nonRed.length >= 1) rawPonCands.push([reds[0], nonRed[0]]);
        if (rawPonCands.length === 0) rawPonCands.push([sameTiles[0], sameTiles[1]]);
        for (const cand of rawPonCands) {
          const remaining = p.hand.filter((t) => t.uid !== cand[0].uid && t.uid !== cand[1].uid);
          if (remaining.some((t) => t.id !== discardTile.id)) {
            ponOptions.push(cand);
          }
        }
      }

      if (sameTiles.length >= 3 && st.kanCount < 4) {
        minkanOptions.push([sameTiles[0], sameTiles[1], sameTiles[2]]);
      }

      // Chi is disabled in 3-player Sanma (allowChi === false)
      if (
        st.rules.allowChi !== false &&
        n === 4 &&
        (discardSeat + 1) % n === seat &&
        isNumberTile(discardTile.id)
      ) {
        const id = discardTile.id;
        const num = id % 9;
        const patterns: Array<[number, number]> = [];
        if (num >= 2) patterns.push([id - 2, id - 1]);
        if (num >= 1 && num <= 7) patterns.push([id - 1, id + 1]);
        if (num <= 6) patterns.push([id + 1, id + 2]);

        const pickVariants = (targetId: number): Tile[] => {
          const matches = p.hand.filter((t) => t.id === targetId);
          if (matches.length === 0) return [];
          const normal = matches.find((t) => !t.isRed);
          const red = matches.find((t) => t.isRed);
          const out: Tile[] = [];
          if (normal) out.push(normal);
          if (red) out.push(red);
          return out;
        };

        for (let pi = 0; pi < patterns.length; pi++) {
          const [aId, bId] = patterns[pi];
          const aVars = pickVariants(aId);
          const bVars = pickVariants(bId);
          for (let ai = 0; ai < aVars.length; ai++) {
            for (let bi = 0; bi < bVars.length; bi++) {
              const aTile = aVars[ai];
              const bTile = bVars[bi];
              const remaining = p.hand.filter(
                (t) => t.uid !== aTile.uid && t.uid !== bTile.uid,
              );
              const forbiddenIds = getKuikaeForbiddenIds('chi', discardTile.id, [aTile, bTile]);
              const hasNonKuikae = remaining.some((t) => !forbiddenIds.includes(t.id));
              if (hasNonKuikae) {
                chiOptions.push([aTile, bTile]);
              }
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
    for (let i = 0; i < this.state.players.length; i++) {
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
    const autoTsumogiri =
      p.isRiichi && !legal.canTsumo && legal.ankans.length === 0 && !legal.canKita;

    if (this.isSeatControlledByHuman(seat)) {
      if (legal.canTsumo && this.isSeatAutoWin(seat)) {
        return { type: 'tsumo' };
      }
      if (
        autoTsumogiri ||
        (this.isSeatAutoTsumogiri(seat) &&
          !legal.canTsumo &&
          !this.state.isFromCall &&
          !legal.canKyushu &&
          !legal.canKita)
      ) {
        const delayMs =
          typeof this.cb.riichiAutoDiscardMs === 'number'
            ? this.cb.riichiAutoDiscardMs
            : Math.min(this.cpuDelayMs, 160);
        if (delayMs > 0) {
          await sleep(delayMs);
          await this.waitWhilePaused(sid);
          if (!this.isActive(sid)) return { type: '__ABORT__' };
        }
        const tsTile = p.drawnTile || legal.discards[legal.discards.length - 1];
        return { type: 'discard', tile: tsTile };
      }
      if (typeof this.cb.onSelfPrompt === 'function') {
        return await this.cb.onSelfPrompt(this.state, seat, legal);
      }
      return await this.waitHumanAction<SelfAction>(sid, { type: 'self', seat, legal });
    }

    if (this.cpuDelayMs > 0) {
      await sleep(this.cpuDelayMs);
      await this.waitWhilePaused(sid);
      if (!this.isActive(sid)) return { type: '__ABORT__' };
    }
    if (this.cb.yieldToEventLoop) {
      await yieldTick();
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

    const hasAny =
      options.canRon ||
      options.ponOptions.length > 0 ||
      options.minkanOptions.length > 0 ||
      options.chiOptions.length > 0;
    if (!hasAny) return { type: 'pass' };

    if (this.isSeatControlledByHuman(seat)) {
      if (options.canRon && this.isSeatAutoWin(seat)) {
        return { type: 'ron' };
      }
      if (this.isSeatNoCall(seat) && !options.canRon) {
        return { type: 'pass' };
      }
      return await this.waitHumanAction<ClaimAction>(sid, { type: 'claim', seat, options });
    }

    if (this.cb.yieldToEventLoop) {
      await yieldTick();
      if (!this.isActive(sid)) return { type: '__ABORT__' };
    }

    const t0 = Date.now();
    const act = decideClaimAction(this.state, seat, options);
    const dt = Date.now() - t0;
    if (typeof this.cb.onAiTiming === 'function') this.cb.onAiTiming(dt);
    return act;
  }

  private async collectClaimResponses(
    sid: number,
    actorSeat: number,
    tile: Tile,
    kind: ClaimPromptKind,
  ): Promise<Array<{ seat: number; resp: ClaimAction; opts: ClaimOptions }> | null> {
    const n = this.state.players.length;
    const isSanma = n === 3;
    const isChankan = kind === 'kakan' || kind === 'ankan' || kind === 'kita';
    const kokushiOnly = kind === 'ankan';
    const candidates: ParallelClaimCandidate[] = [];
    const waitingSeats = new Set<number>();

    for (let offset = 1; offset < n; offset++) {
      const oSeat = (actorSeat + offset) % n;
      const p = this.state.players[oSeat];

      // Determine whether this tile is a winning tile in oSeat's waits regardless of yaku
      const isWinningWait = kokushiOnly
        ? p.melds.length === 0 && isKokushi(toCounts(p.hand.concat([tile]))) !== -1
        : getWaitingTiles(p.hand, p.melds, isSanma, p.kitaTiles).includes(tile.id);
      if (isWinningWait) {
        waitingSeats.add(oSeat);
      }

      const opts = this.getClaimOptionsForSeat(oSeat, actorSeat, tile, isChankan, kokushiOnly);
      const hasAnyOpt =
        opts.canRon ||
        opts.ponOptions.length > 0 ||
        opts.minkanOptions.length > 0 ||
        opts.chiOptions.length > 0;
      if (!hasAnyOpt) continue;
      candidates.push({ seat: oSeat, options: opts });
    }

    const applyMissedWaitFuriten = (ronningSeats: Set<number>): void => {
      for (const wSeat of waitingSeats) {
        if (ronningSeats.has(wSeat)) continue;
        const wp = this.state.players[wSeat];
        if (wp.isRiichi) wp.isRiichiFuriten = true;
        else wp.isTempFuriten = true;
      }
    };

    if (candidates.length === 0) {
      applyMissedWaitFuriten(new Set<number>());
      return [];
    }

    // Online server path: unified parallel prompt resolution across all eligible seats
    if (typeof this.cb.onParallelClaimPrompt === 'function') {
      const responseMap = await this.cb.onParallelClaimPrompt(this.state, candidates, kind);
      if (!this.isActive(sid)) return null;
      const results: Array<{ seat: number; resp: ClaimAction; opts: ClaimOptions }> = [];
      const ronningSeats = new Set<number>();
      for (const c of candidates) {
        const resp = responseMap.get(c.seat) ?? { type: 'pass' };
        if (resp.type === '__ABORT__') return null;
        if (c.options.canRon && resp.type === 'ron') {
          ronningSeats.add(c.seat);
        }
        results.push({ seat: c.seat, resp, opts: c.options });
      }
      applyMissedWaitFuriten(ronningSeats);
      return results;
    }

    // Offline single-human / headless path
    const results: Array<{ seat: number; resp: ClaimAction; opts: ClaimOptions }> = [];
    const ronningSeats = new Set<number>();
    for (const c of candidates) {
      const resp = await this.requestClaimAction(sid, c.seat, c.options);
      if (!this.isActive(sid) || resp.type === '__ABORT__') return null;
      if (c.options.canRon && resp.type === 'ron') {
        ronningSeats.add(c.seat);
      }
      results.push({ seat: c.seat, resp, opts: c.options });
    }
    applyMissedWaitFuriten(ronningSeats);
    return results;
  }

  private resolveRonWinnersByRules(ronSeats: number[], loserSeat: number): number[] {
    const n = this.state.players.length;
    const sorted = ronSeats
      .slice()
      .sort((a, b) => ((a - loserSeat + n) % n) - ((b - loserSeat + n) % n));
    if (this.state.rules.headBump !== false && sorted.length > 1) {
      return [sorted[0]];
    }
    return sorted;
  }

  private updatePaoOnOpenCall(cPlayer: Player, calledTileId: number, fromSeat: number): void {
    if (this.state.rules.pao === false) return;
    if (calledTileId >= 31 && calledTileId <= 33 && cPlayer.pao.daisangen === null) {
      const dragonIds = new Set<number>();
      for (const m of cPlayer.melds) {
        if (m.type !== 'chi' && m.tiles.length > 0) {
          const mid = m.tiles[0].id;
          if (mid >= 31 && mid <= 33) dragonIds.add(mid);
        }
      }
      if (dragonIds.size === 3) {
        cPlayer.pao.daisangen = fromSeat;
      }
    } else if (calledTileId >= 27 && calledTileId <= 30 && cPlayer.pao.daisuushi === null) {
      const windIds = new Set<number>();
      for (const m of cPlayer.melds) {
        if (m.type !== 'chi' && m.tiles.length > 0) {
          const mid = m.tiles[0].id;
          if (mid >= 27 && mid <= 30) windIds.add(mid);
        }
      }
      if (windIds.size === 4) {
        cPlayer.pao.daisuushi = fromSeat;
      }
    }
  }

  private resolvePaoBreakdown(
    winner: Player,
    scoreRes: ScoreResult,
  ): {
    paoEntries: Array<{ seat: number; yakuName: string; basePoints: number }>;
    nonPaoBasePoints: number;
  } {
    if (this.state.rules.pao === false || !scoreRes.isYakuman) {
      return { paoEntries: [], nonPaoBasePoints: scoreRes.basePoints };
    }
    const allowMulti = this.state.rules.multiYakuman !== false;
    const paoEntries: Array<{ seat: number; yakuName: string; basePoints: number }> = [];
    const matchedYaku: Array<{ seat: number; yakuName: string; basePoints: number }> = [];

    for (const y of scoreRes.yakuList) {
      const unitBase = Math.max(1, Math.round(y.han / 13)) * 8000;
      if (y.name === '大三元' && winner.pao.daisangen !== null) {
        matchedYaku.push({ seat: winner.pao.daisangen, yakuName: '大三元', basePoints: unitBase });
      } else if (y.name === '大四喜' && winner.pao.daisuushi !== null) {
        matchedYaku.push({ seat: winner.pao.daisuushi, yakuName: '大四喜', basePoints: unitBase });
      }
    }

    if (matchedYaku.length === 0) {
      return { paoEntries: [], nonPaoBasePoints: scoreRes.basePoints };
    }

    if (!allowMulti) {
      // Single yakuman cap (preserving single double yakuman base if enabled):
      // first matched Pao yakuman covers scoreRes.basePoints
      paoEntries.push({
        seat: matchedYaku[0].seat,
        yakuName: matchedYaku[0].yakuName,
        basePoints: scoreRes.basePoints,
      });
      return { paoEntries, nonPaoBasePoints: 0 };
    }

    let paoBaseTotal = 0;
    for (const m of matchedYaku) {
      paoEntries.push({ seat: m.seat, yakuName: m.yakuName, basePoints: m.basePoints });
      paoBaseTotal += m.basePoints;
    }
    return {
      paoEntries,
      nonPaoBasePoints: Math.max(0, scoreRes.basePoints - paoBaseTotal),
    };
  }

  private buildPaoLiabilities(
    entries: Array<{ seat: number; yakuName: string; basePoints: number }>,
    isFullForSeat: (seat: number) => boolean,
  ): PaoLiability[] {
    const grouped = new Map<number, PaoLiability>();
    for (const entry of entries) {
      const existing = grouped.get(entry.seat);
      if (existing) {
        if (!existing.yakuNames.includes(entry.yakuName)) {
          existing.yakuNames.push(entry.yakuName);
        }
      } else {
        grouped.set(entry.seat, {
          seat: entry.seat,
          yakuNames: [entry.yakuName],
          isFullLiability: isFullForSeat(entry.seat),
        });
      }
    }
    return Array.from(grouped.values());
  }

  applyTsumoWin(winnerSeat: number, scoreRes: ScoreResult): RoundResult {
    const st = this.state;
    const n = st.players.length;
    const playerCount: 3 | 4 = n === 3 ? 3 : 4;
    const honbaUnit = (n - 1) * 100;
    const beforeScores = st.players.map((p) => p.score);
    const winner = st.players[winnerSeat];
    const pay = scoreRes.payment;
    const isDealer = winnerSeat === st.dealer;

    const { paoEntries, nonPaoBasePoints } = this.resolvePaoBreakdown(winner, scoreRes);
    let paoLiability: PaoLiability | undefined;
    let paoLiabilities: PaoLiability[] | undefined;
    let finalScore: ScoreResult = scoreRes;

    if (paoEntries.length > 0) {
      // Pao on Tsumo: responsible seat pays full yakuman value + all honba ((n - 1) * 100 * honba)
      const honbaBonus = st.honba * honbaUnit;
      let paoTotalPaid = 0;
      for (let i = 0; i < paoEntries.length; i++) {
        const entry = paoEntries[i];
        const fullAmount =
          calcPayment(entry.basePoints, isDealer, true, 0, 0, false, playerCount).rawTotal +
          (i === 0 ? honbaBonus : 0);
        st.players[entry.seat].score -= fullAmount;
        winner.score += fullAmount;
        paoTotalPaid += fullAmount;
      }
      // If compound yakuman includes a non-Pao yakuman (e.g., 字一色 stacked with 大三元), split non-Pao normally
      let nonPaoTotalPaid = 0;
      let nonPaoFromDealer = 0;
      let nonPaoFromNonDealer = 0;
      if (nonPaoBasePoints > 0) {
        const nonPaoPay = calcPayment(nonPaoBasePoints, isDealer, true, 0, 0, false, playerCount);
        nonPaoFromDealer = isDealer ? 0 : nonPaoPay.fromDealer;
        nonPaoFromNonDealer = nonPaoPay.fromNonDealer;
        for (let s = 0; s < n; s++) {
          if (s === winnerSeat) continue;
          const delta = s === st.dealer ? nonPaoPay.fromDealer : nonPaoPay.fromNonDealer;
          st.players[s].score -= delta;
          winner.score += delta;
          nonPaoTotalPaid += delta;
        }
      }
      winner.score += pay.riichiBonus;
      st.riichiSticks = 0;

      paoLiabilities = this.buildPaoLiabilities(paoEntries, () => true);
      paoLiability = paoLiabilities[0];
      finalScore = {
        ...scoreRes,
        payment: {
          ...pay,
          rawTotal: paoTotalPaid - honbaBonus + nonPaoTotalPaid,
          totalGain: paoTotalPaid + nonPaoTotalPaid + pay.riichiBonus,
          fromDealer: nonPaoFromDealer,
          fromNonDealer: nonPaoFromNonDealer,
          fromDiscard: paoTotalPaid,
          honbaBonus,
        },
      };
    } else {
      for (let s = 0; s < n; s++) {
        if (s === winnerSeat) continue;
        const delta = s === st.dealer ? pay.fromDealer : pay.fromNonDealer;
        st.players[s].score -= delta;
        winner.score += delta;
      }
      winner.score += pay.riichiBonus;
      st.riichiSticks = 0;
    }

    return {
      type: 'win',
      winType: 'tsumo',
      winners: [
        {
          seat: winnerSeat,
          name: winner.name,
          hand: winner.hand.slice(),
          melds: winner.melds.slice(),
          kitaTiles: winner.kitaTiles.length > 0 ? winner.kitaTiles.slice() : undefined,
          winTile: winner.drawnTile,
          score: finalScore,
          paoLiability,
          paoLiabilities,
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
    const n = st.players.length;
    const honbaUnit = (n - 1) * 100;
    const beforeScores = st.players.map((p) => p.score);
    const effectiveRonSeats = this.resolveRonWinnersByRules(ronSeats, loserSeat);

    const winners: RoundWinner[] = [];
    let dealerWon = false;

    for (let i = 0; i < effectiveRonSeats.length; i++) {
      const wSeat = effectiveRonSeats[i];
      const receivesBonus = i === 0;
      const wp = st.players[wSeat];
      const isDealer = wSeat === st.dealer;
      const testHand = wp.hand.concat([winTile]);
      const ctx = this.buildWinContext(wSeat, {
        isTsumo: false,
        isChankan,
        receivesBonus,
      });
      const scoreRes = evaluateBestScore(testHand, wp.melds, winTile, ctx);
      if (!scoreRes) continue;

      const { paoEntries, nonPaoBasePoints } = this.resolvePaoBreakdown(wp, scoreRes);
      let paoLiability: PaoLiability | undefined;
      let paoLiabilities: PaoLiability[] | undefined;
      let finalScore: ScoreResult = scoreRes;

      if (paoEntries.length > 0) {
        // Pao on Ron: split 50/50 between discarder and Pao seat (if distinct).
        // Honba payer follows st.rules.paoHonbaPayer ('pao' default for M-League/Standard Dan, or 'discarder').
        const honbaBonus = receivesBonus ? st.honba * honbaUnit : 0;
        const paoHonbaPayer = st.rules.paoHonbaPayer ?? 'pao';
        const firstPao = paoEntries[0];
        let loserPays = 0;
        let totalFromPlayers = 0;

        if (honbaBonus > 0) {
          if (firstPao.seat !== loserSeat && paoHonbaPayer === 'pao') {
            st.players[firstPao.seat].score -= honbaBonus;
          } else {
            loserPays += honbaBonus;
          }
          totalFromPlayers += honbaBonus;
        }

        for (const entry of paoEntries) {
          const paoRaw = ceil100(entry.basePoints * (isDealer ? 6 : 4));
          if (entry.seat === loserSeat) {
            loserPays += paoRaw;
            totalFromPlayers += paoRaw;
          } else {
            const half = paoRaw / 2;
            loserPays += half;
            st.players[entry.seat].score -= half;
            totalFromPlayers += paoRaw;
          }
        }
        if (nonPaoBasePoints > 0) {
          const nonPaoRaw = ceil100(nonPaoBasePoints * (isDealer ? 6 : 4));
          loserPays += nonPaoRaw;
          totalFromPlayers += nonPaoRaw;
        }
        st.players[loserSeat].score -= loserPays;
        wp.score += totalFromPlayers + scoreRes.payment.riichiBonus;

        paoLiabilities = this.buildPaoLiabilities(paoEntries, (seat) => seat === loserSeat);
        paoLiability = paoLiabilities[0];
        finalScore = {
          ...scoreRes,
          payment: {
            ...scoreRes.payment,
            rawTotal: totalFromPlayers - honbaBonus,
            totalGain: totalFromPlayers + scoreRes.payment.riichiBonus,
            fromDealer: 0,
            fromNonDealer: 0,
            fromDiscard: loserPays,
            honbaBonus,
          },
        };
      } else {
        st.players[loserSeat].score -= scoreRes.payment.fromDiscard;
        wp.score += scoreRes.payment.fromDiscard + scoreRes.payment.riichiBonus;
      }

      if (receivesBonus) {
        st.riichiSticks = 0;
      }
      if (wSeat === st.dealer) dealerWon = true;

      winners.push({
        seat: wSeat,
        name: wp.name,
        hand: testHand,
        melds: wp.melds.slice(),
        kitaTiles: wp.kitaTiles.length > 0 ? wp.kitaTiles.slice() : undefined,
        winTile,
        score: finalScore,
        paoLiability,
        paoLiabilities,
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
    const n = st.players.length;
    const isSanma = n === 3;
    const notenPool = (n - 1) * 1000; // 3000 in 4p, 2000 in 3p
    const tenpaiSeats: number[] = [];
    const notenSeats: number[] = [];
    const waitsBySeat: Record<number, number[]> = {};

    for (let s = 0; s < n; s++) {
      const p = st.players[s];
      const waits = getWaitingTiles(p.hand, p.melds, isSanma, p.kitaTiles);
      waitsBySeat[s] = waits;
      if (waits.length > 0) tenpaiSeats.push(s);
      else notenSeats.push(s);
    }

    const nagashiSeats: number[] = [];
    if (st.rules.nagashiMangan === true) {
      for (let s = 0; s < n; s++) {
        const p = st.players[s];
        if (
          p.discards.length > 0 &&
          p.discards.every((d) => isTerminalOrHonor(d.tile.id) && d.calledBy === null)
        ) {
          nagashiSeats.push(s);
        }
      }
    }

    const deltas = new Array(n).fill(0);
    if (nagashiSeats.length > 0) {
      // Nagashi Mangan: Mangan tsumo equivalents, no noten payments, honba & riichiSticks unchanged
      for (const wSeat of nagashiSeats) {
        const isDealerWinner = wSeat === st.dealer;
        for (let s = 0; s < n; s++) {
          if (s === wSeat) continue;
          const payment = isDealerWinner ? 4000 : s === st.dealer ? 4000 : 2000;
          st.players[s].score -= payment;
          deltas[s] -= payment;
          st.players[wSeat].score += payment;
          deltas[wSeat] += payment;
        }
      }
    } else if (tenpaiSeats.length > 0 && tenpaiSeats.length < n) {
      const gain = notenPool / tenpaiSeats.length;
      const loss = notenPool / notenSeats.length;
      for (let t = 0; t < tenpaiSeats.length; t++) {
        st.players[tenpaiSeats[t]].score += gain;
        deltas[tenpaiSeats[t]] = gain;
      }
      for (let ns = 0; ns < notenSeats.length; ns++) {
        st.players[notenSeats[ns]].score -= loss;
        deltas[notenSeats[ns]] = -loss;
      }
    }

    const dealerTenpai = tenpaiSeats.indexOf(st.dealer) !== -1;
    const dealerKept = nagashiSeats.includes(st.dealer) || dealerTenpai;
    return {
      type: 'draw',
      reason: nagashiSeats.length > 0 ? '流し満貫' : '荒牌流局',
      tenpaiSeats,
      notenSeats,
      waitsBySeat,
      deltas,
      dealerKept,
      nagashiSeats: nagashiSeats.length > 0 ? nagashiSeats : undefined,
    };
  }

  applyAbortiveDraw(reason: string): RoundResult {
    const n = this.state.players.length;
    const waitsBySeat: Record<number, number[]> = {};
    for (let s = 0; s < n; s++) waitsBySeat[s] = [];
    return {
      type: 'draw',
      reason,
      tenpaiSeats: [],
      notenSeats: [],
      waitsBySeat,
      deltas: new Array(n).fill(0),
      dealerKept: true,
      isAbortive: true,
    };
  }

  finalizeRoundForGameOver(result: RoundResult): void {
    const st = this.state;
    const n = st.players.length;
    const maxWind = st.rules.mode === 'tonpuu' ? 0 : 1;
    const isOorasu = st.roundWind === maxWind && st.roundNumber === n - 1;
    const isAbortiveDraw = result.type === 'draw' && !!result.isAbortive;

    let hasTobi = false;
    if (st.rules.tobi) {
      for (let i = 0; i < n; i++) {
        if (st.players[i].score < 0) {
          hasTobi = true;
          break;
        }
      }
    }

    let gameOver = hasTobi;

    if (!gameOver && isOorasu && !isAbortiveDraw) {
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
        const bonus = st.riichiSticks * 1000;
        const topSeat = getRankings(st)[0].seat;
        st.players[topSeat].score += bonus;
        if (result.deltas && typeof result.deltas[topSeat] === 'number') {
          result.deltas[topSeat] += bonus;
        }
        st.riichiSticks = 0;
      }
      st.gameOver = true;
    }
  }

  advanceToNextRound(result: RoundResult): void {
    const st = this.state;
    if (st.gameOver) return;
    const n = st.players.length;
    const maxWind = st.rules.mode === 'tonpuu' ? 0 : 1;

    if (result.type === 'draw') {
      st.honba++;
      if (!result.dealerKept) {
        st.dealer = (st.dealer + 1) % n;
        st.roundNumber++;
        if (st.roundNumber >= n) {
          st.roundNumber = 0;
          st.roundWind++;
        }
      }
    } else if (result.dealerKept) {
      st.honba++;
    } else {
      st.honba = 0;
      st.dealer = (st.dealer + 1) % n;
      st.roundNumber++;
      if (st.roundNumber >= n) {
        st.roundNumber = 0;
        st.roundWind++;
      }
    }

    if (st.roundWind > maxWind) {
      if (st.riichiSticks > 0) {
        const bonus = st.riichiSticks * 1000;
        const topSeat = getRankings(st)[0].seat;
        st.players[topSeat].score += bonus;
        if (result.deltas && typeof result.deltas[topSeat] === 'number') {
          result.deltas[topSeat] += bonus;
        }
        st.riichiSticks = 0;
      }
      st.gameOver = true;
    }
  }

  advanceAfterRound(result: RoundResult): void {
    this.finalizeRoundForGameOver(result);
    if (!this.state.gameOver) {
      this.advanceToNextRound(result);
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
        st.forbiddenDiscardIds = [];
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
        if (getRemainingDraws(st) <= 0) {
          roundResult = this.applyExhaustiveDraw();
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }
        const pRin = st.players[st.turn];
        if (st.pendingKanDora > 0) {
          st.revealedDoraCount = Math.min(5, st.revealedDoraCount + st.pendingKanDora);
          st.pendingKanDora = 0;
        }
        const rinTile =
          st.kanCount < 4 && st.deadWall[st.kanCount]
            ? st.deadWall[st.kanCount]
            : st.wall[st.drawLimit - 1];
        if (!rinTile) {
          roundResult = this.applyExhaustiveDraw();
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }
        st.kanCount++;
        if (st.rules.immediateKanDora !== false || st.lastKanWasAnkan) {
          st.revealedDoraCount = Math.min(5, st.revealedDoraCount + 1);
        } else {
          st.pendingKanDora++;
        }
        if (st.kanCount === 4 && new Set(st.kanOwners).size >= 2) {
          st.pendingSuukaikan = true;
        }
        st.drawLimit--;
        st.isRinshan = true;
        st.isFromCall = false;
        st.forbiddenDiscardIds = [];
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

        if (action.type === 'kyushu' && legal.canKyushu) {
          roundResult = this.applyAbortiveDraw('九種九牌');
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }

        if (action.type === 'tsumo' && legal.canTsumo && legal.tsumoScore) {
          // Reveal pending delayed Kan Dora upon 嶺上開花 (Rinshan Tsumo) so HUD/result reflects active Kan Dora
          if (st.isRinshan && st.pendingKanDora > 0) {
            st.revealedDoraCount = Math.min(5, st.revealedDoraCount + st.pendingKanDora);
            st.pendingKanDora = 0;
          }
          await this.emitVisualEvent(sid, { type: 'call_banner', label: 'ツモ', seat });
          if (!this.isActive(sid)) return null;
          roundResult = this.applyTsumoWin(seat, legal.tsumoScore);
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }

        // Passing on a valid Tsumo while in Riichi triggers permanent Riichi Furiten
        if (player.isRiichi && legal.canTsumo) {
          player.isRiichiFuriten = true;
        }

        if (action.type === 'kita' && legal.canKita) {
          const kitaTile =
            player.drawnTile && player.drawnTile.id === 30
              ? player.drawnTile
              : player.hand.find((t) => t.id === 30);
          if (kitaTile) {
            st.lastDiscard = {
              seat,
              tile: kitaTile,
              isRiichiDeclare: false,
              isKakan: true,
            };
            st.phase = 'KITA_CHANKAN_CHECK';
            await this.emitVisualEvent(sid, { type: 'call_banner', label: '抜北', seat });
            if (!this.isActive(sid)) return null;
            continue;
          }
        }

        if (action.type === 'ankan' && legal.ankans.indexOf(action.tileId) !== -1) {
          const kanTile = player.hand.find((t) => t.id === action.tileId);
          if (kanTile) {
            st.pendingKan = { type: 'ankan', seat, tileId: action.tileId, tile: kanTile };
            st.lastDiscard = {
              seat,
              tile: kanTile,
              isRiichiDeclare: false,
              isKakan: false,
              isAnkan: true,
            };
            st.phase = 'ANKAN_CHANKAN_CHECK';
            await this.emitVisualEvent(sid, { type: 'call_banner', label: '暗槓', seat });
            if (!this.isActive(sid)) return null;
            continue;
          }
        }

        if (action.type === 'kakan' && legal.kakans.indexOf(action.tileId) !== -1) {
          const addTile = player.hand.find((t) => t.id === action.tileId);
          if (addTile) {
            st.pendingKan = { type: 'kakan', seat, tileId: action.tileId, tile: addTile };
            st.lastDiscard = { seat, tile: addTile, isRiichiDeclare: false, isKakan: true };
            st.phase = 'CHANKAN_CHECK';
            await this.emitVisualEvent(sid, { type: 'call_banner', label: '加槓', seat });
            if (!this.isActive(sid)) return null;
            continue;
          }
        }

        const isRiichiDecl =
          action.type === 'riichi' &&
          action.tile != null &&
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

        const wasPendingRiichi = !!player.riichiSidewaysPending;
        const wasDoublePending = !!player.riichiDoublePending;
        const isSideways = isRiichiDecl || wasPendingRiichi;
        if (player.riichiSidewaysPending) player.riichiSidewaysPending = false;
        if (player.riichiDoublePending) player.riichiDoublePending = false;

        const discardIndex = player.discards.length;
        const sourceWorldPos =
          action.type === 'discard' || action.type === 'riichi'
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
          wasPendingRiichi,
          wasDoublePending,
          isKakan: false,
        };
        st.isFromCall = false;
        st.isRinshan = false;
        st.forbiddenDiscardIds = [];
        st.phase = 'DISCARD_CLAIM_CHECK';
        this.emitRender({ event: 'discard', seat, tile: chosenTile, isRiichiDeclare: isRiichiDecl });
      } else if (
        (st.phase === 'CHANKAN_CHECK' || st.phase === 'ANKAN_CHANKAN_CHECK') &&
        st.lastDiscard
      ) {
        const kSeat = st.lastDiscard.seat;
        const kTile = st.lastDiscard.tile;
        const kind: ClaimPromptKind = st.phase === 'ANKAN_CHANKAN_CHECK' ? 'ankan' : 'kakan';
        const claimResponses = await this.collectClaimResponses(sid, kSeat, kTile, kind);
        if (!claimResponses || !this.isActive(sid)) return null;

        const rawChankanRons = claimResponses
          .filter((c) => c.resp.type === 'ron' && c.opts.canRon)
          .map((c) => c.seat);
        const chankanRons = this.resolveRonWinnersByRules(rawChankanRons, kSeat);

        if (chankanRons.length > 0) {
          // Remove the contested kan tile from the declarer's hand without committing a meld
          const kPlayer = st.players[kSeat];
          kPlayer.hand = sortTiles(kPlayer.hand.filter((t) => t.uid !== kTile.uid));
          if (kPlayer.drawnTile && kPlayer.drawnTile.uid === kTile.uid) {
            kPlayer.drawnTile = null;
          }
          st.pendingKan = null;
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
          // Commit pending kan to hand/melds only after confirming no Chankan Ron
          const pending = st.pendingKan;
          if (pending) {
            const kPlayer = st.players[pending.seat];
            if (pending.type === 'ankan') {
              const rawKanTiles = kPlayer.hand.filter((t) => t.id === pending.tileId);
              // Place any Red 5 in an inner face-up slot (index 1 or 2) since indices 0 & 3 are face-down
              const normalTiles = rawKanTiles.filter((t) => !t.isRed);
              const redTiles = rawKanTiles.filter((t) => t.isRed);
              const kanTiles =
                redTiles.length > 0 && normalTiles.length >= 2
                  ? [normalTiles[0], ...redTiles, ...normalTiles.slice(1)]
                  : rawKanTiles;
              kPlayer.hand = sortTiles(kPlayer.hand.filter((t) => t.id !== pending.tileId));
              kPlayer.drawnTile = null;
              kPlayer.melds.push({
                type: 'ankan',
                tiles: kanTiles,
                calledTile: null,
                from: pending.seat,
              });
              st.kanOwners.push(pending.seat);
              st.lastKanWasAnkan = true;
              this.emitRender({ event: 'ankan', seat: pending.seat, tileId: pending.tileId });
            } else {
              let addIdx = kPlayer.hand.findIndex((t) => t.uid === pending.tile.uid);
              if (addIdx === -1) {
                addIdx = kPlayer.hand.findIndex((t) => t.id === pending.tileId);
              }
              const committedTile =
                addIdx >= 0 ? kPlayer.hand.splice(addIdx, 1)[0] : pending.tile;
              kPlayer.hand = sortTiles(kPlayer.hand);
              kPlayer.drawnTile = null;
              for (let mi = 0; mi < kPlayer.melds.length; mi++) {
                if (
                  kPlayer.melds[mi].type === 'pon' &&
                  kPlayer.melds[mi].tiles[0].id === pending.tileId
                ) {
                  kPlayer.melds[mi].type = 'kakan';
                  kPlayer.melds[mi].tiles.push(committedTile);
                  break;
                }
              }
              st.kanOwners.push(pending.seat);
              st.lastKanWasAnkan = false;
              this.emitRender({ event: 'kakan', seat: pending.seat, tile: committedTile });
            }
            st.pendingKan = null;
          }
          st.anyCallOccurred = true;
          this.clearAllIppatsu();
          st.phase = 'RINSHAN_DRAW';
        }
      } else if (st.phase === 'KITA_CHANKAN_CHECK' && st.lastDiscard) {
        const kSeat = st.lastDiscard.seat;
        const kTile = st.lastDiscard.tile;
        const claimResponses = await this.collectClaimResponses(sid, kSeat, kTile, 'kita');
        if (!claimResponses || !this.isActive(sid)) return null;

        const rawChankanRons = claimResponses
          .filter((c) => c.resp.type === 'ron' && c.opts.canRon)
          .map((c) => c.seat);
        const chankanRons = this.resolveRonWinnersByRules(rawChankanRons, kSeat);

        if (chankanRons.length > 0) {
          const kPlayer = st.players[kSeat];
          kPlayer.hand = sortTiles(kPlayer.hand.filter((t) => t.uid !== kTile.uid));
          if (kPlayer.drawnTile && kPlayer.drawnTile.uid === kTile.uid) {
            kPlayer.drawnTile = null;
          }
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
          const kPlayer = st.players[kSeat];
          let rmIdx = kPlayer.hand.findIndex((t) => t.uid === kTile.uid);
          if (rmIdx === -1) rmIdx = kPlayer.hand.findIndex((t) => t.id === 30);
          const extracted = rmIdx >= 0 ? kPlayer.hand.splice(rmIdx, 1)[0] : kTile;
          kPlayer.hand = sortTiles(kPlayer.hand);
          if (kPlayer.drawnTile && kPlayer.drawnTile.uid === extracted.uid) {
            kPlayer.drawnTile = null;
          }
          kPlayer.kitaTiles.push(extracted);
          st.anyCallOccurred = true;
          this.clearAllIppatsu();
          this.emitRender({ event: 'kita', seat: kSeat, tile: extracted });
          st.phase = 'KITA_RINSHAN_DRAW';
        }
      } else if (st.phase === 'KITA_RINSHAN_DRAW') {
        if (getRemainingDraws(st) <= 0) {
          roundResult = this.applyExhaustiveDraw();
          st.roundOver = true;
          st.phase = 'ROUND_END_CHECK';
          continue;
        }
        const pKita = st.players[st.turn];
        // Draw replacement tile from tail of live wall so all 14 deadWall tiles stay intact
        const repTile = st.wall[--st.drawLimit];
        st.isRinshan = true;
        st.isFromCall = false;
        st.forbiddenDiscardIds = [];
        pKita.drawnTile = repTile;
        pKita.hand.push(repTile);
        st.phase = 'SELF_ACTION_WAIT';
        this.emitRender({ event: 'rinshan_draw', seat: st.turn });
        await this.emitVisualEvent(sid, {
          type: 'draw',
          seat: st.turn,
          tile: repTile,
          isRinshan: true,
        });
        if (!this.isActive(sid)) return null;
      } else if (st.phase === 'DISCARD_CLAIM_CHECK' && st.lastDiscard) {
        const dSeat = st.lastDiscard.seat;
        const dTile = st.lastDiscard.tile;
        const dIndex = st.lastDiscard.index ?? 0;
        const wasRiichiDecl = st.lastDiscard.isRiichiDeclare;
        const wasSideways = !!st.lastDiscard.isSideways;
        const wasPendingRiichi = !!st.lastDiscard.wasPendingRiichi;
        const wasDoublePending = !!st.lastDiscard.wasDoublePending;
        const wasFirstTurnUninterruptedRiichi =
          wasRiichiDecl && st.players[dSeat].discards.length === 1 && !st.anyCallOccurred;

        const claimResponses = await this.collectClaimResponses(sid, dSeat, dTile, 'discard');
        if (!claimResponses || !this.isActive(sid)) return null;

        const rawRonSeats = claimResponses
          .filter((c) => c.resp.type === 'ron' && c.opts.canRon)
          .map((c) => c.seat);
        const ronSeats = this.resolveRonWinnersByRules(rawRonSeats, dSeat);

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

        // Reveal delayed kan dora (for minkan/kakan when immediateKanDora === false) once discard is not ronned
        if (st.pendingKanDora > 0) {
          st.revealedDoraCount = Math.min(5, st.revealedDoraCount + st.pendingKanDora);
          st.pendingKanDora = 0;
        }

        // 四槓散了: 4 kans by 2+ players, post-rinshan discard not ronned
        if (st.pendingSuukaikan) {
          st.pendingSuukaikan = false;
          if (st.rules.abortiveDraws !== false) {
            roundResult = this.applyAbortiveDraw('四槓散了');
            st.roundOver = true;
            st.phase = 'ROUND_END_CHECK';
            continue;
          }
        }

        const discarder = st.players[dSeat];
        discarder.isTempFuriten = false;
        if ((wasRiichiDecl || wasPendingRiichi) && !discarder.isRiichi) {
          discarder.score -= 1000;
          st.riichiSticks++;
          discarder.isRiichi = true;
          discarder.ippatsu = wasRiichiDecl;
          discarder.riichiDiscardsSnapshot = st.discardSequence.length;
          if (wasFirstTurnUninterruptedRiichi || wasDoublePending) {
            discarder.isDoubleRiichi = true;
          }
          this.emitRender({ event: 'riichi_confirmed', seat: dSeat });
          await this.emitVisualEvent(sid, {
            type: 'riichi',
            seat: dSeat,
            isDoubleRiichi: discarder.isDoubleRiichi,
          });
          if (!this.isActive(sid)) return null;

          // 四家立直: 4-player only — all 4 players have confirmed Riichi (no Ron on 4th Riichi discard)
          if (
            st.players.length === 4 &&
            st.rules.abortiveDraws !== false &&
            st.players.every((pl) => pl.isRiichi)
          ) {
            roundResult = this.applyAbortiveDraw('四家立直');
            st.roundOver = true;
            st.phase = 'ROUND_END_CHECK';
            continue;
          }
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
          if (cType === 'pon' || cType === 'minkan') {
            this.updatePaoOnOpenCall(cPlayer, dTile.id, dSeat);
          }
          discarder.discards[dIndex].calledBy = cSeat;
          if (wasSideways) {
            discarder.riichiSidewaysPending = true;
            if (wasFirstTurnUninterruptedRiichi || wasDoublePending) {
              discarder.riichiDoublePending = true;
            }
          }

          st.anyCallOccurred = true;
          this.clearAllIppatsu();
          st.turn = cSeat;
          if (cType === 'minkan') {
            st.kanOwners.push(cSeat);
            st.lastKanWasAnkan = false;
            st.forbiddenDiscardIds = [];
            st.phase = 'RINSHAN_DRAW';
          } else {
            st.forbiddenDiscardIds = getKuikaeForbiddenIds(cType, dTile.id, consume);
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
          // 四風連打: 4-player only — first 4 discards with no calls are all the identical wind tile
          if (
            st.players.length === 4 &&
            st.rules.abortiveDraws !== false &&
            !st.anyCallOccurred &&
            st.discardSequence.length === 4
          ) {
            const firstWind = st.discardSequence[0].tileId;
            const isWind = firstWind >= 27 && firstWind <= 30;
            const allSameWind =
              isWind && st.discardSequence.every((entry) => entry.tileId === firstWind);
            const allDistinctSeats =
              new Set(st.discardSequence.map((entry) => entry.seat)).size === 4;
            if (allSameWind && allDistinctSeats) {
              roundResult = this.applyAbortiveDraw('四風連打');
              st.roundOver = true;
              st.phase = 'ROUND_END_CHECK';
              continue;
            }
          }
          st.turn = (dSeat + 1) % st.players.length;
          st.phase = 'TURN_START';
        }
      }
    }

    if (!this.isActive(sid) || !roundResult) return null;

    st.lastRoundResult = roundResult;
    this.finalizeRoundForGameOver(roundResult);
    this.emitRender({ event: 'round_end', result: roundResult });
    await this.emitVisualEvent(sid, { type: 'round_end', result: roundResult });
    if (!this.isActive(sid)) return null;

    if (typeof this.cb.onRoundEnd === 'function') {
      await this.cb.onRoundEnd(st, roundResult);
    }
    if (!this.isActive(sid)) return null;

    if (!st.gameOver) {
      this.advanceToNextRound(roundResult);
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
