import {
  type DecompBlock,
  type GameRules,
  HONOR_LABELS,
  type Meld,
  NEXT_TILE,
  type Tile,
  type WinDecomposition,
  YAOCHU_IDS,
  getSuit,
  getWinDecompositions,
  isGreenTile,
  isHonor,
  isSimple,
  isTerminal,
  isTerminalOrHonor,
  toCounts,
} from './rules.ts';

// ============================================================================
// 1. Yaku Evaluation
// ============================================================================

export interface YakuEntry {
  name: string;
  han: number;
}

export interface YakuContext {
  handTiles?: Tile[];
  melds?: Meld[];
  isTsumo?: boolean;
  isDealer?: boolean;
  isRiichi?: boolean;
  isDoubleRiichi?: boolean;
  ippatsu?: boolean;
  isRinshan?: boolean;
  isChankan?: boolean;
  isHaitei?: boolean;
  isHoutei?: boolean;
  isTenhou?: boolean;
  isChiihou?: boolean;
  seatWindTileId: number;
  roundWindTileId: number;
  doraIndicators?: Tile[];
  uraDoraIndicators?: Tile[];
  honba?: number;
  riichiSticks?: number;
  receivesBonus?: boolean;
  rules?: Partial<GameRules>;
}

export interface YakuResult {
  valid: boolean;
  isYakuman: boolean;
  yakuList: YakuEntry[];
  yakuHan: number;
  doraHan: number;
  totalHan: number;
  isPinfu: boolean;
}

function getAllTileIdsFromDecomp(decomp: WinDecomposition): number[] {
  const ids: number[] = [];
  if (decomp.form === 'chiitoitsu' && decomp.pairs) {
    for (let i = 0; i < decomp.pairs.length; i++) {
      ids.push(decomp.pairs[i], decomp.pairs[i]);
    }
    return ids;
  }
  if (decomp.form === 'kokushi') {
    for (let j = 0; j < YAOCHU_IDS.length; j++) ids.push(YAOCHU_IDS[j]);
    ids.push(decomp.pair);
    return ids;
  }
  ids.push(decomp.pair, decomp.pair);
  for (let b = 0; b < decomp.blocks.length; b++) {
    const blk = decomp.blocks[b];
    if (blk.type === 'shuntsu') {
      ids.push(blk.id, blk.id + 1, blk.id + 2);
    } else if (blk.type === 'koutsu') {
      ids.push(blk.id, blk.id, blk.id);
    } else if (blk.type === 'kantsu') {
      ids.push(blk.id, blk.id, blk.id, blk.id);
    }
  }
  return ids;
}

function checkChuuren(counts: Int8Array): boolean {
  let suit = -1;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0) {
      if (i >= 27) return false;
      const s = Math.floor(i / 9);
      if (suit === -1) suit = s;
      else if (suit !== s) return false;
    }
  }
  if (suit === -1) return false;
  const base = suit * 9;
  if (counts[base] < 3 || counts[base + 8] < 3) return false;
  for (let n = 1; n <= 7; n++) {
    if (counts[base + n] < 1) return false;
  }
  return true;
}

export function countDora(
  allTiles: Tile[],
  doraIndicators?: Tile[],
  uraDoraIndicators?: Tile[],
  isRiichi = false,
): { dora: number; ura: number; red: number } {
  let dora = 0;
  let ura = 0;
  let red = 0;

  const doraTargets = (doraIndicators || []).map((t) => NEXT_TILE[t.id]);
  const uraTargets = isRiichi ? (uraDoraIndicators || []).map((t) => NEXT_TILE[t.id]) : [];

  for (let i = 0; i < allTiles.length; i++) {
    const t = allTiles[i];
    if (t.isRed) red++;
    for (let d = 0; d < doraTargets.length; d++) {
      if (t.id === doraTargets[d]) dora++;
    }
    for (let u = 0; u < uraTargets.length; u++) {
      if (t.id === uraTargets[u]) ura++;
    }
  }
  return { dora, ura, red };
}

export function evaluateYaku(decomp: WinDecomposition, ctx: YakuContext): YakuResult {
  const melds = ctx.melds || [];
  const menzen = melds.every((m) => m.type === 'ankan');
  let allTiles = (ctx.handTiles || []).slice();
  for (let mi = 0; mi < melds.length; mi++) {
    allTiles = allTiles.concat(melds[mi].tiles);
  }

  const allIds = getAllTileIdsFromDecomp(decomp);
  const blocks = decomp.blocks || [];

  const yakumanList: YakuEntry[] = [];

  if (ctx.isTenhou) yakumanList.push({ name: '天和', han: 13 });
  if (ctx.isChiihou) yakumanList.push({ name: '地和', han: 13 });
  if (decomp.form === 'kokushi') yakumanList.push({ name: '国士無双', han: 13 });

  if (decomp.form === 'standard') {
    let closedTriplets = 0;
    let kanCount = 0;
    let dragonTriplets = 0;
    let windTriplets = 0;
    for (let b = 0; b < blocks.length; b++) {
      const blk = blocks[b];
      if (blk.isKan) kanCount++;
      if (blk.type === 'koutsu' || blk.type === 'kantsu') {
        if (!blk.open && !blk.isRonCompleted) closedTriplets++;
        if (blk.id >= 31 && blk.id <= 33) dragonTriplets++;
        if (blk.id >= 27 && blk.id <= 30) windTriplets++;
      }
    }
    if (closedTriplets === 4) yakumanList.push({ name: '四暗刻', han: 13 });
    if (dragonTriplets === 3) yakumanList.push({ name: '大三元', han: 13 });
    if (windTriplets === 4) yakumanList.push({ name: '大四喜', han: 13 });
    else if (windTriplets === 3 && decomp.pair >= 27 && decomp.pair <= 30) {
      yakumanList.push({ name: '小四喜', han: 13 });
    }
    if (kanCount === 4) yakumanList.push({ name: '四槓子', han: 13 });
  }

  if (allIds.every(isHonor)) yakumanList.push({ name: '字一色', han: 13 });
  if (allIds.every(isGreenTile)) yakumanList.push({ name: '緑一色', han: 13 });
  if (allIds.every(isTerminal)) yakumanList.push({ name: '清老頭', han: 13 });
  if (menzen && melds.length === 0 && decomp.form === 'standard') {
    const fullCounts = toCounts(allTiles);
    if (checkChuuren(fullCounts)) yakumanList.push({ name: '九蓮宝燈', han: 13 });
  }

  if (yakumanList.length > 0) {
    const allowMulti = ctx.rules ? ctx.rules.multiYakuman !== false : true;
    const mult = allowMulti ? yakumanList.length : 1;
    const han = 13 * mult;
    return {
      valid: true,
      isYakuman: true,
      yakuList: yakumanList,
      yakuHan: han,
      doraHan: 0,
      totalHan: han,
      isPinfu: false,
    };
  }

  const yakuList: YakuEntry[] = [];
  let isPinfu = false;

  if (ctx.isDoubleRiichi) {
    yakuList.push({ name: 'ダブル立直', han: 2 });
  } else if (ctx.isRiichi) {
    yakuList.push({ name: '立直', han: 1 });
  }

  if (ctx.ippatsu && ctx.isRiichi && !ctx.isRinshan) {
    yakuList.push({ name: '一発', han: 1 });
  }

  if (menzen && ctx.isTsumo) {
    yakuList.push({ name: '門前清自摸和', han: 1 });
  }

  if (ctx.isRinshan && ctx.isTsumo) {
    yakuList.push({ name: '嶺上開花', han: 1 });
  } else if (ctx.isHaitei && ctx.isTsumo) {
    yakuList.push({ name: '海底摸月', han: 1 });
  }

  if (ctx.isHoutei && !ctx.isTsumo) {
    yakuList.push({ name: '河底撈魚', han: 1 });
  }
  if (ctx.isChankan && !ctx.isTsumo) {
    yakuList.push({ name: '槍槓', han: 1 });
  }

  const allSimple = allIds.every(isSimple);
  if (allSimple && (menzen || (ctx.rules ? ctx.rules.kuitan !== false : true))) {
    yakuList.push({ name: '断么九', han: 1 });
  }

  const suitsPresent = [false, false, false];
  let hasHonor = false;
  for (let si = 0; si < allIds.length; si++) {
    const st = getSuit(allIds[si]);
    if (st === 3) hasHonor = true;
    else suitsPresent[st] = true;
  }
  const numSuits = (suitsPresent[0] ? 1 : 0) + (suitsPresent[1] ? 1 : 0) + (suitsPresent[2] ? 1 : 0);
  if (numSuits === 1 && !hasHonor) {
    yakuList.push({ name: '清一色', han: menzen ? 6 : 5 });
  } else if (numSuits === 1 && hasHonor) {
    yakuList.push({ name: '混一色', han: menzen ? 3 : 2 });
  }

  const isHonroutou = allIds.every(isTerminalOrHonor) && hasHonor;
  if (isHonroutou) {
    yakuList.push({ name: '混老頭', han: 2 });
  }

  if (decomp.form === 'chiitoitsu') {
    yakuList.push({ name: '七対子', han: 2 });
  }

  if (decomp.form === 'standard') {
    const shuntsuList: DecompBlock[] = [];
    const koutsuList: DecompBlock[] = [];
    let closedKoutsuCount = 0;
    let kanCountNorm = 0;
    let dragonKoutsu = 0;

    for (let bi = 0; bi < blocks.length; bi++) {
      const mb = blocks[bi];
      if (mb.isKan) kanCountNorm++;
      if (mb.type === 'shuntsu') {
        shuntsuList.push(mb);
      } else {
        koutsuList.push(mb);
        if (!mb.open && !mb.isRonCompleted) closedKoutsuCount++;
        if (mb.id >= 31 && mb.id <= 33) dragonKoutsu++;
      }
    }

    const pairIsYakuhai =
      (decomp.pair >= 31 && decomp.pair <= 33) ||
      decomp.pair === ctx.seatWindTileId ||
      decomp.pair === ctx.roundWindTileId;
    if (menzen && shuntsuList.length === 4 && !pairIsYakuhai && decomp.waitType === 'ryanmen') {
      isPinfu = true;
      yakuList.push({ name: '平和', han: 1 });
    }

    if (menzen && shuntsuList.length >= 2) {
      const shMap: Record<number, number> = {};
      for (let s1 = 0; s1 < shuntsuList.length; s1++) {
        const sid = shuntsuList[s1].id;
        shMap[sid] = (shMap[sid] || 0) + 1;
      }
      let pairShuntsu = 0;
      for (const sk of Object.keys(shMap)) {
        pairShuntsu += Math.floor(shMap[Number(sk)] / 2);
      }
      if (pairShuntsu === 2) {
        yakuList.push({ name: '二盃口', han: 3 });
      } else if (pairShuntsu === 1) {
        yakuList.push({ name: '一盃口', han: 1 });
      }
    }

    for (let ki = 0; ki < koutsuList.length; ki++) {
      const kid = koutsuList[ki].id;
      if (kid === 31) yakuList.push({ name: '役牌 白', han: 1 });
      if (kid === 32) yakuList.push({ name: '役牌 發', han: 1 });
      if (kid === 33) yakuList.push({ name: '役牌 中', han: 1 });
      if (kid === ctx.seatWindTileId) yakuList.push({ name: '自風 ' + HONOR_LABELS[kid - 27], han: 1 });
      if (kid === ctx.roundWindTileId) yakuList.push({ name: '場風 ' + HONOR_LABELS[kid - 27], han: 1 });
    }

    if (koutsuList.length === 4) {
      yakuList.push({ name: '対々和', han: 2 });
    }

    if (closedKoutsuCount === 3) {
      yakuList.push({ name: '三暗刻', han: 2 });
    }

    if (kanCountNorm === 3) {
      yakuList.push({ name: '三槓子', han: 2 });
    }

    if (dragonKoutsu === 2 && decomp.pair >= 31 && decomp.pair <= 33) {
      yakuList.push({ name: '小三元', han: 2 });
    }

    if (shuntsuList.length >= 3) {
      const hasSh: Record<number, boolean> = {};
      for (let sd = 0; sd < shuntsuList.length; sd++) hasSh[shuntsuList[sd].id] = true;
      for (let num = 0; num <= 6; num++) {
        if (hasSh[num] && hasSh[num + 9] && hasSh[num + 18]) {
          yakuList.push({ name: '三色同順', han: menzen ? 2 : 1 });
          break;
        }
      }
    }

    if (koutsuList.length >= 3) {
      const hasKo: Record<number, boolean> = {};
      for (let kk = 0; kk < koutsuList.length; kk++) hasKo[koutsuList[kk].id] = true;
      for (let kn = 0; kn <= 8; kn++) {
        if (hasKo[kn] && hasKo[kn + 9] && hasKo[kn + 18]) {
          yakuList.push({ name: '三色同刻', han: 2 });
          break;
        }
      }
    }

    if (shuntsuList.length >= 3) {
      const hasShI: Record<number, boolean> = {};
      for (let it = 0; it < shuntsuList.length; it++) hasShI[shuntsuList[it].id] = true;
      for (let su = 0; su < 3; su++) {
        const sb = su * 9;
        if (hasShI[sb] && hasShI[sb + 3] && hasShI[sb + 6]) {
          yakuList.push({ name: '一気通貫', han: menzen ? 2 : 1 });
          break;
        }
      }
    }

    if (!isHonroutou && shuntsuList.length >= 1) {
      let allBlockYaochu = isTerminalOrHonor(decomp.pair);
      let allBlockTerminalOnly = isTerminal(decomp.pair);
      for (let cb = 0; cb < blocks.length; cb++) {
        const bl = blocks[cb];
        if (bl.type === 'shuntsu') {
          const n0 = bl.id % 9;
          if (n0 !== 0 && n0 !== 6) {
            allBlockYaochu = false;
            allBlockTerminalOnly = false;
          }
        } else {
          if (!isTerminalOrHonor(bl.id)) allBlockYaochu = false;
          if (!isTerminal(bl.id)) allBlockTerminalOnly = false;
        }
      }
      if (allBlockTerminalOnly) {
        yakuList.push({ name: '純全帯么九', han: menzen ? 3 : 2 });
      } else if (allBlockYaochu) {
        yakuList.push({ name: '混全帯么九', han: menzen ? 2 : 1 });
      }
    }
  }

  let yakuHan = 0;
  for (let yi = 0; yi < yakuList.length; yi++) yakuHan += yakuList[yi].han;

  if (yakuHan === 0) {
    return {
      valid: false,
      isYakuman: false,
      yakuList: [],
      yakuHan: 0,
      doraHan: 0,
      totalHan: 0,
      isPinfu: false,
    };
  }

  const doraInfo = countDora(allTiles, ctx.doraIndicators, ctx.uraDoraIndicators, !!ctx.isRiichi);
  if (doraInfo.dora > 0) yakuList.push({ name: 'ドラ', han: doraInfo.dora });
  if (doraInfo.red > 0) yakuList.push({ name: '赤ドラ', han: doraInfo.red });
  if (doraInfo.ura > 0) yakuList.push({ name: '裏ドラ', han: doraInfo.ura });
  const doraHan = doraInfo.dora + doraInfo.red + doraInfo.ura;

  return {
    valid: true,
    isYakuman: false,
    yakuList,
    yakuHan,
    doraHan,
    totalHan: yakuHan + doraHan,
    isPinfu,
  };
}

// ============================================================================
// 2. Fu & Payment Scoring
// ============================================================================

export interface PaymentBreakdown {
  rawTotal: number;
  totalGain: number;
  fromDealer: number;
  fromNonDealer: number;
  fromDiscard: number;
  riichiBonus: number;
  honbaBonus: number;
}

export interface ScoreResult {
  decomp: WinDecomposition;
  yakuList: YakuEntry[];
  isYakuman: boolean;
  han: number;
  yakuHan: number;
  doraHan: number;
  fu: number;
  basePoints: number;
  limitLabel: string;
  payment: PaymentBreakdown;
}

export function ceil100(x: number): number {
  return Math.ceil(x / 100) * 100;
}

export function calcFu(decomp: WinDecomposition, yakuRes: YakuResult, ctx: YakuContext): number {
  if (yakuRes.isYakuman || decomp.form === 'kokushi') return 0;
  if (decomp.form === 'chiitoitsu') return 25;

  const melds = ctx.melds || [];
  const menzen = melds.every((m) => m.type === 'ankan');

  if (yakuRes.isPinfu && ctx.isTsumo) return 20;

  let fu = 20;
  if (ctx.isTsumo) {
    fu += 2;
  } else if (menzen) {
    fu += 10;
  }

  const blocks = decomp.blocks || [];
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (blk.type === 'shuntsu') continue;
    const yao = isTerminalOrHonor(blk.id) ? 2 : 1;
    if (blk.type === 'kantsu') {
      fu += (blk.isAnkan ? 16 : 8) * yao;
    } else if (blk.type === 'koutsu') {
      const isClosedTriplet = !blk.open && !blk.isRonCompleted;
      fu += (isClosedTriplet ? 4 : 2) * yao;
    }
  }

  const pair = decomp.pair;
  if (pair >= 31 && pair <= 33) {
    fu += 2;
  } else {
    const isSeat = pair === ctx.seatWindTileId;
    const isRound = pair === ctx.roundWindTileId;
    if (isSeat && isRound) {
      fu +=
        ctx.rules && typeof ctx.rules.doubleWindPairFu === 'number'
          ? ctx.rules.doubleWindPairFu
          : 2;
    } else if (isSeat || isRound) {
      fu += 2;
    }
  }

  if (decomp.waitType === 'kanchan' || decomp.waitType === 'penchan' || decomp.waitType === 'tanki') {
    fu += 2;
  }

  if (!menzen && !ctx.isTsumo && fu === 20) {
    return 30;
  }

  return Math.ceil(fu / 10) * 10;
}

export function calcBasePoints(
  han: number,
  fu: number,
  isYakuman: boolean,
  rules?: Partial<GameRules>,
  yakumanCount = 1,
): { base: number; label: string } {
  if (isYakuman) {
    const allowMulti = rules ? rules.multiYakuman !== false : true;
    const mult = allowMulti ? Math.max(1, yakumanCount) : 1;
    const label =
      mult === 1
        ? '役満'
        : mult === 2
          ? 'ダブル役満'
          : mult === 3
            ? 'トリプル役満'
            : `${mult}倍役満`;
    return { base: 8000 * mult, label };
  }
  if (han >= 13 && rules?.kazoeYakuman === true) return { base: 8000, label: '数え役満' };
  if (han >= 11) return { base: 6000, label: '三倍満' };
  if (han >= 8) return { base: 4000, label: '倍満' };
  if (han >= 6) return { base: 3000, label: '跳満' };
  if (han === 5) return { base: 2000, label: '満貫' };

  const raw = fu * Math.pow(2, han + 2);
  const kiriage = !rules || rules.kiriageMangan !== false;
  const cap = kiriage ? 1920 : 2000;
  if (raw >= cap) return { base: 2000, label: '満貫' };
  return { base: raw, label: '' };
}

export function calcPayment(
  basePoints: number,
  isDealer: boolean,
  isTsumo: boolean,
  honba: number,
  riichiSticks: number,
  receivesBonus = true,
): PaymentBreakdown {
  const h = receivesBonus ? honba || 0 : 0;
  const r = receivesBonus ? riichiSticks || 0 : 0;

  if (isTsumo) {
    if (isDealer) {
      const each = ceil100(basePoints * 2);
      const eachWithH = each + 100 * h;
      return {
        rawTotal: each * 3,
        totalGain: eachWithH * 3 + r * 1000,
        fromDealer: 0,
        fromNonDealer: eachWithH,
        fromDiscard: 0,
        riichiBonus: r * 1000,
        honbaBonus: h * 300,
      };
    } else {
      const fromDealer = ceil100(basePoints * 2);
      const fromChild = ceil100(basePoints);
      const fdH = fromDealer + 100 * h;
      const fcH = fromChild + 100 * h;
      return {
        rawTotal: fromDealer + fromChild * 2,
        totalGain: fdH + fcH * 2 + r * 1000,
        fromDealer: fdH,
        fromNonDealer: fcH,
        fromDiscard: 0,
        riichiBonus: r * 1000,
        honbaBonus: h * 300,
      };
    }
  } else {
    const ronBase = ceil100(basePoints * (isDealer ? 6 : 4));
    const ronWithH = ronBase + 300 * h;
    return {
      rawTotal: ronBase,
      totalGain: ronWithH + r * 1000,
      fromDealer: 0,
      fromNonDealer: 0,
      fromDiscard: ronWithH,
      riichiBonus: r * 1000,
      honbaBonus: h * 300,
    };
  }
}

export function evaluateBestScore(
  handTiles: Tile[],
  melds: Meld[],
  winTile: Tile,
  ctx: YakuContext,
): ScoreResult | null {
  const counts = toCounts(handTiles);
  const decomps = getWinDecompositions(counts, melds, winTile.id, !!ctx.isTsumo);
  if (decomps.length === 0) return null;

  const evalCtx: YakuContext = { ...ctx, handTiles, melds };
  let best: ScoreResult | null = null;

  for (let i = 0; i < decomps.length; i++) {
    const d = decomps[i];
    const yakuRes = evaluateYaku(d, evalCtx);
    if (!yakuRes.valid) continue;

    const fu = calcFu(d, yakuRes, evalCtx);
    const yakumanCount = yakuRes.isYakuman ? yakuRes.yakuList.length : 0;
    const bp = calcBasePoints(yakuRes.totalHan, fu, yakuRes.isYakuman, ctx.rules, yakumanCount);
    const pay = calcPayment(
      bp.base,
      !!ctx.isDealer,
      !!ctx.isTsumo,
      ctx.honba || 0,
      ctx.riichiSticks || 0,
      ctx.receivesBonus !== false,
    );

    const candidate: ScoreResult = {
      decomp: d,
      yakuList: yakuRes.yakuList,
      isYakuman: yakuRes.isYakuman,
      han: yakuRes.totalHan,
      yakuHan: yakuRes.yakuHan,
      doraHan: yakuRes.doraHan,
      fu,
      basePoints: bp.base,
      limitLabel: bp.label,
      payment: pay,
    };

    if (
      !best ||
      candidate.payment.rawTotal > best.payment.rawTotal ||
      (candidate.payment.rawTotal === best.payment.rawTotal && candidate.han > best.han) ||
      (candidate.payment.rawTotal === best.payment.rawTotal &&
        candidate.han === best.han &&
        candidate.fu > best.fu) ||
      (candidate.payment.rawTotal === best.payment.rawTotal &&
        candidate.han === best.han &&
        candidate.fu === best.fu &&
        candidate.yakuList.length > best.yakuList.length)
    ) {
      best = candidate;
    }
  }

  return best;
}
