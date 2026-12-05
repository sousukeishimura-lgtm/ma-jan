import React, { useState } from 'react';
import type { Tile } from '../mahjong/rules';
import { TileSvg } from './GameHud';
import { ModalShell } from './GameOverlays';

interface RulesModalProps {
  initialPlayerCount?: 3 | 4;
  onClose: () => void;
}

type RulesTab = 'basics' | 'yaku' | 'controls';
type SanmaYakuFilter = 'playable' | 'all';

function demoTile(id: number, isRed = false): Tile {
  return { id, isRed, uid: id * 10 + (isRed ? 1 : 0) };
}

interface YakuGuideItem {
  name: string;
  reading: string;
  han: string;
  desc: string;
  sample: Tile[];
  /** 2m–8m (id: 1..7) を一切含まない三人麻雀向けの牌姿サンプル */
  sampleSanma?: Tile[];
  /** 三人麻雀における差分注記 */
  sanmaNote?: string;
  /** 三人麻雀では不成立の役（例：三色同順） */
  sanmaUnavailable?: boolean;
}

const YAKU_SECTIONS: Array<{ title: string; items: YakuGuideItem[] }> = [
  {
    title: '1翻（まずはここから狙いやすい基本の役）',
    items: [
      {
        name: '立直（リーチ）',
        reading: '門前限定',
        han: '1翻',
        desc: '鳴かずにあと1枚でアガリ（聴牌）になったら1,000点払って宣言。裏ドラのチャンスも付きます。',
        sample: [0, 1, 2, 12, 13, 14].map((id) => demoTile(id)),
        sampleSanma: [9, 10, 11, 21, 22, 23].map((id) => demoTile(id)),
        sanmaNote: '三麻では残山3枚以上で宣言可能。立直中のツモ北は抜北できます（手出し不可）。',
      },
      {
        name: '門前清自摸和（ツモ）',
        reading: '門前限定',
        han: '1翻',
        desc: '一度も鳴かずに、自分で引いてきた牌でそのままアガると成立します。',
        sample: [3, 4, 5, 20, 21, 22].map((id) => demoTile(id)),
        sampleSanma: [12, 13, 14, 20, 21, 22].map((id) => demoTile(id)),
        sanmaNote: '北抜きをしても門前は維持されるためツモ役が成立します（ツモ損あり）。',
      },
      {
        name: '役牌（白・發・中・自風・場風）',
        reading: '鳴きOK',
        han: '各1翻',
        desc: '三元牌（白・發・中）や、自分の風・場の風（東場なら東）を3枚そろえると成立。初心者最速の役です。',
        sample: [31, 31, 31, 33, 33, 33].map((id) => demoTile(id)),
        sampleSanma: [31, 31, 31, 27, 27, 27].map((id) => demoTile(id)),
        sanmaNote: '三麻では「北」はオタ風（0翻）となり役牌になりません（抜きドラ対象）。',
      },
      {
        name: '断么九（タンヤオ）',
        reading: '鳴きOK',
        han: '1翻',
        desc: '1・9・字牌を1枚も使わず、「2〜8の数牌だけ」で手を作ると成立します。',
        sample: [1, 2, 3, 13, 14, 15, 22, 22].map((id) => demoTile(id)),
        sampleSanma: [10, 11, 12, 19, 20, 21, 22, 22].map((id) => demoTile(id)),
        sanmaNote: '三麻は2〜8萬が存在しないため、筒子・索子の2〜8のみで構成します。',
      },
      {
        name: '平和（ピンフ）',
        reading: '門前限定',
        han: '1翻',
        desc: '4組すべてを連番（順子）にし、頭を役牌以外・最後の待ちを両面（例：2・3で1か4待ち）にします。',
        sample: [1, 2, 3, 11, 12, 13, 21, 22].map((id) => demoTile(id)),
        sampleSanma: [10, 11, 12, 14, 15, 16, 21, 22].map((id) => demoTile(id)),
        sanmaNote: '筒子・索子の順子のみで構成。手牌の「北」はオタ風のため雀頭に使えます。',
      },
      {
        name: '一盃口（イーペーコー）',
        reading: '門前限定',
        han: '1翻',
        desc: '同じ種類・同じ数字の連番（順子）を2組そろえると成立します。',
        sample: [1, 2, 3, 1, 2, 3].map((id) => demoTile(id)),
        sampleSanma: [10, 11, 12, 10, 11, 12].map((id) => demoTile(id)),
        sanmaNote: '三麻では筒子・索子のみで成立します。',
      },
    ],
  },
  {
    title: '2翻〜3翻（高得点を狙う中級・応用役）',
    items: [
      {
        name: '七対子（チートイツ）',
        reading: '門前限定',
        han: '2翻',
        desc: '同じ牌2枚組（対子）を7種類集める特殊なアガリ形です（同じ4枚使いは不可）。',
        sample: [0, 0, 4, 4, 11, 11, 27, 27].map((id) => demoTile(id)),
        sampleSanma: [0, 0, 8, 8, 11, 11, 27, 27].map((id) => demoTile(id)),
      },
      {
        name: '対々和（トイトイ）',
        reading: '鳴きOK',
        han: '2翻',
        desc: '4つの組をすべて同じ牌3枚組（刻子）でそろえます。ポンを積極的に使えます。',
        sample: [2, 2, 2, 14, 14, 14, 30, 30, 30].map((id) => demoTile(id)),
        sampleSanma: [0, 0, 0, 14, 14, 14, 29, 29, 29].map((id) => demoTile(id)),
        sanmaNote: '三麻はチーがない代わりにポン・暗刻の頻度が上がり狙いやすい役です。',
      },
      {
        name: '三色同順（サンショク）',
        reading: '食い下がり1翻',
        han: '2翻（鳴き1翻）',
        desc: '萬子・筒子・索子の3種類すべてで、同じ数字の並び（例：4・5・6）を作ります。',
        sample: [3, 4, 5, 12, 13, 14, 21, 22, 23].map((id) => demoTile(id)),
        sampleSanma: [12, 13, 14, 21, 22, 23].map((id) => demoTile(id)),
        sanmaNote: '三麻では不成立（2〜8萬なしのため萬子の順子が作れません）',
        sanmaUnavailable: true,
      },
      {
        name: '一気通貫（イッツー）',
        reading: '食い下がり1翻',
        han: '2翻（鳴き1翻）',
        desc: '同じ種類で「123」「456」「789」の1〜9すべてを連番でそろえます。',
        sample: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((id) => demoTile(id)),
        sampleSanma: [9, 10, 11, 12, 13, 14, 15, 16, 17].map((id) => demoTile(id)),
        sanmaNote: '三麻では筒子・索子のみで成立します（萬子は不可）。',
      },
      {
        name: '混一色（ホンイツ）',
        reading: '食い下がり2翻',
        han: '3翻（鳴き2翻）',
        desc: '萬子・筒子・索子のうち「1種類だけ」＋「字牌」だけで手を作ります。',
        sample: [9, 10, 11, 14, 14, 14, 32, 32, 32].map((id) => demoTile(id)),
        sampleSanma: [9, 10, 11, 14, 14, 14, 32, 32, 32].map((id) => demoTile(id)),
        sanmaNote: '三麻は萬子が1・9萬のみのため、筒子・索子の混一色が非常に強力です。',
      },
      {
        name: '清一色（チンイツ）',
        reading: '食い下がり5翻',
        han: '6翻（鳴き5翻）',
        desc: '字牌すら使わず、萬子・筒子・索子の「1種類だけ」で14枚すべてをそろえる大物手です。',
        sample: [18, 19, 20, 21, 22, 23, 24, 25, 26].map((id) => demoTile(id)),
        sampleSanma: [18, 19, 20, 21, 22, 23, 24, 25, 26].map((id) => demoTile(id)),
      },
    ],
  },
  {
    title: '役満（最高位の伝説的な役）',
    items: [
      {
        name: '国士無双 / 四暗刻 / 大三元 ほか',
        reading: '満貫の4倍',
        han: '役満',
        desc: '1・9・字牌を全13種集める「国士無双」、鳴かずに刻子4つの「四暗刻」、白發中をすべて3枚そろえる「大三元」などが成立します。',
        sample: [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33].map((id) => demoTile(id)),
        sampleSanma: [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33].map((id) => demoTile(id)),
        sanmaNote:
          '九蓮宝燈は筒子・索子のみ。小四喜・大四喜・字一色・国士無双は手牌の「北」を残して成立します。',
      },
    ],
  },
];

export const RulesModal: React.FC<RulesModalProps> = ({
  initialPlayerCount = 4,
  onClose,
}) => {
  const [ruleMode, setRuleMode] = useState<3 | 4>(initialPlayerCount);
  const [tab, setTab] = useState<RulesTab>('basics');
  const [sanmaYakuFilter, setSanmaYakuFilter] = useState<SanmaYakuFilter>('all');

  const isSanma = ruleMode === 3;

  return (
    <ModalShell
      titleId="rules-modal-title"
      title="麻雀ルール・役一覧ガイド"
      subtitle={
        isSanma
          ? '三人麻雀（108牌・北抜きドラ・ツモ損・雀魂/天鳳準拠）の仕様と役の差分'
          : 'アガリ方の基本から、よく使う役・ドラの見方・操作方法まで確認できます'
      }
      maxWidthClass="max-w-[780px]"
      scrollable
      headerAction={
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded text-xs font-bold bg-[#17382b] hover:bg-[#22523f] text-white border border-white/20 cursor-pointer whitespace-nowrap"
        >
          閉じる (Esc)
        </button>
      }
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-6 py-2 rounded font-bold text-xs sm:text-sm text-[#091913] bg-[#e5b84b] hover:bg-[#f2cc6c] cursor-pointer"
        >
          対局に戻る
        </button>
      }
    >
      {/* Top Bar: 4p / 3p Mode Toggle + Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-3 pb-2 border-b border-white/10 shrink-0 bg-[#0a100e]">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="ガイド項目">
          {(
            [
              ['basics', '基本ルール・流れ'],
              ['yaku', 'よく使う役一覧'],
              ['controls', '操作・アシスト説明'],
            ] as Array<[RulesTab, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              data-testid={`rules-tab-${key}`}
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`px-3.5 py-1.5 rounded text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'bg-[#e5b84b] text-[#091913]'
                  : 'bg-[#14231d] text-slate-200 hover:bg-[#1c332a] border border-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 4p / 3p Switcher */}
        <div
          className="inline-flex items-center gap-1 p-0.5 rounded-[4px] border border-[#d9b25a]/35 bg-[#0f1714]"
          role="group"
          aria-label="表示ルール種別"
        >
          {(
            [
              { value: 4, label: '四人麻雀', testId: 'rules-mode-4p' },
              { value: 3, label: '三人麻雀', testId: 'rules-mode-3p' },
            ] as Array<{ value: 3 | 4; label: string; testId: string }>
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              data-testid={opt.testId}
              aria-pressed={ruleMode === opt.value}
              onClick={() => setRuleMode(opt.value)}
              className={`px-2.5 py-1 rounded-[3px] text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                ruleMode === opt.value
                  ? 'bg-[#e5b84b] text-[#091913]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="overflow-y-auto px-5 py-4 flex flex-col gap-4 text-sm leading-relaxed">
        {tab === 'basics' && !isSanma && (
          <>
            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                1. 麻雀のゴール：「4面子（メンツ）＋ 1雀頭（ジャントウ）」＋「役」
              </h3>
              <p className="text-xs sm:text-sm text-slate-200 mb-3">
                手牌13枚に引いた1枚を合わせた<strong>合計14枚</strong>で、
                「3枚1組のブロック（面子）を4つ」と「同じ牌2枚のペア（雀頭）を1つ」作り、
                さらに<strong>1つ以上の『役』</strong>を満たすとアガリ（和了）です。
              </p>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded bg-black/30 p-3 border border-white/10">
                  <div className="font-bold text-white mb-1.5">順子（シュンツ）：同種の連番3枚</div>
                  <div className="flex gap-1">
                    <TileSvg tile={demoTile(1)} className="w-[26px] h-[36px]" />
                    <TileSvg tile={demoTile(2)} className="w-[26px] h-[36px]" />
                    <TileSvg tile={demoTile(3)} className="w-[26px] h-[36px]" />
                  </div>
                </div>
                <div className="rounded bg-black/30 p-3 border border-white/10">
                  <div className="font-bold text-white mb-1.5">刻子（コーツ）：同じ牌3枚</div>
                  <div className="flex gap-1">
                    <TileSvg tile={demoTile(33)} className="w-[26px] h-[36px]" />
                    <TileSvg tile={demoTile(33)} className="w-[26px] h-[36px]" />
                    <TileSvg tile={demoTile(33)} className="w-[26px] h-[36px]" />
                  </div>
                </div>
              </div>
            </section>

            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                2. 1ターンの流れと用語
              </h3>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>ツモと打牌：</strong>山から1枚引き（ツモ）、不要な1枚を河へ捨てます（打牌）。
                </li>
                <li>
                  <strong>聴牌（テンパイ）と向聴数（シャンテン）：</strong>
                  あと1枚でアガれる状態が<strong>聴牌</strong>、聴牌まであと何手かが<strong>向聴数</strong>です（例：2向聴＝あと2枚有効牌を引けば聴牌）。
                </li>
                <li>
                  <strong>ツモ和了とロン和了：</strong>自分で引いてアガるのが「ツモ」、他人の捨て牌でアガるのが「ロン」です。
                </li>
              </ul>
            </section>

            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                3. 鳴き（ポン・チー・カン）とリーチの違い
              </h3>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>門前（メンゼン）：</strong>まだ一度もポン・チー・明槓をしていない状態。手牌左上の「リーチ」はこの状態でのみ使えます。
                </li>
                <li>
                  <strong>ポン：</strong>誰が捨てた牌でも「同じ牌2枚」があれば3枚組にできます。
                </li>
                <li>
                  <strong>チー：</strong>自分の左隣（上家）の捨て牌で連番（例：3・4に5など）を作れます。
                </li>
                <li>
                  <strong>暗槓（あんかん）：</strong>
                  自分の手牌に同じ牌が4枚揃ったときに宣言できます。<strong>門前（リーチ可能）を維持したまま</strong>即座に新ドラ（槓ドラ）が1枚増え、嶺上牌を1枚補充します。リーチ中でも待ちや面子構成が変わらない牌なら暗槓できます。
                </li>
                <li>
                  <strong>明槓・加槓：</strong>
                  他家の捨て牌に同じ牌3枚を合わせる「明槓」や、ポン済みの3枚組に4枚目を加える「加槓」でもドラを増やせます（こちらは門前が崩れます）。
                </li>
                <li>
                  <strong>注意：</strong>ポン・チー・明槓をすると手が早く進みますが、<strong>リーチや門前限定の役が使えなくなります</strong>。役牌やタンヤオ等が付くときに鳴くのがコツです。
                </li>
              </ul>
            </section>

            <section className="rounded-md border border-[#d4ad58]/35 bg-[#13201b] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                4. ドラの見方とフリテン注意
              </h3>
              <div className="flex flex-wrap items-center gap-3 mb-2.5 text-xs">
                <div className="flex items-center gap-1.5 bg-black/30 px-2.5 py-1.5 rounded border border-white/10">
                  <span className="text-slate-300">表示牌</span>
                  <TileSvg tile={demoTile(12)} className="w-[24px] h-[34px]" />
                </div>
                <span className="text-[#f2cc6c] font-bold">→ 次の牌が実ドラ →</span>
                <div className="flex items-center gap-1.5 bg-black/30 px-2.5 py-1.5 rounded border border-[#e5b84b]/45">
                  <span className="text-[#f2cc6c] font-bold">ドラ</span>
                  <TileSvg tile={demoTile(13)} className="w-[24px] h-[34px]" />
                </div>
                <div className="flex items-center gap-1.5 bg-black/30 px-2.5 py-1.5 rounded border border-red-400/40">
                  <span className="text-red-300 font-bold">赤ドラ</span>
                  <TileSvg tile={demoTile(13, true)} className="w-[24px] h-[34px]" />
                </div>
              </div>
              <p className="text-xs sm:text-sm text-slate-200">
                ドラ1枚ごとに点数が+1翻増えますが、<strong>ドラだけではアガれません</strong>（リーチ・役牌・タンヤオ等の「役」が最低1つ必要）。また、自分の待ち牌を過去に捨てていると<strong>フリテン</strong>となりロンできません（ツモは可能）。
              </p>
            </section>

            <section className="rounded-md border border-[#d4ad58]/30 bg-[#101c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                5. 四人麻雀 採用ルール仕様（Mリーグ / 一般段位戦）
              </h3>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>半荘・順位点：</strong>
                  東南二風・25,000点持ち30,000点返し（Mリーグ：1位 +45.0 / 2位 +5.0 / 3位 -15.0 / 4位 -35.0、同点は起家優先）。
                </li>
                <li>
                  <strong>対局進行：</strong>
                  Mリーグはトビ終了なし・途中流局なし・頭ハネ。一般段位戦はトビ終了あり・ダブロン/トリロンあり・途中流局あり。
                </li>
                <li>
                  <strong>槓ドラ・赤ドラ：</strong>
                  赤ドラ3枚（5萬・5筒・5索各1枚）。暗槓は即めくり、明槓・加槓は打牌完了後めくり（嶺上開花時はツモ時点で有効）。
                </li>
                <li>
                  <strong>点数・役満・パオ：</strong>
                  切り上げ満貫あり・平和ツモあり・連風牌の雀頭は2符・大三元／大四喜のパオ（責任払い）あり。
                </li>
              </ul>
            </section>
          </>
        )}

        {tab === 'basics' && isSanma && (
          <>
            <section className="rounded-md border border-[#7de3cb]/35 bg-[#0e1f1c] p-4">
              <h3 className="text-base font-bold text-[#9ef3e0] mb-2">
                1. 使用牌（全108枚）とドラ折り返し
              </h3>
              <p className="text-xs sm:text-sm text-slate-200 mb-3">
                三人麻雀では<strong>二萬〜八萬（2m〜8m）を除いた27種×4枚＝全108枚</strong>を使用します。
                赤ドラは<strong>赤5筒・赤5索の2枚</strong>です。
              </p>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-1.5 bg-black/35 px-2.5 py-1.5 rounded border border-white/10">
                  <span className="text-slate-300">表示牌</span>
                  <TileSvg tile={demoTile(0)} className="w-[24px] h-[34px]" />
                </div>
                <span className="text-[#9ef3e0] font-bold">→ 三麻では九萬へ折り返し →</span>
                <div className="flex items-center gap-1.5 bg-black/35 px-2.5 py-1.5 rounded border border-[#e5b84b]/45">
                  <span className="text-[#f2cc6c] font-bold">実ドラ</span>
                  <TileSvg tile={demoTile(8)} className="w-[24px] h-[34px]" />
                </div>
                <div className="flex items-center gap-1.5 bg-black/35 px-2.5 py-1.5 rounded border border-red-400/40">
                  <span className="text-red-300 font-bold">赤ドラ</span>
                  <TileSvg tile={demoTile(13, true)} className="w-[24px] h-[34px]" />
                  <TileSvg tile={demoTile(22, true)} className="w-[24px] h-[34px]" />
                </div>
              </div>
            </section>

            <section className="rounded-md border border-[#d4ad58]/35 bg-[#13201b] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                2. 北抜きドラ（抜北）・オタ風・槍槓ロン
              </h3>
              <div className="flex items-center gap-2 mb-2.5 text-xs">
                <TileSvg tile={demoTile(30)} className="w-[24px] h-[34px]" />
                <span className="text-[#f5dfa3] font-semibold">
                  「北」を自番で抜く（Nキー / 抜北ボタン）と抜きドラ+1翻＆嶺上牌1枚補充
                </span>
              </div>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>門前維持＆重複ドラ：</strong>
                  抜北しても門前は崩れません。ドラ表示牌／裏ドラ表示牌が「西」のときは、抜いた北にもドラが重複加算されます。ただし抜きドラのみでは和了不可（1翻以上の役が必須）。
                </li>
                <li>
                  <strong>手牌に残した北はオタ風（客風）：</strong>
                  自風・場風にはならず0翻・0符（平和の雀頭にも使えます）。手牌に残しての小四喜・大四喜・字一色・国士無双は成立します。
                </li>
                <li>
                  <strong>北抜きへの槍槓ロン＆嶺上開花：</strong>
                  他家の抜北宣言に対して通常手・国士無双とも槍槓ロン（1翻・一発は非複合）できます。抜北の補充牌でツモ和了すると<strong>嶺上開花（1翻）</strong>が付きます。
                </li>
                <li>
                  <strong>立直中の抜北＆副次効果：</strong>
                  立直中はツモってきた北のみ抜北可（手出し不可）。抜北が発生すると全員の一発・天和・地和・ダブル立直・九種九牌の権利が消滅します。
                </li>
              </ul>
            </section>

            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                3. 鳴き・ツモ損・点数計算・本場・流局
              </h3>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>チー不可：</strong>ポン・暗槓・明槓・加槓・抜北は使用できます。
                </li>
                <li>
                  <strong>ツモ損あり（雀魂・天鳳準拠）：</strong>
                  親ツモは子2人から各「基本点×2」、子ツモは親から「基本点×2」＋子1人から「基本点×1」を受け取ります（北家分が差し引かれます）。ロン和了は四人麻雀と同額です。
                </li>
                <li>
                  <strong>本場・ノーテン罰符：</strong>
                  1本場につき200点（ツモは各+100点、ロンは+200点）。流局時のノーテン罰符は場2,000点（1人聴牌 +2,000/-1,000、2人聴牌 +1,000/-2,000）。
                </li>
                <li>
                  <strong>ダブロン・途中流局：</strong>
                  頭ハネなし（ダブロンあり・供託と本場は上家取り）。九種九牌・四槓散了あり、四風連打なし、三家立直は続行します。
                </li>
              </ul>
            </section>

            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">
                4. 局進行・持ち点・終局精算
              </h3>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>3局周回（西入なし）：</strong>東風戦は東1〜東3局、半荘戦は南3局（オーラス）まで。立直は残山3枚以上で宣言できます。
                </li>
                <li>
                  <strong>持ち点・順位点：</strong>
                  35,000点持ち・40,000点返し（総点105,000点）。ウマ +20 / 0 / -20、オカ+15.0（1位実質+35.0）、同点は起家優先、トビ（0点未満）終了あり。
                </li>
              </ul>
            </section>
          </>
        )}

        {tab === 'yaku' && (
          <div className="flex flex-col gap-4">
            {isSanma && (
              <div className="rounded-md border border-[#7de3cb]/35 bg-[#0e1f1c] p-3.5 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TileSvg tile={demoTile(30)} className="w-[22px] h-[30px]" />
                    <span className="text-xs sm:text-sm font-bold text-[#9ef3e0]">
                      三麻固有：抜きドラ（北抜き +1翻）・北抜き槍槓ロン（1翻）・嶺上開花（1翻）
                    </span>
                  </div>
                  <div
                    className="inline-flex items-center gap-1 p-0.5 rounded bg-black/35 border border-white/15"
                    role="group"
                    aria-label="三麻役表示フィルタ"
                  >
                    <button
                      type="button"
                      data-testid="sanma-yaku-filter-playable"
                      aria-pressed={sanmaYakuFilter === 'playable'}
                      onClick={() => setSanmaYakuFilter('playable')}
                      className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                        sanmaYakuFilter === 'playable'
                          ? 'bg-[#9ef3e0] text-[#071916]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      成立する役のみ
                    </button>
                    <button
                      type="button"
                      data-testid="sanma-yaku-filter-all"
                      aria-pressed={sanmaYakuFilter === 'all'}
                      onClick={() => setSanmaYakuFilter('all')}
                      className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                        sanmaYakuFilter === 'all'
                          ? 'bg-[#9ef3e0] text-[#071916]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      差分も含めて表示
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[#ccece4] leading-relaxed">
                  ※三人麻雀は公式標準役のみ採用（ローカル役なし）。2〜8萬除外に伴い「三色同順」は不成立、牌姿サンプルは三麻で使用する牌のみで表示しています。
                </p>
              </div>
            )}

            {YAKU_SECTIONS.map((sec) => {
              const visibleItems = isSanma && sanmaYakuFilter === 'playable'
                ? sec.items.filter((item) => !item.sanmaUnavailable)
                : sec.items;
              if (visibleItems.length === 0) return null;
              return (
                <section key={sec.title} className="flex flex-col gap-2.5">
                  <h3 className="text-sm font-bold text-[#f2cc6c] border-b border-white/10 pb-1">
                    {sec.title}
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {visibleItems.map((item) => {
                      const tilesToShow =
                        isSanma && item.sampleSanma ? item.sampleSanma : item.sample;
                      const unavailable = isSanma && Boolean(item.sanmaUnavailable);
                      return (
                        <div
                          key={item.name}
                          className={`rounded-md border p-3 flex flex-col justify-between gap-2 ${
                            unavailable
                              ? 'border-rose-400/35 bg-[#1b1214]/85 opacity-80'
                              : 'border-white/10 bg-[#111c18]'
                          }`}
                        >
                          <div>
                            <div className="flex items-baseline justify-between gap-2 mb-1">
                              <span
                                className={`font-bold text-sm ${
                                  unavailable ? 'text-rose-200 line-through' : 'text-white'
                                }`}
                              >
                                {item.name}
                              </span>
                              <span
                                className={`text-xs font-score font-bold whitespace-nowrap ${
                                  unavailable ? 'text-rose-300' : 'text-[#f2cc6c]'
                                }`}
                              >
                                {unavailable ? '三麻不成立' : `${item.han} · ${item.reading}`}
                              </span>
                            </div>
                            <p className="text-xs text-slate-300 leading-relaxed">{item.desc}</p>
                            {isSanma && item.sanmaNote && (
                              <p
                                className={`mt-1.5 text-[11px] leading-snug font-medium ${
                                  unavailable ? 'text-rose-300' : 'text-[#9ef3e0]'
                                }`}
                              >
                                {item.sanmaNote}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-0.5 pt-1 border-t border-white/10">
                            {tilesToShow.map((t, idx) => (
                              <TileSvg
                                key={`${item.name}-${idx}`}
                                tile={t}
                                className="w-[21px] h-[30px]"
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {tab === 'controls' && (
          <div className="flex flex-col gap-3">
            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">マウス・キーボード操作</h3>
              <table className="w-full text-xs sm:text-sm border-collapse">
                <tbody>
                  <tr className="border-b border-white/10">
                    <td className="py-2 font-bold text-white w-44">手牌をクリック</td>
                    <td className="py-2 text-slate-300">
                      自分の手番に立体手牌をクリックして打牌（「2クリック」ONで1回目選択・2回目確定）
                    </td>
                  </tr>
                  <tr className="border-b border-white/10">
                    <td className="py-2 font-bold text-white">← / → キー ＋ Enter</td>
                    <td className="py-2 text-slate-300">
                      手牌のカーソル移動と打牌確定（移動しながら向聴数や待ちを確認できます）
                    </td>
                  </tr>
                  <tr className="border-b border-white/10">
                    <td className="py-2 font-bold text-white">V キー / 視点ボタン</td>
                    <td className="py-2 text-slate-300">
                      標準卓上 → 手牌立体（拡大） → 俯瞰（河や他家の見渡し）を切り替え
                    </td>
                  </tr>
                  <tr className="border-b border-white/10">
                    <td className="py-2 font-bold text-white">? キー / ルール・役ボタン</td>
                    <td className="py-2 text-slate-300">いつでもこのルール・役一覧ガイドを開閉</td>
                  </tr>
                  <tr className="border-b border-white/10">
                    <td className="py-2 font-bold text-white">K キー / N キー</td>
                    <td className="py-2 text-slate-300">
                      K：暗槓・加槓を実行、N：三人麻雀での抜北（北抜きドラ）を実行
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-bold text-white">P / Esc · M キー</td>
                    <td className="py-2 text-slate-300">P/Esc：ポーズメニュー、M：効果音のミュート切替</td>
                  </tr>
                </tbody>
              </table>
            </section>

            <section className="rounded-md border border-white/10 bg-[#111c18] p-4">
              <h3 className="text-base font-bold text-[#f2cc6c] mb-2">右上アシスト・自動化トグル</h3>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-200 list-disc pl-5">
                <li>
                  <strong>アシスト（標準ON）：</strong>
                  手牌にカーソルを合わせたときに「牌の名前・ドラ該当・切った後の向聴数／待ち牌」や、ポン・チー・リーチ等の解説を表示します。
                </li>
                <li>
                  <strong>鳴きなし：</strong>ロン以外のポン・チー・カン確認を自動パスします（北抜き槍槓ロンは自動でパスされません）。
                </li>
                <li>
                  <strong>ツモ切り：</strong>引いてきた牌を自動でそのまま捨てます（三麻で北を引いた場合は抜北選択のため一旦停止します）。
                </li>
                <li>
                  <strong>2クリック：</strong>誤打牌を防ぎ、1回目で牌を持ち上げて確認・2回目で捨てます。
                </li>
              </ul>
            </section>
          </div>
        )}
      </div>
    </ModalShell>
  );
};
