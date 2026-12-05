import {
  type DiscardRecord,
  type DiscardSequenceEntry,
  type GameState,
  type LastDiscardInfo,
  type Meld,
  type Player,
  type RoundResult,
  type RoundWinner,
  type Tile,
  createMaskedTile,
} from '../mahjong/rules.ts';
import type { ClaimAction, ClaimOptions, SelfLegalActions } from '../mahjong/advisor.ts';
import type { VisualEvent } from '../mahjong/engine.ts';
import type {
  ClientClaimOptions,
  ClientGameState,
  ClientPromptPayload,
  IndexedClaimOption,
  ServerGameState,
} from './protocol.ts';

// ============================================================================
// 1. Coordinate Transform Helpers (Absolute 0..N-1 <-> Viewer-Relative 0..N-1)
// ============================================================================

export function toRelativeSeat(absSeat: number, viewerSeat: number, seatCount = 4): number {
  if (absSeat < 0) return absSeat;
  const n = seatCount === 3 ? 3 : 4;
  return (((absSeat - viewerSeat) % n) + n) % n;
}

export function toAbsoluteSeat(relSeat: number, viewerSeat: number, seatCount = 4): number {
  if (relSeat < 0) return relSeat;
  const n = seatCount === 3 ? 3 : 4;
  return (((relSeat + viewerSeat) % n) + n) % n;
}

function makeHiddenHandUid(relSeat: number, slotIndex: number): number {
  return -(relSeat * 100 + slotIndex + 1);
}

function makeHiddenWallUid(index: number): number {
  return -(1000 + index);
}

function makeHiddenDeadWallUid(index: number): number {
  return -(2000 + index);
}

function cloneTile(t: Tile): Tile {
  return { uid: t.uid, id: t.id, isRed: t.isRed };
}

function rotateMeld(meld: Meld, viewerSeat: number, seatCount: number): Meld {
  return {
    type: meld.type,
    tiles: meld.tiles.map(cloneTile),
    calledTile: meld.calledTile ? cloneTile(meld.calledTile) : null,
    from: meld.from < 0 ? meld.from : toRelativeSeat(meld.from, viewerSeat, seatCount),
  };
}

function rotateDiscard(d: DiscardRecord, viewerSeat: number, seatCount: number): DiscardRecord {
  return {
    tile: cloneTile(d.tile),
    isTsumogiri: d.isTsumogiri,
    isRiichiDeclare: d.isRiichiDeclare,
    calledBy: d.calledBy === null ? null : toRelativeSeat(d.calledBy, viewerSeat, seatCount),
  };
}

function rotateLastDiscard(
  lastDiscard: LastDiscardInfo | null,
  viewerSeat: number,
  seatCount: number,
): LastDiscardInfo | null {
  if (!lastDiscard) return null;
  return {
    seat: toRelativeSeat(lastDiscard.seat, viewerSeat, seatCount),
    tile: cloneTile(lastDiscard.tile),
    index: lastDiscard.index,
    isRiichiDeclare: lastDiscard.isRiichiDeclare,
    isSideways: lastDiscard.isSideways,
    wasPendingRiichi: lastDiscard.wasPendingRiichi,
    wasDoublePending: lastDiscard.wasDoublePending,
    isKakan: lastDiscard.isKakan,
    isAnkan: lastDiscard.isAnkan,
  };
}

function rotateDiscardSequence(
  seq: DiscardSequenceEntry[],
  viewerSeat: number,
  seatCount: number,
): DiscardSequenceEntry[] {
  return seq.map((entry) => ({
    seat: toRelativeSeat(entry.seat, viewerSeat, seatCount),
    tileId: entry.tileId,
    roundDiscardIdx: entry.roundDiscardIdx,
  }));
}

function rotateArrayBySeat<T>(arr: T[], viewerSeat: number, seatCount: number): T[] {
  const n = seatCount === 3 ? 3 : 4;
  const out: T[] = new Array(n);
  for (let rel = 0; rel < n; rel++) {
    const abs = toAbsoluteSeat(rel, viewerSeat, n);
    out[rel] = arr[abs];
  }
  return out;
}

export function projectRoundResultForSeat(
  result: RoundResult | null,
  viewerSeat: number,
  seatCount?: number,
): RoundResult | null {
  if (!result) return null;
  const n = seatCount ?? (result.deltas.length === 3 ? 3 : 4);
  if (result.type === 'win') {
    const winners: RoundWinner[] = result.winners.map((w) => ({
      seat: toRelativeSeat(w.seat, viewerSeat, n),
      name: w.name,
      hand: w.hand.map(cloneTile),
      melds: w.melds.map((m) => rotateMeld(m, viewerSeat, n)),
      kitaTiles: w.kitaTiles ? w.kitaTiles.map(cloneTile) : undefined,
      winTile: w.winTile ? cloneTile(w.winTile) : null,
      score: {
        ...w.score,
        yakuList: w.score.yakuList.map((y) => ({ ...y })),
        fuBreakdown: w.score.fuBreakdown
          ? {
              ...w.score.fuBreakdown,
              items: w.score.fuBreakdown.items.map((item) => ({ ...item })),
            }
          : { rawFu: w.score.fu, roundedFu: w.score.fu, items: [] },
        payment: { ...w.score.payment },
      },
      paoLiability: w.paoLiability
        ? {
            seat: toRelativeSeat(w.paoLiability.seat, viewerSeat, n),
            yakuNames: w.paoLiability.yakuNames.slice(),
            isFullLiability: w.paoLiability.isFullLiability,
          }
        : undefined,
      paoLiabilities: w.paoLiabilities
        ? w.paoLiabilities.map((pl) => ({
            seat: toRelativeSeat(pl.seat, viewerSeat, n),
            yakuNames: pl.yakuNames.slice(),
            isFullLiability: pl.isFullLiability,
          }))
        : undefined,
    }));
    return {
      type: 'win',
      winType: result.winType,
      winners,
      loserSeat: result.loserSeat < 0 ? -1 : toRelativeSeat(result.loserSeat, viewerSeat, n),
      deltas: rotateArrayBySeat(result.deltas, viewerSeat, n),
      dealerKept: result.dealerKept,
    };
  }

  const waitsBySeat: Record<number, number[]> = {};
  for (let abs = 0; abs < n; abs++) {
    const rel = toRelativeSeat(abs, viewerSeat, n);
    waitsBySeat[rel] = (result.waitsBySeat[abs] || []).slice();
  }
  return {
    type: 'draw',
    reason: result.reason,
    tenpaiSeats: result.tenpaiSeats.map((s) => toRelativeSeat(s, viewerSeat, n)),
    notenSeats: result.notenSeats.map((s) => toRelativeSeat(s, viewerSeat, n)),
    waitsBySeat,
    deltas: rotateArrayBySeat(result.deltas, viewerSeat, n),
    dealerKept: result.dealerKept,
    isAbortive: result.isAbortive,
    nagashiSeats: result.nagashiSeats
      ? result.nagashiSeats.map((s) => toRelativeSeat(s, viewerSeat, n))
      : undefined,
  };
}

function shouldRevealOpponentHand(serverState: ServerGameState, absSeat: number): boolean {
  if (!serverState.roundOver || !serverState.lastRoundResult) return false;
  const res = serverState.lastRoundResult;
  if (res.type === 'win') {
    return res.winners.some((w) => w.seat === absSeat);
  }
  return res.tenpaiSeats.includes(absSeat);
}

function shouldRevealUraDora(serverState: ServerGameState): boolean {
  if (!serverState.roundOver || !serverState.lastRoundResult) return false;
  const res = serverState.lastRoundResult;
  if (res.type !== 'win') return false;
  return res.winners.some((w) => serverState.players[w.seat]?.isRiichi);
}

// ============================================================================
// 2. SeatProjector: ServerGameState -> ClientGameState (Full Mask + Rotation)
// ============================================================================

export function projectGameStateForSeat(
  serverState: ServerGameState,
  viewerSeat: number,
): ClientGameState {
  const seatCount = serverState.players.length === 3 ? 3 : 4;
  const players: Player[] = new Array(seatCount);

  for (let rel = 0; rel < seatCount; rel++) {
    const abs = toAbsoluteSeat(rel, viewerSeat, seatCount);
    const p = serverState.players[abs];
    const revealHand = rel === 0 || shouldRevealOpponentHand(serverState, abs);

    let hand: Tile[];
    let drawnTile: Tile | null;
    if (revealHand) {
      hand = p.hand.map(cloneTile);
      drawnTile = p.drawnTile ? cloneTile(p.drawnTile) : null;
    } else {
      hand = p.hand.map((_, idx) => createMaskedTile(makeHiddenHandUid(rel, idx)));
      drawnTile =
        p.drawnTile && hand.length > 0 ? cloneTile(hand[hand.length - 1]) : null;
    }

    players[rel] = {
      seat: rel,
      name: p.name,
      isHuman: rel === 0 ? true : p.isHuman,
      score: p.score,
      hand,
      drawnTile,
      melds: p.melds.map((m) => rotateMeld(m, viewerSeat, seatCount)),
      kitaTiles: (p.kitaTiles || []).map(cloneTile),
      discards: p.discards.map((d) => rotateDiscard(d, viewerSeat, seatCount)),
      isRiichi: p.isRiichi,
      ippatsu: p.ippatsu,
      isDoubleRiichi: p.isDoubleRiichi,
      isTempFuriten: rel === 0 ? p.isTempFuriten : false,
      isRiichiFuriten: rel === 0 ? p.isRiichiFuriten : false,
      riichiDiscardsSnapshot: p.riichiDiscardsSnapshot,
      firstTurnUninterrupted: p.firstTurnUninterrupted,
      riichiSidewaysPending: p.riichiSidewaysPending,
      riichiDoublePending: p.riichiDoublePending,
      pao: {
        daisangen:
          p.pao?.daisangen != null ? toRelativeSeat(p.pao.daisangen, viewerSeat, seatCount) : null,
        daisuushi:
          p.pao?.daisuushi != null ? toRelativeSeat(p.pao.daisuushi, viewerSeat, seatCount) : null,
      },
    };
  }

  // Mask all unseen wall tiles (only length/drawCursor/drawLimit are needed for 3D wall)
  const wall: Tile[] = serverState.wall.map((_, idx) => createMaskedTile(makeHiddenWallUid(idx)));

  // Mask deadWall except revealed dora indicators (4..4+revealed) and revealed ura-dora (9..9+revealed)
  const revealUra = shouldRevealUraDora(serverState);
  const revealed =
    typeof serverState.revealedDoraCount === 'number'
      ? Math.max(1, Math.min(5, serverState.revealedDoraCount))
      : Math.max(1, Math.min(5, 1 + serverState.kanCount));
  const doraEnd = 4 + revealed;
  const uraEnd = 9 + revealed;
  const deadWall: Tile[] = serverState.deadWall.map((t, idx) => {
    const isRevealedDora = idx >= 4 && idx < doraEnd;
    const isRevealedUra = revealUra && idx >= 9 && idx < uraEnd;
    if (isRevealedDora || isRevealedUra) {
      return cloneTile(t);
    }
    return createMaskedTile(makeHiddenDeadWallUid(idx));
  });

  return {
    __viewSpace: 'relative',
    viewerSeat: 0,
    seed: 0, // Never leak server RNG seed to clients
    rules: {
      ...serverState.rules,
      uma: [...serverState.rules.uma],
    },
    initialDealer: toRelativeSeat(serverState.initialDealer, viewerSeat, seatCount),
    roundWind: serverState.roundWind,
    roundNumber: serverState.roundNumber,
    dealer: toRelativeSeat(serverState.dealer, viewerSeat, seatCount),
    honba: serverState.honba,
    riichiSticks: serverState.riichiSticks,
    players,
    wall,
    deadWall,
    drawCursor: serverState.drawCursor,
    drawLimit: serverState.drawLimit,
    kanCount: serverState.kanCount,
    revealedDoraCount: revealed,
    pendingKanDora: serverState.pendingKanDora ?? 0,
    kanOwners: (serverState.kanOwners ?? []).map((s) => toRelativeSeat(s, viewerSeat, seatCount)),
    lastKanWasAnkan: !!serverState.lastKanWasAnkan,
    pendingSuukaikan: !!serverState.pendingSuukaikan,
    pendingKan: serverState.pendingKan
      ? {
          type: serverState.pendingKan.type,
          seat: toRelativeSeat(serverState.pendingKan.seat, viewerSeat, seatCount),
          tileId: serverState.pendingKan.tileId,
          tile: cloneTile(serverState.pendingKan.tile),
        }
      : null,
    forbiddenDiscardIds:
      toRelativeSeat(serverState.turn, viewerSeat, seatCount) === 0
        ? (serverState.forbiddenDiscardIds ?? []).slice()
        : [],
    turn: toRelativeSeat(serverState.turn, viewerSeat, seatCount),
    phase: serverState.phase,
    isFromCall: serverState.isFromCall,
    isRinshan: serverState.isRinshan,
    canSelfKan: serverState.canSelfKan,
    anyCallOccurred: serverState.anyCallOccurred,
    lastDiscard: rotateLastDiscard(serverState.lastDiscard, viewerSeat, seatCount),
    discardSequence: rotateDiscardSequence(serverState.discardSequence, viewerSeat, seatCount),
    roundOver: serverState.roundOver,
    gameOver: serverState.gameOver,
    lastRoundResult: projectRoundResultForSeat(serverState.lastRoundResult, viewerSeat, seatCount),
    roundCount: serverState.roundCount,
    aiLevel: serverState.aiLevel,
  };
}

export function hydrateClientGameState(clientState: ClientGameState): GameState {
  return {
    ...clientState,
    rng: () => 0.5,
  };
}

export function projectVisualEventForSeat(
  event: VisualEvent,
  viewerSeat: number,
  seatCount = 4,
): VisualEvent {
  switch (event.type) {
    case 'draw': {
      const rel = toRelativeSeat(event.seat, viewerSeat, seatCount);
      return {
        type: 'draw',
        seat: rel,
        tile:
          rel === 0
            ? cloneTile(event.tile)
            : createMaskedTile(makeHiddenHandUid(rel, 13)),
        isRinshan: event.isRinshan,
      };
    }
    case 'discard':
      return {
        type: 'discard',
        seat: toRelativeSeat(event.seat, viewerSeat, seatCount),
        tile: cloneTile(event.tile),
        discardIndex: event.discardIndex,
        isRiichiDeclare: event.isRiichiDeclare,
        sourceWorldPos: null,
      };
    case 'riichi_declare':
      return {
        type: 'riichi_declare',
        seat: toRelativeSeat(event.seat, viewerSeat, seatCount),
        isDoubleRiichi: event.isDoubleRiichi,
      };
    case 'riichi':
      return {
        type: 'riichi',
        seat: toRelativeSeat(event.seat, viewerSeat, seatCount),
        isDoubleRiichi: event.isDoubleRiichi,
      };
    case 'call_banner':
      return {
        type: 'call_banner',
        label: event.label,
        seat: toRelativeSeat(event.seat, viewerSeat, seatCount),
        seats: event.seats
          ? event.seats.map((s) => toRelativeSeat(s, viewerSeat, seatCount))
          : undefined,
      };
    case 'round_end':
      return {
        type: 'round_end',
        result: projectRoundResultForSeat(event.result, viewerSeat, seatCount),
      };
  }
}

export function buildIndexedClaimOptions(options: ClaimOptions): {
  clientOptions: ClientClaimOptions;
  optionMap: Map<string, { type: 'pon' | 'minkan' | 'chi'; tiles: Tile[] }>;
} {
  const optionMap = new Map<string, { type: 'pon' | 'minkan' | 'chi'; tiles: Tile[] }>();

  const ponOptions: IndexedClaimOption[] = options.ponOptions.map((tiles, idx) => {
    const optionId = `pon:${idx}`;
    optionMap.set(optionId, { type: 'pon', tiles });
    return { optionId, tiles: tiles.map(cloneTile) };
  });

  const minkanOptions: IndexedClaimOption[] = options.minkanOptions.map((tiles, idx) => {
    const optionId = `minkan:${idx}`;
    optionMap.set(optionId, { type: 'minkan', tiles });
    return { optionId, tiles: tiles.map(cloneTile) };
  });

  const chiOptions: IndexedClaimOption[] = options.chiOptions.map((tiles, idx) => {
    const optionId = `chi:${idx}`;
    optionMap.set(optionId, { type: 'chi', tiles });
    return { optionId, tiles: tiles.map(cloneTile) };
  });

  return {
    clientOptions: {
      canRon: options.canRon,
      ronScore: options.ronScore,
      ponOptions,
      minkanOptions,
      chiOptions,
    },
    optionMap,
  };
}

export function projectSelfPrompt(
  promptSeq: number,
  legal: SelfLegalActions,
  durationMs: number,
  remainingMs: number,
): ClientPromptPayload {
  return {
    type: 'self',
    seat: 0,
    promptSeq,
    durationMs,
    remainingMs,
    legal: {
      discards: legal.discards.map(cloneTile),
      canTsumo: legal.canTsumo,
      tsumoScore: legal.tsumoScore,
      riichiDiscards: legal.riichiDiscards.map(cloneTile),
      ankans: legal.ankans.slice(),
      kakans: legal.kakans.slice(),
      canKyushu: !!legal.canKyushu,
      canKita: !!legal.canKita,
    },
  };
}

export function projectClaimPrompt(
  promptSeq: number,
  clientOptions: ClientClaimOptions,
  durationMs: number,
  remainingMs: number,
): ClientPromptPayload {
  return {
    type: 'claim',
    seat: 0,
    promptSeq,
    durationMs,
    remainingMs,
    options: clientOptions,
  };
}

// ============================================================================
// 3. Parallel Claim Resolver (Early Resolution + Double/Triple Ron Preserved)
// ============================================================================

export type ClaimPriority = 0 | 1 | 2 | 3;

export function getMaxClaimPriority(options: ClaimOptions): ClaimPriority {
  if (options.canRon) return 3;
  if (options.ponOptions.length > 0 || options.minkanOptions.length > 0) return 2;
  if (options.chiOptions.length > 0) return 1;
  return 0;
}

export function getActionPriority(action: ClaimAction): ClaimPriority {
  if (action.type === 'ron') return 3;
  if (action.type === 'pon' || action.type === 'minkan') return 2;
  if (action.type === 'chi') return 1;
  return 0;
}

export interface ParallelClaimEntry {
  seat: number;
  options: ClaimOptions;
  maxPriority: ClaimPriority;
  submitted: ClaimAction | null;
}

export class ParallelClaimResolver {
  readonly entries = new Map<number, ParallelClaimEntry>();
  private _resolved = false;

  constructor(candidates: Array<{ seat: number; options: ClaimOptions }>) {
    for (const c of candidates) {
      this.entries.set(c.seat, {
        seat: c.seat,
        options: c.options,
        maxPriority: getMaxClaimPriority(c.options),
        submitted: null,
      });
    }
  }

  get isResolved(): boolean {
    return this._resolved;
  }

  hasPendingSeat(seat: number): boolean {
    const e = this.entries.get(seat);
    return !!e && e.submitted === null;
  }

  getPendingSeats(): number[] {
    const seats: number[] = [];
    for (const e of this.entries.values()) {
      if (e.submitted === null) seats.push(e.seat);
    }
    return seats;
  }

  submit(seat: number, action: ClaimAction): boolean {
    if (this._resolved) return false;
    const entry = this.entries.get(seat);
    if (!entry || entry.submitted !== null) return false;
    entry.submitted = action;
    if (this.canResolveNow()) {
      this._resolved = true;
      return true;
    }
    return false;
  }

  canResolveNow(): boolean {
    if (this._resolved) return true;
    const pending: ParallelClaimEntry[] = [];
    let highestSubmitted: ClaimPriority = 0;

    for (const e of this.entries.values()) {
      if (e.submitted === null) {
        pending.push(e);
      } else {
        const p = getActionPriority(e.submitted);
        if (p > highestSubmitted) highestSubmitted = p;
      }
    }

    if (pending.length === 0) return true;

    // If someone already declared Ron, wait ONLY for any other unresponded Ron-eligible seats
    // (preserving Double Ron / Triple Ron without waiting for lower-priority pon/chi seats).
    if (highestSubmitted === 3) {
      return pending.every((e) => e.maxPriority < 3);
    }

    // If someone submitted Pon/Minkan (2) or Chi (1), resolve immediately once no unresponded seat
    // can submit a strictly higher (or equal-for-pon? Note: only 1 seat can pon/minkan a given tile,
    // and only 1 seat can chi!) priority action.
    if (highestSubmitted > 0) {
      return pending.every((e) => e.maxPriority < highestSubmitted);
    }

    // Nobody submitted a positive claim yet: resolve if no remaining seat has any positive option
    return pending.every((e) => e.maxPriority === 0);
  }

  finalizeWithPasses(): Map<number, ClaimAction> {
    this._resolved = true;
    const result = new Map<number, ClaimAction>();
    for (const e of this.entries.values()) {
      result.set(e.seat, e.submitted ?? { type: 'pass' });
    }
    return result;
  }
}
