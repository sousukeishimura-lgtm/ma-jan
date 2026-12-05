import type { ScoreResult } from './scoring.ts';

// ============================================================================
// 1. Tile Definitions, Constants & Pure Helpers
// ============================================================================

export interface Tile {
  uid: number;
  id: number; // 0-8: 1m-9m, 9-17: 1p-9p, 18-26: 1s-9s, 27-30: ESWN, 31-33: White/Green/Red
  isRed: boolean;
}

export const NEXT_TILE: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 0,
  10, 11, 12, 13, 14, 15, 16, 17, 9,
  19, 20, 21, 22, 23, 24, 25, 26, 18,
  28, 29, 30, 27,
  32, 33, 31,
];

export const YAOCHU_IDS: readonly number[] = [
  0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33,
];

export const DRAGON_IDS: readonly number[] = [31, 32, 33];

const RED_FIVE_IDS: Record<number, boolean> = { 4: true, 13: true, 22: true };

export const WIND_LABELS: readonly string[] = ['東', '南', '西', '北'];
export const HONOR_LABELS: readonly string[] = ['東', '南', '西', '北', '白', '發', '中'];
export const KANJI_NUMS: readonly string[] = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SUIT_CHARS: readonly string[] = ['m', 'p', 's', 'z'];

export function createMulberry32(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function isSanmaExcludedTileId(id: number): boolean {
  return id >= 1 && id <= 7; // 2m..8m excluded in 3-player Mahjong
}

export function isTileIdInDeck(id: number, playerCount: 3 | 4 = 4): boolean {
  if (id < 0 || id >= 34) return false;
  if (playerCount === 3 && isSanmaExcludedTileId(id)) return false;
  return true;
}

export function getNextDoraTileId(indicatorId: number, playerCount: 3 | 4 = 4): number {
  if (playerCount === 3 && indicatorId === 0) return 8; // 1m indicator wraps to 9m in Sanma
  return NEXT_TILE[indicatorId];
}

export function getNextTileId(id: number, playerCount: 3 | 4 = 4): number {
  return getNextDoraTileId(id, playerCount);
}

/**
 * Maps a logical relative seat (0=self, 1=shimocha, 2=toimen/kamicha, 3=kamicha)
 * to a physical 4-sided table side (0=bottom, 1=right, 2=top, 3=left).
 * In 3-player Sanma, seat 2 (kamicha) maps to physical side 3 (left), leaving side 2 (top) empty.
 */
export function logicalRelSeatToTableSide(relSeat: number, seatCount: number): number {
  if (seatCount === 3) {
    if (relSeat === 2) return 3;
    return relSeat === 1 ? 1 : 0;
  }
  return ((relSeat % 4) + 4) % 4;
}

export function createFullDeck(useRedFives = true, playerCount: 3 | 4 = 4): Tile[] {
  const deck: Tile[] = [];
  let uid = 0;
  for (let id = 0; id < 34; id++) {
    if (playerCount === 3 && isSanmaExcludedTileId(id)) continue;
    for (let copy = 0; copy < 4; copy++) {
      const isRed = useRedFives && !!RED_FIVE_IDS[id] && copy === 0;
      deck.push({ uid: uid++, id, isRed });
    }
  }
  return deck;
}

export function shuffleDeck(deck: Tile[], rng: () => number = Math.random): Tile[] {
  const arr = deck.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function getSuit(id: number): number {
  if (id < 9) return 0;
  if (id < 18) return 1;
  if (id < 27) return 2;
  return 3;
}

export function getNumber(id: number): number {
  if (id >= 27) return 0;
  return (id % 9) + 1;
}

export function isNumberTile(id: number): boolean {
  return id >= 0 && id < 27;
}

export function isHonor(id: number): boolean {
  return id >= 27 && id <= 33;
}

export function isTerminal(id: number): boolean {
  return id < 27 && (id % 9 === 0 || id % 9 === 8);
}

export function isTerminalOrHonor(id: number): boolean {
  return id >= 27 || id % 9 === 0 || id % 9 === 8;
}

export function isSimple(id: number): boolean {
  return id < 27 && id % 9 >= 1 && id % 9 <= 7;
}

export function isGreenTile(id: number): boolean {
  return id === 19 || id === 20 || id === 21 || id === 23 || id === 25 || id === 32;
}

export function countTileDoraValue(
  tile: Tile,
  doraIndicators: Tile[],
  playerCount: 3 | 4 = 4,
): number {
  let val = tile.isRed ? 1 : 0;
  for (let i = 0; i < doraIndicators.length; i++) {
    if (getNextDoraTileId(doraIndicators[i].id, playerCount) === tile.id) val++;
  }
  return val;
}

export function isTileDora(
  tile: Tile,
  doraIndicators: Tile[],
  playerCount: 3 | 4 = 4,
): boolean {
  return countTileDoraValue(tile, doraIndicators, playerCount) > 0;
}

export function countDistinctYaochu(hand: Tile[]): number {
  const seen = new Uint8Array(34);
  let count = 0;
  for (let i = 0; i < hand.length; i++) {
    const id = hand[i].id;
    if (isTerminalOrHonor(id) && !seen[id]) {
      seen[id] = 1;
      count++;
    }
  }
  return count;
}

export function getKuikaeForbiddenIds(
  callType: 'pon' | 'chi',
  calledTileId: number,
  consumeTiles: Tile[],
): number[] {
  const forbidden: number[] = [calledTileId];
  if (callType !== 'chi' || consumeTiles.length !== 2 || !isNumberTile(calledTileId)) {
    return forbidden;
  }
  const a = Math.min(consumeTiles[0].id, consumeTiles[1].id);
  const b = Math.max(consumeTiles[0].id, consumeTiles[1].id);
  const num = calledTileId % 9;
  if (a === calledTileId + 1 && b === calledTileId + 2 && num + 3 <= 8) {
    forbidden.push(calledTileId + 3);
  } else if (a === calledTileId - 2 && b === calledTileId - 1 && num - 3 >= 0) {
    forbidden.push(calledTileId - 3);
  }
  return forbidden;
}

export function compareTiles(a: Tile, b: Tile): number {
  if (a.id !== b.id) return a.id - b.id;
  if (a.isRed !== b.isRed) return a.isRed ? -1 : 1;
  return a.uid - b.uid;
}

export function sortTiles(tiles: Tile[]): Tile[] {
  return tiles.slice().sort(compareTiles);
}

export function toCounts(tiles: Array<Tile | number>): Int8Array {
  const counts = new Int8Array(34);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const id = typeof t === 'number' ? t : t.id;
    counts[id]++;
  }
  return counts;
}

export function idToCode(id: number): string {
  if (id < 27) {
    return String((id % 9) + 1) + SUIT_CHARS[Math.floor(id / 9)];
  }
  return String(id - 26) + 'z';
}

export function tileToCode(tile: Tile): string {
  if (tile.isRed) {
    return '0' + SUIT_CHARS[Math.floor(tile.id / 9)];
  }
  return idToCode(tile.id);
}

export function idToLabel(id: number): string {
  if (id < 9) return KANJI_NUMS[id] + '萬';
  if (id < 18) return String((id % 9) + 1) + '筒';
  if (id < 27) return String((id % 9) + 1) + '索';
  return HONOR_LABELS[id - 27];
}

export function tileToLabel(tile: Tile): string {
  return (tile.isRed ? '赤' : '') + idToLabel(tile.id);
}

export function parseTiles(str: string): Tile[] {
  const tiles: Tile[] = [];
  let buf: string[] = [];
  let uid = 1000;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch >= '0' && ch <= '9') {
      buf.push(ch);
    } else if (ch === 'm' || ch === 'p' || ch === 's' || ch === 'z') {
      const base = ch === 'm' ? 0 : ch === 'p' ? 9 : ch === 's' ? 18 : 27;
      for (let j = 0; j < buf.length; j++) {
        const d = buf[j];
        if (d === '0' && ch !== 'z') {
          tiles.push({ uid: uid++, id: base + 4, isRed: true });
        } else {
          const n = parseInt(d, 10);
          tiles.push({ uid: uid++, id: base + (n - 1), isRed: false });
        }
      }
      buf = [];
    }
  }
  return tiles;
}

// ============================================================================
// 2. Deterministic 136-Slot Wall Mapping
// ============================================================================

export interface WallSlot {
  side: number; // 0..3
  stackIdx: number; // 0..16 (4p) or 0..13 (3p)
  tier: number; // 1 = upper, 0 = lower
}

const SANMA_WALL_SIDE_LENGTHS = [28, 26, 28, 26] as const;
const SANMA_WALL_SIDE_STARTS = [0, 28, 54, 82] as const;

export function mapWallIndexToSlot(
  dealerSeat: number,
  globalIdx: number,
  totalTiles = 136,
): WallSlot {
  if (totalTiles === 108) {
    const startSide = ((dealerSeat % 4) + 4) % 4;
    const breakOffset = (SANMA_WALL_SIDE_STARTS[startSide] + 6) % 108;
    const slot = (breakOffset + globalIdx) % 108;
    let side = 0;
    for (let s = 3; s >= 0; s--) {
      if (slot >= SANMA_WALL_SIDE_STARTS[s]) {
        side = s;
        break;
      }
    }
    const inSide = slot - SANMA_WALL_SIDE_STARTS[side];
    const stackIdx = Math.floor(inSide / 2);
    const tier = inSide % 2 === 0 ? 1 : 0;
    return { side, stackIdx, tier };
  }
  const breakOffset = ((dealerSeat * 34) + 8) % 136;
  const slot = (breakOffset + globalIdx) % 136;
  const side = Math.floor(slot / 34);
  const inSide = slot % 34;
  const stackIdx = Math.floor(inSide / 2);
  const tier = inSide % 2 === 0 ? 1 : 0;
  return { side, stackIdx, tier };
}

export function getWallSideStacks(side: number, totalTiles = 136): number {
  if (totalTiles === 108) {
    return SANMA_WALL_SIDE_LENGTHS[((side % 4) + 4) % 4] / 2;
  }
  return 17;
}

// ============================================================================
// 3. Game State & Pure Accessors
// ============================================================================

export type GameMode = 'tonpuu' | 'hanchan';

export type PaoHonbaPayer = 'pao' | 'discarder';
export type TieBreakerMode = 'kamicha' | 'split';

export interface GameRules {
  playerCount?: 3 | 4;
  mode: GameMode;
  initialScore: number;
  returnScore: number;
  uma: number[];
  redFives: boolean;
  kitaDora?: boolean;
  allowChi?: boolean;
  kuitan: boolean;
  atozuke: boolean;
  kiriageMangan: boolean;
  doubleWindPairFu: number;
  tobi: boolean;
  agariYame: boolean;
  tenpaiYame: boolean;
  multiYakuman: boolean;
  doubleYakuman: boolean;
  kazoeYakuman: boolean;
  nagashiMangan: boolean;
  immediateKanDora: boolean;
  abortiveDraws: boolean;
  headBump: boolean;
  pao: boolean;
  paoHonbaPayer: PaoHonbaPayer;
  tieBreaker: TieBreakerMode;
}

export type MeldType = 'chi' | 'pon' | 'ankan' | 'minkan' | 'kakan';

export interface Meld {
  type: MeldType;
  tiles: Tile[];
  calledTile: Tile | null;
  from: number;
}

export interface DiscardRecord {
  tile: Tile;
  isTsumogiri: boolean;
  isRiichiDeclare: boolean;
  calledBy: number | null;
}

export interface PaoState {
  daisangen: number | null;
  daisuushi: number | null;
}

export interface Player {
  seat: number;
  name: string;
  isHuman: boolean;
  score: number;
  hand: Tile[];
  drawnTile: Tile | null;
  melds: Meld[];
  kitaTiles: Tile[];
  discards: DiscardRecord[];
  isRiichi: boolean;
  ippatsu: boolean;
  isDoubleRiichi: boolean;
  isTempFuriten: boolean;
  isRiichiFuriten: boolean;
  riichiDiscardsSnapshot: number;
  firstTurnUninterrupted: boolean;
  riichiSidewaysPending: boolean;
  riichiDoublePending?: boolean;
  pao: PaoState;
}

export interface LastDiscardInfo {
  seat: number;
  tile: Tile;
  index?: number;
  isRiichiDeclare: boolean;
  isSideways?: boolean;
  wasPendingRiichi?: boolean;
  wasDoublePending?: boolean;
  isKakan: boolean;
  isAnkan?: boolean;
}

export interface PendingKanInfo {
  type: 'ankan' | 'kakan';
  seat: number;
  tileId: number;
  tile: Tile;
}

export interface DiscardSequenceEntry {
  seat: number;
  tileId: number;
  roundDiscardIdx: number;
}

export type RoundPhase =
  | 'IDLE'
  | 'TURN_START'
  | 'DRAW'
  | 'RINSHAN_DRAW'
  | 'KITA_RINSHAN_DRAW'
  | 'SELF_ACTION_WAIT'
  | 'CHANKAN_CHECK'
  | 'ANKAN_CHANKAN_CHECK'
  | 'KITA_CHANKAN_CHECK'
  | 'DISCARD_CLAIM_CHECK'
  | 'ROUND_END_CHECK';

export interface PaoLiability {
  seat: number;
  yakuNames: string[];
  isFullLiability: boolean;
}

export interface RoundWinner {
  seat: number;
  name: string;
  hand: Tile[];
  melds: Meld[];
  kitaTiles?: Tile[];
  winTile: Tile | null;
  score: ScoreResult;
  paoLiability?: PaoLiability;
  paoLiabilities?: PaoLiability[];
}

export type RoundResult =
  | {
      type: 'win';
      winType: 'tsumo' | 'ron' | 'chankan';
      winners: RoundWinner[];
      loserSeat: number;
      deltas: number[];
      dealerKept: boolean;
    }
  | {
      type: 'draw';
      reason: string;
      tenpaiSeats: number[];
      notenSeats: number[];
      waitsBySeat: Record<number, number[]>;
      deltas: number[];
      dealerKept: boolean;
      isAbortive?: boolean;
      nagashiSeats?: number[];
    };

export interface GameState {
  seed: number;
  rng: () => number;
  rules: GameRules;
  initialDealer: number;
  roundWind: number; // 0: 東, 1: 南
  roundNumber: number; // 0..3
  dealer: number;
  honba: number;
  riichiSticks: number;
  players: Player[];
  wall: Tile[];
  deadWall: Tile[];
  drawCursor: number;
  drawLimit: number;
  kanCount: number;
  revealedDoraCount: number;
  pendingKanDora: number;
  kanOwners: number[];
  lastKanWasAnkan: boolean;
  pendingSuukaikan: boolean;
  pendingKan: PendingKanInfo | null;
  forbiddenDiscardIds: number[];
  turn: number;
  phase: RoundPhase;
  isFromCall: boolean;
  isRinshan: boolean;
  canSelfKan: boolean;
  anyCallOccurred: boolean;
  lastDiscard: LastDiscardInfo | null;
  discardSequence: DiscardSequenceEntry[];
  roundOver: boolean;
  gameOver: boolean;
  lastRoundResult: RoundResult | null;
  roundCount: number;
  aiLevel: number;
}

export interface CreateGameOptions {
  rules?: Partial<GameRules>;
  seed?: number;
  humanSeat?: number;
  names?: string[];
  allCpu?: boolean;
  aiLevel?: number;
}

/** M-League Official Rules (Mリーグ公式ルール) */
export const M_LEAGUE_RULES: GameRules = {
  playerCount: 4,
  mode: 'hanchan',
  initialScore: 25000,
  returnScore: 30000,
  uma: [30, 10, -10, -30],
  redFives: true,
  kitaDora: false,
  allowChi: true,
  kuitan: true,
  atozuke: true,
  kiriageMangan: true,
  doubleWindPairFu: 2,
  tobi: false,
  agariYame: false,
  tenpaiYame: false,
  multiYakuman: true,
  doubleYakuman: false,
  kazoeYakuman: false,
  nagashiMangan: false,
  immediateKanDora: false,
  abortiveDraws: false,
  headBump: true,
  pao: true,
  paoHonbaPayer: 'pao',
  tieBreaker: 'split',
};

/** Standard Dan Rules (雀魂・一般段位戦準拠) */
export const STANDARD_DAN_RULES: GameRules = {
  playerCount: 4,
  mode: 'hanchan',
  initialScore: 25000,
  returnScore: 30000,
  uma: [30, 10, -10, -30],
  redFives: true,
  kitaDora: false,
  allowChi: true,
  kuitan: true,
  atozuke: true,
  kiriageMangan: true,
  doubleWindPairFu: 4,
  tobi: true,
  agariYame: true,
  tenpaiYame: true,
  multiYakuman: true,
  doubleYakuman: true,
  kazoeYakuman: true,
  nagashiMangan: true,
  immediateKanDora: true,
  abortiveDraws: true,
  headBump: false,
  pao: true,
  paoHonbaPayer: 'pao',
  tieBreaker: 'kamicha',
};

/** 3-Player Sanma Rules (雀魂・一般三麻公式準拠: 108牌・北抜きドラ・チーなし・ツモ損・35,000点持ち40,000点返し) */
export const SANMA_RULES: GameRules = {
  playerCount: 3,
  mode: 'hanchan',
  initialScore: 35000,
  returnScore: 40000,
  uma: [20, 0, -20],
  redFives: true,
  kitaDora: true,
  allowChi: false,
  kuitan: true,
  atozuke: true,
  kiriageMangan: true,
  doubleWindPairFu: 4,
  tobi: true,
  agariYame: true,
  tenpaiYame: true,
  multiYakuman: true,
  doubleYakuman: true,
  kazoeYakuman: true,
  nagashiMangan: true,
  immediateKanDora: true,
  abortiveDraws: true,
  headBump: false,
  pao: true,
  paoHonbaPayer: 'pao',
  tieBreaker: 'kamicha',
};

export const DEFAULT_RULES: GameRules = {
  ...M_LEAGUE_RULES,
  uma: [...M_LEAGUE_RULES.uma],
};

export function createPlayer(
  seat: number,
  name: string,
  isHuman: boolean,
  initialScore: number,
): Player {
  return {
    seat,
    name,
    isHuman,
    score: initialScore,
    hand: [],
    drawnTile: null,
    melds: [],
    kitaTiles: [],
    discards: [],
    isRiichi: false,
    ippatsu: false,
    isDoubleRiichi: false,
    isTempFuriten: false,
    isRiichiFuriten: false,
    riichiDiscardsSnapshot: -1,
    firstTurnUninterrupted: true,
    riichiSidewaysPending: false,
    riichiDoublePending: false,
    pao: { daisangen: null, daisuushi: null },
  };
}

export function createGameState(options: CreateGameOptions = {}): GameState {
  const playerCount: 3 | 4 = options.rules?.playerCount === 3 ? 3 : 4;
  const baseRules = playerCount === 3 ? SANMA_RULES : DEFAULT_RULES;
  const rules: GameRules = {
    ...baseRules,
    ...(options.rules || {}),
    playerCount,
    uma: options.rules?.uma ? [...options.rules.uma] : [...baseRules.uma],
  };
  const seed =
    typeof options.seed === 'number'
      ? options.seed >>> 0
      : ((Date.now() ^ 0x9e3779b9) >>> 0);
  const rng = createMulberry32(seed);
  const humanSeat = typeof options.humanSeat === 'number' ? options.humanSeat : 0;
  const defaultNames =
    playerCount === 3
      ? ['あなた', 'CPU 南', 'CPU 西']
      : ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'];
  const names = options.names || defaultNames;
  const allCpu = !!options.allCpu;

  const players: Player[] = [];
  for (let i = 0; i < playerCount; i++) {
    players.push(
      createPlayer(i, names[i] ?? defaultNames[i], !allCpu && i === humanSeat, rules.initialScore),
    );
  }

  return {
    seed,
    rng,
    rules,
    initialDealer: 0,
    roundWind: 0,
    roundNumber: 0,
    dealer: 0,
    honba: 0,
    riichiSticks: 0,
    players,
    wall: [],
    deadWall: [],
    drawCursor: 0,
    drawLimit: playerCount === 3 ? 94 : 122,
    kanCount: 0,
    revealedDoraCount: 1,
    pendingKanDora: 0,
    kanOwners: [],
    lastKanWasAnkan: false,
    pendingSuukaikan: false,
    pendingKan: null,
    forbiddenDiscardIds: [],
    turn: 0,
    phase: 'IDLE',
    isFromCall: false,
    isRinshan: false,
    canSelfKan: true,
    anyCallOccurred: false,
    lastDiscard: null,
    discardSequence: [],
    roundOver: false,
    gameOver: false,
    lastRoundResult: null,
    roundCount: 0,
    aiLevel: typeof options.aiLevel === 'number' ? options.aiLevel : 3,
  };
}

export function createMaskedTile(uid: number): Tile {
  return { uid, id: -1, isRed: false };
}

export function startNewRound(state: GameState): GameState {
  const playerCount: 3 | 4 = state.players.length === 3 ? 3 : 4;
  const deck = shuffleDeck(createFullDeck(state.rules.redFives, playerCount), state.rng);
  // Assign non-sequential per-round shuffled UIDs so tile.uid never correlates with tile.id
  const uidBase = 1000 + (state.roundCount + 1) * 200;
  const uidPool: number[] = new Array(deck.length);
  for (let i = 0; i < deck.length; i++) uidPool[i] = uidBase + i;
  for (let i = uidPool.length - 1; i > 0; i--) {
    const j = Math.floor(state.rng() * (i + 1));
    const tmp = uidPool[i];
    uidPool[i] = uidPool[j];
    uidPool[j] = tmp;
  }
  for (let i = 0; i < deck.length; i++) {
    deck[i] = { ...deck[i], uid: uidPool[i] };
  }
  const liveLimit = deck.length - 14; // 94 for 3-player (108 tiles), 122 for 4-player (136 tiles)
  state.wall = deck.slice(0, liveLimit);
  state.deadWall = deck.slice(liveLimit, deck.length);
  state.drawCursor = 0;
  state.drawLimit = liveLimit;
  state.kanCount = 0;
  state.revealedDoraCount = 1;
  state.pendingKanDora = 0;
  state.kanOwners = [];
  state.lastKanWasAnkan = false;
  state.pendingSuukaikan = false;
  state.pendingKan = null;
  state.forbiddenDiscardIds = [];
  state.turn = state.dealer;
  state.phase = 'TURN_START';
  state.isFromCall = false;
  state.isRinshan = false;
  state.canSelfKan = true;
  state.anyCallOccurred = false;
  state.lastDiscard = null;
  state.discardSequence = [];
  state.roundOver = false;
  state.lastRoundResult = null;
  state.roundCount++;

  for (let s = 0; s < playerCount; s++) {
    const p = state.players[s];
    p.hand = [];
    p.drawnTile = null;
    p.melds = [];
    p.kitaTiles = [];
    p.discards = [];
    p.isRiichi = false;
    p.ippatsu = false;
    p.isDoubleRiichi = false;
    p.isTempFuriten = false;
    p.isRiichiFuriten = false;
    p.riichiDiscardsSnapshot = -1;
    p.firstTurnUninterrupted = true;
    p.riichiSidewaysPending = false;
    p.riichiDoublePending = false;
    p.pao = { daisangen: null, daisuushi: null };
  }

  for (let s2 = 0; s2 < playerCount; s2++) {
    const seat = (state.dealer + s2) % playerCount;
    const dealt: Tile[] = [];
    for (let n = 0; n < 13; n++) {
      dealt.push(state.wall[state.drawCursor++]);
    }
    state.players[seat].hand = sortTiles(dealt);
  }

  return state;
}

export function getRemainingDraws(state: GameState): number {
  return state.drawLimit - state.drawCursor;
}

export function getDoraIndicators(state: GameState): Tile[] {
  const count =
    typeof state.revealedDoraCount === 'number'
      ? Math.max(1, Math.min(5, state.revealedDoraCount))
      : Math.max(1, Math.min(5, 1 + state.kanCount));
  return state.deadWall.slice(4, 4 + count);
}

export function getUraDoraIndicators(state: GameState): Tile[] {
  const count =
    typeof state.revealedDoraCount === 'number'
      ? Math.max(1, Math.min(5, state.revealedDoraCount))
      : Math.max(1, Math.min(5, 1 + state.kanCount));
  return state.deadWall.slice(9, 9 + count);
}

export function getSeatWind(state: GameState, seat: number): number {
  const n = state.players.length || 4;
  return (seat - state.dealer + n) % n;
}

export function getSeatWindTileId(state: GameState, seat: number): number {
  return 27 + getSeatWind(state, seat);
}

export function getRoundWindTileId(state: GameState): number {
  return 27 + state.roundWind;
}

export function getRoundLabel(state: GameState): string {
  const wind = WIND_LABELS[state.roundWind] || '東';
  return `${wind}${state.roundNumber + 1}局`;
}

export function getTotalPoints(state: GameState): number {
  let sum = state.riichiSticks * 1000;
  for (let i = 0; i < state.players.length; i++) {
    sum += state.players[i].score;
  }
  return sum;
}

export interface RankingEntry {
  rank: number; // 1..4 (or 1..3 in Sanma)
  seat: number;
  name: string;
  isHuman: boolean;
  score: number;
  orderFromInitial: number;
  /** Rank bonus (Oka + Uma relative to initialScore) */
  rankBonus: number;
  /** Final point total (1,000 pts = 1.0pt, 1-decimal precision) */
  finalPoints: number;
}

export function getRankings(state: GameState): RankingEntry[] {
  const n = state.players.length || 4;
  const initialScore = state.rules.initialScore ?? (n === 3 ? 35000 : 25000);
  const returnScore = state.rules.returnScore ?? (n === 3 ? 40000 : 30000);
  const uma = state.rules.uma ?? (n === 3 ? [20, 0, -20] : [30, 10, -10, -30]);
  const tieBreaker = state.rules.tieBreaker ?? 'split';
  const oka = ((returnScore - initialScore) * n) / 1000;
  const returnDiffTenths = Math.round(((initialScore - returnScore) / 1000) * 10);
  const slotBonusTenths = Array.from({ length: n }, (_, slot) =>
    Math.round(((slot === 0 ? oka : 0) + (uma[slot] ?? 0)) * 10),
  );

  const list: RankingEntry[] = state.players.map((p) => ({
    rank: 1,
    seat: p.seat,
    name: p.name,
    isHuman: p.isHuman,
    score: p.score,
    orderFromInitial: (p.seat - state.initialDealer + n) % n,
    rankBonus: 0,
    finalPoints: 0,
  }));
  list.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.orderFromInitial - b.orderFromInitial;
  });

  if (tieBreaker === 'split') {
    let idx = 0;
    while (idx < list.length) {
      let end = idx + 1;
      while (end < list.length && list[end].score === list[idx].score) {
        end++;
      }
      const count = end - idx;
      let groupBonusTenths = 0;
      for (let k = idx; k < end; k++) {
        groupBonusTenths += slotBonusTenths[k] ?? 0;
      }
      const baseShareTenths = Math.floor(groupBonusTenths / count);
      const remainderTenths = groupBonusTenths - baseShareTenths * count;
      const sharedRank = idx + 1;

      for (let k = idx; k < end; k++) {
        const entry = list[k];
        const shareTenths = baseShareTenths + (k - idx < remainderTenths ? 1 : 0);
        const scoreDiffTenths = Math.round(((entry.score - returnScore) / 1000) * 10);
        entry.rank = sharedRank;
        entry.rankBonus = (returnDiffTenths + shareTenths) / 10;
        entry.finalPoints = (scoreDiffTenths + shareTenths) / 10;
      }
      idx = end;
    }
    return list;
  }

  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    entry.rank = i + 1;
    const bonusTenths = slotBonusTenths[i] ?? 0;
    const scoreDiffTenths = Math.round(((entry.score - returnScore) / 1000) * 10);
    // Rank bonus relative to initialScore (25,000): 1st +45.0, 2nd +5.0, 3rd -15.0, 4th -35.0
    entry.rankBonus = (returnDiffTenths + bonusTenths) / 10;
    // Final points = (score - returnScore) / 1000 + okaBonus + umaBonus
    entry.finalPoints = (scoreDiffTenths + bonusTenths) / 10;
  }
  return list;
}

export function isMenzen(player: Player): boolean {
  for (let i = 0; i < player.melds.length; i++) {
    if (player.melds[i].type !== 'ankan') return false;
  }
  return true;
}

export function splitPlayerHand(player: Player): {
  standing: Tile[];
  drawn: Tile | null;
  ordered: Tile[];
} {
  const drawnUid = player.drawnTile ? player.drawnTile.uid : -1;
  const standing: Tile[] = [];
  let drawn: Tile | null = null;
  for (let i = 0; i < player.hand.length; i++) {
    const t = player.hand[i];
    if (t.uid === drawnUid && !drawn) {
      drawn = t;
    } else {
      standing.push(t);
    }
  }
  return {
    standing,
    drawn,
    ordered: drawn ? [...standing, drawn] : standing,
  };
}

// ============================================================================
// 4. Hand Evaluation: Shanten, Decompositions, Waits, Furiten & Ukeire
// ============================================================================

export interface DecompBlock {
  type: 'shuntsu' | 'koutsu' | 'kantsu';
  id: number;
  open: boolean;
  isKan: boolean;
  isAnkan: boolean;
  isRonCompleted: boolean;
}

export type WaitType = 'ryanmen' | 'kanchan' | 'penchan' | 'tanki' | 'shanpon' | 'kokushi13';

export interface WinDecomposition {
  form: 'standard' | 'chiitoitsu' | 'kokushi';
  pair: number;
  pairs?: number[];
  blocks: DecompBlock[];
  waitType: WaitType;
  winTileId: number;
}

export interface UkeireResult {
  shanten: number;
  ukeire: number;
  tiles: Array<{ id: number; remain: number }>;
}

const suitCache = new Map<number, Array<[number, number]>>();

function encodeSuit9(counts: Int8Array, offset: number): number {
  let key = 0;
  for (let i = 0; i < 9; i++) {
    key = (key << 3) | (counts[offset + i] & 7);
  }
  return key;
}

function computeSuitPairs(arr: number[]): Array<[number, number]> {
  const best: number[] = [-1, -1, -1, -1, -1];
  let totalTiles = 0;
  for (let i = 0; i < 9; i++) totalTiles += arr[i];

  function record(m: number, t: number): void {
    const mc = m > 4 ? 4 : m;
    const tc = t > 4 - mc ? 4 - mc : t;
    if (tc > best[mc]) {
      best[mc] = tc;
    }
  }

  function searchTaatsu(idx: number, m: number, t: number, remTiles: number, minKind: number): void {
    const mc = m > 4 ? 4 : m;
    const capT = 4 - mc;
    if (t >= capT) {
      record(mc, capT);
      return;
    }
    if (best[mc] >= 0 && t + (remTiles >> 1) <= best[mc]) {
      return;
    }
    let nextIdx = idx;
    let kind = minKind;
    while (nextIdx < 9 && arr[nextIdx] === 0) {
      nextIdx++;
      kind = 0;
    }
    if (nextIdx >= 9) {
      record(mc, t);
      return;
    }
    if (kind <= 0 && arr[nextIdx] >= 2) {
      arr[nextIdx] -= 2;
      searchTaatsu(nextIdx, mc, t + 1, remTiles - 2, 0);
      arr[nextIdx] += 2;
    }
    if (kind <= 1 && nextIdx + 1 < 9 && arr[nextIdx + 1] >= 1) {
      arr[nextIdx]--;
      arr[nextIdx + 1]--;
      searchTaatsu(nextIdx, mc, t + 1, remTiles - 2, 1);
      arr[nextIdx]++;
      arr[nextIdx + 1]++;
    }
    if (nextIdx + 2 < 9 && arr[nextIdx + 2] >= 1) {
      arr[nextIdx]--;
      arr[nextIdx + 2]--;
      searchTaatsu(nextIdx, mc, t + 1, remTiles - 2, 2);
      arr[nextIdx]++;
      arr[nextIdx + 2]++;
    }
    searchTaatsu(nextIdx + 1, mc, t, remTiles - arr[nextIdx], 0);
  }

  function searchMelds(idx: number, m: number, remTiles: number): void {
    while (idx < 9 && arr[idx] === 0) idx++;
    if (idx >= 9) {
      searchTaatsu(0, m, 0, remTiles, 0);
      return;
    }
    if (arr[idx] >= 3) {
      arr[idx] -= 3;
      searchMelds(idx, m + 1, remTiles - 3);
      arr[idx] += 3;
    }
    if (idx + 2 < 9 && arr[idx + 1] >= 1 && arr[idx + 2] >= 1) {
      arr[idx]--;
      arr[idx + 1]--;
      arr[idx + 2]--;
      searchMelds(idx, m + 1, remTiles - 3);
      arr[idx]++;
      arr[idx + 1]++;
      arr[idx + 2]++;
    }
    searchMelds(idx + 1, m, remTiles);
  }

  searchMelds(0, 0, totalTiles);

  const pairs: Array<[number, number]> = [];
  for (let mk = 0; mk <= 4; mk++) {
    if (best[mk] >= 0) {
      pairs.push([mk, best[mk]]);
    }
  }
  return pairs;
}

function getSuitPairs(counts: Int8Array, offset: number): Array<[number, number]> {
  const key = encodeSuit9(counts, offset);
  const cached = suitCache.get(key);
  if (cached) return cached;
  const arr = [
    counts[offset], counts[offset + 1], counts[offset + 2],
    counts[offset + 3], counts[offset + 4], counts[offset + 5],
    counts[offset + 6], counts[offset + 7], counts[offset + 8],
  ];
  const res = computeSuitPairs(arr);
  suitCache.set(key, res);
  return res;
}

export function calcStandardShanten(counts: Int8Array, meldCount = 0): number {
  const k = meldCount || 0;
  let minShanten = 8 - 2 * k;

  function evalNoPair(): number {
    const p0 = getSuitPairs(counts, 0);
    const p1 = getSuitPairs(counts, 9);
    const p2 = getSuitPairs(counts, 18);
    let hm = 0;
    let ht = 0;
    for (let z = 27; z < 34; z++) {
      if (counts[z] >= 3) hm++;
      else if (counts[z] === 2) ht++;
    }
    let best = 8;
    for (let i = 0; i < p0.length; i++) {
      for (let j = 0; j < p1.length; j++) {
        for (let l = 0; l < p2.length; l++) {
          let m = k + p0[i][0] + p1[j][0] + p2[l][0] + hm;
          let t = p0[i][1] + p1[j][1] + p2[l][1] + ht;
          if (m > 4) m = 4;
          const maxT = 4 - m;
          if (t > maxT) t = maxT;
          const sh = 8 - 2 * m - t;
          if (sh < best) best = sh;
        }
      }
    }
    return best;
  }

  const shNoPair = evalNoPair();
  if (shNoPair < minShanten) minShanten = shNoPair;

  for (let id = 0; id < 34; id++) {
    if (counts[id] >= 2) {
      counts[id] -= 2;
      const shWithPair = evalNoPair() - 1;
      counts[id] += 2;
      if (shWithPair < minShanten) minShanten = shWithPair;
    }
  }

  return minShanten;
}

export function calcChiitoitsuShanten(counts: Int8Array): number {
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] >= 1) kinds++;
    if (counts[i] >= 2) pairs++;
  }
  return 6 - pairs + Math.max(0, 7 - kinds);
}

export function calcKokushiShanten(counts: Int8Array): number {
  let kinds = 0;
  let hasPair = false;
  for (let i = 0; i < YAOCHU_IDS.length; i++) {
    const c = counts[YAOCHU_IDS[i]];
    if (c >= 1) kinds++;
    if (c >= 2) hasPair = true;
  }
  return 13 - kinds - (hasPair ? 1 : 0);
}

export function calcShanten(
  counts: Int8Array,
  meldCount = 0,
  ownUsedCounts?: Int8Array,
  isSanma = false,
): number {
  const k = meldCount || 0;
  let best = calcStandardShanten(counts, k);
  if (k === 0) {
    const cSh = calcChiitoitsuShanten(counts);
    if (cSh < best) best = cSh;
    const kSh = calcKokushiShanten(counts);
    if (kSh < best) best = kSh;
  }
  if (best === 0) {
    let totalClosed = 0;
    for (let i = 0; i < 34; i++) totalClosed += counts[i];
    if (totalClosed === 13 - 3 * k) {
      const used = ownUsedCounts ?? counts;
      let hasRealWait = false;
      for (let id = 0; id < 34; id++) {
        if (isSanma && isSanmaExcludedTileId(id)) continue;
        if (used[id] >= 4 || counts[id] >= 4) continue;
        counts[id]++;
        const wins = isWinningHandCounts(counts, k);
        counts[id]--;
        if (wins) {
          hasRealWait = true;
          break;
        }
      }
      if (!hasRealWait) return 1;
    }
  }
  return best;
}

interface ClosedMeldSpec {
  type: 'koutsu' | 'shuntsu';
  id: number;
}

function extractStandardDecompositions(
  counts: Int8Array,
  needMelds: number,
): Array<{ pair: number; closedMelds: ClosedMeldSpec[] }> {
  let results: ClosedMeldSpec[][] = [];
  let chosen: ClosedMeldSpec[] = [];

  function extractMelds(startIdx: number, remain: number): void {
    if (remain === 0) {
      for (let z = 0; z < 34; z++) {
        if (counts[z] !== 0) return;
      }
      results.push(chosen.slice());
      return;
    }
    let idx = startIdx;
    while (idx < 34 && counts[idx] === 0) idx++;
    if (idx >= 34) return;

    if (counts[idx] >= 3) {
      counts[idx] -= 3;
      chosen.push({ type: 'koutsu', id: idx });
      extractMelds(idx, remain - 1);
      chosen.pop();
      counts[idx] += 3;
    }

    if (idx < 27 && idx % 9 <= 6 && counts[idx + 1] >= 1 && counts[idx + 2] >= 1) {
      counts[idx]--;
      counts[idx + 1]--;
      counts[idx + 2]--;
      chosen.push({ type: 'shuntsu', id: idx });
      extractMelds(idx, remain - 1);
      chosen.pop();
      counts[idx]++;
      counts[idx + 1]++;
      counts[idx + 2]++;
    }
  }

  const fullResults: Array<{ pair: number; closedMelds: ClosedMeldSpec[] }> = [];
  for (let pairId = 0; pairId < 34; pairId++) {
    if (counts[pairId] >= 2) {
      counts[pairId] -= 2;
      results = [];
      chosen = [];
      extractMelds(0, needMelds);
      counts[pairId] += 2;
      for (let r = 0; r < results.length; r++) {
        fullResults.push({
          pair: pairId,
          closedMelds: results[r],
        });
      }
    }
  }
  return fullResults;
}

function isChiitoitsu(counts: Int8Array): boolean {
  let pairs = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] === 2) pairs++;
    else if (counts[i] !== 0) return false;
  }
  return pairs === 7;
}

export function isKokushi(counts: Int8Array): number {
  let pairId = -1;
  let total = 0;
  for (let i = 0; i < 34; i++) total += counts[i];
  if (total !== 14) return -1;
  for (let j = 0; j < YAOCHU_IDS.length; j++) {
    const id = YAOCHU_IDS[j];
    const c = counts[id];
    if (c === 0) return -1;
    if (c === 2) {
      if (pairId !== -1) return -1;
      pairId = id;
    } else if (c !== 1) {
      return -1;
    }
  }
  return pairId;
}

function getShuntsuWaitType(startId: number, winTileId: number): WaitType {
  const pos = winTileId - startId;
  const num = startId % 9;
  if (pos === 1) return 'kanchan';
  if (pos === 0 && num === 6) return 'penchan';
  if (pos === 2 && num === 0) return 'penchan';
  return 'ryanmen';
}

function normalizeOpenMeld(meld: Meld): DecompBlock {
  const ids = meld.tiles.map((t) => t.id).sort((a, b) => a - b);
  if (meld.type === 'chi') {
    return { type: 'shuntsu', id: ids[0], open: true, isKan: false, isAnkan: false, isRonCompleted: false };
  }
  if (meld.type === 'pon') {
    return { type: 'koutsu', id: ids[0], open: true, isKan: false, isAnkan: false, isRonCompleted: false };
  }
  if (meld.type === 'ankan') {
    return { type: 'kantsu', id: ids[0], open: false, isKan: true, isAnkan: true, isRonCompleted: false };
  }
  return { type: 'kantsu', id: ids[0], open: true, isKan: true, isAnkan: false, isRonCompleted: false };
}

export function getWinDecompositions(
  handCounts: Int8Array,
  melds: Meld[],
  winTileId: number,
  isTsumo: boolean,
): WinDecomposition[] {
  const k = melds ? melds.length : 0;
  const counts = new Int8Array(handCounts);
  let totalClosed = 0;
  for (let i = 0; i < 34; i++) totalClosed += counts[i];
  if (totalClosed !== 14 - 3 * k) return [];

  const interpretations: WinDecomposition[] = [];
  const normOpen = (melds || []).map(normalizeOpenMeld);

  const stdList = extractStandardDecompositions(counts, 4 - k);
  for (let s = 0; s < stdList.length; s++) {
    const d = stdList[s];

    if (d.pair === winTileId) {
      const blocksPair: DecompBlock[] = d.closedMelds
        .map(
          (m): DecompBlock => ({
            type: m.type,
            id: m.id,
            open: false,
            isKan: false,
            isAnkan: false,
            isRonCompleted: false,
          }),
        )
        .concat(normOpen);
      interpretations.push({
        form: 'standard',
        pair: d.pair,
        blocks: blocksPair,
        waitType: 'tanki',
        winTileId,
      });
    }

    const seenAttr: Record<string, boolean> = {};
    for (let bi = 0; bi < d.closedMelds.length; bi++) {
      const cm = d.closedMelds[bi];
      const contains =
        (cm.type === 'koutsu' && cm.id === winTileId) ||
        (cm.type === 'shuntsu' && winTileId >= cm.id && winTileId <= cm.id + 2);
      if (!contains) continue;

      const attrKey = `${cm.type}:${cm.id}`;
      if (seenAttr[attrKey]) continue;
      seenAttr[attrKey] = true;

      const waitType: WaitType =
        cm.type === 'koutsu' ? 'shanpon' : getShuntsuWaitType(cm.id, winTileId);
      const blocksMeld: DecompBlock[] = d.closedMelds
        .map(
          (m, idx): DecompBlock => ({
            type: m.type,
            id: m.id,
            open: false,
            isKan: false,
            isAnkan: false,
            isRonCompleted: !isTsumo && idx === bi && m.type === 'koutsu',
          }),
        )
        .concat(normOpen);

      interpretations.push({
        form: 'standard',
        pair: d.pair,
        blocks: blocksMeld,
        waitType,
        winTileId,
      });
    }
  }

  if (k === 0 && isChiitoitsu(counts)) {
    const pairs: number[] = [];
    for (let p = 0; p < 34; p++) {
      if (counts[p] === 2) pairs.push(p);
    }
    interpretations.push({
      form: 'chiitoitsu',
      pair: winTileId,
      pairs,
      blocks: [],
      waitType: 'tanki',
      winTileId,
    });
  }

  if (k === 0) {
    const kPair = isKokushi(counts);
    if (kPair !== -1) {
      interpretations.push({
        form: 'kokushi',
        pair: kPair,
        blocks: [],
        waitType: kPair === winTileId ? 'kokushi13' : 'tanki',
        winTileId,
      });
    }
  }

  return interpretations;
}

export function isWinningHandCounts(handCounts: Int8Array, meldCount = 0): boolean {
  const k = meldCount || 0;
  const counts = new Int8Array(handCounts);
  let total = 0;
  for (let i = 0; i < 34; i++) total += counts[i];
  if (total !== 14 - 3 * k) return false;
  if (k === 0) {
    if (isChiitoitsu(counts)) return true;
    if (isKokushi(counts) !== -1) return true;
  }
  return extractStandardDecompositions(counts, 4 - k).length > 0;
}

export function getWaitingTiles(
  handTiles: Tile[],
  melds: Meld[],
  isSanma = false,
  kitaTiles?: Tile[],
): number[] {
  const k = melds ? melds.length : 0;
  if (handTiles.length !== 13 - 3 * k) return [];

  const counts = toCounts(handTiles);
  const ownUsed = new Int8Array(counts);
  if (melds) {
    for (let i = 0; i < melds.length; i++) {
      const mt = melds[i].tiles;
      for (let j = 0; j < mt.length; j++) {
        ownUsed[mt[j].id]++;
      }
    }
  }
  if (kitaTiles) {
    for (let i = 0; i < kitaTiles.length; i++) {
      ownUsed[kitaTiles[i].id]++;
    }
  }

  const waits: number[] = [];
  for (let id = 0; id < 34; id++) {
    if (isSanma && isSanmaExcludedTileId(id)) continue;
    if (ownUsed[id] >= 4) continue;
    counts[id]++;
    if (isWinningHandCounts(counts, k)) {
      waits.push(id);
    }
    counts[id]--;
  }
  return waits;
}

export function isDiscardFuriten(
  handTiles: Tile[],
  melds: Meld[],
  discards: DiscardRecord[],
  isSanma = false,
  kitaTiles?: Tile[],
): boolean {
  const waits = getWaitingTiles(handTiles, melds, isSanma, kitaTiles);
  if (waits.length === 0) return false;
  const waitSet: Record<number, boolean> = {};
  for (let i = 0; i < waits.length; i++) waitSet[waits[i]] = true;
  for (let j = 0; j < discards.length; j++) {
    const id = discards[j].tile.id;
    if (waitSet[id]) return true;
  }
  return false;
}

export function canRiichiAnkan(
  handTiles: Tile[],
  melds: Meld[],
  drawnTileId: number,
  isSanma = false,
  kitaTiles?: Tile[],
): boolean {
  if (!handTiles || handTiles.length !== 14 - 3 * melds.length) return false;
  const counts = toCounts(handTiles);
  if (counts[drawnTileId] !== 4) return false;

  const beforeHand: Tile[] = [];
  let removedOne = false;
  for (let i = 0; i < handTiles.length; i++) {
    if (!removedOne && handTiles[i].id === drawnTileId) {
      removedOne = true;
      continue;
    }
    beforeHand.push(handTiles[i]);
  }
  const waitsBefore = getWaitingTiles(beforeHand, melds, isSanma, kitaTiles);
  if (waitsBefore.length === 0) return false;

  const beforeCounts = toCounts(beforeHand);
  for (let w = 0; w < waitsBefore.length; w++) {
    const wid = waitsBefore[w];
    beforeCounts[wid]++;
    if (melds.length === 0 && (isChiitoitsu(beforeCounts) || isKokushi(beforeCounts) !== -1)) {
      beforeCounts[wid]--;
      return false;
    }
    const decomps = extractStandardDecompositions(beforeCounts, 4 - melds.length);
    beforeCounts[wid]--;
    if (decomps.length === 0) return false;
    for (let d = 0; d < decomps.length; d++) {
      let hasKoutsu = false;
      for (let m = 0; m < decomps[d].closedMelds.length; m++) {
        const cm = decomps[d].closedMelds[m];
        if (cm.type === 'koutsu' && cm.id === drawnTileId) {
          hasKoutsu = true;
          break;
        }
      }
      if (!hasKoutsu) return false;
    }
  }

  const afterHand = handTiles.filter((t) => t.id !== drawnTileId);
  const fakeAnkan: Meld = {
    type: 'ankan',
    tiles: [
      { uid: -1, id: drawnTileId, isRed: false },
      { uid: -2, id: drawnTileId, isRed: false },
      { uid: -3, id: drawnTileId, isRed: false },
      { uid: -4, id: drawnTileId, isRed: false },
    ],
    calledTile: null,
    from: -1,
  };
  const waitsAfter = getWaitingTiles(afterHand, melds.concat([fakeAnkan]), isSanma, kitaTiles);
  if (waitsAfter.length !== waitsBefore.length) return false;
  for (let k = 0; k < waitsBefore.length; k++) {
    if (waitsBefore[k] !== waitsAfter[k]) return false;
  }
  return true;
}

export function calcUkeire(
  counts: Int8Array,
  meldCount: number,
  visibleCounts?: Int8Array,
  isSanma = false,
): UkeireResult {
  const baseShanten = calcShanten(counts, meldCount, undefined, isSanma);
  let totalRemain = 0;
  const tiles: Array<{ id: number; remain: number }> = [];
  for (let id = 0; id < 34; id++) {
    if (isSanma && isSanmaExcludedTileId(id)) continue;
    const remain = 4 - (visibleCounts ? visibleCounts[id] : counts[id]);
    if (remain <= 0 || counts[id] >= 4) continue;
    counts[id]++;
    const nextSh = calcShanten(counts, meldCount, undefined, isSanma);
    counts[id]--;
    if (nextSh < baseShanten) {
      totalRemain += remain;
      tiles.push({ id, remain });
    }
  }
  return { shanten: baseShanten, ukeire: totalRemain, tiles };
}
