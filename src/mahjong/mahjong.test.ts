import test from 'node:test';
import assert from 'node:assert/strict';
import {
  M_LEAGUE_RULES,
  NEXT_TILE,
  Tile,
  calcShanten,
  canRiichiAnkan,
  createGameState,
  getDoraIndicators,
  getKuikaeForbiddenIds,
  getRankings,
  getTotalPoints,
  getWaitingTiles,
  isMenzen,
  isTileDora,
  mapWallIndexToSlot,
  parseTiles,
  splitPlayerHand,
  startNewRound,
  tileToCode,
  toCounts,
} from './rules';
import { calcBasePoints, evaluateBestScore } from './scoring';
import {
  calcSafetyScore,
  computeWaitDetails,
  decideClaimAction,
  decideSelfAction,
  evaluateHandDiscardFeedback,
  evaluateTargetYaku,
  generateRandomNanikiruProblem,
  getCuratedNanikiruProblems,
  isolationPenalty,
  recommendDiscard,
} from './advisor';
import {
  GameEngine,
  MahjongAudio,
  getTempoDelayMs,
  loadPrefs,
  loadStats,
  normalizePrefs,
  recordGameStats,
  resetStats,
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
  assert.ok(multiSlotShift.liftY > 0.15 && multiSlotShift.liftY <= 0.42);
  assert.ok(multiSlotShift.liftZ < -0.1);
  assert.ok(multiSlotShift.tiltX < 0);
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

  // 1E: Tie-breaking (起家優先) and M-League Oka/Uma final points (+45.0 / +5.0 / -15.0 / -35.0)
  const stTie = createGameState({ seed: 3002 });
  stTie.initialDealer = 2; // Seat 2 is 起家 -> order: 2 > 3 > 0 > 1
  stTie.players[0].score = 25000;
  stTie.players[1].score = 25000;
  stTie.players[2].score = 25000;
  stTie.players[3].score = 25000;
  const ranks = getRankings(stTie);
  assert.deepEqual(
    ranks.map((r) => r.seat),
    [2, 3, 0, 1],
    'Equal scores must be broken strictly by proximity to initial dealer (起家優先)',
  );
  assert.deepEqual(
    ranks.map((r) => r.finalPoints),
    [45.0, 5.0, -15.0, -35.0],
    'Equal 25,000 scores must yield M-League +45.0 / +5.0 / -15.0 / -35.0',
  );
  const ptSum = Math.round(ranks.reduce((acc, r) => acc + r.finalPoints, 0) * 10) / 10;
  assert.equal(ptSum, 0, 'Total M-League points across 4 players must sum to 0.0');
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
  const stRon = startNewRound(createGameState({ seed: 3008 }));
  stRon.dealer = 0;
  stRon.honba = 2; // 600 honba bonus -> paid by discarder Seat 3!
  const w1 = stRon.players[1];
  w1.melds = [
    { type: 'pon', tiles: parseTiles('555z'), calledTile: makeTile(31, 76001), from: 0 },
    { type: 'pon', tiles: parseTiles('666z'), calledTile: makeTile(32, 76002), from: 0 },
    { type: 'pon', tiles: parseTiles('777z'), calledTile: makeTile(33, 76003), from: 2 },
  ];
  w1.pao.daisangen = 2;
  w1.hand = parseTiles('234m8p');
  const engR = new GameEngine(stRon, { headless: true });
  const resR = engR.applyRonWins([1], 3, makeTile(16, 76999), false);
  assert.equal(resR.type, 'win');
  assert.deepEqual(
    resR.deltas,
    [0, 32600, -16000, -16600],
    'Daisangen Pao Ron off third party must split 16,000 / 16,000 and charge 600 honba to discarder Seat 3',
  );
  if (resR.type === 'win') {
    assert.equal(resR.winners[0].paoLiability?.seat, 2);
    assert.equal(resR.winners[0].paoLiability?.isFullLiability, false);
  }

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







