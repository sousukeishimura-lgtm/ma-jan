import type { GameState, RoundResult, Tile } from './rules';
import type { ScoreResult } from './scoring';
import type { MatchTempo } from './runtime';

// ============================================================================
// Pure VFX Preset Resolver & Contracts (Single Source of Truth)
// ============================================================================

export type CutInKind = 'riichi' | 'ron' | 'tsumo' | 'call';
export type SeatRelation = '自家' | '下家' | '対面' | '上家';
export type WinTier = 'standard' | 'mangan' | 'baiman' | 'yakuman';
export type WinPerspective = 'self_win' | 'deal_in' | 'other_win';
export type AudioCueId = 'win' | 'mangan' | 'baiman' | 'yakuman' | 'deal_in' | 'other_win';

export interface CutInEvent {
  id: number;
  kind: CutInKind;
  label: string;
  seat: number;
  seats?: number[];
  actorName: string;
  seatRelation: SeatRelation;
  isSelf: boolean;
  isDoubleRiichi?: boolean;
  durationMs: number;
  reducedMotion: boolean;
}

export interface WinVfxPreset {
  tier: WinTier;
  tierLabel: string;
  perspective: WinPerspective;
  phase1Ms: number;
  skipGuardMs: number;
  uraRevealMs: number;
  particleCount: number;
  cameraPunchMs: number;
  audioCue: AudioCueId;
  stampImpact: boolean;
}

export interface CutInBuildInput {
  kind: CutInKind;
  label: string;
  seat: number;
  seats?: number[];
  playerNames: readonly string[];
  tempo: MatchTempo;
  reducedMotion: boolean;
  isDoubleRiichi?: boolean;
  humanSeat?: number;
}

let _vfxEventSeq = 1;

export function nextVfxEventId(): number {
  return _vfxEventSeq++;
}

export function resetVfxEventIdForTest(startAt = 1): void {
  _vfxEventSeq = startAt;
}

export function getSeatRelation(seat: number, humanSeat = 0): SeatRelation {
  const rel = ((seat - humanSeat) % 4 + 4) % 4;
  if (rel === 0) return '自家';
  if (rel === 1) return '下家';
  if (rel === 2) return '対面';
  return '上家';
}

const TIER_RANK: Record<WinTier, number> = {
  standard: 0,
  mangan: 1,
  baiman: 2,
  yakuman: 3,
};

/**
 * Maps directly from the engine's finalized ScoreResult classification
 * (isYakuman + limitLabel) to the 4 VFX tiers without recalculating from han.
 */
export function resolveScoreTier(
  score: Pick<ScoreResult, 'isYakuman' | 'limitLabel'> | null | undefined,
): { tier: WinTier; label: string } {
  if (!score) return { tier: 'standard', label: '和了' };
  const lbl = score.limitLabel || '';
  if (score.isYakuman || lbl === '役満' || lbl === '数え役満') {
    return { tier: 'yakuman', label: lbl || '役満' };
  }
  if (lbl === '三倍満' || lbl === '倍満') {
    return { tier: 'baiman', label: lbl };
  }
  if (lbl === '跳満' || lbl === '満貫') {
    return { tier: 'mangan', label: lbl };
  }
  return { tier: 'standard', label: '和了' };
}

/**
 * For multi-ron (double/triple ron), picks the highest VFX tier across all winners.
 */
export function resolveHighestWinTier(
  winners: ReadonlyArray<{ score: Pick<ScoreResult, 'isYakuman' | 'limitLabel'> }>,
): { tier: WinTier; label: string } {
  let best: { tier: WinTier; label: string } = { tier: 'standard', label: '和了' };
  for (let i = 0; i < winners.length; i++) {
    const cur = resolveScoreTier(winners[i].score);
    if (TIER_RANK[cur.tier] > TIER_RANK[best.tier]) {
      best = cur;
    }
  }
  return best;
}

export function resolveWinPerspective(
  winnerSeats: readonly number[],
  loserSeat: number,
  humanSeat = 0,
): WinPerspective {
  if (winnerSeats.includes(humanSeat)) return 'self_win';
  if (loserSeat === humanSeat) return 'deal_in';
  return 'other_win';
}

/**
 * Single Source of Truth for cut-in durations across normal / fast / reduced-motion.
 */
export function resolveCutInDurationMs(
  kind: CutInKind,
  tempo: MatchTempo,
  reducedMotion: boolean,
): number {
  if (reducedMotion) {
    if (kind === 'call') return 350;
    if (kind === 'riichi') return 600;
    return 500; // ron / tsumo Phase 1
  }
  if (tempo === 'fast') {
    if (kind === 'call') return 300;
    if (kind === 'riichi') return 500;
    return 450; // ron / tsumo Phase 1
  }
  // normal
  if (kind === 'call') return 550;
  if (kind === 'riichi') return 950;
  return 850; // ron / tsumo Phase 1
}

export function resolveCameraPunchMs(tempo: MatchTempo, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return tempo === 'fast' ? 180 : 300;
}

export function resolveSkipGuardMs(tempo: MatchTempo, reducedMotion: boolean): number {
  if (reducedMotion || tempo === 'fast') return 150;
  return 250;
}

export function resolveUraRevealMs(
  hasRiichiWinner: boolean,
  tempo: MatchTempo,
  reducedMotion: boolean,
): number {
  if (!hasRiichiWinner || reducedMotion) return 0;
  return tempo === 'fast' ? 220 : 400;
}

export function buildCutInEvent(input: CutInBuildInput): CutInEvent {
  const humanSeat = input.humanSeat ?? 0;
  const seatList =
    input.seats && input.seats.length > 0 ? input.seats.slice() : [input.seat];
  const actorName = seatList
    .map((s) => input.playerNames[s] ?? `席${s + 1}`)
    .join('・');
  const isSelf = seatList.includes(humanSeat);
  const relation: SeatRelation =
    seatList.length > 1
      ? isSelf
        ? '自家'
        : getSeatRelation(seatList[0], humanSeat)
      : getSeatRelation(input.seat, humanSeat);

  return {
    id: nextVfxEventId(),
    kind: input.kind,
    label: input.label,
    seat: input.seat,
    seats: seatList.length > 1 ? seatList : undefined,
    actorName,
    seatRelation: relation,
    isSelf,
    isDoubleRiichi: input.isDoubleRiichi,
    durationMs: resolveCutInDurationMs(input.kind, input.tempo, input.reducedMotion),
    reducedMotion: input.reducedMotion,
  };
}

export function resolveWinVfxPreset(
  result: Extract<RoundResult, { type: 'win' }>,
  tempo: MatchTempo,
  reducedMotion: boolean,
  hasRiichiWinner: boolean,
  humanSeat = 0,
): WinVfxPreset {
  const winnerSeats = result.winners.map((w) => w.seat);
  const perspective = resolveWinPerspective(winnerSeats, result.loserSeat, humanSeat);
  const { tier, label } = resolveHighestWinTier(result.winners);
  const phase1Ms = resolveCutInDurationMs(
    result.winType === 'tsumo' ? 'tsumo' : 'ron',
    tempo,
    reducedMotion,
  );
  const skipGuardMs = resolveSkipGuardMs(tempo, reducedMotion);
  const uraRevealMs = resolveUraRevealMs(hasRiichiWinner, tempo, reducedMotion);
  const cameraPunchMs = resolveCameraPunchMs(tempo, reducedMotion);

  const baseParticles: Record<WinTier, number> = {
    standard: 18,
    mangan: 42,
    baiman: 64,
    yakuman: 88,
  };
  let particleCount = baseParticles[tier];
  if (perspective === 'other_win') particleCount = Math.round(particleCount * 0.55);
  if (perspective === 'deal_in') particleCount = Math.round(particleCount * 0.72);
  if (tempo === 'fast') particleCount = Math.round(particleCount * 0.65);
  if (reducedMotion) particleCount = 0;

  let audioCue: AudioCueId;
  if (perspective === 'deal_in') {
    audioCue = 'deal_in';
  } else if (perspective === 'other_win') {
    audioCue = tier === 'yakuman' ? 'yakuman' : 'other_win';
  } else {
    audioCue = tier === 'standard' ? 'win' : tier;
  }

  return {
    tier,
    tierLabel: label,
    perspective,
    phase1Ms,
    skipGuardMs,
    uraRevealMs,
    particleCount,
    cameraPunchMs,
    audioCue,
    stampImpact: !reducedMotion && (tier !== 'standard' || perspective === 'deal_in'),
  };
}

export function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// ============================================================================
// QA / Dev-Only Deterministic VFX Debug Fixture Builder (?vfxDebug=1)
// ============================================================================

export type DebugWinScenarioKey =
  | 'standard'
  | 'mangan'
  | 'baiman'
  | 'yakuman'
  | 'deal_in'
  | 'other_win'
  | 'double_ron';

function mkDebugTile(id: number, uid: number, isRed = false): Tile {
  return { id, uid, isRed };
}

const DEBUG_DECOMP: ScoreResult['decomp'] = {
  form: 'standard',
  pair: 0,
  blocks: [],
  waitType: 'ryanmen',
  winTileId: 0,
};

export function createDebugWinResult(
  scenario: DebugWinScenarioKey,
  state: GameState,
): Extract<RoundResult, { type: 'win' }> {
  const mkHand = (ids: number[], redIdx = -1): Tile[] =>
    ids.map((id, i) => mkDebugTile(id, 9000 + i, i === redIdx));

  const pNames = state.players.map((p) => p.name);

  if (scenario === 'yakuman') {
    const hand = mkHand([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33, 33]);
    return {
      type: 'win',
      winType: 'tsumo',
      loserSeat: -1,
      dealerKept: true,
      deltas: [48000, -16000, -16000, -16000],
      winners: [
        {
          seat: 0,
          name: pNames[0] || 'あなた',
          hand,
          melds: [],
          winTile: hand[13],
          score: {
            decomp: { form: 'kokushi', pair: 33, blocks: [], waitType: 'tanki', winTileId: 33 },
            isYakuman: true,
            han: 13,
            yakuHan: 13,
            doraHan: 0,
            fu: 0,
            limitLabel: '役満',
            basePoints: 8000,
            yakuList: [{ name: '国士無双', han: 13 }],
            payment: {
              fromDealer: 16000,
              fromNonDealer: 16000,
              fromDiscard: 0,
              rawTotal: 48000,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 48000,
            },
          },
        },
      ],
    };
  }

  if (scenario === 'baiman') {
    const hand = mkHand([1, 2, 3, 4, 5, 6, 11, 12, 13, 13, 14, 15, 22, 22], 3);
    return {
      type: 'win',
      winType: 'tsumo',
      loserSeat: -1,
      dealerKept: false,
      deltas: [16000, -8000, -4000, -4000],
      winners: [
        {
          seat: 0,
          name: pNames[0] || 'あなた',
          hand,
          melds: [],
          winTile: hand[13],
          score: {
            decomp: DEBUG_DECOMP,
            isYakuman: false,
            han: 8,
            yakuHan: 5,
            doraHan: 3,
            fu: 30,
            limitLabel: '倍満',
            basePoints: 4000,
            yakuList: [
              { name: '立直', han: 1 },
              { name: '一発', han: 1 },
              { name: '門前清自摸和', han: 1 },
              { name: '断么九', han: 1 },
              { name: '平和', han: 1 },
              { name: 'ドラ', han: 2 },
              { name: '赤ドラ', han: 1 },
            ],
            payment: {
              fromDealer: 8000,
              fromNonDealer: 4000,
              fromDiscard: 0,
              rawTotal: 16000,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 16000,
            },
          },
        },
      ],
    };
  }

  if (scenario === 'mangan') {
    const hand = mkHand([1, 2, 3, 10, 11, 12, 13, 14, 15, 21, 22, 23, 33, 33], 6);
    return {
      type: 'win',
      winType: 'ron',
      loserSeat: 1,
      dealerKept: false,
      deltas: [8000, -8000, 0, 0],
      winners: [
        {
          seat: 0,
          name: pNames[0] || 'あなた',
          hand,
          melds: [],
          winTile: hand[13],
          score: {
            decomp: DEBUG_DECOMP,
            isYakuman: false,
            han: 4,
            yakuHan: 1,
            doraHan: 3,
            fu: 40,
            limitLabel: '満貫',
            basePoints: 2000,
            yakuList: [
              { name: '立直', han: 1 },
              { name: '赤ドラ', han: 1 },
              { name: 'ドラ', han: 1 },
              { name: '裏ドラ', han: 1 },
            ],
            payment: {
              fromDealer: 0,
              fromNonDealer: 0,
              fromDiscard: 8000,
              rawTotal: 8000,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 8000,
            },
          },
        },
      ],
    };
  }

  if (scenario === 'deal_in') {
    const hand = mkHand([0, 1, 2, 12, 13, 14, 21, 22, 23, 31, 31, 31, 27, 27]);
    return {
      type: 'win',
      winType: 'ron',
      loserSeat: 0,
      dealerKept: false,
      deltas: [-12000, 12000, 0, 0],
      winners: [
        {
          seat: 1,
          name: pNames[1] || 'CPU 南',
          hand,
          melds: [],
          winTile: hand[13],
          score: {
            decomp: DEBUG_DECOMP,
            isYakuman: false,
            han: 6,
            yakuHan: 4,
            doraHan: 2,
            fu: 40,
            limitLabel: '跳満',
            basePoints: 3000,
            yakuList: [
              { name: '立直', han: 1 },
              { name: '役牌 白', han: 1 },
              { name: '混一色', han: 2 },
              { name: 'ドラ', han: 2 },
            ],
            payment: {
              fromDealer: 0,
              fromNonDealer: 0,
              fromDiscard: 12000,
              rawTotal: 12000,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 12000,
            },
          },
        },
      ],
    };
  }

  if (scenario === 'other_win') {
    const hand = mkHand([1, 2, 3, 11, 12, 13, 21, 22, 23, 24, 25, 26, 4, 4]);
    return {
      type: 'win',
      winType: 'ron',
      loserSeat: 3,
      dealerKept: false,
      deltas: [0, 0, 3900, -3900],
      winners: [
        {
          seat: 2,
          name: pNames[2] || 'CPU 西',
          hand,
          melds: [],
          winTile: hand[13],
          score: {
            decomp: DEBUG_DECOMP,
            isYakuman: false,
            han: 3,
            yakuHan: 2,
            doraHan: 1,
            fu: 30,
            limitLabel: '',
            basePoints: 960,
            yakuList: [
              { name: '断么九', han: 1 },
              { name: '平和', han: 1 },
              { name: 'ドラ', han: 1 },
            ],
            payment: {
              fromDealer: 0,
              fromNonDealer: 0,
              fromDiscard: 3900,
              rawTotal: 3900,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 3900,
            },
          },
        },
      ],
    };
  }

  if (scenario === 'double_ron') {
    const hand1 = mkHand([1, 2, 3, 11, 12, 13, 21, 22, 23, 24, 25, 26, 4, 4]);
    const hand2 = mkHand([1, 2, 3, 4, 5, 6, 11, 12, 13, 13, 14, 15, 4, 4]);
    return {
      type: 'win',
      winType: 'ron',
      loserSeat: 3,
      dealerKept: false,
      deltas: [8000, 3900, 0, -11900],
      winners: [
        {
          seat: 0,
          name: pNames[0] || 'あなた',
          hand: hand1,
          melds: [],
          winTile: hand1[13],
          score: {
            decomp: DEBUG_DECOMP,
            isYakuman: false,
            han: 5,
            yakuHan: 2,
            doraHan: 3,
            fu: 30,
            limitLabel: '満貫',
            basePoints: 2000,
            yakuList: [
              { name: '立直', han: 1 },
              { name: '断么九', han: 1 },
              { name: '赤ドラ', han: 1 },
              { name: 'ドラ', han: 2 },
            ],
            payment: {
              fromDealer: 0,
              fromNonDealer: 0,
              fromDiscard: 8000,
              rawTotal: 8000,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 8000,
            },
          },
        },
        {
          seat: 1,
          name: pNames[1] || 'CPU 南',
          hand: hand2,
          melds: [],
          winTile: hand2[13],
          score: {
            decomp: DEBUG_DECOMP,
            isYakuman: false,
            han: 3,
            yakuHan: 2,
            doraHan: 1,
            fu: 30,
            limitLabel: '',
            basePoints: 960,
            yakuList: [
              { name: '断么九', han: 1 },
              { name: '平和', han: 1 },
              { name: 'ドラ', han: 1 },
            ],
            payment: {
              fromDealer: 0,
              fromNonDealer: 0,
              fromDiscard: 3900,
              rawTotal: 3900,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 3900,
            },
          },
        },
      ],
    };
  }

  // standard
  const hand = mkHand([1, 2, 3, 11, 12, 13, 21, 22, 23, 24, 25, 26, 4, 4]);
  return {
    type: 'win',
    winType: 'ron',
    loserSeat: 2,
    dealerKept: false,
    deltas: [2600, 0, -2600, 0],
    winners: [
      {
        seat: 0,
        name: pNames[0] || 'あなた',
        hand,
        melds: [],
        winTile: hand[13],
        score: {
          decomp: DEBUG_DECOMP,
          isYakuman: false,
          han: 2,
          yakuHan: 2,
          doraHan: 0,
          fu: 30,
          limitLabel: '',
          basePoints: 480,
          yakuList: [
            { name: '断么九', han: 1 },
            { name: '平和', han: 1 },
          ],
          payment: {
            fromDealer: 0,
            fromNonDealer: 0,
            fromDiscard: 2600,
            rawTotal: 2600,
            honbaBonus: 0,
            riichiBonus: 0,
            totalGain: 2600,
          },
        },
      },
    ],
  };
}
