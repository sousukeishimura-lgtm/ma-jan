import test from 'node:test';
import assert from 'node:assert/strict';
import {
  M_LEAGUE_RULES,
  Meld,
  NEXT_TILE,
  SANMA_RULES,
  STANDARD_DAN_RULES,
  Tile,
  calcShanten,
  calcUkeire,
  canRiichiAnkan,
  createFullDeck,
  createGameState,
  getDoraIndicators,
  getKuikaeForbiddenIds,
  getNextDoraTileId,
  getNextTileId,
  getRankings,
  getRemainingDraws,
  getRoundLabel,
  getSeatWind,
  getTotalPoints,
  getWaitingTiles,
  getWallSideStacks,
  isMenzen,
  isSanmaExcludedTileId,
  isTileDora,
  isTileIdInDeck,
  logicalRelSeatToTableSide,
  mapWallIndexToSlot,
  parseTiles,
  splitPlayerHand,
  startNewRound,
  tileToCode,
  toCounts,
} from './rules';
import { calcBasePoints, calcPayment, evaluateBestScore } from './scoring';
import { projectRoundResultForSeat } from '../multiplayer/projector';
import {
  calcSafetyScore,
  computeWaitDetails,
  decideClaimAction,
  decideSelfAction,
  evaluateHandDiscardFeedback,
  evaluateTargetYaku,
  generateRandomNanikiruProblem,
  getCuratedNanikiruProblems,
  getVisibleCounts,
  isolationPenalty,
  recommendDiscard,
} from './advisor';
import {
  GameEngine,
  MahjongAudio,
  getTempoDelayMs,
  loadPrefs,
  loadStats,
  loadStats3p,
  normalizePrefs,
  recordGameStats,
  recordGameStats3p,
  recordGameStatsForState,
  resetStats,
  resetStats3p,
  savePrefs,
  saveStats,
} from './runtime';
import {
  buildCutInEvent,
  createDebugWinResult,
  getSeatRelation,
  resetVfxEventIdForTest,
  resolveCameraPunchMs,
  resolveCutInDurationMs,
  resolveHighestWinTier,
  resolveScoreTier,
  resolveSkipGuardMs,
  resolveTableShowcaseMs,
  resolveUraRevealMs,
  resolveWinPerspective,
  resolveWinVfxPreset,
} from './vfx';
import {
  FrameDeltaSmoother,
  computeHoverNeighborOffset,
  computeHubStateKey,
  getHandMotionTuning,
  resolveTileMotionDurationMs,
  sampleCpuDrawOffset,
  sampleDiscardTrajectory,
  sampleLandingSettle,
  sampleMeldSlideOffset,
  sampleRiichiStickTrajectory,
  sampleRihaiLiftArc,
  stepSmoothDamp,
} from '../renderer3d/motion';

function makeTile(id: number, uid: number, isRed = false): Tile {
  return { id, uid, isRed };
}

test('PRNG Mulberry32 seed reproducibility', () => {
  const s1 = startNewRound(createGameState({ seed: 12345, allCpu: true }));
  const s2 = startNewRound(createGameState({ seed: 12345, allCpu: true }));
  for (let i = 0; i < 4; i++) {
    const h1 = s1.players[i].hand.map(tileToCode).join(',');
    const h2 = s2.players[i].hand.map(tileToCode).join(',');
    assert.equal(h1, h2);
  }
});

test('NEXT_TILE wraparound for suits, winds, dragons', () => {
  assert.equal(NEXT_TILE[8], 0);
  assert.equal(NEXT_TILE[17], 9);
  assert.equal(NEXT_TILE[26], 18);
  assert.equal(NEXT_TILE[30], 27);
  assert.equal(NEXT_TILE[33], 31);
});

test('Ryanpeikou beats Chiitoitsu under Koutenhou', () => {
  const hand = parseTiles('223344m556677p88s');
  const winTile = hand[hand.length - 1];
  const res = evaluateBestScore(hand, [], winTile, {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
  });
  assert.ok(res !== null);
  const names = res.yakuList.map((y) => y.name);
  assert.ok(names.includes('二盃口'));
  assert.equal(res.han, 4);
});

test('Shanpon ron triplet is treated as open (no Sanankou)', () => {
  const hand = parseTiles('111m333p555s789m22z');
  const winTile = parseTiles('5s')[0];
  const res = evaluateBestScore(hand, [], winTile, {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
  });
  assert.equal(res, null);

  const resTsumo = evaluateBestScore(hand, [], winTile, {
    isTsumo: true,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
  });
  assert.ok(resTsumo !== null);
  assert.ok(resTsumo.yakuList.some((y) => y.name === '三暗刻'));
});

test('Pinfu Tsumo is 20 fu', () => {
  const hand = parseTiles('234m456p678s234s55m');
  const winTile = parseTiles('4s')[0];
  const res = evaluateBestScore(hand, [], winTile, {
    isTsumo: true,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
  });
  assert.ok(res !== null);
  assert.equal(res.fu, 20);
});

test('Open 20-fu ron becomes 30 fu', () => {
  const hand = parseTiles('234m456p234s55m');
  const melds = [{ type: 'chi' as const, tiles: parseTiles('678s'), calledTile: null, from: 3 }];
  const winTile = parseTiles('4s')[0];
  const res = evaluateBestScore(hand, melds, winTile, {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
  });
  assert.ok(res !== null);
  assert.equal(res.fu, 30);
  assert.equal(res.payment.fromDiscard, 1000);
});

test('5th copy wait is excluded from waiting tiles', () => {
  const hand = parseTiles('1111m234p567s888s');
  const waits = getWaitingTiles(hand, []);
  assert.equal(waits.includes(0), false);
  assert.equal(waits.length, 0);
});

test('Dora-only hand is blocked', () => {
  const hand = parseTiles('123m456p789s234s99m');
  const winTile = parseTiles('9m')[0];
  const res = evaluateBestScore(hand, [], winTile, {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
    doraIndicators: parseTiles('8m'),
  });
  assert.equal(res, null);
});

test('Shanten calculation for tenpai and kokushi', () => {
  const tenpai = toCounts(parseTiles('123m456p789s23s55z'));
  assert.equal(calcShanten(tenpai, 0), 0);
  const kokushi1 = toCounts(parseTiles('19m19p19s123456z2m'));
  assert.equal(calcShanten(kokushi1, 0), 1);
});

test('Riichi ankan blocks wait-changing kan and allows isolated koutsu', () => {
  const badHand = parseTiles('222234m567p888s55z');
  assert.equal(canRiichiAnkan(badHand, [], 1), false);

  const goodHand = parseTiles('1111m456p789s23s55z');
  assert.equal(canRiichiAnkan(goodHand, [], 0), true);
});

test('136-slot deterministic wall mapping is a bijection', () => {
  for (let dealer = 0; dealer < 4; dealer++) {
    const seen = new Set<string>();
    for (let i = 0; i < 136; i++) {
      const sl = mapWallIndexToSlot(dealer, i);
      const key = `${sl.side}:${sl.stackIdx}:${sl.tier}`;
      assert.equal(seen.has(key), false, `Duplicate slot ${key}`);
      seen.add(key);
    }
    assert.equal(seen.size, 136);
  }
});

test('Headless 5-game CPU hanchan simulation conserves 100,000 points', async () => {
  let totalRounds = 0;
  for (let g = 0; g < 5; g++) {
    const state = createGameState({
      seed: 202601 + g * 97,
      allCpu: true,
      aiLevel: 3,
      rules: { mode: 'hanchan' },
    });
    const engine = new GameEngine(state, {
      headless: true,
      onRoundEnd: (st) => {
        totalRounds++;
        assert.equal(getTotalPoints(st), 100000);
      },
    });
    await engine.runGame();
    let sumScores = 0;
    for (let p = 0; p < 4; p++) sumScores += state.players[p].score;
    assert.equal(sumScores, 100000);
    assert.equal(state.riichiSticks, 0);
  }
  assert.ok(totalRounds >= 20);
});

test('evaluateTargetYaku detects Tanyao when hand has only simples', () => {
  const hand = [
    makeTile(1, 1),
    makeTile(2, 2),
    makeTile(3, 3),
    makeTile(10, 4),
    makeTile(11, 5),
    makeTile(12, 6),
    makeTile(19, 7),
    makeTile(20, 8),
    makeTile(21, 9),
    makeTile(22, 10),
    makeTile(22, 11),
    makeTile(14, 12),
    makeTile(14, 13),
  ];
  const yaku = evaluateTargetYaku(hand, 0);
  assert.ok(yaku.includes('断么九'), 'Expected Tanyao in target yaku');
});

test('evaluateTargetYaku detects Chiitoitsu when hand has 4 or more pairs', () => {
  const hand = [
    makeTile(0, 1),
    makeTile(0, 2),
    makeTile(3, 3),
    makeTile(3, 4),
    makeTile(10, 5),
    makeTile(10, 6),
    makeTile(15, 7),
    makeTile(15, 8),
    makeTile(20, 9),
    makeTile(22, 10),
    makeTile(24, 11),
    makeTile(28, 12),
    makeTile(31, 13),
  ];
  const yaku = evaluateTargetYaku(hand, 0);
  assert.ok(yaku.includes('七対子'), 'Expected Chiitoitsu in target yaku');
});

test('recommendDiscard picks the tile that yields the lowest shanten and highest ukeire', () => {
  const state = createGameState({
    seed: 12345,
    rules: { mode: 'hanchan' },
    names: ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'],
  });
  startNewRound(state);

  state.players[0].hand = [
    makeTile(0, 101),
    makeTile(1, 102),
    makeTile(2, 103),
    makeTile(3, 104),
    makeTile(4, 105),
    makeTile(5, 106),
    makeTile(15, 107),
    makeTile(16, 108),
    makeTile(17, 109),
    makeTile(19, 110),
    makeTile(20, 111),
    makeTile(22, 112),
    makeTile(22, 113),
    makeTile(27, 114),
  ];
  state.players[0].drawnTile = state.players[0].hand[13];

  const rec = recommendDiscard(state, 0);
  assert.ok(rec !== null, 'Recommendation should not be null');
  assert.equal(rec.tile.id, 27, 'Should recommend discarding isolated East wind to enter tenpai');
  assert.equal(rec.shanten, 0, 'Discarding isolated East wind should lead to tenpai (shanten 0)');
  assert.ok(rec.ukeire > 0, 'Ukeire should be positive');
  assert.ok(rec.headline.includes('推奨'), 'Headline should contain 推奨');
});

test('isTileDora identifies red fives and indicator-derived dora tiles', () => {
  const indicators = [makeTile(8, 1), makeTile(33, 2)]; // 9m -> 1m(0), Chun(33) -> Haku(31)
  assert.equal(isTileDora(makeTile(0, 10), indicators), true);
  assert.equal(isTileDora(makeTile(31, 11), indicators), true);
  assert.equal(isTileDora(makeTile(4, 12, true), indicators), true);
  assert.equal(isTileDora(makeTile(4, 13, false), indicators), false);
});

test('splitPlayerHand separates standing tiles and drawn tile in order', () => {
  const state = startNewRound(createGameState({ seed: 777 }));
  const human = state.players[0];
  const extra = state.wall[state.drawCursor++];
  human.drawnTile = extra;
  human.hand.push(extra);

  const { standing, drawn, ordered } = splitPlayerHand(human);
  assert.equal(drawn?.uid, extra.uid);
  assert.equal(standing.length, human.hand.length - 1);
  assert.equal(ordered.length, human.hand.length);
  assert.equal(ordered[ordered.length - 1].uid, extra.uid);
});

test('isolationPenalty rates isolated honors higher than connected middle tiles', () => {
  const counts = toCounts(parseTiles('456m1z'));
  assert.ok(isolationPenalty(27, counts) > isolationPenalty(4, counts));
});

test('evaluateHandDiscardFeedback grades optimal vs suboptimal discards with reasons', () => {
  const hand = parseTiles('123m456m789p23s55s1z');
  const east = hand[hand.length - 1];
  const fiveS = hand[11];

  const opt = evaluateHandDiscardFeedback(hand, east, { doraIndicators: parseTiles('3m') });
  assert.ok(opt !== null);
  assert.equal(opt.grade, 'optimal');
  assert.equal(opt.gradeLabel, '最善打');
  assert.equal(opt.ukeireLoss, 0);
  assert.ok(opt.reason.length > 0);

  const bad = evaluateHandDiscardFeedback(hand, fiveS, { doraIndicators: parseTiles('3m') });
  assert.ok(bad !== null);
  assert.equal(bad.grade, 'improve');
  assert.equal(bad.bestTile.id, 27);
  assert.ok(bad.chosenShanten > bad.bestShanten);
  assert.ok(bad.reason.includes('後退'));
});

test('getCuratedNanikiruProblems returns 10 valid 14-tile scenarios with feedback', () => {
  const problems = getCuratedNanikiruProblems();
  assert.equal(problems.length, 10);
  for (const p of problems) {
    assert.equal(p.hand.length, 14, `Problem ${p.id} must have 14 tiles`);
    const fb = evaluateHandDiscardFeedback(p.hand, p.hand[0], {
      doraIndicators: [p.doraIndicator],
      seatWindTileId: p.seatWindTileId,
      roundWindTileId: p.roundWindTileId,
    });
    assert.ok(fb !== null);
    assert.ok(fb.bestUkeire > 0, `Problem ${p.id} must have positive ukeire`);
  }
});

test('generateRandomNanikiruProblem is deterministic per seed and yields 14 tiles', () => {
  const p1 = generateRandomNanikiruProblem(202611);
  const p2 = generateRandomNanikiruProblem(202611);
  assert.equal(p1.hand.length, 14);
  assert.deepEqual(
    p1.hand.map((t) => t.id),
    p2.hand.map((t) => t.id),
  );
  assert.equal(p1.doraIndicator.id, p2.doraIndicator.id);
});

test('computeWaitDetails reports remaining counts and yaku validity per wait tile', () => {
  const state = startNewRound(createGameState({ seed: 9999 }));
  // Closed tenpai: 234m 567p 34567s 88m -> sanmenchan waits on 2s (19), 5s (22), and 8s (25)
  const hand13 = parseTiles('234m567p345s67s88m');
  state.players[0].hand = hand13;
  state.players[0].melds = [];
  state.players[0].discards = [];
  // Clear opponent discards and dead wall dora indicator to a non-interfering tile (1z)
  for (let s = 0; s < 4; s++) {
    state.players[s].discards = [];
    state.players[s].melds = [];
  }
  state.deadWall[4] = makeTile(27, 9001);
  // Put one 5s (id 22) in seat 1 river: 1 in hand + 1 in river => 2 remaining; 2s & 8s => 4 each
  state.players[1].discards.push({
    tile: makeTile(22, 9002),
    isRiichiDeclare: false,
    isTsumogiri: false,
    calledBy: null,
  });

  const info = computeWaitDetails(state, 0, hand13, { mode: 'current_tenpai' });
  assert.ok(info !== null);
  assert.equal(info.isFuriten, false);
  assert.equal(info.waits.length, 3);
  const wait2s = info.waits.find((w) => w.tileId === 19);
  const wait5s = info.waits.find((w) => w.tileId === 22);
  const wait8s = info.waits.find((w) => w.tileId === 25);
  assert.ok(wait2s && wait5s && wait8s);
  assert.equal(wait2s.remaining, 4);
  assert.equal(wait5s.remaining, 2);
  assert.equal(wait8s.remaining, 4);
  assert.equal(info.totalRemaining, 10);
  assert.equal(wait5s.hasRonYaku, true);
  assert.equal(wait5s.hasTsumoYaku, true);
  assert.equal(wait8s.hasRonYaku, true);
});

test('computeWaitDetails flags open hand with no yaku and detects furiten on wait discard', () => {
  const state = startNewRound(createGameState({ seed: 8888 }));
  for (let s = 0; s < 4; s++) {
    state.players[s].discards = [];
    state.players[s].melds = [];
  }
  state.deadWall[4] = makeTile(30, 9101); // North indicator
  // Open chi 123m + hand 456p 789s 12p 99m -> waiting on 3p (id 11), no yaku (open, has terminals, not yakuhai)
  const hand10 = parseTiles('456p789s12p99m');
  state.players[0].hand = hand10;
  state.players[0].melds = [
    {
      type: 'chi',
      tiles: parseTiles('123m'),
      calledTile: makeTile(0, 9102),
      from: 3,
    },
  ];

  const noYakuInfo = computeWaitDetails(state, 0, hand10, { mode: 'current_tenpai' });
  assert.ok(noYakuInfo !== null);
  assert.equal(noYakuInfo.waits.length, 1);
  assert.equal(noYakuInfo.waits[0].tileId, 11);
  assert.equal(noYakuInfo.waits[0].hasAnyYaku, false);
  assert.equal(noYakuInfo.isFuriten, false);

  // Preview discarding 3p (a wait tile) triggers furiten warning
  const furitenPreview = computeWaitDetails(state, 0, hand10, {
    mode: 'discard_preview',
    discardTile: makeTile(11, 9103),
  });
  assert.ok(furitenPreview !== null);
  assert.equal(furitenPreview.isFuriten, true);
});

test('normalizePrefs and savePrefs/loadPrefs clamp volume and validate tempo', () => {
  const clamped = normalizePrefs({ volume: 1.8, muted: true, tempo: 'fast' });
  assert.equal(clamped.volume, 1);
  assert.equal(clamped.muted, true);
  assert.equal(clamped.tempo, 'fast');

  const neg = normalizePrefs({ volume: -0.4, tempo: 'normal' });
  assert.equal(neg.volume, 0);
  assert.equal(neg.muted, false);
  assert.equal(neg.tempo, 'normal');

  const saved = savePrefs({ volume: 0.45, muted: false, tempo: 'fast' });
  assert.equal(saved.volume, 0.45);
  assert.equal(saved.tempo, 'fast');
  const loaded = loadPrefs();
  assert.equal(loaded.volume, 0.45);
  assert.equal(loaded.tempo, 'fast');
});

test('GameEngine.setTempo updates CPU turn delay for non-headless matches', () => {
  const state = createGameState({ seed: 7777 });
  const eng = new GameEngine(state, { headless: false });
  assert.equal(eng.cpuDelayMs, getTempoDelayMs('normal'));
  eng.setTempo('fast');
  assert.equal(eng.cpuDelayMs, getTempoDelayMs('fast'));
  assert.ok(eng.cpuDelayMs < getTempoDelayMs('normal'));
  eng.setTempo('normal');
  assert.equal(eng.cpuDelayMs, getTempoDelayMs('normal'));

  const headlessEng = new GameEngine(state, { headless: true });
  headlessEng.setTempo('fast');
  assert.equal(headlessEng.cpuDelayMs, 0);
});

test('resolveScoreTier maps directly from finalized engine limitLabel and isYakuman across all 6 tiers', () => {
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '' }), {
    tier: 'standard',
    label: '和了',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '満貫' }), {
    tier: 'mangan',
    label: '満貫',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '跳満' }), {
    tier: 'haneman',
    label: '跳満',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '倍満' }), {
    tier: 'baiman',
    label: '倍満',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '三倍満' }), {
    tier: 'sanbaiman',
    label: '三倍満',
  });
  // Kazoe Yakuman (13+ han) maps to yakuman tier
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '数え役満' }), {
    tier: 'yakuman',
    label: '数え役満',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: true, limitLabel: '役満' }), {
    tier: 'yakuman',
    label: '役満',
  });
});

test('resolveHighestWinTier selects highest tier across multi-ron winners', () => {
  const best = resolveHighestWinTier([
    { score: { isYakuman: false, limitLabel: '満貫' } },
    { score: { isYakuman: false, limitLabel: '三倍満' } },
    { score: { isYakuman: false, limitLabel: '跳満' } },
  ]);
  assert.deepEqual(best, { tier: 'sanbaiman', label: '三倍満' });
});

test('resolveWinPerspective separates self_win, deal_in, and other_win', () => {
  assert.equal(resolveWinPerspective([0], 2, 0), 'self_win');
  assert.equal(resolveWinPerspective([1, 0], 3, 0), 'self_win');
  assert.equal(resolveWinPerspective([1], 0, 0), 'deal_in');
  assert.equal(resolveWinPerspective([2], 3, 0), 'other_win');
  assert.equal(resolveWinPerspective([2], -1, 0), 'other_win');
});

test('VFX SSOT durations scale across normal, fast, and reduced-motion', () => {
  assert.equal(resolveCutInDurationMs('ron', 'normal', false), 1250);
  assert.equal(resolveCutInDurationMs('tsumo', 'fast', false), 680);
  assert.equal(resolveCutInDurationMs('ron', 'normal', true), 650);
  assert.equal(resolveCutInDurationMs('riichi', 'normal', false), 1050);
  assert.equal(resolveCutInDurationMs('riichi', 'fast', false), 550);
  assert.equal(resolveCutInDurationMs('riichi', 'normal', true), 600);
  assert.equal(resolveCutInDurationMs('call', 'normal', false), 550);
  assert.equal(resolveCutInDurationMs('call', 'fast', false), 300);

  assert.equal(resolveCameraPunchMs('normal', false), 340);
  assert.equal(resolveCameraPunchMs('fast', false), 200);
  assert.equal(resolveCameraPunchMs('normal', true), 0);

  assert.equal(resolveSkipGuardMs('normal', false), 260);
  assert.equal(resolveSkipGuardMs('fast', false), 150);
  assert.equal(resolveSkipGuardMs('normal', true), 150);

  assert.equal(resolveUraRevealMs(true, 'normal', false), 650);
  assert.equal(resolveUraRevealMs(true, 'fast', false), 340);
  assert.equal(resolveUraRevealMs(true, 'normal', true), 0);
  assert.equal(resolveUraRevealMs(false, 'normal', false), 0);

  assert.equal(resolveTableShowcaseMs('standard', 'self_win', 'normal', false), 360);
  assert.equal(resolveTableShowcaseMs('mangan', 'self_win', 'normal', false), 680);
  assert.equal(resolveTableShowcaseMs('yakuman', 'self_win', 'normal', false), 1100);
  assert.ok(
    resolveTableShowcaseMs('yakuman', 'self_win', 'fast', false) <
      resolveTableShowcaseMs('yakuman', 'self_win', 'normal', false),
  );
  assert.equal(resolveTableShowcaseMs('yakuman', 'self_win', 'normal', true), 0);
});

test('buildCutInEvent assigns monotonic ids, seat relations, and multi-ron labels', () => {
  resetVfxEventIdForTest(100);
  const names = ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'];
  assert.equal(getSeatRelation(0, 0), '自家');
  assert.equal(getSeatRelation(1, 0), '下家');
  assert.equal(getSeatRelation(2, 0), '対面');
  assert.equal(getSeatRelation(3, 0), '上家');

  const ev1 = buildCutInEvent({
    kind: 'riichi',
    label: 'リーチ',
    seat: 2,
    playerNames: names,
    tempo: 'normal',
    reducedMotion: false,
    isDoubleRiichi: true,
  });
  const ev2 = buildCutInEvent({
    kind: 'ron',
    label: 'ロン',
    seat: 1,
    seats: [0, 1],
    playerNames: names,
    tempo: 'fast',
    reducedMotion: false,
  });

  assert.equal(ev1.id, 100);
  assert.equal(ev2.id, 101);
  assert.equal(ev1.seatRelation, '対面');
  assert.equal(ev1.isSelf, false);
  assert.equal(ev1.isDoubleRiichi, true);
  assert.equal(ev2.actorName, 'あなた・CPU 南');
  assert.equal(ev2.isSelf, true);
  assert.equal(ev2.durationMs, 680);
});

test('resolveWinVfxPreset differentiates all 6 Mahjong Soul tiers, motifs, Act 2 splash, perspectives, and reducedMotion', () => {
  const state = startNewRound(createGameState({ seed: 42 }));

  const stdRes = createDebugWinResult('standard', state);
  const stdPreset = resolveWinVfxPreset(stdRes, 'normal', false, false, 0);
  assert.equal(stdPreset.tier, 'standard');
  assert.equal(stdPreset.motif, 'none');
  assert.equal(stdPreset.tableShowcaseMs, 360);
  assert.equal(stdPreset.act2SplashMs, 0);
  assert.equal(stdPreset.audioCue, 'win');
  assert.ok(stdPreset.spotlightStrength > 0.4);

  const manganRes = createDebugWinResult('mangan', state);
  const manganPreset = resolveWinVfxPreset(manganRes, 'normal', false, false, 0);
  assert.equal(manganPreset.tier, 'mangan');
  assert.equal(manganPreset.motif, 'sakura');
  assert.equal(manganPreset.audioCue, 'mangan');
  assert.ok(manganPreset.tableShowcaseMs > stdPreset.tableShowcaseMs);
  assert.ok(manganPreset.act2SplashMs >= 2000);

  const hanemanRes = createDebugWinResult('haneman', state);
  const hanemanPreset = resolveWinVfxPreset(hanemanRes, 'normal', false, false, 0);
  assert.equal(hanemanPreset.tier, 'haneman');
  assert.equal(hanemanPreset.motif, 'lightning');
  assert.equal(hanemanPreset.audioCue, 'haneman');
  assert.ok(hanemanPreset.act2SplashMs > manganPreset.act2SplashMs);
  assert.ok(hanemanPreset.particleCount > manganPreset.particleCount);

  const baimanRes = createDebugWinResult('baiman', state);
  const baimanPreset = resolveWinVfxPreset(baimanRes, 'normal', false, false, 0);
  assert.equal(baimanPreset.tier, 'baiman');
  assert.equal(baimanPreset.motif, 'inferno');
  assert.equal(baimanPreset.audioCue, 'baiman');
  assert.ok(baimanPreset.act2SplashMs > hanemanPreset.act2SplashMs);
  assert.ok(baimanPreset.particleCount > hanemanPreset.particleCount);

  const sanbaimanRes = createDebugWinResult('sanbaiman', state);
  const sanbaimanPreset = resolveWinVfxPreset(sanbaimanRes, 'normal', false, false, 0);
  assert.equal(sanbaimanPreset.tier, 'sanbaiman');
  assert.equal(sanbaimanPreset.motif, 'twin_dragon');
  assert.equal(sanbaimanPreset.audioCue, 'sanbaiman');
  assert.ok(sanbaimanPreset.act2SplashMs > baimanPreset.act2SplashMs);
  assert.ok(sanbaimanPreset.particleCount > baimanPreset.particleCount);

  const yakumanRes = createDebugWinResult('yakuman', state);
  const yakumanPreset = resolveWinVfxPreset(yakumanRes, 'normal', false, true, 0);
  assert.equal(yakumanPreset.tier, 'yakuman');
  assert.equal(yakumanPreset.motif, 'golden_dragon');
  assert.equal(yakumanPreset.perspective, 'self_win');
  assert.equal(yakumanPreset.audioCue, 'yakuman');
  assert.equal(yakumanPreset.uraRevealMs, 650);
  assert.ok(yakumanPreset.tableShowcaseMs > sanbaimanPreset.tableShowcaseMs);
  assert.ok(yakumanPreset.act2SplashMs > sanbaimanPreset.act2SplashMs);
  assert.equal(yakumanPreset.particleCount, 160);
  assert.equal(yakumanPreset.pillarStrength, 1.0);
  assert.equal(yakumanPreset.spotlightStrength, 1.0);
  assert.ok(yakumanPreset.tierSubtitle.length > 0);

  // Fast tempo compresses Act 1.5 showcase and Act 2 splash cleanly
  const fastYakuman = resolveWinVfxPreset(yakumanRes, 'fast', false, true, 0);
  assert.ok(
    fastYakuman.tableShowcaseMs > 0 && fastYakuman.tableShowcaseMs < yakumanPreset.tableShowcaseMs,
  );
  assert.ok(fastYakuman.act2SplashMs > 0 && fastYakuman.act2SplashMs < yakumanPreset.act2SplashMs);

  const dealInRes = createDebugWinResult('deal_in', state);
  const dealInPreset = resolveWinVfxPreset(dealInRes, 'normal', false, false, 0);
  assert.equal(dealInPreset.perspective, 'deal_in');
  assert.equal(dealInPreset.motif, 'none');
  assert.equal(dealInPreset.act2SplashMs, 0);
  assert.equal(dealInPreset.audioCue, 'deal_in');
  assert.equal(dealInPreset.stampImpact, true);
  assert.ok(dealInPreset.pillarStrength > 0);

  const otherRes = createDebugWinResult('other_win', state);
  const otherPreset = resolveWinVfxPreset(otherRes, 'normal', false, false, 0);
  assert.equal(otherPreset.perspective, 'other_win');
  assert.equal(otherPreset.act2SplashMs, 0);
  assert.equal(otherPreset.audioCue, 'other_win');
  assert.ok(otherPreset.particleCount < yakumanPreset.particleCount);

  const reducedPreset = resolveWinVfxPreset(yakumanRes, 'normal', true, true, 0);
  assert.equal(reducedPreset.particleCount, 0);
  assert.equal(reducedPreset.pillarStrength, 0);
  assert.equal(reducedPreset.tableShowcaseMs, 0);
  assert.equal(reducedPreset.act2SplashMs, 0);
  assert.equal(reducedPreset.cameraPunchMs, 0);
  assert.equal(reducedPreset.uraRevealMs, 0);
  assert.equal(reducedPreset.stampImpact, false);
});

test('stepSmoothDamp converges without overshoot and is frame-rate invariant across 30/60/120fps', () => {
  const simulate = (fps: number, totalSec: number, smoothTime: number) => {
    const dt = 1 / fps;
    const steps = Math.round(totalSec * fps);
    let val = 0;
    let vel = 0;
    let maxVal = 0;
    for (let i = 0; i < steps; i++) {
      const r = stepSmoothDamp(val, 1.0, vel, smoothTime, dt);
      assert.ok(Number.isFinite(r.value) && Number.isFinite(r.velocity));
      val = r.value;
      vel = r.velocity;
      if (val > maxVal) maxVal = val;
    }
    return { val, vel, maxVal };
  };

  // Mid-flight comparison at exact 0.10s (3 steps @ 30fps, 6 @ 60fps, 12 @ 120fps)
  const r30 = simulate(30, 0.1, 0.052);
  const r60 = simulate(60, 0.1, 0.052);
  const r120 = simulate(120, 0.1, 0.052);
  assert.ok(Math.abs(r30.val - r60.val) < 1e-6, `30fps (${r30.val}) vs 60fps (${r60.val})`);
  assert.ok(Math.abs(r60.val - r120.val) < 1e-6, `60fps (${r60.val}) vs 120fps (${r120.val})`);

  // Full settle check (0.35s) with zero overshoot
  const settled = simulate(60, 0.35, 0.052);
  assert.equal(settled.val, 1.0);
  assert.equal(settled.vel, 0);
  assert.ok(settled.maxVal <= 1.0001, `Expected no overshoot, got ${settled.maxVal}`);

  // Edge cases: zero dt, negative dt, NaN safety, and current === target with nonzero velocity
  const unchanged = stepSmoothDamp(0.4, 1.0, 2.0, 0.05, 0);
  assert.equal(unchanged.value, 0.4);
  const instant = stepSmoothDamp(0.2, 1.0, 0, 0, 0.016);
  assert.equal(instant.value, 1.0);
  assert.equal(instant.velocity, 0);

  // When current === target with nonzero velocity (both positive & negative), do NOT spuriously snap to 0 velocity
  const posVel = stepSmoothDamp(1.0, 1.0, 3.0, 0.05, 0.016);
  assert.ok(posVel.value > 1.0, 'Positive velocity at target should smoothly coast and damp back');
  assert.ok(posVel.velocity !== 0);
  const negVel = stepSmoothDamp(1.0, 1.0, -3.0, 0.05, 0.016);
  assert.ok(negVel.value < 1.0, 'Negative velocity at target should symmetrically coast without snapping');
  assert.ok(negVel.velocity !== 0);
  assert.ok(Math.abs((posVel.value - 1.0) + (negVel.value - 1.0)) < 1e-9, 'Positive and negative velocities must behave symmetrically');
});

test('hand tuning, hover neighbor parting, and rihai multi-slot lift arc behave cleanly', () => {
  const normal = getHandMotionTuning('normal', false);
  const fast = getHandMotionTuning('fast', false);
  const reduced = getHandMotionTuning('normal', true);
  assert.ok(fast.smoothTimeX < normal.smoothTimeX);
  assert.ok(reduced.smoothTimeY < fast.smoothTimeY);
  assert.equal(reduced.neighborNudge, 0);

  // Only immediate left/right neighbors part gently
  assert.equal(computeHoverNeighborOffset(4, 5, true, 0.028), -0.028);
  assert.equal(computeHoverNeighborOffset(6, 5, true, 0.028), 0.028);
  assert.equal(computeHoverNeighborOffset(5, 5, true, 0.028), 0);
  assert.equal(computeHoverNeighborOffset(3, 5, true, 0.028), 0);
  assert.equal(computeHoverNeighborOffset(4, 5, false, 0.028), 0);

  // Adjacent 1-slot shift does not lift vertically; multi-slot rihai insertion lifts smoothly
  const singleSlotShift = sampleRihaiLiftArc(0.5, 0.92, 0.92, false);
  assert.equal(singleSlotShift.liftY, 0);
  assert.equal(singleSlotShift.liftZ, 0);
  const multiSlotShift = sampleRihaiLiftArc(0.5, 4.6, 0.92, false);
  assert.ok(multiSlotShift.liftY > 0.9 && multiSlotShift.liftY <= 1.2);
  assert.ok(multiSlotShift.liftZ < -0.25);
  assert.ok(multiSlotShift.tiltX < -0.1);
  assert.equal(sampleRihaiLiftArc(0, 4.6, 0.92, false).liftY, 0);
  assert.equal(sampleRihaiLiftArc(1, 4.6, 0.92, false).liftY, 0);
  assert.equal(sampleRihaiLiftArc(0.5, 4.6, 0.92, true).liftY, 0);
});

test('discard, landing settle, riichi stick, meld slide, and cpu draw trajectories hit exact endpoints', () => {
  const discardInput = {
    startX: -1.5,
    startY: 0.9,
    startZ: 8.1,
    startRotX: 1.0,
    startRotY: 0,
    startScale: 1.22,
    targetX: 0.4,
    targetY: 0.27,
    targetZ: 2.8,
    targetRotY: Math.PI / 2,
    isRiichiDeclare: true,
    reducedMotion: false,
  };
  const d0 = sampleDiscardTrajectory(0, discardInput);
  const dMid = sampleDiscardTrajectory(0.45, discardInput);
  const d1 = sampleDiscardTrajectory(1, discardInput);
  assert.equal(d0.x, discardInput.startX);
  assert.equal(d0.y, discardInput.startY);
  assert.equal(d0.rotY, 0);
  assert.equal(d0.scale, discardInput.startScale);
  assert.ok(dMid.y > discardInput.startY + 0.3, 'Mid-flight discard should clear the table in a smooth arc');
  assert.ok(Math.abs(d1.x - discardInput.targetX) < 1e-6);
  assert.ok(Math.abs(d1.y - discardInput.targetY) < 1e-6);
  assert.ok(Math.abs(d1.z - discardInput.targetZ) < 1e-6);
  assert.ok(Math.abs(d1.rotY - discardInput.targetRotY) < 1e-6);
  assert.ok(Math.abs(d1.rotX) < 1e-6);
  assert.equal(d1.scale, 1.0);

  // Opponent seats (1, 2, 3) normal discard stays aligned at startRotY with zero spurious spin
  for (const seatRotY of [Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const oppNormal = {
      ...discardInput,
      startRotY: seatRotY,
      targetRotY: seatRotY,
      isRiichiDeclare: false,
    };
    assert.ok(Math.abs(sampleDiscardTrajectory(0, oppNormal).rotY - seatRotY) < 1e-9);
    assert.ok(Math.abs(sampleDiscardTrajectory(0.5, oppNormal).rotY - seatRotY) < 1e-9);
    assert.ok(Math.abs(sampleDiscardTrajectory(1, oppNormal).rotY - seatRotY) < 1e-9);

    // Opponent Riichi discard rotates smoothly by +PI/2 from startRotY
    const oppRiichi = {
      ...discardInput,
      startRotY: seatRotY,
      targetRotY: seatRotY + Math.PI / 2,
      isRiichiDeclare: true,
    };
    const rStart = sampleDiscardTrajectory(0, oppRiichi).rotY;
    const rMid = sampleDiscardTrajectory(0.5, oppRiichi).rotY;
    const rEnd = sampleDiscardTrajectory(1, oppRiichi).rotY;
    assert.ok(Math.abs(rStart - seatRotY) < 1e-9);
    assert.ok(Math.abs(rMid - (seatRotY + Math.PI / 4)) < 1e-6);
    assert.ok(Math.abs(rEnd - (seatRotY + Math.PI / 2)) < 1e-6);
  }

  // Landing settle returns to exact rest
  const landStart = sampleLandingSettle(0, false);
  const landEnd = sampleLandingSettle(1, false);
  assert.ok(landStart.offsetY > 0);
  assert.equal(landEnd.offsetY, 0);
  assert.equal(landEnd.offsetRotX, 0);
  assert.equal(landEnd.scaleY, 1);

  // Riichi stick endpoints
  const r0 = sampleRiichiStickTrajectory(0, 0, 4.4, 0, 2.12, false);
  const rMid = sampleRiichiStickTrajectory(0.5, 0, 4.4, 0, 2.12, false);
  const r1 = sampleRiichiStickTrajectory(1, 0, 4.4, 0, 2.12, false);
  assert.equal(r0.z, 4.4);
  assert.ok(rMid.y > 0.2);
  assert.ok(Math.abs(r1.z - 2.12) < 1e-6);

  // Meld slide & CPU draw settle to zero offset
  assert.ok(sampleMeldSlideOffset(0, false).offsetX < 0);
  assert.deepEqual(sampleMeldSlideOffset(1, false), {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    offsetRotX: 0,
  });
  assert.ok(sampleCpuDrawOffset(0, false).offsetY > 0.3);
  assert.deepEqual(sampleCpuDrawOffset(1, false), {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    offsetRotX: 0,
  });

  // Durations respect fast vs normal vs reduced motion
  assert.ok(
    resolveTileMotionDurationMs('discard', 'fast', false) <
      resolveTileMotionDurationMs('discard', 'normal', false),
  );
  assert.equal(resolveTileMotionDurationMs('landing', 'normal', true), 0);
});

test('FrameDeltaSmoother guards tab-switch spikes and irons out compositor jitter', () => {
  const smoother = new FrameDeltaSmoother();
  const f1 = smoother.step(16.6, false);
  const f2 = smoother.step(22.0, false);
  const f3 = smoother.step(12.0, false);
  assert.ok(f1 > 0.015 && f1 < 0.018);
  assert.ok(f2 < 0.022 && f2 > 0.016, 'EMA should dampen single-frame jitter spike');
  assert.ok(f3 > 0.012 && f3 < 0.020);

  // Tab switch return spike (e.g. 4500ms hidden) emits clean 1/60s frame instead of jumping
  const postTab = smoother.step(4500, false);
  assert.ok(Math.abs(postTab - 1 / 60) < 1e-5);

  // Software WebGL returns clamped actual delta directly
  const sw = smoother.step(40, true);
  assert.ok(Math.abs(sw - 0.04) < 1e-6);
});

test('computeHubStateKey changes iff visually displayed center hub fields change', () => {
  const st = startNewRound(createGameState({ seed: 101 }));
  const k1 = computeHubStateKey(st);
  const k2 = computeHubStateKey(st);
  assert.equal(k1, k2);

  st.drawCursor += 1;
  assert.notEqual(computeHubStateKey(st), k1);

  const k3 = computeHubStateKey(st);
  st.players[0].score += 1000;
  assert.notEqual(computeHubStateKey(st), k3);
});

// ============================================================================
// Core Logic Bug Fixes & Edge-Case Verification Suite (Phases 1-3)
// ============================================================================

test('Edge Case 1: Passing a non-yaku winning tile triggers same-turn Furiten and blocks Ron on another wait', async () => {
  const st = createGameState({ seed: 1002, allCpu: true });
  let phaseCheckDone = false;
  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        // Seat 2 has open chi 456m + hand 234p 678s 23p 88m (waits on 1p [no yaku] and 4p [tanyao!])
        curSt.players[2].melds = [
          { type: 'chi', tiles: parseTiles('456m'), calledTile: makeTile(3, 50001), from: 1 },
        ];
        curSt.players[2].hand = parseTiles('234p678s23p88m').map((t, i) => ({ ...t, uid: 60000 + i }));
        curSt.players[0].hand = parseTiles('1122334455667m').map((t, i) => ({ ...t, uid: 62000 + i }));
        curSt.players[1].hand = parseTiles('1122334455667s').map((t, i) => ({ ...t, uid: 63000 + i }));
        curSt.wall[curSt.drawCursor] = makeTile(9, 61001); // seat 0 draws 1p
        curSt.wall[curSt.drawCursor + 1] = makeTile(12, 61002); // seat 1 draws 4p

        // Verify baseline before 1p discard: 1p has no yaku, 4p has Tanyao
        assert.equal(eng.getClaimOptionsForSeat(2, 0, makeTile(9, 61001), false).canRon, false);
        assert.equal(eng.getClaimOptionsForSeat(2, 1, makeTile(12, 61002), false).canRon, true);
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (seat === 0) {
        return { type: 'discard', tile: curSt.players[0].drawnTile! };
      }
      if (seat === 1) {
        assert.equal(
          curSt.players[2].isTempFuriten,
          true,
          'Seat 2 must become temp furiten after passing 1p with no yaku',
        );
        const opts4p = eng.getClaimOptionsForSeat(2, 1, curSt.players[1].drawnTile!, false);
        assert.equal(opts4p.canRon, false, 'Seat 2 must be blocked from Ronning 4p due to temp furiten');
        phaseCheckDone = true;
        return { type: '__ABORT__' };
      }
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) m.set(c.seat, { type: 'pass' });
      return m;
    },
  });
  await eng.runRound(eng.sessionId);
  assert.equal(phaseCheckDone, true);
});

test('Edge Case 2: Passing a valid Tsumo while in Riichi sets permanent Riichi Furiten and blocks subsequent Ron', async () => {
  const st = createGameState({ seed: 1003, allCpu: true });
  let verified = false;
  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        // Seat 0 is already in Riichi, waiting on 1s(18) / 4s(21): 123m 456p 789m 23s 55p
        curSt.players[0].isRiichi = true;
        curSt.players[0].hand = parseTiles('123m456p789m23s55p').map((t, i) => ({ ...t, uid: 70000 + i }));
        curSt.players[1].hand = parseTiles('1122334455667m').map((t, i) => ({ ...t, uid: 71000 + i }));
        // Seat 0 draws 4s (id 21 -> valid Tsumo!)
        curSt.wall[curSt.drawCursor] = makeTile(21, 72001);
        // Seat 1 draws 1s (id 18 -> seat 0's other wait!)
        curSt.wall[curSt.drawCursor + 1] = makeTile(18, 72002);
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (seat === 0) {
        assert.equal(legal.canTsumo, true, 'Seat 0 must be able to Tsumo on 4s');
        // Deliberately pass Tsumo by discarding drawnTile!
        return { type: 'discard', tile: curSt.players[0].drawnTile! };
      }
      if (seat === 1) {
        assert.equal(curSt.players[0].isRiichiFuriten, true, 'Passing Tsumo in Riichi must set isRiichiFuriten');
        const opts = eng.getClaimOptionsForSeat(0, 1, curSt.players[1].drawnTile!, false);
        assert.equal(opts.canRon, false, 'Riichi Furiten must permanently block Ron on opponent discard');
        verified = true;
        return { type: '__ABORT__' };
      }
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) m.set(c.seat, { type: 'pass' });
      return m;
    },
  });
  await eng.runRound(eng.sessionId);
  assert.equal(verified, true);
});

test('Edge Case 3: Ryanmen Chi blocks both genbutsu and suji kuikae, and excludes all-kuikae chi options', () => {
  // Helper check: 2m3m chi 1m -> forbids 1m (0) and 4m (3)
  assert.deepEqual(
    getKuikaeForbiddenIds('chi', 0, [makeTile(1, 1), makeTile(2, 2)]).sort((a, b) => a - b),
    [0, 3],
  );
  // 4m5m chi 6m -> forbids 6m (5) and 3m (2)
  assert.deepEqual(
    getKuikaeForbiddenIds('chi', 5, [makeTile(3, 1), makeTile(4, 2)]).sort((a, b) => a - b),
    [2, 5],
  );
  // Penchan 8m9m chi 7m -> forbids only 7m (6) (no 10m)
  assert.deepEqual(getKuikaeForbiddenIds('chi', 6, [makeTile(7, 1), makeTile(8, 2)]), [6]);
  // Kanchan 2m4m chi 3m -> forbids only 3m (2)
  assert.deepEqual(getKuikaeForbiddenIds('chi', 2, [makeTile(1, 1), makeTile(3, 2)]), [2]);

  const st = startNewRound(createGameState({ seed: 1004, allCpu: true }));
  const eng = new GameEngine(st, { headless: true });

  // Seat 1 has 2m 3m + 4m + 1m (only 4 tiles after 3 open melds) -> chi 1m with 2m3m leaves [1m, 4m], ALL forbidden!
  st.players[1].melds = [
    { type: 'pon', tiles: parseTiles('111z'), calledTile: null, from: 0 },
    { type: 'pon', tiles: parseTiles('222z'), calledTile: null, from: 0 },
    { type: 'pon', tiles: parseTiles('333z'), calledTile: null, from: 0 },
  ];
  st.players[1].hand = parseTiles('1234m').map((t, i) => ({ ...t, uid: 80000 + i }));
  const optsBlocked = eng.getClaimOptionsForSeat(1, 0, makeTile(0, 80100), false);
  assert.equal(optsBlocked.chiOptions.length, 0, 'All-kuikae chi option (remaining 1m & 4m) must be excluded');

  // If seat 1 also has 9s instead of 1m (hand 234m 9s), chi 1m with 2m3m leaves [4m, 9s] -> allowed, and after call 4m is forbidden!
  st.players[1].hand = parseTiles('234m9s').map((t, i) => ({ ...t, uid: 80200 + i }));
  const optsAllowed = eng.getClaimOptionsForSeat(1, 0, makeTile(0, 80300), false);
  assert.equal(optsAllowed.chiOptions.length, 1);

  // Simulate post-chi legal discards
  st.isFromCall = true;
  st.lastDiscard = { seat: 0, tile: makeTile(0, 80300), isRiichiDeclare: false, isKakan: false };
  st.forbiddenDiscardIds = getKuikaeForbiddenIds('chi', 0, optsAllowed.chiOptions[0]);
  st.players[1].hand = parseTiles('14m9s').map((t, i) => ({ ...t, uid: 80400 + i }));
  const legal = eng.getSelfLegalActions(1);
  assert.deepEqual(
    legal.discards.map((t) => t.id),
    [26],
    'Both 1m (genbutsu) and 4m (suji) must be excluded from legal discards after ryanmen chi',
  );
});

test('Edge Case 4: Chankan Ron on Kakan and Ankan never duplicates tile UIDs between melds and winning hand', async () => {
  // Part A: Kakan Chankan Ron
  {
    const st = createGameState({ seed: 1005, allCpu: true });
    const kakanTile = makeTile(2, 90099); // 3m
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          curSt.players[0].melds = [
            { type: 'pon', tiles: [makeTile(2, 90001), makeTile(2, 90002), makeTile(2, 90003)], calledTile: makeTile(2, 90003), from: 1 },
          ];
          curSt.players[0].hand = parseTiles('456p789s234s99p').map((t, i) => ({ ...t, uid: 90100 + i }));
          // Seat 1 waits on 3m (id 2): 12m 456p 789s 234p 55s (Tanyao? 123m has 1m, give Pinfu or Yakuhai -> Chankan itself is 1 han!)
          curSt.players[1].hand = parseTiles('12m456p789s234p55s').map((t, i) => ({ ...t, uid: 90200 + i }));
          curSt.wall[curSt.drawCursor] = kakanTile;
        }
      },
      onSelfPrompt: async (_curSt, seat, legal) => {
        if (seat === 0 && legal.kakans.includes(2)) {
          return { type: 'kakan', tileId: 2 };
        }
        return { type: 'discard', tile: legal.discards[0] };
      },
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) {
          if (c.seat === 1 && c.options.canRon) m.set(c.seat, { type: 'ron' });
          else m.set(c.seat, { type: 'pass' });
        }
        return m;
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'win' && res.winType === 'chankan');
    assert.equal(res.winners[0].seat, 1);
    assert.ok(res.winners[0].score.yakuList.some((y) => y.name === '槍槓'));
    // Verify kakanTile.uid does NOT appear in declarer's melds OR declarer's hand, and DOES appear in winner's hand
    const declarerMeldUids = st.players[0].melds.flatMap((ml) => ml.tiles.map((t) => t.uid));
    const declarerHandUids = st.players[0].hand.map((t) => t.uid);
    const winnerHandUids = res.winners[0].hand.map((t) => t.uid);
    assert.equal(declarerMeldUids.includes(kakanTile.uid), false, 'Kakan tile UID must not be in declarer melds on Chankan Ron');
    assert.equal(declarerHandUids.includes(kakanTile.uid), false, 'Kakan tile UID must not remain in declarer hand on Chankan Ron');
    assert.equal(winnerHandUids.includes(kakanTile.uid), true, 'Winner hand must hold the Chankan tile UID');
    assert.equal(st.players[0].melds[0].type, 'pon', 'Declarer meld remains pon when kakan is chankan-ronned');
  }

  // Part B: Ankan Kokushi Chankan Ron
  {
    const st = createGameState({ seed: 1006, allCpu: true });
    const ankanTile4 = makeTile(0, 91099); // 4th 1m
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          curSt.players[0].hand = [
            makeTile(0, 91001),
            makeTile(0, 91002),
            makeTile(0, 91003),
            ...parseTiles('456p789s234s99p').map((t, i) => ({ ...t, uid: 91100 + i })),
          ];
          // Seat 1 is tenpai for Kokushi waiting on 1m (id 0)
          curSt.players[1].hand = parseTiles('9m19p19s12345677z').map((t, i) => ({ ...t, uid: 91200 + i }));
          curSt.wall[curSt.drawCursor] = ankanTile4;
        }
      },
      onSelfPrompt: async (_curSt, seat, legal) => {
        if (seat === 0 && legal.ankans.includes(0)) {
          return { type: 'ankan', tileId: 0 };
        }
        return { type: 'discard', tile: legal.discards[0] };
      },
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) {
          if (c.seat === 1 && c.options.canRon) m.set(c.seat, { type: 'ron' });
          else m.set(c.seat, { type: 'pass' });
        }
        return m;
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'win' && res.winType === 'chankan');
    assert.equal(res.winners[0].seat, 1);
    assert.ok(res.winners[0].score.yakuList.some((y) => y.name === '国士無双'));
    assert.equal(st.players[0].melds.length, 0, 'Ankan meld must not be committed when Kokushi Chankan Ron occurs');
    const winUid = res.winners[0].winTile!.uid;
    assert.equal(st.players[0].hand.some((t) => t.uid === winUid), false, 'Contested Ankan tile UID must not duplicate in declarer hand');
  }
});

test('Edge Case 5: autoTsumogiri does NOT auto-discard after Pon/Chi', async () => {
  const st = startNewRound(createGameState({ seed: 1007, allCpu: false, humanSeat: 0 }));
  st.isFromCall = true;
  st.lastDiscard = { seat: 3, tile: makeTile(27, 92001), isRiichiDeclare: false, isKakan: false };
  st.forbiddenDiscardIds = [27];
  st.players[0].drawnTile = null;
  st.players[0].hand = parseTiles('234m567p88s123s').map((t, i) => ({ ...t, uid: 92100 + i }));

  let selfPromptCalled = false;
  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    riichiAutoDiscardMs: 0,
    isHumanSeat: (seat) => seat === 0,
    isAutoTsumogiriForSeat: () => true,
    onSelfPrompt: async (_curSt, _seat, legal) => {
      selfPromptCalled = true;
      return { type: 'discard', tile: legal.discards[0] };
    },
  });

  const legal = eng.getSelfLegalActions(0);
  const act = await eng.requestSelfAction(eng.sessionId, 0, legal);
  assert.equal(selfPromptCalled, true, 'Post-call turn must prompt human instead of auto-tsumogiri');
  assert.equal(act.type, 'discard');
  if (act.type === 'discard') {
    assert.equal(act.tile.uid, legal.discards[0].uid);
  }
});

test('Edge Case 6: Chi options include both Red 5 and Normal 5 combinations when player holds both', () => {
  const st = startNewRound(createGameState({ seed: 1008, allCpu: true }));
  const eng = new GameEngine(st, { headless: true });
  // Seat 1 holds red 5m (0m), normal 5m (5m), 6m, plus other tiles
  st.players[1].hand = parseTiles('056m123p789s234s9p').map((t, i) => ({ ...t, uid: 93000 + i }));
  // Seat 0 discards 4m (id 3)
  const opts = eng.getClaimOptionsForSeat(1, 0, makeTile(3, 93100), false);
  const fiveSixOpts = opts.chiOptions.filter(
    (pair) => pair.some((t) => t.id === 4) && pair.some((t) => t.id === 5),
  );
  assert.equal(fiveSixOpts.length, 2, 'Should offer both [5m, 6m] and [0m, 6m] chi combinations');
  assert.equal(
    fiveSixOpts.some((pair) => pair.some((t) => t.id === 4 && t.isRed)),
    true,
    'Red 5m chi variant must be present',
  );
  assert.equal(
    fiveSixOpts.some((pair) => pair.some((t) => t.id === 4 && !t.isRed)),
    true,
    'Normal 5m chi variant must be present',
  );
});

test('Edge Case 7: kuitan=false suppresses CPU non-yaku Tanyao call, and CPU skips shanten-worsening Ankan', () => {
  // Part A: kuitan=false suppresses Tanyao Pon/Chi
  const stNoKuitan = startNewRound(
    createGameState({ seed: 1009, allCpu: true, aiLevel: 3, rules: { kuitan: false } }),
  );
  stNoKuitan.players[1].hand = parseTiles('234m55p678s34p66s7s').map((t, i) => ({ ...t, uid: 94000 + i }));
  stNoKuitan.lastDiscard = { seat: 0, tile: makeTile(13, 94100), isRiichiDeclare: false, isKakan: false };
  stNoKuitan.rng = () => 0.01; // force call probability if guard passes
  const engNoKuitan = new GameEngine(stNoKuitan, { headless: true });
  const claimOpts = engNoKuitan.getClaimOptionsForSeat(1, 0, makeTile(13, 94100), false);
  assert.ok(claimOpts.ponOptions.length > 0);
  const cpuClaim = decideClaimAction(stNoKuitan, 1, claimOpts);
  assert.equal(cpuClaim.type, 'pass', 'CPU must not call non-yaku Tanyao pon when rules.kuitan === false');

  // Part B: CPU skips Ankan that worsens shanten (34555567m 234p 88s 1z: discarding 1z is tenpai, Ankan 5m is 1-shanten!)
  const stAnkan = startNewRound(createGameState({ seed: 1010, allCpu: true, aiLevel: 3 }));
  stAnkan.players[0].hand = parseTiles('34555567m234p88s1z').map((t, i) => ({ ...t, uid: 94200 + i }));
  stAnkan.players[0].drawnTile = stAnkan.players[0].hand[13];
  stAnkan.rng = () => 0.99; // skip riichi so ankan guard is tested cleanly
  const engAnkan = new GameEngine(stAnkan, { headless: true });
  const legal = engAnkan.getSelfLegalActions(0);
  assert.ok(legal.ankans.includes(4), '5m Ankan should be legal');
  const cpuSelf = decideSelfAction(stAnkan, 0, legal);
  assert.notEqual(cpuSelf.type, 'ankan', 'CPU must not execute Ankan that worsens shanten from tenpai to 1-shanten');
});

test('Multi-Yakuman rule toggle stores full yakuList and scales basePoints when enabled', () => {
  // Closed hand: 四暗刻 + 大四喜 + 字一色 (3 yakuman)
  const closedHand = parseTiles('11122233344455z');
  const winTile = closedHand[closedHand.length - 1];

  const singleRes = evaluateBestScore(closedHand, [], winTile, {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: { multiYakuman: false },
  });
  assert.ok(singleRes !== null);
  assert.equal(singleRes.isYakuman, true);
  assert.equal(singleRes.yakuList.length, 3);
  assert.ok(singleRes.yakuList.some((y) => y.name === '四暗刻'));
  assert.ok(singleRes.yakuList.some((y) => y.name === '大四喜'));
  assert.ok(singleRes.yakuList.some((y) => y.name === '字一色'));
  assert.equal(singleRes.basePoints, 8000, 'Default multiYakuman=false caps basePoints at 8000');
  assert.equal(singleRes.limitLabel, '役満');

  const tripleRes = evaluateBestScore(closedHand, [], winTile, {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: { multiYakuman: true },
  });
  assert.ok(tripleRes !== null);
  assert.equal(tripleRes.isYakuman, true);
  assert.equal(tripleRes.yakuList.length, 3);
  assert.equal(tripleRes.basePoints, 24000, 'multiYakuman=true triples basePoints for 3 yakuman');
  assert.equal(tripleRes.limitLabel, 'トリプル役満');
  assert.equal(tripleRes.payment.fromDiscard, 96000);

  // Open hand: 大四喜 + 字一色 (2 yakuman)
  const openHand = parseTiles('22233344455z');
  const openMelds = [{ type: 'pon' as const, tiles: parseTiles('111z'), calledTile: null, from: 1 }];
  const doubleRes = evaluateBestScore(openHand, openMelds, openHand[openHand.length - 1], {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: { multiYakuman: true },
  });
  assert.ok(doubleRes !== null);
  assert.equal(doubleRes.yakuList.length, 2);
  assert.equal(doubleRes.basePoints, 16000, 'multiYakuman=true doubles basePoints for 2 yakuman');
  assert.equal(doubleRes.limitLabel, 'ダブル役満');
  assert.equal(doubleRes.payment.fromDiscard, 64000);
});

test('Delayed Kan Dora (immediateKanDora=false) reveals Minkan/Kakan dora only after non-Ron discard', async () => {
  const st = createGameState({ seed: 1011, allCpu: true, rules: { immediateKanDora: false } });
  let doraBeforeDiscard = -1;
  let doraAfterDiscard = -1;
  const kakanTile = makeTile(2, 95099);

  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        curSt.players[0].melds = [
          { type: 'pon', tiles: [makeTile(2, 95001), makeTile(2, 95002), makeTile(2, 95003)], calledTile: makeTile(2, 95003), from: 1 },
        ];
        curSt.players[0].hand = parseTiles('456p789s234s99p').map((t, i) => ({ ...t, uid: 95100 + i }));
        curSt.wall[curSt.drawCursor] = kakanTile;
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (seat === 0 && legal.kakans.includes(2)) {
        return { type: 'kakan', tileId: 2 };
      }
      if (seat === 0 && curSt.isRinshan) {
        doraBeforeDiscard = getDoraIndicators(curSt).length;
        return { type: 'discard', tile: legal.discards[0] };
      }
      if (seat === 1) {
        doraAfterDiscard = getDoraIndicators(curSt).length;
        return { type: '__ABORT__' };
      }
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) m.set(c.seat, { type: 'pass' });
      return m;
    },
  });

  await eng.runRound(eng.sessionId);
  assert.equal(doraBeforeDiscard, 1, 'Kakan kan dora must NOT flip before post-rinshan discard when immediateKanDora=false');
  assert.equal(doraAfterDiscard, 2, 'Kakan kan dora must flip after post-rinshan discard resolves without Ron');
});

test('Abortive draws: 九種九牌, 四風連打, 四家立直, and 四槓散了 trigger cleanly and keep dealer', async () => {
  // 1. 九種九牌
  {
    const st = createGameState({ seed: 1020, allCpu: true, rules: { abortiveDraws: true } });
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          curSt.players[0].hand = parseTiles('19m19p19s123z2345m').map((t, i) => ({ ...t, uid: 96000 + i }));
          curSt.wall[curSt.drawCursor] = makeTile(30, 96099); // 10 distinct yaochu
        }
      },
      onSelfPrompt: async (_curSt, _seat, legal) => {
        assert.equal(legal.canKyushu, true);
        return { type: 'kyushu' };
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'draw' && res.reason === '九種九牌' && res.dealerKept);
  }

  // 2. 四風連打
  {
    const st = createGameState({ seed: 1021, allCpu: true, rules: { abortiveDraws: true } });
    const eastTiles = [makeTile(27, 96101), makeTile(27, 96102), makeTile(27, 96103), makeTile(27, 96104)];
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          for (let s = 0; s < 4; s++) {
            curSt.players[s].hand = parseTiles('234m567p234s678p5m').map((t, i) => ({ ...t, uid: 96200 + s * 20 + i }));
            curSt.wall[curSt.drawCursor + s] = eastTiles[s];
          }
        }
      },
      onSelfPrompt: async (curSt, seat) => ({ type: 'discard', tile: curSt.players[seat].drawnTile! }),
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) m.set(c.seat, { type: 'pass' });
        return m;
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'draw' && res.reason === '四風連打' && res.dealerKept);
  }

  // 3. 四家立直
  {
    const st = createGameState({ seed: 1022, allCpu: true, rules: { abortiveDraws: true } });
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          for (let s = 0; s < 4; s++) {
            curSt.players[s].hand = parseTiles('123m456p789s23s55p').map((t, i) => ({ ...t, uid: 96400 + s * 20 + i }));
            curSt.wall[curSt.drawCursor + s] = makeTile(27 + s, 96500 + s);
          }
        }
      },
      onSelfPrompt: async (curSt, seat, legal) => {
        const drawn = curSt.players[seat].drawnTile!;
        if (legal.riichiDiscards.some((t) => t.uid === drawn.uid)) {
          return { type: 'riichi', tile: drawn };
        }
        return { type: 'discard', tile: drawn };
      },
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) m.set(c.seat, { type: 'pass' });
        return m;
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'draw' && res.reason === '四家立直' && res.dealerKept);
    assert.equal(st.riichiSticks, 4);
  }

  // 4. 四槓散了 (2 players make 4 kans total, post-rinshan discard not ronned)
  {
    const st = createGameState({ seed: 1023, allCpu: true, rules: { abortiveDraws: true } });
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          // Seat 0 has 3 ankans ready (1m, 9m, 1p)
          curSt.players[0].hand = parseTiles('1111m9999m1111p5s').map((t, i) => ({ ...t, uid: 96600 + i }));
          // Seat 1 has 1 ankan ready (9p)
          curSt.players[1].hand = parseTiles('9999p234m567s34p8s').map((t, i) => ({ ...t, uid: 96700 + i }));
          curSt.wall[curSt.drawCursor] = makeTile(31, 96801);
          curSt.wall[curSt.drawCursor + 1] = makeTile(32, 96802);
          curSt.deadWall[0] = makeTile(33, 96803);
          curSt.deadWall[1] = makeTile(27, 96804);
          curSt.deadWall[2] = makeTile(28, 96805);
          curSt.deadWall[3] = makeTile(29, 96806);
        }
      },
      onSelfPrompt: async (_curSt, _seat, legal) => {
        if (legal.ankans.length > 0) return { type: 'ankan', tileId: legal.ankans[0] };
        return { type: 'discard', tile: legal.discards[0] };
      },
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) m.set(c.seat, { type: 'pass' });
        return m;
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'draw' && res.reason === '四槓散了' && res.dealerKept);
  }
});

test('4-used tanki empty tenpai returns shanten >= 1 instead of 0', () => {
  const emptyTenpai = toCounts(parseTiles('1111m234p567s888s'));
  assert.equal(calcShanten(emptyTenpai, 0), 1, 'Empty tanki wait on 5th 1m must be 1-shanten, not tenpai');
});

test('Draw -> GameOver syncs remaining Riichi sticks bonus into result.deltas', () => {
  const st = startNewRound(createGameState({ seed: 1030, rules: { mode: 'tonpuu', tenpaiYame: true } }));
  st.roundWind = 0;
  st.roundNumber = 3; // Oorasu (East 4)
  st.dealer = 0;
  st.players[0].score = 32000;
  st.players[1].score = 22000;
  st.players[2].score = 22000;
  st.players[3].score = 22000;
  st.riichiSticks = 2; // 2000 pts on table

  const eng = new GameEngine(st, { headless: true });
  const drawResult = {
    type: 'draw' as const,
    reason: '荒牌流局',
    tenpaiSeats: [0],
    notenSeats: [1, 2, 3],
    waitsBySeat: { 0: [0], 1: [], 2: [], 3: [] },
    deltas: [3000, -1000, -1000, -1000],
    dealerKept: true,
  };
  st.players[0].score += 3000;
  st.players[1].score -= 1000;
  st.players[2].score -= 1000;
  st.players[3].score -= 1000;

  eng.advanceAfterRound(drawResult);
  assert.equal(st.gameOver, true);
  assert.equal(st.riichiSticks, 0);
  assert.equal(st.players[0].score, 37000);
  assert.equal(drawResult.deltas[0], 5000, 'result.deltas[topSeat] must include the 2000 riichi stick bonus');
});

test('Advisor distinguishes Red 5 vs Normal 5, evaluates melds/winds in targetYaku, and curated-07 is 1-shanten', () => {
  // Red 5 vs Normal 5 grading: holding 123p 456s 789s 22p 056m (14 tiles), discarding normal 5m leaves 06m ryanmen
  const testHand = parseTiles('123p456s789s22p056m');
  assert.equal(testHand.length, 14);
  const redFive = testHand.find((t) => t.id === 4 && t.isRed)!;
  const normalFive = testHand.find((t) => t.id === 4 && !t.isRed)!;
  assert.ok(redFive && normalFive);
  const fbNormal = evaluateHandDiscardFeedback(testHand, normalFive);
  const fbRed = evaluateHandDiscardFeedback(testHand, redFive);
  assert.ok(fbNormal && fbRed);
  assert.equal(fbNormal.grade, 'optimal', 'Discarding normal 5m keeping red 5m should be optimal');
  assert.notEqual(fbRed.grade, 'optimal', 'Discarding red 5m instead of normal 5m must NOT be optimal');

  // Target yaku with open terminal meld must NOT suggest Tanyao; Ankan keeps Riichi; seat wind triggers Yakuhai
  const openHand = parseTiles('234m567p45s88m');
  const openTerminalMeld = [{ type: 'chi' as const, tiles: parseTiles('123s'), calledTile: null, from: 3 }];
  const openYaku = evaluateTargetYaku(openHand, 1, { melds: openTerminalMeld, kuitan: true });
  assert.equal(openYaku.includes('断么九'), false, 'Open hand with 123s meld must not suggest Tanyao');

  const ankanHand = parseTiles('234m567p22z88m');
  const ankanMeld = [{ type: 'ankan' as const, tiles: parseTiles('9999s'), calledTile: null, from: 0 }];
  const ankanYaku = evaluateTargetYaku(ankanHand, 1, {
    melds: ankanMeld,
    seatWindTileId: 28, // South wind pair 22z
    roundWindTileId: 27,
  });
  assert.equal(ankanYaku.includes('立直'), true, 'Closed hand with Ankan must still suggest Riichi');
  assert.equal(ankanYaku.includes('役牌'), true, 'Seat wind pair must suggest Yakuhai');
  assert.equal(ankanYaku.includes('平和'), false, 'Hand with Ankan must not suggest Pinfu');

  // curated-07 must be 1-shanten (kanchan vs ryanmen)
  const curated07 = getCuratedNanikiruProblems().find((p) => p.id === 'curated-07')!;
  assert.ok(curated07);
  const fb07 = evaluateHandDiscardFeedback(curated07.hand, curated07.hand[0], {
    doraIndicators: [curated07.doraIndicator],
    seatWindTileId: curated07.seatWindTileId,
    roundWindTileId: curated07.roundWindTileId,
  });
  assert.ok(fb07);
  assert.equal(fb07.bestShanten, 1, 'curated-07 must be 1-shanten after optimal discard');
  assert.ok(fb07.bestTile.id === 9 || fb07.bestTile.id === 11, 'curated-07 optimal discard should break 13p kanchan');
});

test('Kabe safety recognizes 3-wall for 1 and 7-wall for 9, and MahjongAudio.setMuted immediately zeroes gain', () => {
  const st = startNewRound(createGameState({ seed: 1040, allCpu: true }));
  st.players[1].isRiichi = true;
  st.players[1].discards = [];
  st.discardSequence = [];

  const vis3Wall = new Int8Array(34);
  vis3Wall[2] = 4; // four 3m visible -> 1m (id 0) has Kabe safety
  const visNoWall = new Int8Array(34);
  assert.ok(
    calcSafetyScore(st, 0, 0, vis3Wall) > calcSafetyScore(st, 0, 0, visNoWall),
    'Four visible 3m must boost safety of 1m',
  );

  const vis7Wall = new Int8Array(34);
  vis7Wall[6] = 4; // four 7m visible -> 9m (id 8) has Kabe safety
  assert.ok(
    calcSafetyScore(st, 0, 8, vis7Wall) > calcSafetyScore(st, 0, 8, visNoWall),
    'Four visible 7m must boost safety of 9m',
  );

  // Mock masterGain/ctx on MahjongAudio to verify immediate zeroing on setMuted(true)
  const mockAudio = new MahjongAudio();
  const gainEvents: Array<{ fn: string; val?: number }> = [];
  (mockAudio as unknown as { ctx: unknown; masterGain: unknown }).ctx = { currentTime: 1.5 };
  (mockAudio as unknown as { ctx: unknown; masterGain: unknown }).masterGain = {
    gain: {
      value: 0.78,
      cancelScheduledValues: () => gainEvents.push({ fn: 'cancel' }),
      setValueAtTime: (v: number) => gainEvents.push({ fn: 'set', val: v }),
      setTargetAtTime: (v: number) => gainEvents.push({ fn: 'target', val: v }),
    },
  };
  mockAudio.setMuted(true);
  assert.equal(mockAudio.isMuted(), true);
  assert.deepEqual(gainEvents.slice(-2), [{ fn: 'cancel' }, { fn: 'set', val: 0 }]);

  // setVolume while muted must not raise masterGain
  const countBeforeVol = gainEvents.length;
  mockAudio.setVolume(0.5);
  assert.equal(gainEvents.length, countBeforeVol, 'setVolume while muted must not raise masterGain');

  mockAudio.setMuted(false);
  assert.equal(mockAudio.isMuted(), false);
  assert.deepEqual(gainEvents.slice(-2), [{ fn: 'cancel' }, { fn: 'set', val: 0.5 }]);
});

test('recordGameStats matches targetSeat in multi-human online games and loadStats returns deep copy', () => {
  resetStats();

  // Simulate online game where all 4 seats have isHuman=true, and seat 0 finished 3rd (22000)
  const st = createGameState({ seed: 2026 });
  for (let i = 0; i < 4; i++) {
    st.players[i].isHuman = true;
  }
  st.players[0].score = 22000;
  st.players[1].score = 41000;
  st.players[2].score = 29000;
  st.players[3].score = 8000;

  // Default targetSeat = 0 must record 3rd place, NOT seat 1's 1st place (41000)
  const afterSeat0 = recordGameStats(st);
  assert.equal(afterSeat0.games, 1);
  assert.deepEqual(afterSeat0.ranks, [0, 0, 1, 0]);
  assert.equal(afterSeat0.bestScore, 25000);

  // Explicit targetSeat = 1 records 1st place and updates bestScore to 41000
  const afterSeat1 = recordGameStats(st, 1);
  assert.equal(afterSeat1.games, 2);
  assert.deepEqual(afterSeat1.ranks, [1, 0, 1, 0]);
  assert.equal(afterSeat1.bestScore, 41000);

  // loadStats must return a deep copy so caller mutation never corrupts internal state
  const copy = loadStats();
  copy.ranks[0] = 999;
  copy.games = 999;
  copy.bestScore = 999999;
  const fresh = loadStats();
  assert.equal(fresh.games, 2);
  assert.deepEqual(fresh.ranks, [1, 0, 1, 0]);
  assert.equal(fresh.bestScore, 41000);

  // saveStats must also defensively copy input
  const custom = { games: 3, ranks: [1, 1, 1, 0] as [number, number, number, number], bestScore: 52000 };
  saveStats(custom);
  custom.ranks[3] = 77;
  assert.deepEqual(loadStats().ranks, [1, 1, 1, 0]);

  // MahjongAudio.setMuted(false) calls unlock() when ctx is null or suspended
  const mutedAudio = new MahjongAudio();
  let unlockCalls = 0;
  mutedAudio.unlock = () => {
    unlockCalls++;
  };
  mutedAudio.setMuted(true);
  assert.equal(unlockCalls, 0);
  mutedAudio.setMuted(false);
  assert.equal(unlockCalls, 1, 'Unmuting without active AudioContext must call unlock()');

  resetStats();
});

test('Ankan emits 暗槓 call banner, places Red 5 in inner face-up slot, preserves Menzen, reveals immediate Kan Dora, and draws Rinshan', async () => {
  const st = createGameState({ seed: 2027, allCpu: true, rules: { immediateKanDora: false } });
  const events: Array<{ type: string; label?: string; seat?: number }> = [];
  let ankanChecked = false;
  let declaredOnce = false;

  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onAnimate: async (event) => {
      if (event.type === 'call_banner') {
        events.push({
          type: event.type,
          label: event.label,
          seat: event.seat,
        });
      }
    },
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        // Give seat 0 two Ankan quads: four 5m (including Red 5m at index 0 to test reordering!) and four East winds (1111z)
        curSt.players[0].hand = [
          { id: 4, isRed: true, uid: 95001 },
          { id: 4, isRed: false, uid: 95002 },
          { id: 4, isRed: false, uid: 95003 },
          { id: 4, isRed: false, uid: 95004 },
          { id: 27, isRed: false, uid: 95005 },
          { id: 27, isRed: false, uid: 95006 },
          { id: 27, isRed: false, uid: 95007 },
          ...parseTiles('234p678s').map((t, i) => ({ ...t, uid: 95100 + i })),
        ];
        // Seat 0 draws 4th East wind
        curSt.wall[curSt.drawCursor] = { id: 27, isRed: false, uid: 95008 };
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (seat === 0 && !declaredOnce) {
        declaredOnce = true;
        // Both 5m (id 4) and East (id 27) must be offered as Ankan candidates
        assert.deepEqual([...legal.ankans].sort((a, b) => a - b), [4, 27]);
        return { type: 'ankan', tileId: 4 };
      }
      if (seat === 0 && declaredOnce) {
        // After Ankan of 5m:
        assert.equal(curSt.players[0].melds.length, 1);
        const ankanMeld = curSt.players[0].melds[0];
        assert.equal(ankanMeld.type, 'ankan');
        assert.equal(ankanMeld.tiles.length, 4);
        // Red 5 must be placed in an inner face-up slot (index 1 or 2), never hidden at index 0 or 3
        const redIdx = ankanMeld.tiles.findIndex((t) => t.isRed);
        assert.ok(redIdx === 1 || redIdx === 2, `Red 5 must be in inner face-up slot, got index ${redIdx}`);
        assert.equal(isMenzen(curSt.players[0]), true, 'Ankan must preserve Menzen status');
        assert.equal(curSt.kanCount, 1);
        // Ankan always reveals kan dora immediately even when immediateKanDora is false
        assert.equal(curSt.revealedDoraCount, 2);
        assert.equal(curSt.isRinshan, true, 'Post-Ankan draw must set isRinshan flag');
        assert.ok(curSt.players[0].drawnTile, 'Post-Ankan player must receive a Rinshan tile');
        // Second Ankan (East wind) should still be available
        assert.equal(legal.ankans.includes(27), true);
        ankanChecked = true;
        return { type: '__ABORT__' };
      }
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) m.set(c.seat, { type: 'pass' });
      return m;
    },
  });

  await eng.runRound(eng.sessionId);
  assert.equal(ankanChecked, true);
  assert.equal(
    events.some((e) => e.type === 'call_banner' && e.label === '暗槓' && e.seat === 0),
    true,
    'Ankan must emit a call_banner visual event with label 暗槓',
  );
});

test('canRiichiAnkan permits wait-preserving Ankan during Riichi and rejects wait-changing Ankan', () => {
  // Hand: 1111m (4 copies, waiting on 1s/4s with 23s + 456p + 789p + 55z) -> Ankan on 1m preserves wait
  const allowedHand = parseTiles('111m456p789p23s55z1m').map((t, i) => ({ ...t, uid: 96000 + i }));
  assert.equal(canRiichiAnkan(allowedHand, [], 0), true, 'Wait-preserving Riichi Ankan on 1m must be permitted');

  // Hand: 22234m 456p 789s 55z + drawn 2m -> Ankan on 2m breaks sequence 234m and changes waits
  const blockedHand = parseTiles('22234m456p789s55z2m').map((t, i) => ({ ...t, uid: 97000 + i }));
  assert.equal(canRiichiAnkan(blockedHand, [], 1), false, 'Wait-changing Riichi Ankan on 2m must be rejected');
});

// ============================================================================
// M-League Official Rules (Mリーグ公式ルール) Boundary Test Suite
// ============================================================================

test('M-League 1: No Tobi, No Oorasu Agari/Tenpai-yame, Oorasu Dealer Noten ends match with 1st-place Riichi stick sweep, and Oka/Uma + Tie-break', () => {
  // 1A: No Tobi — player drops below 0 in East 1; game must NOT end
  const st = startNewRound(createGameState({ seed: 3001 }));
  assert.equal(st.rules.tobi, false);
  assert.equal(st.rules.agariYame, false);
  assert.equal(st.rules.tenpaiYame, false);
  assert.equal(st.rules.abortiveDraws, false);
  assert.equal(st.rules.headBump, true);
  assert.equal(st.rules.pao, true);
  assert.equal(st.rules.kazoeYakuman, false);
  assert.equal(st.rules.doubleWindPairFu, 2);
  assert.deepEqual(st.rules.uma, M_LEAGUE_RULES.uma);

  const eng = new GameEngine(st, { headless: true });
  st.players[1].score = -3200;
  st.players[0].score = 53200;
  eng.advanceAfterRound({
    type: 'win',
    winType: 'ron',
    winners: [],
    loserSeat: 1,
    deltas: [28200, -28200, 0, 0],
    dealerKept: false,
  });
  assert.equal(st.gameOver, false, 'M-League has no Tobi; negative score must not end game early');

  // 1B: Oorasu (South 4) — Dealer is 1st place and wins -> must keep renchan (NO Agari-yame)
  st.roundWind = 1;
  st.roundNumber = 3;
  st.dealer = 3;
  st.players[0].score = 22000;
  st.players[1].score = 20000;
  st.players[2].score = 18000;
  st.players[3].score = 40000;
  eng.advanceAfterRound({
    type: 'win',
    winType: 'tsumo',
    winners: [],
    loserSeat: -1,
    deltas: [-1000, -1000, -1000, 3000],
    dealerKept: true,
  });
  assert.equal(st.gameOver, false, 'Oorasu dealer top win must renchan (no Agari-yame)');
  assert.equal(st.dealer, 3);
  assert.equal(st.honba, 1);

  // 1C: Oorasu dealer top draws Tenpai -> must keep renchan (NO Tenpai-yame)
  eng.advanceAfterRound({
    type: 'draw',
    reason: '荒牌流局',
    tenpaiSeats: [3],
    notenSeats: [0, 1, 2],
    waitsBySeat: { 0: [], 1: [], 2: [], 3: [0] },
    deltas: [-1000, -1000, -1000, 3000],
    dealerKept: true,
  });
  assert.equal(st.gameOver, false, 'Oorasu dealer top tenpai draw must renchan (no Tenpai-yame)');
  assert.equal(st.honba, 2);

  // 1D: Oorasu dealer draws Noten with 2 Riichi sticks on table -> game ends & 1st place sweeps 2,000 pts
  st.riichiSticks = 2;
  st.players[0].score = 24000;
  st.players[1].score = 24000;
  st.players[2].score = 12000;
  st.players[3].score = 38000; // 1st place (sum + 2000 = 100,000)
  const drawRes = {
    type: 'draw' as const,
    reason: '荒牌流局',
    tenpaiSeats: [0],
    notenSeats: [1, 2, 3],
    waitsBySeat: { 0: [4], 1: [], 2: [], 3: [] },
    deltas: [3000, -1000, -1000, -1000],
    dealerKept: false,
  };
  eng.advanceAfterRound(drawRes);
  assert.equal(st.gameOver, true, 'Oorasu dealer noten draw must end the match');
  assert.equal(st.riichiSticks, 0);
  assert.equal(st.players[3].score, 40000, '1st place must sweep remaining 2,000 Riichi stick points');
  assert.equal(getTotalPoints(st), 100000);

  // 1E: Tie-breaking (M-League default 'split' vs Standard Dan 'kamicha')
  const stTieKamicha = createGameState({
    seed: 3002,
    rules: { ...M_LEAGUE_RULES, tieBreaker: 'kamicha' },
  });
  stTieKamicha.initialDealer = 2; // Seat 2 is 起家 -> order: 2 > 3 > 0 > 1
  stTieKamicha.players[0].score = 25000;
  stTieKamicha.players[1].score = 25000;
  stTieKamicha.players[2].score = 25000;
  stTieKamicha.players[3].score = 25000;
  const ranksKamicha = getRankings(stTieKamicha);
  assert.deepEqual(
    ranksKamicha.map((r) => r.seat),
    [2, 3, 0, 1],
    'Equal scores must be ordered strictly by proximity to initial dealer (起家優先)',
  );
  assert.deepEqual(
    ranksKamicha.map((r) => r.finalPoints),
    [45.0, 5.0, -15.0, -35.0],
    'Kamicha tieBreaker with equal 25,000 scores must yield +45.0 / +5.0 / -15.0 / -35.0',
  );
  const ptSumKamicha = Math.round(ranksKamicha.reduce((acc, r) => acc + r.finalPoints, 0) * 10) / 10;
  assert.equal(ptSumKamicha, 0, 'Total points across 4 players must sum to 0.0');

  const stTieSplit = createGameState({ seed: 3002 }); // M_LEAGUE_RULES -> tieBreaker: 'split'
  stTieSplit.initialDealer = 2;
  stTieSplit.players[0].score = 25000;
  stTieSplit.players[1].score = 25000;
  stTieSplit.players[2].score = 25000;
  stTieSplit.players[3].score = 25000;
  const ranksSplit = getRankings(stTieSplit);
  assert.deepEqual(
    ranksSplit.map((r) => r.rank),
    [1, 1, 1, 1],
    'M-League split tieBreaker must assign identical rank 1 to all 4 tied players',
  );
  assert.deepEqual(
    ranksSplit.map((r) => r.finalPoints),
    [0, 0, 0, 0],
    'M-League split tieBreaker with 4-way 25,000 tie must split Oka/Uma to [0.0, 0.0, 0.0, 0.0]',
  );
});

test('M-League 2: Head Bump (頭ハネ) picks closest counter-clockwise Ron winner and no abortive draws / 5th kan blocked', async () => {
  // 2A: Head Bump — Seat 0 discards 5s; both Seat 1 and Seat 2 declare Ron -> ONLY Seat 1 wins!
  const st = createGameState({ seed: 3003, allCpu: true });
  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        curSt.players[0].hand = parseTiles('1122334455667m').map((t, i) => ({ ...t, uid: 98000 + i }));
        // Seat 1 & Seat 2 both wait on 5s (id 22) with Tanyao
        curSt.players[1].hand = parseTiles('234m456p678p34s88m').map((t, i) => ({ ...t, uid: 98100 + i }));
        curSt.players[2].hand = parseTiles('234p456m678m34s77p').map((t, i) => ({ ...t, uid: 98200 + i }));
        curSt.wall[curSt.drawCursor] = makeTile(22, 98999); // Seat 0 draws 5s and discards it
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (seat === 0) return { type: 'discard', tile: curSt.players[0].drawnTile! };
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) {
        if (c.options.canRon) m.set(c.seat, { type: 'ron' });
        else m.set(c.seat, { type: 'pass' });
      }
      return m;
    },
  });
  const res = await eng.runRound(eng.sessionId);
  assert.ok(res && res.type === 'win' && res.winType === 'ron');
  assert.equal(res.winners.length, 1, 'Head bump must allow only 1 Ron winner');
  assert.equal(res.winners[0].seat, 1, 'Closest counter-clockwise seat (Seat 1) must win over Seat 2');

  // 2B: No Kyushu abortive draw + 5th Kan forbidden + Haitei Kan forbidden
  const st2 = startNewRound(createGameState({ seed: 3004 }));
  const eng2 = new GameEngine(st2, { headless: true });
  st2.players[0].hand = parseTiles('19m19p19s1234567z1m').map((t, i) => ({ ...t, uid: 99000 + i }));
  st2.players[0].drawnTile = st2.players[0].hand[13];
  const legalKyushu = eng2.getSelfLegalActions(0);
  assert.equal(legalKyushu.canKyushu, false, 'M-League disables 九種九牌 abortive draw');

  // 4 kans already occurred -> 5th kan must be blocked
  st2.kanCount = 4;
  st2.players[0].hand = parseTiles('1111m234p567s889s2m').map((t, i) => ({ ...t, uid: 99100 + i }));
  st2.players[0].drawnTile = st2.players[0].hand[13];
  assert.deepEqual(eng2.getSelfLegalActions(0).ankans, [], '5th kan must be blocked when kanCount === 4');

  // Haitei tile (remaining draws === 0) -> Ankan, Kakan, Minkan all blocked
  st2.kanCount = 0;
  st2.drawCursor = st2.drawLimit;
  assert.deepEqual(eng2.getSelfLegalActions(0).ankans, [], 'Ankan must be blocked on Haitei tile');
  const haiteiOpts = eng2.getClaimOptionsForSeat(1, 0, makeTile(0, 99200), false);
  assert.deepEqual(haiteiOpts.minkanOptions, [], 'Minkan must be blocked on Haitei discard');
});

test('M-League 3: Junkara (all 4 copies used across own hand + melds) is treated as Noten on exhaustive draw', () => {
  const st = startNewRound(createGameState({ seed: 3005 }));
  const eng = new GameEngine(st, { headless: true });
  // Seat 0 has Pon 111m + hand 234p 567s 678m 1m -> only theoretical wait is 1m, already 4 used in own hand+melds!
  st.players[0].melds = [
    { type: 'pon', tiles: parseTiles('111m'), calledTile: makeTile(0, 88001), from: 1 },
  ];
  st.players[0].hand = parseTiles('234p567s678m1m').map((t, i) => ({ ...t, uid: 88100 + i }));
  // Seat 1 is genuinely tenpai (keishiki tenpai, no yaku -> still valid!)
  st.players[1].hand = parseTiles('123m456p789s23p99s').map((t, i) => ({ ...t, uid: 88200 + i }));
  st.players[2].hand = parseTiles('135m246p135s1234z').map((t, i) => ({ ...t, uid: 88300 + i }));
  st.players[3].hand = parseTiles('135m246p135s1234z').map((t, i) => ({ ...t, uid: 88400 + i }));

  const drawRes = eng.applyExhaustiveDraw();
  assert.equal(drawRes.type, 'draw');
  assert.equal(drawRes.notenSeats.includes(0), true, 'Junkara 4-used hand+meld must be treated as Noten');
  assert.equal(drawRes.tenpaiSeats.includes(1), true, 'Keishiki tenpai without yaku must be treated as Tenpai');
});

test('M-League 4: Delayed Kan Dora on Minkan/Kakan activates immediately on Rinshan Tsumo (嶺上開花)', async () => {
  const st = createGameState({ seed: 3006, allCpu: true });
  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        // Set deadWall[4] (1st dora ind) = 1p (9 -> dora 2p=10), deadWall[5] (kan dora ind) = 4s (21 -> dora 5s=22)
        curSt.deadWall[4] = makeTile(9, 87001);
        curSt.deadWall[5] = makeTile(21, 87002);
        // Rinshan draw tile deadWall[0] = 5s (id 22 -> completes 456s AND is Kan Dora!)
        curSt.deadWall[0] = makeTile(22, 87003);
        curSt.players[0].melds = [
          { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 87010), from: 1 },
        ];
        // Hand: 234m 678p 46s 88p + drawn 5z (Kakan on Haku 31)
        curSt.players[0].hand = parseTiles('234m678p46s88p').map((t, i) => ({ ...t, uid: 87100 + i }));
        curSt.wall[curSt.drawCursor] = makeTile(31, 87199); // 4th Haku -> Kakan!
      }
    },
    onSelfPrompt: async (_curSt, seat, legal) => {
      if (seat === 0 && legal.kakans.includes(31)) return { type: 'kakan', tileId: 31 };
      if (seat === 0 && legal.canTsumo) return { type: 'tsumo' };
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) m.set(c.seat, { type: 'pass' });
      return m;
    },
  });
  const res = await eng.runRound(eng.sessionId);
  assert.ok(res && res.type === 'win' && res.winType === 'tsumo');
  const win = res.winners[0];
  assert.ok(win.score.yakuList.some((y) => y.name === '嶺上開花'));
  assert.equal(win.score.doraHan, 1, 'Delayed Kan Dora from Kakan must count on 嶺上開花 Tsumo');
  assert.equal(st.revealedDoraCount, 2, 'Kan Dora indicator must be revealed on 嶺上開花 Tsumo');
});

test('M-League 5: Kiriage Mangan, Double-Wind Pair 2 Fu, No Kazoe Yakuman (Sanbaiman Cap), and Compound Yakuman', () => {
  // 5A: 4 han 30 fu & 3 han 60 fu -> Kiriage Mangan (base 2000 -> Child 8,000 / Dealer 12,000)
  assert.deepEqual(calcBasePoints(4, 30, false, M_LEAGUE_RULES), { base: 2000, label: '満貫' });
  assert.deepEqual(calcBasePoints(3, 60, false, M_LEAGUE_RULES), { base: 2000, label: '満貫' });

  // 5B: Double-wind pair (East in East round) = 2 fu (NOT 4 fu)
  // Open Pon 555z (+4 fu) + 234m + 456p + 789m (kanchan 8m +2 fu) + Tsumo (+2 fu) + double-East pair (+2 fu) = 30 fu!
  // (With 4 fu double-wind pair it would be 20 + 4 + 2 + 2 + 4 = 32 -> 40 fu!)
  const dwHand = parseTiles('234m456p789m11z');
  const dwMelds = [{ type: 'pon' as const, tiles: parseTiles('555z'), calledTile: null, from: 1 }];
  const dwScore = evaluateBestScore(dwHand, dwMelds, parseTiles('8m')[0], {
    isTsumo: true,
    isDealer: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(dwScore !== null);
  assert.equal(dwScore.fu, 30, 'Double-wind pair must add 2 fu (total 30 fu, not 40 fu)');
  const dwScore4Fu = evaluateBestScore(dwHand, dwMelds, parseTiles('8m')[0], {
    isTsumo: true,
    isDealer: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: { ...M_LEAGUE_RULES, doubleWindPairFu: 4 },
  });
  assert.ok(dwScore4Fu !== null);
  assert.equal(dwScore4Fu.fu, 40, 'Control check: 4-fu double-wind pair rule yields 40 fu');

  // 5C: No Kazoe Yakuman — 13+ han caps at 三倍満 (base 6000 -> Child 24,000 / Dealer 36,000)
  assert.deepEqual(calcBasePoints(13, 30, false, M_LEAGUE_RULES), { base: 6000, label: '三倍満' });
  assert.deepEqual(calcBasePoints(16, 30, false, M_LEAGUE_RULES), { base: 6000, label: '三倍満' });

  // 5D: No Single Double Yakuman (e.g. Daisuushi alone = 1x = 8000), Compound Yakuman (Daisangen + Tsuuiisou = 2x = 16000)
  const dsHand = parseTiles('666z777z111z22z');
  const dsOpenMelds = [{ type: 'pon' as const, tiles: parseTiles('555z'), calledTile: null, from: 1 }];
  const compoundScore = evaluateBestScore(dsHand, dsOpenMelds, parseTiles('2z')[0], {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(compoundScore !== null && compoundScore.isYakuman);
  assert.ok(compoundScore.yakuList.some((y) => y.name === '大三元'));
  assert.ok(compoundScore.yakuList.some((y) => y.name === '字一色'));
  assert.equal(compoundScore.basePoints, 16000, 'Compound Daisangen + Tsuuiisou must be 2x Yakuman');

  const daisuushiOnly = parseTiles('222z333z444z55m');
  const dsWindMelds = [{ type: 'pon' as const, tiles: parseTiles('111z'), calledTile: null, from: 1 }];
  const dsOnlyScore = evaluateBestScore(daisuushiOnly, dsWindMelds, parseTiles('5m')[0], {
    isTsumo: false,
    isDealer: false,
    seatWindTileId: 28,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(dsOnlyScore !== null && dsOnlyScore.isYakuman);
  assert.equal(dsOnlyScore.basePoints, 8000, 'Single Daisuushi must be 1x Yakuman (no single double yakuman)');
});

test('M-League 6: Pao (責任払い) for Daisangen and Daisuushi settles full on Tsumo and 50/50 split (+ honba on discarder) on Ron', async () => {
  // 6A: Daisangen Pao on Tsumo (Seat 1 is child winner, Seat 2 fed 3rd dragon, honba = 2)
  const stTsumo = startNewRound(createGameState({ seed: 3007 }));
  stTsumo.dealer = 0;
  stTsumo.honba = 2; // 600 honba bonus
  const p1 = stTsumo.players[1];
  p1.melds = [
    { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 75001), from: 0 },
    { type: 'pon', tiles: parseTiles('666z'), calledTile: makeTile(32, 75002), from: 3 },
    { type: 'pon', tiles: parseTiles('777z'), calledTile: makeTile(33, 75003), from: 2 },
  ];
  p1.pao.daisangen = 2; // Seat 2 is Pao feeder
  p1.hand = parseTiles('234m88p');
  p1.drawnTile = p1.hand[p1.hand.length - 1];

  const engT = new GameEngine(stTsumo, { headless: true });
  const ctxT = engT.buildWinContext(1, { isTsumo: true });
  const scT = evaluateBestScore(p1.hand, p1.melds, p1.drawnTile, ctxT)!;
  assert.ok(scT && scT.isYakuman);
  const resT = engT.applyTsumoWin(1, scT);
  assert.equal(resT.type, 'win');
  assert.deepEqual(
    resT.deltas,
    [0, 32600, -32600, 0],
    'Daisangen Pao Tsumo must charge full 32,000 + 600 honba exclusively to Pao feeder Seat 2',
  );
  if (resT.type === 'win') {
    assert.equal(resT.winners[0].paoLiability?.seat, 2);
    assert.equal(resT.winners[0].paoLiability?.isFullLiability, true);
  }

  // 6B: Daisangen Pao on Ron off third party (Seat 3 deals in, Seat 2 is Pao feeder, honba = 2)
  // M-League / Standard Dan default: paoHonbaPayer === 'pao' -> Seat 2 (Pao feeder) pays honba
  const stRonPaoHonba = startNewRound(createGameState({ seed: 3008 }));
  stRonPaoHonba.dealer = 0;
  stRonPaoHonba.honba = 2;
  const w1 = stRonPaoHonba.players[1];
  w1.melds = [
    { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 76001), from: 0 },
    { type: 'pon', tiles: parseTiles('666z'), calledTile: makeTile(32, 76002), from: 0 },
    { type: 'pon', tiles: parseTiles('777z'), calledTile: makeTile(33, 76003), from: 2 },
  ];
  w1.pao.daisangen = 2;
  w1.hand = parseTiles('234m8p');
  const engR = new GameEngine(stRonPaoHonba, { headless: true });
  const resR = engR.applyRonWins([1], 3, makeTile(16, 76999), false);
  assert.equal(resR.type, 'win');
  assert.deepEqual(
    resR.deltas,
    [0, 32600, -16600, -16000],
    'Default paoHonbaPayer="pao" must split 16,000 / 16,000 and charge 600 honba to Pao feeder Seat 2',
  );
  if (resR.type === 'win') {
    assert.equal(resR.winners[0].paoLiability?.seat, 2);
    assert.equal(resR.winners[0].paoLiability?.isFullLiability, false);
    assert.equal(resR.winners[0].score.payment.totalGain, 32600);
  }

  // Variant: paoHonbaPayer === 'discarder' -> discarder Seat 3 pays honba
  const stRonDiscHonba = startNewRound(
    createGameState({ seed: 3008, rules: { ...M_LEAGUE_RULES, paoHonbaPayer: 'discarder' } }),
  );
  stRonDiscHonba.dealer = 0;
  stRonDiscHonba.honba = 2;
  const w1d = stRonDiscHonba.players[1];
  w1d.melds = [
    { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 76101), from: 0 },
    { type: 'pon', tiles: parseTiles('666z'), calledTile: makeTile(32, 76102), from: 0 },
    { type: 'pon', tiles: parseTiles('777z'), calledTile: makeTile(33, 76103), from: 2 },
  ];
  w1d.pao.daisangen = 2;
  w1d.hand = parseTiles('234m8p');
  const engRD = new GameEngine(stRonDiscHonba, { headless: true });
  const resRD = engRD.applyRonWins([1], 3, makeTile(16, 76888), false);
  assert.equal(resRD.type, 'win');
  assert.deepEqual(
    resRD.deltas,
    [0, 32600, -16000, -16600],
    'paoHonbaPayer="discarder" must split 16,000 / 16,000 and charge 600 honba to discarder Seat 3',
  );

  // 6C: Live Engine trigger check — 3rd dragon open Pon sets pao.daisangen automatically
  const stLive = createGameState({ seed: 3009, allCpu: true });
  const engLive = new GameEngine(stLive, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        curSt.players[1].melds = [
          { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 77001), from: 3 },
          { type: 'pon', tiles: parseTiles('666z'), calledTile: makeTile(32, 77002), from: 2 },
        ];
        curSt.players[1].hand = parseTiles('77z234m8p').map((t, i) => ({ ...t, uid: 77100 + i }));
        curSt.wall[curSt.drawCursor] = makeTile(33, 77999); // Seat 0 draws & discards Chun (33)
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (seat === 0) return { type: 'discard', tile: curSt.players[0].drawnTile! };
      return { type: '__ABORT__' };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) {
        if (c.seat === 1 && c.options.ponOptions.length > 0) {
          m.set(c.seat, { type: 'pon', tiles: c.options.ponOptions[0] });
        } else {
          m.set(c.seat, { type: 'pass' });
        }
      }
      return m;
    },
  });
  await engLive.runRound(engLive.sessionId);
  assert.equal(
    stLive.players[1].pao.daisangen,
    0,
    '3rd dragon open Pon off Seat 0 must record pao.daisangen = 0',
  );
});

// ============================================================================
// Official Scoring Table & Precision Rule Verification Suites
// ============================================================================

test('Scoring Table 1: Exhaustive official Riichi Mahjong scoring table cell-by-cell (child/dealer x ron/tsumo, kiriage ON/OFF, limits & yakuman)', () => {
  // Child Ron table (kiriageMangan: false): fu -> [1han, 2han, 3han, 4han] (null = impossible cell)
  const childRonNoKiriage: Record<number, Array<number | null>> = {
    25: [null, 1600, 3200, 6400],
    30: [1000, 2000, 3900, 7700],
    40: [1300, 2600, 5200, 8000],
    50: [1600, 3200, 6400, 8000],
    60: [2000, 3900, 7700, 8000],
    70: [2300, 4500, 8000, 8000],
    80: [2600, 5200, 8000, 8000],
    90: [2900, 5800, 8000, 8000],
    100: [3200, 6400, 8000, 8000],
    110: [3600, 7100, 8000, 8000],
  };
  const dealerRonNoKiriage: Record<number, Array<number | null>> = {
    25: [null, 2400, 4800, 9600],
    30: [1500, 2900, 5800, 11600],
    40: [2000, 3900, 7700, 12000],
    50: [2400, 4800, 9600, 12000],
    60: [2900, 5800, 11600, 12000],
    70: [3400, 6800, 12000, 12000],
    80: [3900, 7700, 12000, 12000],
    90: [4400, 8700, 12000, 12000],
    100: [4800, 9600, 12000, 12000],
    110: [5300, 10600, 12000, 12000],
  };
  const childTsumoNoKiriage: Record<number, Array<[number, number] | null>> = {
    20: [null, [400, 700], [700, 1300], [1300, 2600]],
    25: [null, null, [800, 1600], [1600, 3200]],
    30: [[300, 500], [500, 1000], [1000, 2000], [2000, 3900]],
    40: [[400, 700], [700, 1300], [1300, 2600], [2000, 4000]],
    50: [[400, 800], [800, 1600], [1600, 3200], [2000, 4000]],
    60: [[500, 1000], [1000, 2000], [2000, 3900], [2000, 4000]],
    70: [[600, 1200], [1200, 2300], [2000, 4000], [2000, 4000]],
    80: [[700, 1300], [1300, 2600], [2000, 4000], [2000, 4000]],
    90: [[800, 1500], [1500, 2900], [2000, 4000], [2000, 4000]],
    100: [[800, 1600], [1600, 3200], [2000, 4000], [2000, 4000]],
    110: [[900, 1800], [1800, 3600], [2000, 4000], [2000, 4000]],
  };
  const dealerTsumoNoKiriage: Record<number, Array<number | null>> = {
    20: [null, 700, 1300, 2600],
    25: [null, null, 1600, 3200],
    30: [500, 1000, 2000, 3900],
    40: [700, 1300, 2600, 4000],
    50: [800, 1600, 3200, 4000],
    60: [1000, 2000, 3900, 4000],
    70: [1200, 2300, 4000, 4000],
    80: [1300, 2600, 4000, 4000],
    90: [1500, 2900, 4000, 4000],
    100: [1600, 3200, 4000, 4000],
    110: [1800, 3600, 4000, 4000],
  };

  for (const [fuStr, cols] of Object.entries(childRonNoKiriage)) {
    const fu = Number(fuStr);
    cols.forEach((expected, idx) => {
      if (expected === null) return;
      const han = idx + 1;
      const bp = calcBasePoints(han, fu, false, { kiriageMangan: false });
      const pay = calcPayment(bp.base, false, false, 0, 0, true);
      assert.equal(pay.fromDiscard, expected, `Child Ron ${han}han ${fu}fu (kiriage OFF)`);
    });
  }
  for (const [fuStr, cols] of Object.entries(dealerRonNoKiriage)) {
    const fu = Number(fuStr);
    cols.forEach((expected, idx) => {
      if (expected === null) return;
      const han = idx + 1;
      const bp = calcBasePoints(han, fu, false, { kiriageMangan: false });
      const pay = calcPayment(bp.base, true, false, 0, 0, true);
      assert.equal(pay.fromDiscard, expected, `Dealer Ron ${han}han ${fu}fu (kiriage OFF)`);
    });
  }
  for (const [fuStr, cols] of Object.entries(childTsumoNoKiriage)) {
    const fu = Number(fuStr);
    cols.forEach((expected, idx) => {
      if (expected === null) return;
      const han = idx + 1;
      const bp = calcBasePoints(han, fu, false, { kiriageMangan: false });
      const pay = calcPayment(bp.base, false, true, 0, 0, true);
      assert.deepEqual(
        [pay.fromNonDealer, pay.fromDealer],
        expected,
        `Child Tsumo ${han}han ${fu}fu (kiriage OFF)`,
      );
      assert.equal(pay.rawTotal, expected[0] * 2 + expected[1]);
    });
  }
  for (const [fuStr, cols] of Object.entries(dealerTsumoNoKiriage)) {
    const fu = Number(fuStr);
    cols.forEach((expected, idx) => {
      if (expected === null) return;
      const han = idx + 1;
      const bp = calcBasePoints(han, fu, false, { kiriageMangan: false });
      const pay = calcPayment(bp.base, true, true, 0, 0, true);
      assert.equal(pay.fromNonDealer, expected, `Dealer Tsumo ${han}han ${fu}fu (kiriage OFF)`);
      assert.equal(pay.rawTotal, expected * 3);
    });
  }

  // Kiriage Mangan ON: 4han 30fu & 3han 60fu promote to Mangan (8000 / 12000 / 2000-4000 / 4000 all)
  for (const [han, fu] of [
    [4, 30],
    [3, 60],
  ] as const) {
    const bp = calcBasePoints(han, fu, false, { kiriageMangan: true });
    assert.equal(bp.base, 2000);
    assert.equal(bp.label, '満貫');
    assert.equal(calcPayment(bp.base, false, false, 0, 0, true).fromDiscard, 8000);
    assert.equal(calcPayment(bp.base, true, false, 0, 0, true).fromDiscard, 12000);
    const ct = calcPayment(bp.base, false, true, 0, 0, true);
    assert.deepEqual([ct.fromNonDealer, ct.fromDealer], [2000, 4000]);
    const dt = calcPayment(bp.base, true, true, 0, 0, true);
    assert.equal(dt.fromNonDealer, 4000);
  }

  // Limit hands & Yakuman multipliers
  const limits: Array<{
    han: number;
    isYakuman: boolean;
    yakumanCount?: number;
    rules?: Partial<typeof M_LEAGUE_RULES>;
    label: string;
    childRon: number;
    dealerRon: number;
    childTsumo: [number, number];
    dealerTsumo: number;
  }> = [
    { han: 5, isYakuman: false, label: '満貫', childRon: 8000, dealerRon: 12000, childTsumo: [2000, 4000], dealerTsumo: 4000 },
    { han: 6, isYakuman: false, label: '跳満', childRon: 12000, dealerRon: 18000, childTsumo: [3000, 6000], dealerTsumo: 6000 },
    { han: 7, isYakuman: false, label: '跳満', childRon: 12000, dealerRon: 18000, childTsumo: [3000, 6000], dealerTsumo: 6000 },
    { han: 8, isYakuman: false, label: '倍満', childRon: 16000, dealerRon: 24000, childTsumo: [4000, 8000], dealerTsumo: 8000 },
    { han: 10, isYakuman: false, label: '倍満', childRon: 16000, dealerRon: 24000, childTsumo: [4000, 8000], dealerTsumo: 8000 },
    { han: 11, isYakuman: false, label: '三倍満', childRon: 24000, dealerRon: 36000, childTsumo: [6000, 12000], dealerTsumo: 12000 },
    { han: 12, isYakuman: false, label: '三倍満', childRon: 24000, dealerRon: 36000, childTsumo: [6000, 12000], dealerTsumo: 12000 },
    { han: 13, isYakuman: false, rules: M_LEAGUE_RULES, label: '三倍満', childRon: 24000, dealerRon: 36000, childTsumo: [6000, 12000], dealerTsumo: 12000 },
    { han: 13, isYakuman: false, rules: STANDARD_DAN_RULES, label: '数え役満', childRon: 32000, dealerRon: 48000, childTsumo: [8000, 16000], dealerTsumo: 16000 },
    { han: 13, isYakuman: true, yakumanCount: 1, rules: STANDARD_DAN_RULES, label: '役満', childRon: 32000, dealerRon: 48000, childTsumo: [8000, 16000], dealerTsumo: 16000 },
    { han: 26, isYakuman: true, yakumanCount: 2, rules: STANDARD_DAN_RULES, label: 'ダブル役満', childRon: 64000, dealerRon: 96000, childTsumo: [16000, 32000], dealerTsumo: 32000 },
    { han: 39, isYakuman: true, yakumanCount: 3, rules: STANDARD_DAN_RULES, label: 'トリプル役満', childRon: 96000, dealerRon: 144000, childTsumo: [24000, 48000], dealerTsumo: 48000 },
  ];
  for (const row of limits) {
    const bp = calcBasePoints(row.han, 30, row.isYakuman, row.rules, row.yakumanCount ?? 1);
    assert.equal(bp.label, row.label);
    assert.equal(calcPayment(bp.base, false, false, 0, 0, true).fromDiscard, row.childRon);
    assert.equal(calcPayment(bp.base, true, false, 0, 0, true).fromDiscard, row.dealerRon);
    const ct = calcPayment(bp.base, false, true, 0, 0, true);
    assert.deepEqual([ct.fromNonDealer, ct.fromDealer], row.childTsumo);
    assert.equal(calcPayment(bp.base, true, true, 0, 0, true).fromNonDealer, row.dealerTsumo);
  }
});

test('Scoring Table 2: fuBreakdown accuracy across Pinfu tsumo, open Pinfu ron, Chiitoitsu, double wind pair (2 vs 4), triplets/waits, and kans', () => {
  // 2A: Pinfu Tsumo -> 20fu exact
  const pinfuHand = parseTiles('234m456p678s234s55p');
  const pinfuTsumo = evaluateBestScore(pinfuHand, [], pinfuHand[11], {
    isTsumo: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(pinfuTsumo);
  assert.equal(pinfuTsumo.fu, 20);
  assert.equal(pinfuTsumo.fuBreakdown.rawFu, 20);
  assert.equal(pinfuTsumo.fuBreakdown.roundedFu, 20);
  assert.equal(
    pinfuTsumo.fuBreakdown.items.reduce((s, it) => s + it.fu, 0),
    pinfuTsumo.fuBreakdown.rawFu,
  );

  // 2B: Open Pinfu-shape Ron (喰い平和ロン) -> 30fu via 喰い平和ロン特例
  const openHand = parseTiles('234m456p234s55p');
  const openMelds: Meld[] = [
    { type: 'chi', tiles: parseTiles('678s'), calledTile: makeTile(25, 901), from: 3 },
  ];
  const openRon = evaluateBestScore(openHand, openMelds, openHand[8], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(openRon);
  assert.equal(openRon.fu, 30);
  assert.equal(openRon.fuBreakdown.roundedFu, 30);
  assert.ok(openRon.fuBreakdown.items.some((it) => it.label === '喰い平和ロン特例' && it.fu === 10));
  assert.equal(
    openRon.fuBreakdown.items.reduce((s, it) => s + it.fu, 0),
    openRon.fuBreakdown.rawFu,
  );

  // 2C: Chiitoitsu -> 25fu fixed
  const chiiHand = parseTiles('113355m224466p88s');
  const chiiRes = evaluateBestScore(chiiHand, [], chiiHand[13], {
    isTsumo: false,
    isRiichi: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(chiiRes);
  assert.equal(chiiRes.fu, 25);
  assert.equal(chiiRes.fuBreakdown.rawFu, 25);
  assert.deepEqual(chiiRes.fuBreakdown.items, [{ label: '七対子固定', fu: 25 }]);

  // 2D: Double wind pair (東場東家の東雀頭): 2fu (M-League -> 30fu) vs 4fu (Standard Dan -> 32->40fu)
  const dwH = parseTiles('999m234m678p11z');
  const dwMelds: Meld[] = [
    { type: 'chi', tiles: parseTiles('234s'), calledTile: makeTile(19, 911), from: 3 },
  ];
  const dwM = evaluateBestScore(dwH, dwMelds, dwH[8], {
    isTsumo: false,
    isHoutei: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  const dwD = evaluateBestScore(dwH, dwMelds, dwH[8], {
    isTsumo: false,
    isHoutei: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: STANDARD_DAN_RULES,
  });
  assert.ok(dwM && dwD);
  assert.equal(dwM.fuBreakdown.rawFu, 30);
  assert.equal(dwM.fu, 30);
  assert.equal(dwD.fuBreakdown.rawFu, 32);
  assert.equal(dwD.fu, 40);
  assert.ok(dwM.fuBreakdown.items.some((it) => it.label === '雀頭(連風)' && it.fu === 2));
  assert.ok(dwD.fuBreakdown.items.some((it) => it.label === '雀頭(連風)' && it.fu === 4));

  // 2E: Menzen Ron (+10) + Closed terminal triplet (+8) + Kanchan (+2) = 40fu exact
  const mkHand = parseTiles('111m234p567s678m44p');
  const mkRes = evaluateBestScore(mkHand, [], mkHand[10], {
    isTsumo: false,
    isRiichi: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(mkRes);
  assert.equal(mkRes.fuBreakdown.rawFu, 40);
  assert.equal(mkRes.fu, 40);
  assert.ok(mkRes.fuBreakdown.items.some((it) => it.label === '門前ロン' && it.fu === 10));
  assert.ok(mkRes.fuBreakdown.items.some((it) => it.label === '暗刻(么九)' && it.fu === 8));
  assert.ok(mkRes.fuBreakdown.items.some((it) => it.label === '嵌張待ち' && it.fu === 2));

  // 2F: Ankan terminal (+32) + Minkan simple (+8) + base 20 + tsumo 2 = 62 -> 70fu
  const kanHand = parseTiles('234m567p88s');
  const kanMelds: Meld[] = [
    { type: 'ankan', tiles: parseTiles('1111m'), calledTile: null, from: 0 },
    { type: 'minkan', tiles: parseTiles('5555s'), calledTile: makeTile(22, 920), from: 2 },
  ];
  const kanRes = evaluateBestScore(kanHand, kanMelds, kanHand[2], {
    isTsumo: true,
    isHaitei: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(kanRes);
  assert.equal(kanRes.fuBreakdown.rawFu, 62);
  assert.equal(kanRes.fu, 70);
  assert.ok(kanRes.fuBreakdown.items.some((it) => it.label === '暗槓(么九)' && it.fu === 32));
  assert.ok(kanRes.fuBreakdown.items.some((it) => it.label === '明槓(中張)' && it.fu === 8));
  assert.equal(
    kanRes.fuBreakdown.items.reduce((s, it) => s + it.fu, 0),
    kanRes.fuBreakdown.rawFu,
  );
});

test('Scoring Table 3: High-point method (高点法), Chankan x Ippatsu exclusion, and strict invalid input guards', () => {
  // 3A: Sanankou (3han 40fu = 5200) beats Pinfu + Iipeikou (3han 20fu = 2700)
  const hSan = parseTiles('222333444m567p99s');
  const rSan = evaluateBestScore(hSan, [], hSan[0], {
    isTsumo: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(rSan);
  assert.ok(
    rSan.yakuList.some((y) => y.name === '三暗刻'),
    'High-point method must select 三暗刻 (40fu) over 平和+一盃口 (20fu)',
  );
  assert.equal(rSan.fu, 40);

  // 3B: Ryanpeikou beats Chiitoitsu (223344m 556677p 88s)
  const hRyan = parseTiles('223344m556677p88s');
  const rRyan = evaluateBestScore(hRyan, [], hRyan[13], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(rRyan);
  assert.ok(rRyan.yakuList.some((y) => y.name === '二盃口'));
  assert.ok(!rRyan.yakuList.some((y) => y.name === '七対子'));

  // 3C: Penchan (+2fu -> 40fu = 1300) beats Ryanmen (0fu -> 30fu = 1000) when Pinfu is absent
  const hWait = parseTiles('123345m234p567s55z');
  const rWait = evaluateBestScore(hWait, [], hWait[2], {
    isTsumo: false,
    isRiichi: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(rWait);
  assert.equal(rWait.han, 1);
  assert.equal(rWait.fu, 40, 'High-point method must pick penchan wait (+2fu -> 40fu = 1300) over ryanmen (30fu = 1000)');
  assert.equal(rWait.payment.fromDiscard, 1300);

  // 3D: Chankan x Ippatsu mutual exclusion
  const hChk = parseTiles('234m456p678s234s99p');
  const rChk = evaluateBestScore(hChk, [], hChk[2], {
    isTsumo: false,
    isRiichi: true,
    ippatsu: true,
    isChankan: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
  });
  assert.ok(rChk);
  assert.ok(rChk.yakuList.some((y) => y.name === '槍槓'));
  assert.ok(
    !rChk.yakuList.some((y) => y.name === '一発'),
    'Chankan must suppress Ippatsu even if ippatsu flag is true',
  );

  // 3E: Strict invalid input guards -> null
  const valid14 = parseTiles('234m456p678s234s99p');
  assert.equal(
    evaluateBestScore(valid14.slice(0, 13), [], valid14[0], { seatWindTileId: 27, roundWindTileId: 27 }),
    null,
    '13-tile hand must return null',
  );
  assert.equal(
    evaluateBestScore([...valid14, makeTile(0, 99901)], [], valid14[0], { seatWindTileId: 27, roundWindTileId: 27 }),
    null,
    '15-tile hand must return null',
  );
  const fiveCopiesHand = parseTiles('11m234p567s88s');
  const fiveCopiesMelds: Meld[] = [
    { type: 'pon', tiles: parseTiles('111m'), calledTile: makeTile(0, 99902), from: 1 },
  ];
  assert.equal(
    evaluateBestScore(fiveCopiesHand, fiveCopiesMelds, fiveCopiesHand[0], {
      seatWindTileId: 27,
      roundWindTileId: 27,
    }),
    null,
    'More than 4 copies of a tile kind across hand + melds must return null',
  );
  assert.equal(
    evaluateBestScore(valid14, [], makeTile(33, 99903), { seatWindTileId: 27, roundWindTileId: 27 }),
    null,
    'winTile missing from handTiles must return null',
  );
  assert.equal(
    evaluateBestScore(valid14, [], makeTile(34, 99904), { seatWindTileId: 27, roundWindTileId: 27 }),
    null,
    'Out-of-range winTile.id must return null',
  );
});

test('Scoring Table 4: Single double yakuman (4 types ON/OFF + VFX tier), Daisushi double-yakuman Pao, pending Riichi/Double Riichi, Nagashi Mangan + projector, split tie-breaker', async () => {
  // 4A: 4 Single Double Yakuman under STANDARD_DAN_RULES vs M_LEAGUE_RULES
  // 1. Kokushi 13-way wait
  const kokushiHand = parseTiles('19m19p19s12345677z');
  const kDan = evaluateBestScore(kokushiHand, [], kokushiHand[13], {
    isTsumo: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: STANDARD_DAN_RULES,
  });
  const kM = evaluateBestScore(kokushiHand, [], kokushiHand[13], {
    isTsumo: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(kDan && kM);
  assert.equal(kDan.han, 26);
  assert.equal(kDan.basePoints, 16000);
  assert.ok(kDan.yakuList.some((y) => y.name === '国士無双十三面待ち' && y.han === 26));
  assert.equal(resolveScoreTier(kDan).tier, 'yakuman');
  assert.equal(kM.han, 13);
  assert.equal(kM.basePoints, 8000);
  assert.ok(kM.yakuList.some((y) => y.name === '国士無双' && y.han === 13));

  // 2. Suuankou Tanki
  const suaHand = parseTiles('111m333p555s777s99m');
  const sDan = evaluateBestScore(suaHand, [], suaHand[13], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: STANDARD_DAN_RULES,
  });
  const sM = evaluateBestScore(suaHand, [], suaHand[13], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(sDan && sM);
  assert.equal(sDan.han, 26);
  assert.equal(sDan.basePoints, 16000);
  assert.ok(sDan.yakuList.some((y) => y.name === '四暗刻単騎' && y.han === 26));
  assert.equal(resolveScoreTier(sDan).tier, 'yakuman');
  assert.equal(sM.han, 13);
  assert.equal(sM.basePoints, 8000);
  assert.ok(sM.yakuList.some((y) => y.name === '四暗刻' && y.han === 13));

  // 3. Daisuushii
  const dsuHand = parseTiles('444z55m');
  const dsuMelds: Meld[] = [
    { type: 'pon', tiles: parseTiles('111z'), calledTile: makeTile(27, 931), from: 0 },
    { type: 'pon', tiles: parseTiles('222z'), calledTile: makeTile(28, 932), from: 0 },
    { type: 'pon', tiles: parseTiles('333z'), calledTile: makeTile(29, 933), from: 2 },
  ];
  const dDan = evaluateBestScore(dsuHand, dsuMelds, dsuHand[4], {
    isTsumo: true,
    seatWindTileId: 28,
    roundWindTileId: 27,
    rules: STANDARD_DAN_RULES,
  });
  const dM = evaluateBestScore(dsuHand, dsuMelds, dsuHand[4], {
    isTsumo: true,
    seatWindTileId: 28,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(dDan && dM);
  assert.equal(dDan.han, 26);
  assert.equal(dDan.basePoints, 16000);
  assert.ok(dDan.yakuList.some((y) => y.name === '大四喜' && y.han === 26));
  assert.equal(resolveScoreTier(dDan).tier, 'yakuman');
  assert.equal(dM.han, 13);
  assert.equal(dM.basePoints, 8000);

  // 4. Junsei Chuuren Poutou
  const chuHand = parseTiles('11123455678999m');
  const cDan = evaluateBestScore(chuHand, [], chuHand[6], {
    isTsumo: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: STANDARD_DAN_RULES,
  });
  const cM = evaluateBestScore(chuHand, [], chuHand[6], {
    isTsumo: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: M_LEAGUE_RULES,
  });
  assert.ok(cDan && cM);
  assert.equal(cDan.han, 26);
  assert.equal(cDan.basePoints, 16000);
  assert.ok(cDan.yakuList.some((y) => y.name === '純正九蓮宝燈' && y.han === 26));
  assert.equal(resolveScoreTier(cDan).tier, 'yakuman');
  assert.equal(cM.han, 13);
  assert.equal(cM.basePoints, 8000);
  assert.ok(cM.yakuList.some((y) => y.name === '九蓮宝燈' && y.han === 13));

  // 4B: Daisuushii Double Yakuman Pao (STANDARD_DAN_RULES: base 16000 -> 64,000 child / 96,000 dealer)
  // Child Tsumo Pao (Seat 1 wins, Seat 2 is Pao feeder, honba = 1 -> +300)
  const stPaoTsumo = startNewRound(createGameState({ seed: 4101, rules: STANDARD_DAN_RULES }));
  stPaoTsumo.dealer = 0;
  stPaoTsumo.honba = 1;
  stPaoTsumo.players[1].melds = [
    { type: 'pon', tiles: parseTiles('111z'), calledTile: makeTile(27, 941), from: 0 },
    { type: 'pon', tiles: parseTiles('222z'), calledTile: makeTile(28, 942), from: 0 },
    { type: 'pon', tiles: parseTiles('333z'), calledTile: makeTile(29, 943), from: 0 },
    { type: 'pon', tiles: parseTiles('444z'), calledTile: makeTile(30, 944), from: 2 },
  ];
  stPaoTsumo.players[1].pao.daisuushi = 2;
  stPaoTsumo.players[1].hand = parseTiles('55m');
  stPaoTsumo.players[1].drawnTile = stPaoTsumo.players[1].hand[1];
  const scorePaoT = evaluateBestScore(
    stPaoTsumo.players[1].hand,
    stPaoTsumo.players[1].melds,
    stPaoTsumo.players[1].drawnTile,
    {
      isTsumo: true,
      isDealer: false,
      seatWindTileId: 28,
      roundWindTileId: 27,
      honba: 1,
      rules: STANDARD_DAN_RULES,
    },
  );
  assert.ok(scorePaoT);
  const resPaoT = new GameEngine(stPaoTsumo, { headless: true }).applyTsumoWin(1, scorePaoT);
  assert.equal(resPaoT.type, 'win');
  assert.deepEqual(
    resPaoT.deltas,
    [0, 64300, -64300, 0],
    'Daisuushii Double Yakuman Pao Tsumo (child) must charge full 64,000 + 300 honba to Pao feeder Seat 2',
  );
  if (resPaoT.type === 'win') {
    assert.equal(resPaoT.winners[0].score.payment.totalGain, 64300);
    assert.equal(resPaoT.winners[0].paoLiabilities?.[0].seat, 2);
    assert.equal(resPaoT.winners[0].paoLiabilities?.[0].isFullLiability, true);
  }

  // Dealer Tsumo Pao (Seat 0 is dealer & wins, Seat 2 is Pao feeder, honba = 1 -> 96,000 + 300)
  const stPaoDealerTsumo = startNewRound(createGameState({ seed: 4109, rules: STANDARD_DAN_RULES }));
  stPaoDealerTsumo.dealer = 0;
  stPaoDealerTsumo.honba = 1;
  stPaoDealerTsumo.players[0].melds = [
    { type: 'pon', tiles: parseTiles('111z'), calledTile: makeTile(27, 945), from: 1 },
    { type: 'pon', tiles: parseTiles('222z'), calledTile: makeTile(28, 946), from: 1 },
    { type: 'pon', tiles: parseTiles('333z'), calledTile: makeTile(29, 947), from: 1 },
    { type: 'pon', tiles: parseTiles('444z'), calledTile: makeTile(30, 948), from: 2 },
  ];
  stPaoDealerTsumo.players[0].pao.daisuushi = 2;
  stPaoDealerTsumo.players[0].hand = parseTiles('55m');
  stPaoDealerTsumo.players[0].drawnTile = stPaoDealerTsumo.players[0].hand[1];
  const scorePaoDT = evaluateBestScore(
    stPaoDealerTsumo.players[0].hand,
    stPaoDealerTsumo.players[0].melds,
    stPaoDealerTsumo.players[0].drawnTile,
    {
      isTsumo: true,
      isDealer: true,
      seatWindTileId: 27,
      roundWindTileId: 27,
      honba: 1,
      rules: STANDARD_DAN_RULES,
    },
  );
  assert.ok(scorePaoDT);
  const resPaoDT = new GameEngine(stPaoDealerTsumo, { headless: true }).applyTsumoWin(0, scorePaoDT);
  assert.equal(resPaoDT.type, 'win');
  assert.deepEqual(
    resPaoDT.deltas,
    [96300, 0, -96300, 0],
    'Daisuushii Double Yakuman Pao Tsumo (dealer) must charge full 96,000 + 300 honba to Pao feeder Seat 2',
  );

  // Child Ron Pao off third party (Seat 3 deals in, Seat 2 is Pao feeder, honba = 2)
  const stPaoRon = startNewRound(createGameState({ seed: 4102, rules: STANDARD_DAN_RULES }));
  stPaoRon.dealer = 0;
  stPaoRon.honba = 2;
  stPaoRon.players[1].melds = [
    { type: 'pon', tiles: parseTiles('111z'), calledTile: makeTile(27, 951), from: 0 },
    { type: 'pon', tiles: parseTiles('222z'), calledTile: makeTile(28, 952), from: 0 },
    { type: 'pon', tiles: parseTiles('333z'), calledTile: makeTile(29, 953), from: 0 },
    { type: 'pon', tiles: parseTiles('444z'), calledTile: makeTile(30, 954), from: 2 },
  ];
  stPaoRon.players[1].pao.daisuushi = 2;
  stPaoRon.players[1].hand = parseTiles('5m');
  const resPaoR = new GameEngine(stPaoRon, { headless: true }).applyRonWins(
    [1],
    3,
    makeTile(4, 959),
    false,
  );
  assert.equal(resPaoR.type, 'win');
  assert.deepEqual(
    resPaoR.deltas,
    [0, 64600, -32600, -32000],
    'Daisuushii Double Yakuman Pao Ron (paoHonbaPayer="pao") must charge 32,600 to feeder Seat 2 and 32,000 to discarder Seat 3',
  );
  if (resPaoR.type === 'win') {
    assert.equal(resPaoR.winners[0].score.payment.fromDiscard, 32000);
    assert.equal(resPaoR.winners[0].score.payment.rawTotal, 64000);
    assert.equal(resPaoR.winners[0].score.payment.totalGain, 64600);
    // Verify projector rotates paoLiabilities relative to viewer seat 2
    const proj = projectRoundResultForSeat(resPaoR, 2);
    assert.ok(proj);
    assert.equal(proj.type, 'win');
    if (proj.type === 'win') {
      assert.equal(proj.winners[0].paoLiability?.seat, 0, 'Feeder Seat 2 becomes relative seat 0 for viewer 2');
      assert.equal(proj.winners[0].paoLiabilities?.[0].seat, 0);
      assert.deepEqual(
        proj.winners[0].score.fuBreakdown,
        resPaoR.winners[0].score.fuBreakdown,
      );
    }
  }

  // 4C: Pending Riichi & Double Riichi when declaration tile is called (Pon)
  const stRiichi = createGameState({ seed: 4103, allCpu: true });
  let seat0Turns = 0;
  const engRiichi = new GameEngine(stRiichi, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        curSt.players[0].hand = parseTiles('234m456p678s23s55p').map((t, i) => ({ ...t, uid: 96000 + i }));
        curSt.players[1].hand = parseTiles('99m123p456p789s12z').map((t, i) => ({ ...t, uid: 96100 + i }));
        curSt.wall[curSt.drawCursor] = makeTile(8, 96901); // Seat 0 Turn 1 draw: 9m (discarded for Riichi)
        curSt.wall[curSt.drawCursor + 1] = makeTile(33, 96902); // Seat 2 draw
        curSt.wall[curSt.drawCursor + 2] = makeTile(32, 96903); // Seat 3 draw
        curSt.wall[curSt.drawCursor + 3] = makeTile(31, 96904); // Seat 0 Turn 2 draw: Haku (sideways)
      }
    },
    onSelfPrompt: async (curSt, seat, legal) => {
      if (curSt.players[0].discards.length >= 2) {
        return { type: '__ABORT__' };
      }
      if (seat === 0) {
        seat0Turns++;
        if (seat0Turns === 1) {
          assert.ok(legal.riichiDiscards.some((t) => t.id === 8), 'Seat 0 must be able to declare Riichi with 9m');
          const t9m = legal.riichiDiscards.find((t) => t.id === 8)!;
          return { type: 'riichi', tile: t9m };
        }
        return { type: 'discard', tile: curSt.players[0].drawnTile! };
      }
      if (seat === 1) {
        const t1z = curSt.players[1].hand.find((t) => t.id === 27) || curSt.players[1].hand[0];
        return { type: 'discard', tile: t1z };
      }
      if (seat === 2 || seat === 3) {
        return { type: 'discard', tile: curSt.players[seat].drawnTile! };
      }
      return { type: '__ABORT__' };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) {
        if (c.seat === 1 && c.options.ponOptions.length > 0 && seat0Turns === 1) {
          m.set(c.seat, { type: 'pon', tiles: c.options.ponOptions[0] });
        } else {
          m.set(c.seat, { type: 'pass' });
        }
      }
      return m;
    },
  });
  await engRiichi.runRound(engRiichi.sessionId);
  const p0 = stRiichi.players[0];
  assert.equal(p0.isRiichi, true, 'Seat 0 must be in Riichi after declaration tile was ponned');
  assert.equal(p0.isDoubleRiichi, true, 'Uninterrupted 1st-turn Riichi must preserve Double Riichi');
  assert.equal(p0.ippatsu, false, 'Pon on declaration tile must cancel Ippatsu');
  assert.equal(p0.score, 24000, 'Riichi deposit of 1,000 must be deducted exactly once');
  assert.equal(stRiichi.riichiSticks, 1);
  assert.equal(p0.riichiSidewaysPending, false, 'Pending sideways flag must clear after 2nd discard');
  assert.equal(p0.riichiDoublePending, false);
  assert.equal(p0.discards.length, 2);
  assert.equal(p0.discards[0].calledBy, 1);
  assert.equal(p0.discards[1].isRiichiDeclare, true, 'Next discard after called Riichi tile must be rotated sideways');

  // 4D: Nagashi Mangan (STANDARD_DAN_RULES ON vs M_LEAGUE_RULES OFF, called invalidation, projector rotation)
  const stNagashi = startNewRound(createGameState({ seed: 4104, rules: STANDARD_DAN_RULES }));
  stNagashi.dealer = 0;
  stNagashi.players[1].discards = [
    { tile: makeTile(0, 97001), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
    { tile: makeTile(8, 97002), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
    { tile: makeTile(27, 97003), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
    { tile: makeTile(33, 97004), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
  ];
  const resNagashi = new GameEngine(stNagashi, { headless: true }).applyExhaustiveDraw();
  assert.equal(resNagashi.type, 'draw');
  if (resNagashi.type === 'draw') {
    assert.deepEqual(resNagashi.nagashiSeats, [1]);
    assert.deepEqual(resNagashi.deltas, [-4000, 8000, -2000, -2000]);
    assert.equal(getTotalPoints(stNagashi), 100000);
    const projNagashi = projectRoundResultForSeat(resNagashi, 1);
    assert.ok(projNagashi);
    assert.equal(projNagashi.type, 'draw');
    if (projNagashi.type === 'draw') {
      assert.deepEqual(projNagashi.nagashiSeats, [0], 'nagashiSeats must rotate relative to viewer seat 1');
    }
  }

  // Nagashi Mangan invalidated if any discard was called
  const stNagashiCalled = startNewRound(createGameState({ seed: 4105, rules: STANDARD_DAN_RULES }));
  stNagashiCalled.dealer = 0;
  stNagashiCalled.players[1].discards = [
    { tile: makeTile(0, 97101), isRiichiDeclare: false, isTsumogiri: false, calledBy: 2 },
    { tile: makeTile(8, 97102), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
  ];
  const resNagashiCalled = new GameEngine(stNagashiCalled, { headless: true }).applyExhaustiveDraw();
  assert.equal(resNagashiCalled.type, 'draw');
  if (resNagashiCalled.type === 'draw') {
    assert.equal(resNagashiCalled.nagashiSeats, undefined, 'Called discard must invalidate Nagashi Mangan');
  }

  // Nagashi Mangan disabled under M_LEAGUE_RULES
  const stNagashiM = startNewRound(createGameState({ seed: 4106, rules: M_LEAGUE_RULES }));
  stNagashiM.players[1].discards = [
    { tile: makeTile(0, 97201), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
    { tile: makeTile(33, 97202), isRiichiDeclare: false, isTsumogiri: false, calledBy: null },
  ];
  const resNagashiM = new GameEngine(stNagashiM, { headless: true }).applyExhaustiveDraw();
  assert.equal(resNagashiM.type, 'draw');
  if (resNagashiM.type === 'draw') {
    assert.equal(resNagashiM.nagashiSeats, undefined, 'M-League rules must not award Nagashi Mangan');
  }

  // 4E: getRankings tieBreaker: 'split' exact 0.0 zero-sum for 2-way, 3-way, and 4-way ties
  const stTie2 = createGameState({ seed: 4110, rules: M_LEAGUE_RULES });
  stTie2.initialDealer = 0;
  [35000, 35000, 20000, 10000].forEach((sc, i) => (stTie2.players[i].score = sc));
  const rTie2 = getRankings(stTie2);
  assert.deepEqual(rTie2.map((r) => r.rank), [1, 1, 3, 4]);
  assert.deepEqual(rTie2.map((r) => r.finalPoints), [35.0, 35.0, -20.0, -50.0]);
  assert.equal(Math.round(rTie2.reduce((s, r) => s + r.finalPoints, 0) * 10) / 10, 0);

  const stTie3 = createGameState({ seed: 4111, rules: M_LEAGUE_RULES });
  stTie3.initialDealer = 0;
  [30000, 30000, 30000, 10000].forEach((sc, i) => (stTie3.players[i].score = sc));
  const rTie3 = getRankings(stTie3);
  assert.deepEqual(rTie3.map((r) => r.rank), [1, 1, 1, 4]);
  assert.deepEqual(rTie3.map((r) => r.finalPoints), [16.7, 16.7, 16.6, -50.0]);
  assert.equal(Math.round(rTie3.reduce((s, r) => s + r.finalPoints, 0) * 10) / 10, 0);
});

test('Scoring Table 5: Full multi-hanchan zero-sum invariant under both M_LEAGUE_RULES and STANDARD_DAN_RULES', async () => {
  const configs = [
    { label: 'M-League #1', seed: 5101, rules: M_LEAGUE_RULES },
    { label: 'M-League #2', seed: 5102, rules: M_LEAGUE_RULES },
    { label: 'Standard Dan #1', seed: 5201, rules: STANDARD_DAN_RULES },
    { label: 'Standard Dan #2', seed: 5202, rules: STANDARD_DAN_RULES },
  ];

  for (const cfg of configs) {
    const st = createGameState({ seed: cfg.seed, allCpu: true, rules: cfg.rules });
    const eng = new GameEngine(st, { headless: true, cpuDelayMs: 0 });
    let guard = 0;
    while (!st.gameOver && guard < 40) {
      guard++;
      const res = await eng.runRound(eng.sessionId);
      assert.ok(res, `${cfg.label} round ${guard} must return a result`);
      assert.equal(
        getTotalPoints(st),
        100000,
        `${cfg.label} round ${guard}: total points including riichi sticks must remain 100,000`,
      );
      eng.advanceAfterRound(res);
      assert.equal(
        getTotalPoints(st),
        100000,
        `${cfg.label} after advance ${guard}: total points must remain 100,000`,
      );
    }
    assert.equal(st.gameOver, true, `${cfg.label} must complete within 40 rounds`);
    assert.equal(st.riichiSticks, 0, `${cfg.label} remaining riichi sticks must be swept at game over`);
    const ranks = getRankings(st);
    const sum = Math.round(ranks.reduce((acc, r) => acc + r.finalPoints, 0) * 10) / 10 + 0;
    assert.equal(sum, 0, `${cfg.label} finalPoints across 4 players must sum to exact 0.0`);
  }
});

test('Sanma 1: 108-tile deck, 108-slot wall bijection, Dora 1m->9m wrap, and seat/round setup', () => {
  const deck = createFullDeck(true, 3);
  assert.equal(deck.length, 108, 'Sanma deck must contain exactly 108 tiles');
  assert.equal(
    deck.some((t) => isSanmaExcludedTileId(t.id)),
    false,
    'Sanma deck must exclude 2m..8m (ids 1..7)',
  );
  const redTiles = deck.filter((t) => t.isRed);
  assert.equal(redTiles.length, 2, 'Sanma deck must have exactly 2 red fives (5p and 5s)');
  assert.deepEqual(
    redTiles.map((t) => t.id).sort((a, b) => a - b),
    [13, 22],
    'Sanma red fives must be 5p (13) and 5s (22)',
  );

  // Exact bijection across all 108 wall slots (14/13/14/13 stacks = 28/26/28/26 tiles)
  assert.deepEqual(
    [0, 1, 2, 3].map((side) => getWallSideStacks(side, 108)),
    [14, 13, 14, 13],
  );
  const seen = new Set<string>();
  for (let i = 0; i < 108; i++) {
    const slot = mapWallIndexToSlot(0, i, 108);
    assert.ok(slot.side >= 0 && slot.side <= 3);
    assert.ok(slot.stackIdx >= 0 && slot.stackIdx < getWallSideStacks(slot.side, 108));
    assert.ok(slot.tier === 0 || slot.tier === 1);
    const key = `${slot.side}:${slot.stackIdx}:${slot.tier}`;
    assert.equal(seen.has(key), false, `Duplicate 108-tile wall slot at index ${i}: ${key}`);
    seen.add(key);
  }
  assert.equal(seen.size, 108);

  // Dora wrap: 1m (0) -> 9m (8) in 3-player vs 2m (1) in 4-player
  assert.equal(getNextDoraTileId(0, 3), 8);
  assert.equal(getNextDoraTileId(0, 4), 1);
  assert.equal(getNextDoraTileId(8, 3), 0);
  const ind1m = [makeTile(0, 1)];
  assert.equal(isTileDora(makeTile(8, 2), ind1m, 3), true, '9m is dora when 1m is indicator in Sanma');
  assert.equal(isTileDora(makeTile(1, 3), ind1m, 3), false);
  assert.equal(isTileDora(makeTile(8, 4), ind1m, 4), false);

  // Initial Sanma round setup: 3 players, 35,000 pts each (105,000 total), 55 live draws
  const st = startNewRound(createGameState({ seed: 6001, rules: SANMA_RULES }));
  assert.equal(st.players.length, 3);
  assert.equal(getTotalPoints(st), 105000);
  assert.equal(getRemainingDraws(st), 55, 'Sanma starts with 108 - 14 dead - 39 dealt = 55 live draws');
  assert.deepEqual(
    [0, 1, 2].map((s) => getSeatWind(st, s)),
    [0, 1, 2],
    'Sanma seat winds must be 東(0), 南(1), 西(2)',
  );
  assert.equal(getSeatRelation(0, 0, 3), '自家');
  assert.equal(getSeatRelation(1, 0, 3), '下家');
  assert.equal(getSeatRelation(2, 0, 3), '上家');

  // Chi must be disabled in Sanma while Pon remains legal
  const eng = new GameEngine(st, { headless: true });
  st.players[1].hand = parseTiles('2p3p5s5s6s7s8s9s1z1z2z2z3z');
  const chiOpts = eng.getClaimOptionsForSeat(1, 0, makeTile(12, 99001), false); // 4p from seat 0
  assert.equal(chiOpts.chiOptions.length, 0, 'Chi must be forbidden in Sanma');
  const ponOpts = eng.getClaimOptionsForSeat(1, 0, makeTile(22, 99002), false); // 5s from seat 0
  assert.ok(ponOpts.ponOptions.length > 0, 'Pon must remain legal in Sanma');
});

test('Sanma 2: Kita Dora (北抜き), Chankan on Kita, Rinshan Kaihou, and 西 dora double-count', () => {
  // Kita extraction keeps menzen, adds 抜きドラ +1 han ONLY when another yaku exists, and double-counts with 西 indicator
  const handWithYaku = parseTiles('1m1m9m9m9m2p3p4p5s6s7s5z5z5z'); // 役牌:白 + 抜きドラ
  const winTile = handWithYaku[handWithYaku.length - 1];
  const kitaTile = makeTile(30, 99100); // 北

  const scoreNormal = evaluateBestScore(handWithYaku, [], winTile, {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    doraIndicators: [makeTile(19, 99101)], // 2s -> 3s (not in hand)
    uraDoraIndicators: [],
    kitaTiles: [kitaTile],
    rules: SANMA_RULES,
  });
  assert.ok(scoreNormal, 'Valid yaku hand with Kita tile must score');
  assert.equal(scoreNormal.yakuList.some((y) => y.name === '抜きドラ' && y.han === 1), true);
  assert.equal(scoreNormal.han, 2, '白(1) + 抜きドラ(1) = 2 han');

  // 西 (29) indicator makes 北 (30) regular Dora as well -> extracted 北 yields 抜きドラ(1) + ドラ(1)
  const scoreDouble = evaluateBestScore(handWithYaku, [], winTile, {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    doraIndicators: [makeTile(29, 99102)], // 西 -> 北 is dora
    uraDoraIndicators: [],
    kitaTiles: [kitaTile],
    rules: SANMA_RULES,
  });
  assert.ok(scoreDouble);
  assert.equal(scoreDouble.yakuList.some((y) => y.name === '抜きドラ' && y.han === 1), true);
  assert.equal(scoreDouble.yakuList.some((y) => y.name === 'ドラ' && y.han === 1), true);
  assert.equal(scoreDouble.han, 3, '白(1) + 抜きドラ(1) + ドラ(1) = 3 han');

  // Kita Dora alone cannot satisfy the 1-han yaku minimum (like regular dora)
  const openMeld: Meld = {
    type: 'pon',
    tiles: [makeTile(0, 99201), makeTile(0, 99202), makeTile(0, 99203)],
    calledTile: makeTile(0, 99201),
    from: 1,
  };
  const noYakuScore = evaluateBestScore(
    parseTiles('9m9m9m2p3p4p5s6s7s8s8s'),
    [openMeld],
    makeTile(25, 99204),
    {
      isTsumo: false,
      seatWindTileId: 27,
      roundWindTileId: 27,
      doraIndicators: [makeTile(29, 99205)],
      uraDoraIndicators: [],
      kitaTiles: [kitaTile, makeTile(30, 99206)],
      rules: SANMA_RULES,
    },
  );
  assert.equal(noYakuScore, null, '抜きドラ alone must not allow winning without a real yaku');

  // Self-action detection for Kita and Chankan Ron on Kita extraction
  const st = startNewRound(createGameState({ seed: 6002, rules: SANMA_RULES }));
  const eng = new GameEngine(st, { headless: true });
  const drawnNorth = makeTile(30, 99300); // 北
  st.players[0].hand = parseTiles('1m1m9m9m2p3p4p5s6s7s5z5z6z').concat([drawnNorth]);
  st.players[0].drawnTile = drawnNorth;
  const selfOpts = eng.getSelfLegalActions(0);
  assert.equal(selfOpts.canKita, true, 'Player holding 北 in Sanma must have canKita = true');
  assert.equal(isMenzen(st.players[0]), true);

  // Seat 1 waiting on 北 (30) can declare Chankan Ron against seat 0's Kita extraction
  st.players[1].hand = parseTiles('2p3p4p5p6p7p5s6s7s5z5z5z4z'); // waiting on 北 (4z)
  const chankanOpts = eng.getClaimOptionsForSeat(1, 0, makeTile(30, 99300), true, false);
  assert.equal(chankanOpts.canRon, true, 'Opponent waiting on 北 must be able to Chankan Ron a Kita extraction');
  assert.ok(chankanOpts.ronScore?.yakuList.some((y) => y.name === '槍槓'));

  // Rinshan Kaihou on replacement draw after Kita extraction
  const rinshanScore = evaluateBestScore(handWithYaku, [], winTile, {
    isTsumo: true,
    isRinshan: true,
    seatWindTileId: 27,
    roundWindTileId: 27,
    doraIndicators: [makeTile(19, 99301)],
    uraDoraIndicators: [],
    kitaTiles: [kitaTile],
    rules: SANMA_RULES,
  });
  assert.ok(rinshanScore);
  assert.equal(rinshanScore.yakuList.some((y) => y.name === '嶺上開花'), true);
});

test('Sanma 3: Tsumo-zon payments, 200pt Honba, 2000pt Noten pool, and 35k/40k Uma rankings', () => {
  // Tsumo-zon: basePoints 2000 (Mangan)
  // Dealer Tsumo: 4000 all × 2 = 8000 (instead of 12000 in 4p)
  const dealerManganTsumo = calcPayment(2000, true, true, 0, 0, true, 3);
  assert.equal(dealerManganTsumo.fromNonDealer, 4000);
  assert.equal(dealerManganTsumo.rawTotal, 8000);
  assert.equal(dealerManganTsumo.totalGain, 8000);

  // Child Tsumo: 4000 (dealer) + 2000 (other child) = 6000 (instead of 8000 in 4p)
  const childManganTsumo = calcPayment(2000, false, true, 0, 0, true, 3);
  assert.equal(childManganTsumo.fromDealer, 4000);
  assert.equal(childManganTsumo.fromNonDealer, 2000);
  assert.equal(childManganTsumo.rawTotal, 6000);

  // Honba in Sanma = 200pt per honba (100 per payer on Tsumo, 200 on Ron)
  const dealerHonba2Tsumo = calcPayment(2000, true, true, 2, 0, true, 3);
  assert.equal(dealerHonba2Tsumo.honbaBonus, 400);
  assert.equal(dealerHonba2Tsumo.fromNonDealer, 4200);
  assert.equal(dealerHonba2Tsumo.totalGain, 8400);

  const childHonba2Ron = calcPayment(2000, false, false, 2, 0, true, 3);
  assert.equal(childHonba2Ron.honbaBonus, 400);
  assert.equal(childHonba2Ron.fromDiscard, 8400);
  assert.equal(childHonba2Ron.totalGain, 8400);

  // Exhaustive draw Noten pool = 2,000pt in Sanma
  // Case A: 1 tenpai (+2000), 2 noten (-1000 each)
  const stDraw1 = startNewRound(createGameState({ seed: 6010, rules: SANMA_RULES }));
  stDraw1.players[0].hand = parseTiles('2p3p4p5p6p7p5s6s7s8s8s5z5z'); // tenpai (5z/8s)
  stDraw1.players[1].hand = parseTiles('1m9m1p9p1s9s1z2z3z5z6z7z2p'); // noten
  stDraw1.players[2].hand = parseTiles('1m9m1p9p1s9s1z2z3z5z6z7z3p'); // noten
  const resDraw1 = new GameEngine(stDraw1, { headless: true }).applyExhaustiveDraw();
  assert.equal(resDraw1.type, 'draw');
  assert.deepEqual(resDraw1.deltas, [2000, -1000, -1000]);
  assert.equal(getTotalPoints(stDraw1), 105000);

  // Case B: 2 tenpai (+1000 each), 1 noten (-2000)
  const stDraw2 = startNewRound(createGameState({ seed: 6011, rules: SANMA_RULES }));
  stDraw2.players[0].hand = parseTiles('2p3p4p5p6p7p5s6s7s8s8s5z5z'); // tenpai
  stDraw2.players[1].hand = parseTiles('2p3p4p5p6p7p5s6s7s8s8s6z6z'); // tenpai
  stDraw2.players[2].hand = parseTiles('1m9m1p9p1s9s1z2z3z5z6z7z3p'); // noten
  const resDraw2 = new GameEngine(stDraw2, { headless: true }).applyExhaustiveDraw();
  assert.equal(resDraw2.type, 'draw');
  assert.deepEqual(resDraw2.deltas, [1000, 1000, -2000]);
  assert.equal(getTotalPoints(stDraw2), 105000);

  // 3-round progression: 東1 -> 東2 -> 東3 -> 南1
  const stProg = createGameState({ seed: 6012, rules: SANMA_RULES });
  assert.equal(getRoundLabel(stProg), '東1局');
  stProg.roundNumber = 2;
  assert.equal(getRoundLabel(stProg), '東3局');
  const engProg = new GameEngine(stProg, { headless: true });
  engProg.advanceAfterRound({
    type: 'draw',
    reason: 'exhaustive',
    tenpaiSeats: [],
    notenSeats: [0, 1, 2],
    waitsBySeat: {},
    deltas: [0, 0, 0],
    dealerKept: false,
  });
  assert.equal(stProg.roundWind, 1);
  assert.equal(stProg.roundNumber, 0);
  assert.equal(getRoundLabel(stProg), '南1局');

  // 35,000 / 40,000 Oka(+15) + Uma[+20, 0, -20] zero-sum rankings
  const stRank = createGameState({ seed: 6013, rules: SANMA_RULES });
  stRank.initialDealer = 0;
  [50000, 35000, 20000].forEach((sc, i) => (stRank.players[i].score = sc));
  const ranks = getRankings(stRank);
  // 1st: (50-40) + 15 + 20 = +45.0; 2nd: (35-40) + 0 = -5.0; 3rd: (20-40) - 20 = -40.0 -> sum = 0.0
  assert.deepEqual(ranks.map((r) => r.finalPoints), [45.0, -5.0, -40.0]);
  assert.equal(Math.round(ranks.reduce((s, r) => s + r.finalPoints, 0) * 10) / 10, 0);

  // Split tie-breaker on 3-way tie at 35,000 -> [0, 0, 0]
  const stTie = createGameState({
    seed: 6014,
    rules: { ...SANMA_RULES, tieBreaker: 'split' },
  });
  const tieRanks = getRankings(stTie);
  assert.deepEqual(tieRanks.map((r) => r.rank), [1, 1, 1]);
  assert.deepEqual(tieRanks.map((r) => r.finalPoints), [0, 0, 0]);
});

test('Sanma 4: Full headless multi-hanchan 3-player simulation preserves 105,000 zero-sum invariant', async () => {
  for (const seed of [6101, 6102, 6103]) {
    const st = createGameState({ seed, allCpu: true, rules: SANMA_RULES });
    const eng = new GameEngine(st, { headless: true, cpuDelayMs: 0 });
    let guard = 0;
    while (!st.gameOver && guard < 40) {
      guard++;
      const res = await eng.runRound(eng.sessionId);
      assert.ok(res, `Sanma seed ${seed} round ${guard} must return a result`);
      assert.equal(
        getTotalPoints(st),
        105000,
        `Sanma seed ${seed} round ${guard}: total points must remain 105,000`,
      );
      eng.advanceAfterRound(res);
      assert.equal(
        getTotalPoints(st),
        105000,
        `Sanma seed ${seed} after advance ${guard}: total points must remain 105,000`,
      );
    }
    assert.equal(st.gameOver, true, `Sanma seed ${seed} must complete within 40 rounds`);
    assert.equal(st.riichiSticks, 0, `Sanma seed ${seed} riichi sticks must be swept at game over`);
    const ranks = getRankings(st);
    assert.equal(ranks.length, 3);
    const sum = Math.round(ranks.reduce((acc, r) => acc + r.finalPoints, 0) * 10) / 10 + 0;
    assert.equal(sum, 0, `Sanma seed ${seed} finalPoints across 3 players must sum to exact 0.0`);
  }
});

test('Audit Regressions: Sanma 1m/9m safety score, tied split-rank stats, and rulePreset prefs', () => {
  // 1. In 3-player Sanma, live 1m (id=0) and 9m (id=8) must NOT receive bogus wallSafety=750
  //    from excluded 2m..8m counts being set to 4.
  const stSanma = createGameState({ seed: 7001, rules: SANMA_RULES });
  startNewRound(stSanma);
  // Make opponent seat 1 riichi with empty discards so genbutsu is false
  stSanma.players[1].isRiichi = true;
  stSanma.players[1].discards = [];
  stSanma.players[2].discards = [];
  stSanma.players[0].discards = [];
  stSanma.players[0].hand = parseTiles('19m123456789p11s');
  stSanma.players[0].drawnTile = null;
  stSanma.revealedDoraCount = 1;
  // Set dora indicator (deadWall[4]) to 2p so neither 1m nor 9m is visible there
  stSanma.deadWall[4] = { id: 10, isRed: false, uid: 99001 };

  const visLive = getVisibleCounts(stSanma, 0);
  assert.equal(visLive[0], 1);
  assert.equal(visLive[8], 1);
  assert.equal(
    calcSafetyScore(stSanma, 0, 0, visLive),
    340,
    'Sanma live 1m (1 visible in hand) must score 340 (honor-like), not false wallSafety=750',
  );
  assert.equal(
    calcSafetyScore(stSanma, 0, 8, visLive),
    340,
    'Sanma live 9m (1 visible in hand) must score 340 (honor-like), not false wallSafety=750',
  );
  // 2 visible copies -> 520; 3 visible copies -> 800
  stSanma.players[2].discards.push({
    tile: { id: 0, isRed: false, uid: 99010 },
    isRiichiDeclare: false,
    isTsumogiri: false,
    calledBy: null,
  });
  assert.equal(
    calcSafetyScore(stSanma, 0, 0, getVisibleCounts(stSanma, 0)),
    520,
    'Sanma 1m with 2 visible copies must evaluate as honor-like 520 safety',
  );
  stSanma.players[2].discards.push({
    tile: { id: 0, isRed: false, uid: 99011 },
    isRiichiDeclare: false,
    isTsumogiri: false,
    calledBy: null,
  });
  assert.equal(
    calcSafetyScore(stSanma, 0, 0, getVisibleCounts(stSanma, 0)),
    800,
    'Sanma 1m with 3 visible copies must evaluate as honor-like 800 safety',
  );

  // 2. recordGameStats under M-League tieBreaker="split" must credit tied 1st-place finishes to ranks[0]
  const stTie = createGameState({ seed: 7002, rules: M_LEAGUE_RULES });
  stTie.initialDealer = 1; // Seat 1 is kamicha (listed first in rankings), Seat 0 ties for 1st!
  stTie.players[0].score = 35000;
  stTie.players[1].score = 35000;
  stTie.players[2].score = 15000;
  stTie.players[3].score = 15000;
  const tieRankings = getRankings(stTie);
  assert.equal(tieRankings[0].seat, 1);
  assert.equal(tieRankings[1].seat, 0);
  assert.equal(tieRankings[1].rank, 1, 'Seat 0 must have tied rank === 1 under M-League split');

  resetStats();
  const recorded = recordGameStats(stTie);
  assert.equal(recorded.games, 1);
  assert.deepEqual(
    recorded.ranks,
    [1, 0, 0, 0],
    'Tied 1st place for Seat 0 must increment ranks[0], not ranks[1]',
  );

  // 3. normalizePrefs preserves valid rulePreset and defaults invalid values to "mleague"
  assert.equal(normalizePrefs({ rulePreset: 'standard_dan' }).rulePreset, 'standard_dan');
  assert.equal(normalizePrefs({ rulePreset: 'mleague' }).rulePreset, 'mleague');
  assert.equal(normalizePrefs({ rulePreset: 'invalid' as never }).rulePreset, 'mleague');
  assert.equal(normalizePrefs({}).rulePreset, 'mleague');
  assert.equal(normalizePrefs({ playerCount: 3 }).playerCount, 3);
  assert.equal(normalizePrefs({ playerCount: 4 }).playerCount, 4);
});

test('Sanma 5: Helpers (isTileIdInDeck, getNextTileId, logicalRelSeatToTableSide) & Hand North as guest wind (オタ風)', () => {
  // Deck membership & Dora wrap helpers
  assert.equal(isTileIdInDeck(0, 3), true, '1m exists in Sanma');
  assert.equal(isTileIdInDeck(8, 3), true, '9m exists in Sanma');
  for (let id = 1; id <= 7; id++) {
    assert.equal(isTileIdInDeck(id, 3), false, `2m..8m (id=${id}) excluded in Sanma`);
    assert.equal(isTileIdInDeck(id, 4), true, `2m..8m (id=${id}) included in 4p`);
  }
  assert.equal(getNextTileId(0, 3), 8, '1m wraps to 9m in Sanma');
  assert.equal(getNextTileId(0, 4), 1, '1m maps to 2m in 4p');
  assert.equal(getNextTileId(8, 3), 0, '9m wraps to 1m in Sanma');

  // Physical table side mapping: 3p maps 0->0(front), 1->1(right), 2->3(left) leaving toimen (2) empty
  assert.deepEqual([0, 1, 2].map((r) => logicalRelSeatToTableSide(r, 3)), [0, 1, 3]);
  assert.deepEqual([0, 1, 2, 3].map((r) => logicalRelSeatToTableSide(r, 4)), [0, 1, 2, 3]);

  // Hand North (id=30) kept in hand is strictly a guest wind (オタ風): 0 han triplet, 0 fu pair, Pinfu pair valid
  const openPon1m: Meld = {
    type: 'pon',
    tiles: [makeTile(0, 99401), makeTile(0, 99402), makeTile(0, 99403)],
    calledTile: makeTile(0, 99401),
    from: 1,
  };
  const handNorthTriplet = parseTiles('2p3p4p5s6s7s9m9m4z4z4z'); // 4z = 北 triplet, open hand -> 0 real yaku!
  const noYakuNorth = evaluateBestScore(
    handNorthTriplet,
    [openPon1m],
    handNorthTriplet[handNorthTriplet.length - 1],
    {
      isTsumo: false,
      seatWindTileId: 27,
      roundWindTileId: 27,
      rules: SANMA_RULES,
    },
  );
  assert.equal(noYakuNorth, null, 'North triplet in hand must be guest wind (0 han) in Sanma');

  // Pinfu with North pair (44z) must be valid and 30 fu on Ron (0 fu for guest wind pair)
  const pinfuWithNorthPair = parseTiles('2p3p4p5p6p7p2s3s4s6s7s8s4z4z');
  const pinfuRes = evaluateBestScore(
    pinfuWithNorthPair,
    [],
    pinfuWithNorthPair[11], // 8s completing 67s ryanmen
    {
      isTsumo: false,
      seatWindTileId: 27,
      roundWindTileId: 27,
      rules: SANMA_RULES,
    },
  );
  assert.ok(pinfuRes, 'Pinfu with North pair must be valid in Sanma');
  assert.equal(pinfuRes.yakuList.some((y) => y.name === '平和'), true);
  assert.equal(pinfuRes.fu, 30, 'Pinfu Ron with North pair must be 30 fu (0 fu pair)');

  // Keeping North in hand allows 小四喜, 大四喜, 字一色, 国士無双
  const shousuushii = parseTiles('111z222z333z44z234p');
  const ssRes = evaluateBestScore(shousuushii, [], shousuushii[13], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: SANMA_RULES,
  });
  assert.ok(ssRes && ssRes.yakuList.some((y) => y.name === '小四喜'), '小四喜 with hand North pair must score');

  const daisuushii = parseTiles('111z222z333z444z55z');
  const dsRes = evaluateBestScore(daisuushii, [], daisuushii[13], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: SANMA_RULES,
  });
  assert.ok(dsRes && dsRes.yakuList.some((y) => y.name === '大四喜'), '大四喜 with hand North must score');
  assert.ok(dsRes && dsRes.yakuList.some((y) => y.name === '字一色'), '字一色 with hand North must score');

  const kokushi = parseTiles('19m19p19s1234567z4z');
  const ksRes = evaluateBestScore(kokushi, [], kokushi[13], {
    isTsumo: false,
    seatWindTileId: 27,
    roundWindTileId: 27,
    rules: SANMA_RULES,
  });
  assert.ok(
    ksRes && ksRes.yakuList.some((y) => y.name.startsWith('国士無双')),
    '国士無双 with hand North must score',
  );
});

test('Sanma 6: Kita Chankan Ron (normal + Kokushi, no Ippatsu stack), missed Kita Chankan furiten, Riichi Kita drawn-only, and autoTsumogiri guard', async () => {
  // Part A: Chankan on Kita does NOT stack with Ippatsu, and missed Kita Chankan applies furiten
  {
    const st = createGameState({ seed: 6201, allCpu: true, rules: SANMA_RULES });
    let sawChankanNoIppatsu = false;
    let missedNonRiichiFuriten = false;
    let missedRiichiFuriten = false;

    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          const drawnNorth = makeTile(30, 99501);
          curSt.players[0].hand = parseTiles('1m1m9m9m2p3p4p5s6s7s5z5z6z');
          curSt.wall[curSt.drawCursor] = drawnNorth;
          // Seat 1: Non-riichi normal hand waiting on 北 (4z)
          curSt.players[1].hand = parseTiles('2p3p4p5p6p7p5s6s7s5z5z5z4z');
          // Seat 2: Riichi + Ippatsu hand waiting on 北 (4z)
          curSt.players[2].hand = parseTiles('2p3p4p5p6p7p2s3s4s6z6z6z4z');
          curSt.players[2].isRiichi = true;
          curSt.players[2].ippatsu = true;
        }
      },
      onSelfPrompt: async (curSt, seat, legal) => {
        if (seat === 0 && legal.canKita) {
          return { type: 'kita' };
        }
        if (seat === 0 && curSt.isRinshan) {
          // Kita resolved after both seats passed -> verify furiten flags & cleared ippatsu/firstTurn
          missedNonRiichiFuriten = curSt.players[1].isTempFuriten;
          missedRiichiFuriten = curSt.players[2].isRiichiFuriten;
          assert.equal(curSt.players[2].ippatsu, false, 'Kita must clear all ippatsu');
          assert.equal(
            curSt.players[1].firstTurnUninterrupted,
            false,
            'Kita must clear firstTurnUninterrupted',
          );
          assert.equal(curSt.anyCallOccurred, true, 'Kita must set anyCallOccurred');
          return { type: '__ABORT__' };
        }
        return { type: 'discard', tile: legal.discards[0] };
      },
      onParallelClaimPrompt: async (_curSt, candidates, kind) => {
        assert.equal(kind, 'kita');
        const seat2Cand = candidates.find((c) => c.seat === 2);
        assert.ok(seat2Cand && seat2Cand.options.canRon && seat2Cand.options.ronScore);
        assert.equal(seat2Cand.options.ronScore.yakuList.some((y) => y.name === '槍槓'), true);
        assert.equal(
          seat2Cand.options.ronScore.yakuList.some((y) => y.name === '一発'),
          false,
          '槍槓 on Kita must NOT stack with 一発',
        );
        sawChankanNoIppatsu = true;
        // Both pass to test missed Kita Chankan furiten
        const m = new Map();
        for (const c of candidates) m.set(c.seat, { type: 'pass' });
        return m;
      },
    });
    await eng.runRound(eng.sessionId);
    assert.equal(sawChankanNoIppatsu, true);
    assert.equal(missedNonRiichiFuriten, true, 'Non-riichi missed Kita Chankan must set isTempFuriten');
    assert.equal(missedRiichiFuriten, true, 'Riichi missed Kita Chankan must set isRiichiFuriten');
  }

  // Part B: Riichi allows Kita ONLY when drawnTile is North (not closed-hand North), and autoTsumogiri/Riichi must pause for Kita
  {
    const st = startNewRound(createGameState({ seed: 6202, rules: SANMA_RULES }));
    const eng = new GameEngine(st, { headless: true });

    // Closed-hand North + non-North drawn tile during Riichi -> canKita MUST be false
    const closedNorth = makeTile(30, 99510);
    const drawn2p = makeTile(10, 99511);
    st.players[0].isRiichi = true;
    st.players[0].hand = [
      ...parseTiles('2p3p4p5p6p7p5s6s7s5z5z5z'),
      closedNorth,
      drawn2p,
    ];
    st.players[0].drawnTile = drawn2p;
    assert.equal(
      eng.getSelfLegalActions(0).canKita,
      false,
      'During Riichi, closed-hand North cannot be extracted if drawnTile is not North',
    );

    // Drawn North during Riichi -> canKita MUST be true
    const drawnNorth = makeTile(30, 99512);
    st.players[0].hand = [
      ...parseTiles('2p3p4p5p6p7p5s6s7s5z5z5z6z'),
      drawnNorth,
    ];
    st.players[0].drawnTile = drawnNorth;
    assert.equal(
      eng.getSelfLegalActions(0).canKita,
      true,
      'During Riichi, drawn North MUST allow Kita',
    );

    // Human prompt must NOT auto-tsumogiri when canKita is true (even if Riichi + autoTsumogiri ON)
    let promptedHuman = false;
    const engHuman = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: (s) => s === 0,
      isAutoTsumogiri: () => true,
      onSelfPrompt: async (_curSt, _seat, legal) => {
        promptedHuman = legal.canKita === true;
        return { type: 'kita' };
      },
    });
    const act = await engHuman.requestSelfAction(
      engHuman.sessionId,
      0,
      engHuman.getSelfLegalActions(0),
    );
    assert.equal(promptedHuman, true, 'autoTsumogiri + Riichi must still prompt human when canKita is true');
    assert.equal(act.type, 'kita');
  }
});

test('Sanma 7: 4 Kans + 4 Kitas (8 Rinshan draws) succeeds without crash and preserves 14 deadWall / 5 Dora + 5 Ura-Dora slots', async () => {
  const st = createGameState({ seed: 6205, allCpu: true, rules: { ...SANMA_RULES, abortiveDraws: false } });
  let totalKans = 0;
  let totalKitas = 0;
  let initialDoraIndicatorIds: number[] = [];
  let initialUraIndicatorIds: number[] = [];

  const eng = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: () => true,
    onRender: (curSt, extra) => {
      if (extra.event === 'round_start') {
        // Record all 5 dora indicator slots (deadWall[4..8]) & 5 ura slots (deadWall[9..13])
        initialDoraIndicatorIds = curSt.deadWall.slice(4, 9).map((t) => t.uid);
        initialUraIndicatorIds = curSt.deadWall.slice(9, 14).map((t) => t.uid);

        // Give seat 0: 4 Norths + 2 Ankans (1m, 9m) + 1 tile = 13 tiles; draw 3p -> 4 Kitas + 2 Ankans
        curSt.players[0].hand = [
          makeTile(30, 99601),
          makeTile(30, 99602),
          makeTile(30, 99603),
          makeTile(30, 99604),
          makeTile(0, 99605),
          makeTile(0, 99606),
          makeTile(0, 99607),
          makeTile(0, 99608),
          makeTile(8, 99609),
          makeTile(8, 99610),
          makeTile(8, 99611),
          makeTile(8, 99612),
          makeTile(10, 99613),
        ];
        // Give seat 1: 2 Ankans (1p, 9p)
        curSt.players[1].hand = [
          makeTile(9, 99621),
          makeTile(9, 99622),
          makeTile(9, 99623),
          makeTile(9, 99624),
          makeTile(17, 99625),
          makeTile(17, 99626),
          makeTile(17, 99627),
          makeTile(17, 99628),
          makeTile(19, 99629),
          makeTile(20, 99630),
          makeTile(21, 99631),
          makeTile(23, 99632),
          makeTile(24, 99633),
        ];
        // Ensure replacement tiles are non-winning simple tiles so all 8 Rinshan draws execute cleanly
        for (let i = 0; i < 4; i++) {
          curSt.deadWall[i] = makeTile(27 + (i % 3), 99700 + i);
        }
        curSt.wall[curSt.drawCursor] = makeTile(11, 99710);
        curSt.wall[curSt.drawCursor + 1] = makeTile(12, 99711);
      }
    },
    onSelfPrompt: async (curSt, _seat, legal) => {
      if (legal.canKita) {
        totalKitas++;
        return { type: 'kita' };
      }
      if (legal.ankans.length > 0) {
        totalKans++;
        return { type: 'ankan', tileId: legal.ankans[0] };
      }
      if (totalKans >= 4 && totalKitas >= 4) {
        return { type: '__ABORT__' };
      }
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_curSt, candidates) => {
      const m = new Map();
      for (const c of candidates) m.set(c.seat, { type: 'pass' });
      return m;
    },
  });

  await eng.runRound(eng.sessionId);
  assert.equal(totalKitas, 4, 'All 4 Kita extractions must succeed');
  assert.equal(totalKans, 4, 'All 4 Kans must succeed alongside 4 Kitas (8 Rinshan draws total)');
  assert.equal(st.deadWall.length, 14, 'deadWall length must remain intact at 14');
  assert.deepEqual(
    st.deadWall.slice(4, 9).map((t) => t.uid),
    initialDoraIndicatorIds,
    'All 5 Dora indicator slots must remain uncorrupted',
  );
  assert.deepEqual(
    st.deadWall.slice(9, 14).map((t) => t.uid),
    initialUraIndicatorIds,
    'All 5 Ura-Dora indicator slots must remain uncorrupted',
  );
  assert.equal(getDoraIndicators(st).length, 5, '4 Kans must reveal all 5 Dora indicators');
});

test('Sanma 8: Abortive draw policy (no 四風連打, 三家立直 continues, 九種九牌 & 四槓散了 abort) & Double Ron / Pao / Nagashi Mangan', async () => {
  // 1. 三家立直 does NOT abort in Sanma
  {
    const st = createGameState({ seed: 6210, allCpu: true, rules: SANMA_RULES });
    let turnsAfterThirdRiichi = 0;
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          for (let s = 0; s < 3; s++) {
            curSt.players[s].hand = parseTiles('111m234p567p23s99s').map((t, i) => ({
              ...t,
              uid: 97000 + s * 20 + i,
            }));
            curSt.wall[curSt.drawCursor + s] = makeTile(27 + s, 97100 + s);
          }
          curSt.wall[curSt.drawCursor + 3] = makeTile(31, 97150);
        }
      },
      onSelfPrompt: async (curSt, seat, legal) => {
        const riichiCount = curSt.players.filter((p) => p.isRiichi).length;
        if (riichiCount === 3) {
          turnsAfterThirdRiichi++;
          return { type: '__ABORT__' };
        }
        const drawn = curSt.players[seat].drawnTile!;
        if (legal.riichiDiscards.some((t) => t.uid === drawn.uid)) {
          return { type: 'riichi', tile: drawn };
        }
        return { type: 'discard', tile: drawn };
      },
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) m.set(c.seat, { type: 'pass' });
        return m;
      },
    });
    await eng.runRound(eng.sessionId);
    assert.equal(turnsAfterThirdRiichi, 1, '三家立直 must continue play in Sanma (no abortive draw)');
    assert.equal(st.riichiSticks, 3);
  }

  // 2. 四風連打 does NOT abort in Sanma (3 same winds in first turn continues)
  {
    const st = createGameState({ seed: 6211, allCpu: true, rules: SANMA_RULES });
    let continuedToTurn4 = false;
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          for (let s = 0; s < 3; s++) {
            curSt.players[s].hand = parseTiles('234p567p234s678s9s').map((t, i) => ({
              ...t,
              uid: 97200 + s * 20 + i,
            }));
            curSt.wall[curSt.drawCursor + s] = makeTile(27, 97300 + s);
          }
          curSt.wall[curSt.drawCursor + 3] = makeTile(31, 97350);
        }
      },
      onSelfPrompt: async (curSt, seat) => {
        if (curSt.players[0].discards.length >= 1 && seat === 0) {
          continuedToTurn4 = true;
          return { type: '__ABORT__' };
        }
        return { type: 'discard', tile: curSt.players[seat].drawnTile! };
      },
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) m.set(c.seat, { type: 'pass' });
        return m;
      },
    });
    await eng.runRound(eng.sessionId);
    assert.equal(continuedToTurn4, true, '3 identical winds in Sanma must NOT trigger 四風連打');
  }

  // 3. 九種九牌 DOES abort in Sanma
  {
    const st = createGameState({ seed: 6212, allCpu: true, rules: SANMA_RULES });
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          curSt.players[0].hand = parseTiles('19m19p19s123z2345p').map((t, i) => ({
            ...t,
            uid: 97400 + i,
          }));
          curSt.wall[curSt.drawCursor] = makeTile(31, 97499); // 10th distinct yaochu
        }
      },
      onSelfPrompt: async (_curSt, _seat, legal) => {
        assert.equal(legal.canKyushu, true);
        return { type: 'kyushu' };
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'draw' && res.reason === '九種九牌' && res.dealerKept);
  }

  // 4. Double Ron in Sanma (headBump: false) with kamicha riichi/honba priority & 105,000 conservation
  {
    const st = createGameState({ seed: 6213, allCpu: true, rules: SANMA_RULES });
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          curSt.honba = 2; // 400pt honba
          curSt.riichiSticks = 1; // 1000pt riichi stick
          curSt.players[0].score = 34000;
          curSt.players[1].score = 35000;
          curSt.players[2].score = 35000;
          const target = makeTile(25, 97599); // 8s
          curSt.players[0].hand = parseTiles('11m99m234p567p234s');
          curSt.wall[curSt.drawCursor] = target;
          // Seat 1 (kamicha relative to discarder 0) & Seat 2 both wait on 8s with 白 triplet
          curSt.players[1].hand = parseTiles('234p567p234s555z8s');
          curSt.players[2].hand = parseTiles('234p567p234s666z8s');
        }
      },
      onSelfPrompt: async (curSt, seat) => ({
        type: 'discard',
        tile: curSt.players[seat].drawnTile!,
      }),
      onParallelClaimPrompt: async (_curSt, candidates) => {
        const m = new Map();
        for (const c of candidates) {
          m.set(c.seat, c.options.canRon ? { type: 'ron' } : { type: 'pass' });
        }
        return m;
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'win' && res.winners.length === 2, 'Sanma must support Double Ron');
    assert.equal(res.winners[0].seat, 1, 'Kamicha (seat 1) must be listed first and get riichi+honba');
    assert.equal(res.winners[0].score.payment.riichiBonus, 1000);
    assert.equal(res.winners[0].score.payment.honbaBonus, 400);
    assert.equal(res.winners[1].score.payment.riichiBonus, 0);
    assert.equal(res.winners[1].score.payment.honbaBonus, 0);
    assert.equal(getTotalPoints(st), 105000);
  }

  // 5. Sanma Nagashi Mangan (dealer=4000 each -> +8000, child=4000+2000 -> +6000)
  {
    const st = startNewRound(createGameState({ seed: 6214, rules: SANMA_RULES }));
    st.dealer = 0;
    st.players[1].discards = [0, 8, 9, 17, 18, 26, 27, 28].map((id, i) => ({
      tile: makeTile(id, 97600 + i),
      isRiichiDeclare: false,
      isTsumogiri: false,
      calledBy: null,
    }));
    const res = new GameEngine(st, { headless: true }).applyExhaustiveDraw();
    assert.equal(res.type, 'draw');
    assert.equal(res.reason, '流し満貫');
    assert.deepEqual(res.deltas, [-4000, 6000, -2000], 'Child Sanma Nagashi Mangan pays 4000 from dealer + 2000 from child');
    assert.equal(getTotalPoints(st), 105000);
  }

  // 6. Sanma Pao (責任払い): Tsumo full + 200*honba; Ron 50/50 + 200*honba on discarder
  {
    const st = createGameState({ seed: 6215, allCpu: true, rules: SANMA_RULES });
    const eng = new GameEngine(st, {
      headless: false,
      cpuDelayMs: 0,
      isHumanSeat: () => true,
      onRender: (curSt, extra) => {
        if (extra.event === 'round_start') {
          curSt.dealer = 2; // Seat 0 is child (yakuman = 32,000)
          curSt.honba = 1; // 200pt honba
          curSt.players[0].melds = [
            { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 97701), from: 1 },
            { type: 'pon', tiles: parseTiles('666z'), calledTile: makeTile(32, 97702), from: 2 },
            { type: 'pon', tiles: parseTiles('777z'), calledTile: makeTile(33, 97703), from: 1 },
          ];
          curSt.players[0].pao = { daisangen: 1, daisuushi: null };
          curSt.players[0].hand = parseTiles('234p9s');
          curSt.wall[curSt.drawCursor] = makeTile(26, 97710); // 9s tsumo!
        }
      },
      onSelfPrompt: async (_curSt, _seat, legal) => {
        assert.equal(legal.canTsumo, true);
        return { type: 'tsumo' };
      },
    });
    const res = await eng.runRound(eng.sessionId);
    assert.ok(res && res.type === 'win');
    assert.deepEqual(
      res.deltas,
      [24200, -24200, 0],
      'Sanma Tsumo-zon Pao Tsumo charges pao seat full Tsumo-zon total (16,000 + 8,000) + 200*honba',
    );
    assert.equal(getTotalPoints(st), 105000);
  }
});

test('Sanma 9: AI Sanma filters (no 2m-8m in ukeire/waits, 1m/9m isolation, Kita visible counts, yakuman Kita protection) & Split 4p/3p stats', () => {
  // 1. AI ukeire & waits exclude 2m-8m in Sanma
  const handWith1m9m = parseTiles('1m9m234p567p234s88s');
  const waits = getWaitingTiles(handWith1m9m, [], true);
  assert.ok(waits.every((id) => isTileIdInDeck(id, 3)), 'Sanma waits must never contain 2m..8m');
  const ukeire = calcUkeire(toCounts(handWith1m9m), 0, new Int8Array(34), true);
  assert.ok(ukeire.tiles.every((entry) => isTileIdInDeck(entry.id, 3)), 'Sanma ukeire must never contain 2m..8m');

  // 2. 1m and 9m have honor-like isolation penalty in Sanma
  const emptyCounts = new Int8Array(34);
  assert.ok(
    isolationPenalty(0, emptyCounts, true) >= 48 && isolationPenalty(8, emptyCounts, true) >= 48,
    '1m and 9m must have elevated honor-like isolation penalty in Sanma',
  );

  // 3. getVisibleCounts includes extracted Kita tiles across all seats
  const st = startNewRound(createGameState({ seed: 6220, rules: SANMA_RULES }));
  st.players[0].hand = parseTiles('1m9m234p567p234s88s');
  st.players[0].drawnTile = null;
  st.players[1].kitaTiles = [makeTile(30, 97801), makeTile(30, 97802)];
  st.players[2].kitaTiles = [makeTile(30, 97803)];
  st.deadWall[4] = makeTile(10, 97804); // non-North dora indicator
  const vis = getVisibleCounts(st, 0);
  assert.equal(vis[30], 3, 'getVisibleCounts must include all seats extracted Kita tiles');

  // 4. AI skips Kita when pursuing Daisuushii / Tsuuiisou
  const stYakuman = startNewRound(createGameState({ seed: 6221, rules: SANMA_RULES }));
  stYakuman.players[0].hand = parseTiles('111z222z333z444z5z').concat([makeTile(32, 97810)]);
  stYakuman.players[0].drawnTile = stYakuman.players[0].hand[13];
  const engYak = new GameEngine(stYakuman, { headless: true });
  const legalYak = engYak.getSelfLegalActions(0);
  assert.equal(legalYak.canKita, true);
  const aiDecision = decideSelfAction(stYakuman, 0, legalYak);
  assert.notEqual(aiDecision.type, 'kita', 'AI must NOT extract North when holding 大四喜/字一色 hand');

  // 5. Split 4p/3p local stats: zero cross-contamination
  resetStats();
  resetStats3p();
  const st4 = createGameState({ seed: 6230, rules: M_LEAGUE_RULES });
  st4.players[0].score = 41000;
  st4.players[1].score = 25000;
  st4.players[2].score = 20000;
  st4.players[3].score = 14000;
  const st3 = createGameState({ seed: 6231, rules: SANMA_RULES });
  st3.players[0].score = 52000;
  st3.players[1].score = 33000;
  st3.players[2].score = 20000;

  const after4 = recordGameStatsForState(st4);
  assert.equal(after4.playerCount, 4);
  assert.equal(after4.stats4p.games, 1);
  assert.equal(after4.stats3p.games, 0, '4p match must NOT increment 3p stats');

  const after3 = recordGameStatsForState(st3);
  assert.equal(after3.playerCount, 3);
  assert.equal(after3.stats4p.games, 1, '3p match must NOT increment 4p stats');
  assert.equal(after3.stats3p.games, 1);
  assert.deepEqual(after3.stats3p.ranks, [1, 0, 0]);
  assert.equal(after3.stats3p.bestScore, 52000);

  // Resetting 3p must not wipe 4p
  const cleared3 = resetStats3p();
  assert.equal(cleared3.games, 0);
  assert.equal(cleared3.bestScore, 35000);
  assert.equal(loadStats().games, 1, 'Resetting 3p stats must preserve 4p stats');

  // recordGameStats3p direct check
  const direct3 = recordGameStats3p(st3, 2); // seat 2 finished 3rd
  assert.equal(direct3.games, 1);
  assert.deepEqual(direct3.ranks, [0, 0, 1]);
  assert.equal(loadStats3p().games, 1);
  resetStats();
  resetStats3p();
});

test('Sanma 10: 10 seeded headless Sanma Hanchan games complete cleanly with exact 105,000pt conservation', async () => {
  for (let s = 6301; s <= 6310; s++) {
    const st = createGameState({ seed: s, allCpu: true, rules: SANMA_RULES });
    const eng = new GameEngine(st, { headless: true, cpuDelayMs: 0 });
    let guard = 0;
    while (!st.gameOver && guard < 45) {
      guard++;
      const res = await eng.runRound(eng.sessionId);
      assert.ok(res, `Sanma seed ${s} round ${guard} returned null`);
      assert.equal(getTotalPoints(st), 105000, `Sanma seed ${s} round ${guard} score conservation failed`);
      eng.advanceAfterRound(res);
      assert.equal(getTotalPoints(st), 105000, `Sanma seed ${s} post-advance ${guard} score conservation failed`);
    }
    assert.equal(st.gameOver, true, `Sanma seed ${s} did not reach gameOver within 45 rounds`);
    assert.equal(st.roundWind <= 1, true, `Sanma seed ${s} must not enter West round (西入なし)`);
    assert.equal(st.riichiSticks, 0);
    const ranks = getRankings(st);
    assert.equal(ranks.length, 3);
    assert.equal(Math.round(ranks.reduce((a, r) => a + r.finalPoints, 0) * 10) / 10 + 0, 0);
  }
});



