import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NEXT_TILE,
  Tile,
  calcShanten,
  canRiichiAnkan,
  createGameState,
  getTotalPoints,
  getWaitingTiles,
  isTileDora,
  mapWallIndexToSlot,
  parseTiles,
  splitPlayerHand,
  startNewRound,
  tileToCode,
  toCounts,
} from './rules';
import { evaluateBestScore } from './scoring';
import {
  computeWaitDetails,
  evaluateHandDiscardFeedback,
  evaluateTargetYaku,
  generateRandomNanikiruProblem,
  getCuratedNanikiruProblems,
  isolationPenalty,
  recommendDiscard,
} from './advisor';
import {
  GameEngine,
  getTempoDelayMs,
  loadPrefs,
  normalizePrefs,
  savePrefs,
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
  resolveUraRevealMs,
  resolveWinPerspective,
  resolveWinVfxPreset,
} from './vfx';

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

test('resolveScoreTier maps directly from finalized engine limitLabel and isYakuman', () => {
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '' }), {
    tier: 'standard',
    label: '和了',
  });
  // 4-han 40-fu mangan is flagged by engine limitLabel === '満貫'
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '満貫' }), {
    tier: 'mangan',
    label: '満貫',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '跳満' }), {
    tier: 'mangan',
    label: '跳満',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '倍満' }), {
    tier: 'baiman',
    label: '倍満',
  });
  assert.deepEqual(resolveScoreTier({ isYakuman: false, limitLabel: '三倍満' }), {
    tier: 'baiman',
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
    { score: { isYakuman: false, limitLabel: '' } },
    { score: { isYakuman: false, limitLabel: '倍満' } },
    { score: { isYakuman: false, limitLabel: '満貫' } },
  ]);
  assert.deepEqual(best, { tier: 'baiman', label: '倍満' });
});

test('resolveWinPerspective separates self_win, deal_in, and other_win', () => {
  assert.equal(resolveWinPerspective([0], 2, 0), 'self_win');
  assert.equal(resolveWinPerspective([1, 0], 3, 0), 'self_win');
  assert.equal(resolveWinPerspective([1], 0, 0), 'deal_in');
  assert.equal(resolveWinPerspective([2], 3, 0), 'other_win');
  assert.equal(resolveWinPerspective([2], -1, 0), 'other_win');
});

test('VFX SSOT durations scale across normal, fast, and reduced-motion', () => {
  assert.equal(resolveCutInDurationMs('ron', 'normal', false), 850);
  assert.equal(resolveCutInDurationMs('tsumo', 'fast', false), 450);
  assert.equal(resolveCutInDurationMs('ron', 'normal', true), 500);
  assert.equal(resolveCutInDurationMs('riichi', 'normal', false), 950);
  assert.equal(resolveCutInDurationMs('riichi', 'fast', false), 500);
  assert.equal(resolveCutInDurationMs('riichi', 'normal', true), 600);
  assert.equal(resolveCutInDurationMs('call', 'normal', false), 550);
  assert.equal(resolveCutInDurationMs('call', 'fast', false), 300);

  assert.equal(resolveCameraPunchMs('normal', false), 300);
  assert.equal(resolveCameraPunchMs('fast', false), 180);
  assert.equal(resolveCameraPunchMs('normal', true), 0);

  assert.equal(resolveSkipGuardMs('normal', false), 250);
  assert.equal(resolveSkipGuardMs('fast', false), 150);
  assert.equal(resolveSkipGuardMs('normal', true), 150);

  assert.equal(resolveUraRevealMs(true, 'normal', false), 400);
  assert.equal(resolveUraRevealMs(true, 'fast', false), 220);
  assert.equal(resolveUraRevealMs(true, 'normal', true), 0);
  assert.equal(resolveUraRevealMs(false, 'normal', false), 0);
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
  assert.equal(ev2.durationMs, 450);
});

test('resolveWinVfxPreset differentiates self_win, deal_in, other_win, and reducedMotion', () => {
  const state = startNewRound(createGameState({ seed: 42 }));

  const yakumanRes = createDebugWinResult('yakuman', state);
  const yakumanPreset = resolveWinVfxPreset(yakumanRes, 'normal', false, true, 0);
  assert.equal(yakumanPreset.tier, 'yakuman');
  assert.equal(yakumanPreset.perspective, 'self_win');
  assert.equal(yakumanPreset.audioCue, 'yakuman');
  assert.equal(yakumanPreset.uraRevealMs, 400);
  assert.ok(yakumanPreset.particleCount >= 80);

  const dealInRes = createDebugWinResult('deal_in', state);
  const dealInPreset = resolveWinVfxPreset(dealInRes, 'normal', false, false, 0);
  assert.equal(dealInPreset.perspective, 'deal_in');
  assert.equal(dealInPreset.audioCue, 'deal_in');
  assert.equal(dealInPreset.stampImpact, true);

  const otherRes = createDebugWinResult('other_win', state);
  const otherPreset = resolveWinVfxPreset(otherRes, 'normal', false, false, 0);
  assert.equal(otherPreset.perspective, 'other_win');
  assert.equal(otherPreset.audioCue, 'other_win');
  assert.ok(otherPreset.particleCount < yakumanPreset.particleCount);

  const reducedPreset = resolveWinVfxPreset(yakumanRes, 'normal', true, true, 0);
  assert.equal(reducedPreset.particleCount, 0);
  assert.equal(reducedPreset.cameraPunchMs, 0);
  assert.equal(reducedPreset.uraRevealMs, 0);
  assert.equal(reducedPreset.stampImpact, false);
});



