import type { GameState, RoundResult, Tile } from './rules';
import type { ScoreResult } from './scoring';
import type { MatchTempo } from './runtime';

// ============================================================================
// Pure VFX Preset Resolver & Contracts (Single Source of Truth)
// ============================================================================

export type CutInKind = 'riichi' | 'ron' | 'tsumo' | 'call';
export type SeatRelation = '自家' | '下家' | '対面' | '上家';
export type WinTier =
  | 'standard'
  | 'mangan'
  | 'haneman'
  | 'baiman'
  | 'sanbaiman'
  | 'yakuman';
export type RankMotif =
  | 'none'
  | 'sakura'
  | 'lightning'
  | 'inferno'
  | 'twin_dragon'
  | 'golden_dragon';
export type WinPerspective = 'self_win' | 'deal_in' | 'other_win';
export type AudioCueId =
  | 'win'
  | 'mangan'
  | 'haneman'
  | 'baiman'
  | 'sanbaiman'
  | 'yakuman'
  | 'deal_in'
  | 'other_win';

export interface WinTileTarget {
  winType: 'ron' | 'tsumo' | 'chankan';
  winnerSeat: number;
  loserSeat: number;
  winTileUid?: number;
}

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
  motif: RankMotif;
  tierLabel: string;
  tierSubtitle: string;
  perspective: WinPerspective;
  phase1Ms: number;
  tableShowcaseMs: number;
  act2SplashMs: number;
  skipGuardMs: number;
  uraRevealMs: number;
  particleCount: number;
  pillarStrength: number;
  spotlightStrength: number;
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

export function getSeatRelation(
  seat: number,
  humanSeat = 0,
  playerCount = 4,
): SeatRelation {
  if (playerCount === 3) {
    const rel3 = ((seat - humanSeat) % 3 + 3) % 3;
    if (rel3 === 0) return '自家';
    if (rel3 === 1) return '下家';
    return '上家';
  }
  const rel = ((seat - humanSeat) % 4 + 4) % 4;
  if (rel === 0) return '自家';
  if (rel === 1) return '下家';
  if (rel === 2) return '対面';
  return '上家';
}

const TIER_RANK: Record<WinTier, number> = {
  standard: 0,
  mangan: 1,
  haneman: 2,
  baiman: 3,
  sanbaiman: 4,
  yakuman: 5,
};

const TIER_MOTIF: Record<WinTier, RankMotif> = {
  standard: 'none',
  mangan: 'sakura',
  haneman: 'lightning',
  baiman: 'inferno',
  sanbaiman: 'twin_dragon',
  yakuman: 'golden_dragon',
};

/**
 * Maps directly from the engine's finalized ScoreResult classification
 * (isYakuman + limitLabel) to the 6 VFX tiers without recalculating from han.
 */
export function resolveScoreTier(
  score: (Pick<ScoreResult, 'isYakuman' | 'limitLabel'> & { han?: number }) | null | undefined,
): { tier: WinTier; label: string } {
  if (!score) return { tier: 'standard', label: '和了' };
  const lbl = score.limitLabel || '';
  if (
    score.isYakuman ||
    lbl.includes('役満') ||
    (typeof score.han === 'number' && score.han >= 26)
  ) {
    return { tier: 'yakuman', label: lbl || '役満' };
  }
  if (lbl === '三倍満') {
    return { tier: 'sanbaiman', label: lbl };
  }
  if (lbl === '倍満') {
    return { tier: 'baiman', label: lbl };
  }
  if (lbl === '跳満') {
    return { tier: 'haneman', label: lbl };
  }
  if (lbl === '満貫') {
    return { tier: 'mangan', label: lbl };
  }
  return { tier: 'standard', label: '和了' };
}

/**
 * For multi-ron (double/triple ron), picks the highest VFX tier across all winners.
 */
export function resolveHighestWinTier(
  winners: ReadonlyArray<{
    score: Pick<ScoreResult, 'isYakuman' | 'limitLabel'> & { han?: number };
  }>,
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
    return 650; // ron / tsumo Phase 1
  }
  if (tempo === 'fast') {
    if (kind === 'call') return 300;
    if (kind === 'riichi') return 550;
    return 680; // ron / tsumo Phase 1
  }
  // normal
  if (kind === 'call') return 550;
  if (kind === 'riichi') return 1050;
  return 1250; // ron / tsumo Phase 1
}

export function resolveCameraPunchMs(tempo: MatchTempo, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return tempo === 'fast' ? 200 : 340;
}

export function resolveSkipGuardMs(tempo: MatchTempo, reducedMotion: boolean): number {
  if (reducedMotion || tempo === 'fast') return 150;
  return 260;
}

export function resolveUraRevealMs(
  hasRiichiWinner: boolean,
  tempo: MatchTempo,
  reducedMotion: boolean,
): number {
  if (!hasRiichiWinner || reducedMotion) return 0;
  return tempo === 'fast' ? 340 : 650;
}

/**
 * Unobstructed 3D tabletop celebration beat between Act 1 (Ron/Tsumo cut-in)
 * and Act 2/3 full-screen overlay so 3D dragons, lightning, flames, sakura,
 * and winning-tile spotlight can shine clearly on the table.
 */
export function resolveTableShowcaseMs(
  tier: WinTier,
  perspective: WinPerspective,
  tempo: MatchTempo,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return 0;

  let ms = 0;
  if (perspective === 'deal_in') {
    ms = 520;
  } else if (perspective === 'other_win') {
    ms = tier === 'yakuman' ? 780 : 280;
  } else {
    const baseMs: Record<WinTier, number> = {
      standard: 360,
      mangan: 680,
      haneman: 780,
      baiman: 880,
      sanbaiman: 980,
      yakuman: 1100,
    };
    ms = baseMs[tier];
  }

  if (tempo === 'fast') return Math.round(ms * 0.55);
  return ms;
}

/**
 * Resolves Act 2 full-screen Mahjong Soul-style rank climax duration.
 * Standard wins stay snappy (0 ms); Mangan+ self-wins and opponent Yakuman trigger full-screen climax.
 */
export function resolveAct2SplashMs(
  tier: WinTier,
  perspective: WinPerspective,
  tempo: MatchTempo,
  reducedMotion: boolean,
): number {
  if (reducedMotion) return 0;
  if (tier === 'standard') return 0;
  if (perspective === 'deal_in') return 0;
  if (perspective === 'other_win' && tier !== 'yakuman') return 0;

  const baseMs: Record<WinTier, number> = {
    standard: 0,
    mangan: 2150,
    haneman: 2400,
    baiman: 2650,
    sanbaiman: 2900,
    yakuman: 3250,
  };
  const ms = baseMs[tier];
  if (tempo === 'fast') return Math.round(ms * 0.56);
  return ms;
}

export function buildCutInEvent(input: CutInBuildInput): CutInEvent {
  const humanSeat = input.humanSeat ?? 0;
  const seatList =
    input.seats && input.seats.length > 0 ? input.seats.slice() : [input.seat];
  const actorName = seatList
    .map((s) => input.playerNames[s] ?? `席${s + 1}`)
    .join('・');
  const isSelf = seatList.includes(humanSeat);
  const playerCount = input.playerNames.length === 3 ? 3 : 4;
  const relation: SeatRelation =
    seatList.length > 1
      ? isSelf
        ? '自家'
        : getSeatRelation(seatList[0], humanSeat, playerCount)
      : getSeatRelation(input.seat, humanSeat, playerCount);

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
  const motif: RankMotif = perspective === 'deal_in' ? 'none' : TIER_MOTIF[tier];
  const phase1Ms = resolveCutInDurationMs(
    result.winType === 'tsumo' ? 'tsumo' : 'ron',
    tempo,
    reducedMotion,
  );
  const tableShowcaseMs = resolveTableShowcaseMs(tier, perspective, tempo, reducedMotion);
  const act2SplashMs = resolveAct2SplashMs(tier, perspective, tempo, reducedMotion);
  const skipGuardMs = resolveSkipGuardMs(tempo, reducedMotion);
  const uraRevealMs = resolveUraRevealMs(hasRiichiWinner, tempo, reducedMotion);
  const cameraPunchMs = resolveCameraPunchMs(tempo, reducedMotion);

  const baseParticles: Record<WinTier, number> = {
    standard: 30,
    mangan: 72,
    haneman: 96,
    baiman: 118,
    sanbaiman: 138,
    yakuman: 160,
  };
  let particleCount = baseParticles[tier];
  if (perspective === 'other_win') particleCount = Math.round(particleCount * 0.55);
  if (perspective === 'deal_in') particleCount = Math.round(particleCount * 0.72);
  if (tempo === 'fast') particleCount = Math.round(particleCount * 0.7);
  if (reducedMotion) particleCount = 0;

  const basePillar: Record<WinTier, number> = {
    standard: 0.35,
    mangan: 0.62,
    haneman: 0.74,
    baiman: 0.85,
    sanbaiman: 0.93,
    yakuman: 1.0,
  };
  let pillarStrength = basePillar[tier];
  if (perspective === 'other_win') pillarStrength *= 0.5;
  if (perspective === 'deal_in') pillarStrength *= 0.75;
  if (reducedMotion) pillarStrength = 0;

  const baseSpotlight: Record<WinTier, number> = {
    standard: 0.55,
    mangan: 0.76,
    haneman: 0.84,
    baiman: 0.9,
    sanbaiman: 0.95,
    yakuman: 1.0,
  };
  let spotlightStrength = baseSpotlight[tier];
  if (perspective === 'other_win') spotlightStrength *= 0.6;
  if (perspective === 'deal_in') spotlightStrength *= 0.75;
  if (reducedMotion) spotlightStrength = 0.25;

  let tierSubtitle = '';
  if (perspective === 'deal_in') {
    tierSubtitle =
      tier === 'yakuman'
        ? '致命の役満放銃'
        : tier === 'sanbaiman' || tier === 'baiman'
          ? '痛恨の大打点放銃'
          : '放銃失点';
  } else if (tier === 'yakuman') {
    tierSubtitle = '金龍降臨 · 天地鳴動';
  } else if (tier === 'sanbaiman') {
    tierSubtitle = '蒼穹双龍 · 極光嵐';
  } else if (tier === 'baiman') {
    tierSubtitle = '紅蓮業火 · 鳳凰翼';
  } else if (tier === 'haneman') {
    tierSubtitle = '紫電一閃 · 蒼雷撃';
  } else if (tier === 'mangan') {
    tierSubtitle = '桜花絢爛 · 金波満貫';
  }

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
    motif,
    tierLabel: label,
    tierSubtitle,
    perspective,
    phase1Ms,
    tableShowcaseMs,
    act2SplashMs,
    skipGuardMs,
    uraRevealMs,
    particleCount,
    pillarStrength,
    spotlightStrength,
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
  | 'haneman'
  | 'baiman'
  | 'sanbaiman'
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
            fuBreakdown: { rawFu: 0, roundedFu: 0, items: [] },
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

  if (scenario === 'sanbaiman') {
    const hand = mkHand([18, 19, 20, 20, 21, 22, 22, 23, 24, 24, 25, 26, 21, 21], 5);
    return {
      type: 'win',
      winType: 'tsumo',
      loserSeat: -1,
      dealerKept: false,
      deltas: [24000, -12000, -6000, -6000],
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
            han: 11,
            yakuHan: 9,
            doraHan: 2,
            fu: 30,
            fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
            limitLabel: '三倍満',
            basePoints: 6000,
            yakuList: [
              { name: '立直', han: 1 },
              { name: '門前清自摸和', han: 1 },
              { name: '清一色', han: 6 },
              { name: '一盃口', han: 1 },
              { name: '赤ドラ', han: 1 },
              { name: 'ドラ', han: 1 },
            ],
            payment: {
              fromDealer: 12000,
              fromNonDealer: 6000,
              fromDiscard: 0,
              rawTotal: 24000,
              honbaBonus: 0,
              riichiBonus: 0,
              totalGain: 24000,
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
            fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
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

  if (scenario === 'haneman') {
    const hand = mkHand([1, 2, 3, 10, 11, 12, 19, 20, 21, 22, 23, 24, 31, 31], 9);
    return {
      type: 'win',
      winType: 'ron',
      loserSeat: 2,
      dealerKept: false,
      deltas: [12000, 0, -12000, 0],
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
            han: 6,
            yakuHan: 4,
            doraHan: 2,
            fu: 30,
            fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
            limitLabel: '跳満',
            basePoints: 3000,
            yakuList: [
              { name: '立直', han: 1 },
              { name: '一発', han: 1 },
              { name: '三色同順', han: 2 },
              { name: '赤ドラ', han: 1 },
              { name: 'ドラ', han: 1 },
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
            fuBreakdown: { rawFu: 40, roundedFu: 40, items: [{ label: '副底', fu: 20 }] },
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
            fuBreakdown: { rawFu: 40, roundedFu: 40, items: [{ label: '副底', fu: 20 }] },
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
            fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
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
            fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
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
            fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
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
          fuBreakdown: { rawFu: 30, roundedFu: 30, items: [{ label: '副底', fu: 20 }] },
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
