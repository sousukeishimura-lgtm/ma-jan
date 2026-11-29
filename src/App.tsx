import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GameMode,
  GameState,
  RoundResult,
  Tile,
  calcShanten,
  createGameState,
  getDoraIndicators,
  getRoundLabel,
  getWaitingTiles,
  idToLabel,
  isDiscardFuriten,
  isTileDora,
  splitPlayerHand,
  startNewRound,
  tileToLabel,
  toCounts,
} from './mahjong/rules';
import {
  ClaimAction,
  DiscardFeedback,
  PracticeSessionStats,
  RecommendationResult,
  SelfAction,
  SourceWorldPos,
  WaitPopupInfo,
  computeWaitDetails,
  evaluateDiscardFeedback,
  getVisibleCounts,
  recommendDiscard,
} from './mahjong/advisor';
import {
  GameEngine,
  HumanPromptPayload,
  LocalStats,
  MatchTempo,
  RenderExtra,
  VisualEvent,
  audio,
  getTempoDelayMs,
  loadPrefs,
  loadStats,
  recordGameStats,
  savePrefs,
} from './mahjong/runtime';
import {
  CameraPreset,
  HumanHandInteractionState,
  MahjongScene3D,
} from './renderer3d/MahjongScene3D';
import { PlayingHud, TitleOverlay } from './components/GameHud';
import {
  GameOverModal,
  PauseModal,
  RoundResultModal,
  StatsModal,
  WinCinematicOverlay,
} from './components/GameOverlays';
import {
  CutInEvent,
  CutInKind,
  DebugWinScenarioKey,
  buildCutInEvent,
  createDebugWinResult,
  detectReducedMotion,
  nextVfxEventId,
  resolveCutInDurationMs,
} from './mahjong/vfx';
import { RulesModal } from './components/RulesModal';
import { PracticeModeModal } from './components/PracticeModal';

type AppScreenState = 'title' | 'playing' | 'paused' | 'gameover';

interface MjVfxDebugApi {
  triggerCutIn: (
    kind: 'riichi' | 'double_riichi' | 'ron' | 'multi_ron' | 'tsumo' | 'call',
    seat?: number,
    holdMs?: number,
  ) => void;
  triggerWin: (scenario: DebugWinScenarioKey, options?: { riichi?: boolean }) => void;
  clear: () => void;
}

declare global {
  interface Window {
    __mjVfxDebug?: MjVfxDebugApi;
  }
}

const CAMERA_ORDER: CameraPreset[] = ['standard', 'closeup', 'overhead'];

function computeHoverFeedback(
  st: GameState,
  tile: Tile,
  assistOn: boolean,
  simulateRiichi: boolean,
): { waitPopup: WaitPopupInfo | null; tooltipText: string } {
  const player = st.players[0];
  const subHand = player.hand.filter((t) => t.uid !== tile.uid);
  if (subHand.length !== 13 - 3 * player.melds.length) {
    return { waitPopup: null, tooltipText: '' };
  }

  const waitPopup = computeWaitDetails(st, 0, subHand, {
    mode: 'discard_preview',
    discardTile: tile,
    simulateRiichi,
  });
  if (waitPopup) {
    return { waitPopup, tooltipText: '' };
  }

  if (!assistOn) return { waitPopup: null, tooltipText: '' };
  const isDoraTile = isTileDora(tile, getDoraIndicators(st));
  const doraTag = tile.isRed ? ' [赤ドラ]' : isDoraTile ? ' [ドラ]' : '';
  const sh = calcShanten(toCounts(subHand), player.melds.length);
  return {
    waitPopup: null,
    tooltipText: `${tileToLabel(tile)}${doraTag} · 切ると ${sh}向聴（あと${sh}手で聴牌）`,
  };
}

export default function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<MahjongScene3D | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const stateRef = useRef<GameState | null>(null);

  const [screen, setScreen] = useState<AppScreenState>('title');
  const screenRef = useRef<AppScreenState>('title');

  const [mode, setMode] = useState<GameMode>('hanchan');
  const [aiLevel, setAiLevel] = useState<number>(3);
  const modeRef = useRef<GameMode>('hanchan');
  const aiLevelRef = useRef<number>(3);

  const [gameState, setGameState] = useState<GameState | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const [waitTooltipText, setWaitTooltipText] = useState('');
  const [hoverWaitPopup, setHoverWaitPopup] = useState<WaitPopupInfo | null>(null);
  const [hoveredTableTile, setHoveredTableTile] = useState<{
    tileId: number;
    visibleCount: number;
    remaining: number;
  } | null>(null);
  const [scoreDisplayMode, setScoreDisplayMode] = useState<'absolute' | 'diff'>('absolute');
  const [cutInEvent, setCutInEvent] = useState<CutInEvent | null>(null);
  const cutInTimerRef = useRef<number | null>(null);
  const activeCutInIdRef = useRef<number>(0);
  const [roundSplash, setRoundSplash] = useState<{ label: string; sub: string } | null>(null);
  const roundSplashTimerRef = useRef<number | null>(null);

  const [activePrompt, setActivePrompt] = useState<HumanPromptPayload | null>(null);
  const activePromptRef = useRef<HumanPromptPayload | null>(null);
  const promptResolveRef = useRef<((action: SelfAction | ClaimAction) => void) | null>(null);

  const [riichiSelectMode, setRiichiSelectMode] = useState(false);
  const riichiSelectRef = useRef(false);

  const selectedUidRef = useRef(-1);
  const focusedIndexRef = useRef(-1);

  const [subChoices, setSubChoices] = useState<{
    type: 'chi' | 'pon';
    candidates: Tile[][];
  } | null>(null);

  const [roundResultModal, setRoundResultModal] = useState<{
    state: GameState;
    result: RoundResult;
    resolve: () => void;
  } | null>(null);

  const [winCinematic, setWinCinematic] = useState<{
    id: number;
    state: GameState;
    result: RoundResult & { type: 'win' };
    unifiedSingleWin: boolean;
    resolve: () => void;
  } | null>(null);

  const [recommendation, setRecommendation] = useState<RecommendationResult | null>(null);
  const recommendationRef = useRef<RecommendationResult | null>(null);

  const [showStats, setShowStats] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showPractice, setShowPractice] = useState(false);
  const showRulesRef = useRef(false);
  const showPracticeRef = useRef(false);
  const [isPracticeMatch, setIsPracticeMatch] = useState(false);
  const isPracticeMatchRef = useRef(false);
  const [lastDiscardFeedback, setLastDiscardFeedback] = useState<DiscardFeedback | null>(null);
  const [practiceStats, setPracticeStats] = useState<PracticeSessionStats>({
    totalDiscards: 0,
    optimalCount: 0,
    goodCount: 0,
    totalUkeireLoss: 0,
  });
  const [stats, setStats] = useState<LocalStats>(() => loadStats());
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('standard');

  const initialPrefs = useRef(loadPrefs());
  const [volume, setVolume] = useState<number>(initialPrefs.current.volume);
  const [muted, setMuted] = useState<boolean>(initialPrefs.current.muted);
  const [tempo, setTempo] = useState<MatchTempo>(initialPrefs.current.tempo);
  const tempoRef = useRef<MatchTempo>(initialPrefs.current.tempo);

  // Standard matches start clean (Assist OFF by default); Practice matches enable Assist ON
  const [assistEnabled, setAssistEnabled] = useState(false);
  const [noCall, setNoCall] = useState(false);
  const [autoTsumogiri, setAutoTsumogiri] = useState(false);
  const [twoClick, setTwoClick] = useState(false);
  const assistEnabledRef = useRef(false);
  const noCallRef = useRef(false);
  const autoTsumogiriRef = useRef(false);
  const twoClickRef = useRef(false);

  const [webglError, setWebglError] = useState<string | null>(null);

  // Sync refs & document.body.dataset
  useEffect(() => {
    screenRef.current = screen;
    document.body.dataset.state = screen;
  }, [screen]);

  useEffect(() => {
    if (!gameState) return;
    document.body.dataset.humanHandCount = String(gameState.players[0].hand.length);
    document.body.dataset.humanRiverCount = String(gameState.players[0].discards.length);
  }, [gameState, renderTick]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    aiLevelRef.current = aiLevel;
  }, [aiLevel]);

  useEffect(() => {
    assistEnabledRef.current = assistEnabled;
  }, [assistEnabled]);

  useEffect(() => {
    showRulesRef.current = showRules;
  }, [showRules]);

  useEffect(() => {
    showPracticeRef.current = showPractice;
  }, [showPractice]);

  useEffect(() => {
    isPracticeMatchRef.current = isPracticeMatch;
  }, [isPracticeMatch]);

  useEffect(() => {
    noCallRef.current = noCall;
  }, [noCall]);

  useEffect(() => {
    autoTsumogiriRef.current = autoTsumogiri;
  }, [autoTsumogiri]);

  useEffect(() => {
    twoClickRef.current = twoClick;
  }, [twoClick]);

  useEffect(() => {
    tempoRef.current = tempo;
    audio.setVolume(volume);
    audio.setMuted(muted);
  }, [volume, muted, tempo]);

  // Push current human hand interaction state to the 3D scene
  const syncInteractionTo3D = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const prompt = activePromptRef.current;
    const canDiscard = prompt?.type === 'self';
    const allowedUids = new Set<number>();
    if (canDiscard && prompt) {
      const pool = riichiSelectRef.current
        ? prompt.legal.riichiDiscards
        : prompt.legal.discards;
      for (let i = 0; i < pool.length; i++) allowedUids.add(pool[i].uid);
    }
    const inter: HumanHandInteractionState = {
      canDiscard,
      allowedUids,
      riichiSelectMode: riichiSelectRef.current,
      selectedUid: selectedUidRef.current,
      focusedIndex: focusedIndexRef.current,
      recommendedUid: assistEnabledRef.current ? recommendationRef.current?.tile.uid : undefined,
    };
    scene.setInteractionState(inter);
  }, []);

  const resolveHumanPrompt = useCallback(
    (action: SelfAction | ClaimAction) => {
      const r = promptResolveRef.current;
      if (!r) return;

      // Capture post-discard efficiency & reason feedback during Practice Match
      const curSt = stateRef.current;
      const curPrompt = activePromptRef.current;
      if (
        isPracticeMatchRef.current &&
        curSt &&
        curPrompt?.type === 'self' &&
        (action.type === 'discard' || action.type === 'riichi')
      ) {
        const pool =
          action.type === 'riichi' ? curPrompt.legal.riichiDiscards : curPrompt.legal.discards;
        const distinctIds = new Set(pool.map((t) => t.id));
        if (distinctIds.size >= 2) {
          const fb = evaluateDiscardFeedback(curSt, action.tile, 0, pool);
          if (fb) {
            setLastDiscardFeedback(fb);
            setPracticeStats((prev) => ({
              totalDiscards: prev.totalDiscards + 1,
              optimalCount: prev.optimalCount + (fb.grade === 'optimal' ? 1 : 0),
              goodCount: prev.goodCount + (fb.grade === 'good' ? 1 : 0),
              totalUkeireLoss: prev.totalUkeireLoss + fb.ukeireLoss,
            }));
          }
        }
      }

      promptResolveRef.current = null;
      activePromptRef.current = null;
      riichiSelectRef.current = false;
      selectedUidRef.current = -1;
      focusedIndexRef.current = -1;
      recommendationRef.current = null;

      setActivePrompt(null);
      setRiichiSelectMode(false);
      setSubChoices(null);
      setWaitTooltipText('');
      setHoverWaitPopup(null);
      setHoveredTableTile(null);
      setRecommendation(null);
      sceneRef.current?.setHighlightTileId(-1);
      syncInteractionTo3D();
      r(action);
    },
    [syncInteractionTo3D],
  );

  const handle3DTileHover = useCallback((tile: Tile | null) => {
    const st = stateRef.current;
    const prompt = activePromptRef.current;
    if (!tile || !st || prompt?.type !== 'self') {
      setWaitTooltipText('');
      setHoverWaitPopup(null);
      return;
    }
    const pool = riichiSelectRef.current
      ? prompt.legal.riichiDiscards
      : prompt.legal.discards;
    const isAllowed = pool.some((t) => t.uid === tile.uid);
    if (isAllowed) {
      const fb = computeHoverFeedback(st, tile, assistEnabledRef.current, riichiSelectRef.current);
      setHoverWaitPopup(fb.waitPopup);
      setWaitTooltipText(fb.tooltipText);
    } else {
      setHoverWaitPopup(null);
      setWaitTooltipText('');
    }
  }, []);

  const handle3DTableTileHover = useCallback((tileId: number | null) => {
    const st = stateRef.current;
    if (tileId === null || tileId < 0 || !st || screenRef.current !== 'playing') {
      setHoveredTableTile(null);
      return;
    }
    const vis = getVisibleCounts(st, 0);
    const visibleCount = vis[tileId];
    setHoveredTableTile({
      tileId,
      visibleCount,
      remaining: Math.max(0, 4 - visibleCount),
    });
  }, []);

  const handle3DTileClick = useCallback(
    (tile: Tile, worldPos: SourceWorldPos) => {
      if (screenRef.current !== 'playing') return;
      const prompt = activePromptRef.current;
      const st = stateRef.current;
      if (!prompt || prompt.type !== 'self' || !st) return;

      const pool = riichiSelectRef.current
        ? prompt.legal.riichiDiscards
        : prompt.legal.discards;
      if (!pool.some((t) => t.uid === tile.uid)) return;

      if (twoClickRef.current && selectedUidRef.current !== tile.uid) {
        selectedUidRef.current = tile.uid;
        const fb = computeHoverFeedback(st, tile, assistEnabledRef.current, riichiSelectRef.current);
        setHoverWaitPopup(fb.waitPopup);
        setWaitTooltipText(fb.tooltipText);
        syncInteractionTo3D();
        return;
      }

      resolveHumanPrompt({
        type: riichiSelectRef.current ? 'riichi' : 'discard',
        tile,
        sourceWorldPos: worldPos,
      });
    },
    [resolveHumanPrompt, syncInteractionTo3D],
  );

  // Store latest pointer handlers in refs so Three.js mounts strictly once
  const hoverCbRef = useRef(handle3DTileHover);
  const hoverTableCbRef = useRef(handle3DTableTileHover);
  const clickCbRef = useRef(handle3DTileClick);
  hoverCbRef.current = handle3DTileHover;
  hoverTableCbRef.current = handle3DTableTileHover;
  clickCbRef.current = handle3DTileClick;

  const resetAllVfx = useCallback(() => {
    if (cutInTimerRef.current !== null) {
      window.clearTimeout(cutInTimerRef.current);
      cutInTimerRef.current = null;
    }
    if (roundSplashTimerRef.current !== null) {
      window.clearTimeout(roundSplashTimerRef.current);
      roundSplashTimerRef.current = null;
    }
    activeCutInIdRef.current = 0;
    setCutInEvent(null);
    setRoundSplash(null);
    sceneRef.current?.resetAllVfx();
    audio.stopCinematicSfx();
  }, []);

  const startNewGame = useCallback(
    (opts?: { practice?: boolean; practiceMode?: GameMode; practiceAiLevel?: number }) => {
      if (engineRef.current) {
        engineRef.current.stop();
      }
      resetAllVfx();

      const practice = opts?.practice ?? false;
      const runMode = opts?.practiceMode ?? modeRef.current;
      const runAiLevel = opts?.practiceAiLevel ?? aiLevelRef.current;

      promptResolveRef.current = null;
      activePromptRef.current = null;
      riichiSelectRef.current = false;
      selectedUidRef.current = -1;
      focusedIndexRef.current = -1;
      isPracticeMatchRef.current = practice;

      setIsPracticeMatch(practice);
      setLastDiscardFeedback(null);
      setPracticeStats({
        totalDiscards: 0,
        optimalCount: 0,
        goodCount: 0,
        totalUkeireLoss: 0,
      });
      setAssistEnabled(practice);
      assistEnabledRef.current = practice;

      setActivePrompt(null);
      setRiichiSelectMode(false);
      setSubChoices(null);
      setWaitTooltipText('');
      setHoverWaitPopup(null);
      setHoveredTableTile(null);
      setRoundResultModal(null);
      setWinCinematic(null);
      setRecommendation(null);
      recommendationRef.current = null;
      setShowStats(false);
      setShowPractice(false);

      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      const st = createGameState({
        rules: { mode: runMode },
        aiLevel: runAiLevel,
        names: ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'],
      });
      stateRef.current = st;
      setGameState(st);
      setScreen('playing');
      screenRef.current = 'playing';
      document.body.dataset.state = 'playing';
      sceneRef.current?.setMode('playing');
      sceneRef.current?.setTempo(tempoRef.current);

      const engine = new GameEngine(st, {
        cpuDelayMs: getTempoDelayMs(tempoRef.current),
        isNoCallMode: () => noCallRef.current,
        isAutoTsumogiri: () => autoTsumogiriRef.current,
        isPaused: () => screenRef.current === 'paused',
        onRender: (curState: GameState, extra: RenderExtra) => {
          stateRef.current = curState;
          sceneRef.current?.syncState(curState, extra);
          syncInteractionTo3D();

          if (extra.event === 'round_start') {
            audio.playRoundStart();
            if (roundSplashTimerRef.current !== null) {
              window.clearTimeout(roundSplashTimerRef.current);
            }
            setRoundSplash({
              label: getRoundLabel(curState),
              sub: `${curState.honba}本場 · 供託 ${curState.riichiSticks}`,
            });
            roundSplashTimerRef.current = window.setTimeout(() => {
              setRoundSplash(null);
              roundSplashTimerRef.current = null;
            }, 980);
          }
          setRenderTick((t) => t + 1);
        },
        onAnimate: async (event: VisualEvent, signal: AbortSignal | null) => {
          const reduced = detectReducedMotion();
          const playerNames = (stateRef.current?.players ?? st.players).map((p) => p.name);
          const waitFallback = (ms: number) =>
            new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              const t = window.setTimeout(resolve, ms);
              signal?.addEventListener(
                'abort',
                () => {
                  window.clearTimeout(t);
                  resolve();
                },
                { once: true },
              );
            });

          if (event.type === 'riichi_declare') {
            if (cutInTimerRef.current !== null) {
              window.clearTimeout(cutInTimerRef.current);
              cutInTimerRef.current = null;
            }
            const ev = buildCutInEvent({
              kind: 'riichi',
              label: 'リーチ',
              seat: event.seat,
              playerNames,
              tempo: tempoRef.current,
              reducedMotion: reduced,
              isDoubleRiichi: event.isDoubleRiichi,
            });
            activeCutInIdRef.current = ev.id;
            setCutInEvent(ev);
            cutInTimerRef.current = window.setTimeout(() => {
              if (activeCutInIdRef.current === ev.id) {
                setCutInEvent(null);
              }
              cutInTimerRef.current = null;
            }, ev.durationMs);

            if (sceneRef.current?.enabled) {
              await sceneRef.current.animateEvent(event, signal);
            } else {
              audio.playRiichiDeclare(!!event.isDoubleRiichi);
              await waitFallback(reduced ? 240 : tempoRef.current === 'fast' ? 210 : 340);
            }
            return;
          }

          if (event.type === 'call_banner') {
            if (cutInTimerRef.current !== null) {
              window.clearTimeout(cutInTimerRef.current);
              cutInTimerRef.current = null;
            }
            const kind: CutInKind =
              event.label === 'ロン' ? 'ron' : event.label === 'ツモ' ? 'tsumo' : 'call';
            const ev = buildCutInEvent({
              kind,
              label: event.label,
              seat: event.seat,
              seats: event.seats,
              playerNames,
              tempo: tempoRef.current,
              reducedMotion: reduced,
            });
            activeCutInIdRef.current = ev.id;
            setCutInEvent(ev);

            if (sceneRef.current?.enabled) {
              await sceneRef.current.animateEvent(event, signal);
            } else {
              if (kind === 'ron' || kind === 'tsumo') {
                const winSeats = event.seats && event.seats.length > 0 ? event.seats : [event.seat];
                const isDealIn =
                  kind === 'ron' &&
                  !winSeats.includes(0) &&
                  stateRef.current?.lastDiscard?.seat === 0;
                audio.playWinImpact(kind, isDealIn);
              } else {
                audio.playCall();
              }
              await waitFallback(resolveCutInDurationMs(kind, tempoRef.current, reduced));
            }
            if (activeCutInIdRef.current === ev.id) {
              setCutInEvent(null);
            }
            return;
          }

          if (sceneRef.current?.enabled) {
            await sceneRef.current.animateEvent(event, signal);
          } else if (event.type === 'discard') {
            audio.playDiscard();
          } else if (event.type === 'riichi') {
            audio.playRiichi();
          }
        },
        onCancelAnimations: () => {
          resetAllVfx();
        },
        onHumanPrompt: (
          curState: GameState,
          prompt: HumanPromptPayload,
          resolve: (action: SelfAction | ClaimAction) => void,
        ) => {
          stateRef.current = curState;
          activePromptRef.current = prompt;
          promptResolveRef.current = resolve;
          riichiSelectRef.current = false;
          selectedUidRef.current = -1;
          focusedIndexRef.current = -1;

          setActivePrompt(prompt);
          setRiichiSelectMode(false);
          setSubChoices(null);

          if (prompt.type === 'self') {
            if (assistEnabledRef.current) {
              const rec = recommendDiscard(curState, 0, prompt.legal.discards);
              recommendationRef.current = rec;
              setRecommendation(rec);
            } else {
              recommendationRef.current = null;
              setRecommendation(null);
            }
          } else {
            recommendationRef.current = null;
            setRecommendation(null);
          }

          sceneRef.current?.syncState(curState, { prompt: prompt.type });
          syncInteractionTo3D();
          setRenderTick((t) => t + 1);
        },
        onRoundEnd: (curState: GameState, result: RoundResult) => {
          return new Promise<void>((resolve) => {
            if (result.type === 'win') {
              const singleWin = result.winners.length === 1;
              setWinCinematic({
                id: nextVfxEventId(),
                state: curState,
                result,
                unifiedSingleWin: singleWin,
                resolve: () => {
                  setWinCinematic(null);
                  if (singleWin) {
                    resolve();
                  } else {
                    setRoundResultModal({ state: curState, result, resolve });
                  }
                },
              });
            } else {
              setRoundResultModal({ state: curState, result, resolve });
            }
          });
        },
        onGameEnd: (curState: GameState) => {
          if (!isPracticeMatchRef.current) {
            const updated = recordGameStats(curState);
            setStats(updated);
          }
          setScreen('gameover');
          screenRef.current = 'gameover';
          document.body.dataset.state = 'gameover';
        },
      });

      engineRef.current = engine;
      void engine.runGame().catch(() => {
        // engine aborted or terminated cleanly
      });
    },
    [resetAllVfx, syncInteractionTo3D],
  );

  // Mount Three.js scene ONCE
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const scene = new MahjongScene3D(host, {
      onHoverTile: (tile) => hoverCbRef.current(tile),
      onHoverTableTile: (tileId) => hoverTableCbRef.current(tileId),
      onClickTile: (tile, pos) => clickCbRef.current(tile, pos),
      onFallback: (reason) => setWebglError(reason),
    });
    sceneRef.current = scene;

    // Seed a live 3D preview hand on the table for the Title Screen centerpiece
    const preview = createGameState({
      seed: 20261124,
      rules: { mode: 'hanchan' },
      names: ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'],
    });
    startNewRound(preview);
    // Give seat 0 a 14th drawn tile for showcase symmetry
    const extraDraw = preview.wall[preview.drawCursor++];
    preview.players[0].drawnTile = extraDraw;
    preview.players[0].hand.push(extraDraw);
    stateRef.current = preview;
    setGameState(preview);
    scene.syncState(preview, { event: 'round_start' });

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      window.setTimeout(() => {
        startNewGame();
      }, 20);
    }

    if (params.get('vfxDebug') === '1') {
      window.__mjVfxDebug = {
        triggerCutIn: (kind, seat = 0, holdMs) => {
          const curSt = stateRef.current;
          const names = curSt ? curSt.players.map((p) => p.name) : ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'];
          const reduced = detectReducedMotion();
          if (cutInTimerRef.current !== null) {
            window.clearTimeout(cutInTimerRef.current);
            cutInTimerRef.current = null;
          }
          const isRiichi = kind === 'riichi' || kind === 'double_riichi';
          const isMultiRon = kind === 'multi_ron';
          const cutKind: CutInKind = isRiichi
            ? 'riichi'
            : kind === 'ron' || isMultiRon
              ? 'ron'
              : kind === 'tsumo'
                ? 'tsumo'
                : 'call';
          const label = isRiichi
            ? 'リーチ'
            : cutKind === 'ron'
              ? 'ロン'
              : cutKind === 'tsumo'
                ? 'ツモ'
                : 'ポン';
          const ev = buildCutInEvent({
            kind: cutKind,
            label,
            seat,
            seats: isMultiRon ? [0, 1] : undefined,
            playerNames: names,
            tempo: tempoRef.current,
            reducedMotion: reduced,
            isDoubleRiichi: kind === 'double_riichi',
          });
          if (typeof holdMs === 'number' && holdMs > 0) {
            ev.durationMs = holdMs;
          }
          activeCutInIdRef.current = ev.id;
          setCutInEvent(ev);
          sceneRef.current?.triggerCutInVfx(
            cutKind === 'riichi' ? 'riichi_confirm' : cutKind,
            seat,
            {
              isDoubleRiichi: kind === 'double_riichi',
              isDealIn: cutKind === 'ron' && seat !== 0,
              reducedMotion: reduced,
            },
          );
          cutInTimerRef.current = window.setTimeout(() => {
            if (activeCutInIdRef.current === ev.id) {
              setCutInEvent(null);
            }
            cutInTimerRef.current = null;
          }, ev.durationMs);
        },
        triggerWin: (scenario, options) => {
          const baseSt = stateRef.current;
          if (!baseSt) return;
          const debugResult = createDebugWinResult(scenario, baseSt);
          const clonedState: GameState = {
            ...baseSt,
            players: baseSt.players.map((p, idx) => ({
              ...p,
              isRiichi:
                options?.riichi && debugResult.winners.some((w) => w.seat === idx)
                  ? true
                  : p.isRiichi,
            })),
          };
          setWinCinematic({
            id: nextVfxEventId(),
            state: clonedState,
            result: debugResult,
            unifiedSingleWin: debugResult.winners.length === 1,
            resolve: () => {
              setWinCinematic(null);
            },
          });
        },
        clear: () => {
          resetAllVfx();
          setWinCinematic(null);
        },
      };
    }

    return () => {
      if (window.__mjVfxDebug) {
        delete window.__mjVfxDebug;
      }
      resetAllVfx();
      engineRef.current?.stop();
      scene.dispose();
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cycleCamera = useCallback(() => {
    setCameraPreset((prev) => {
      const next = CAMERA_ORDER[(CAMERA_ORDER.indexOf(prev) + 1) % CAMERA_ORDER.length];
      sceneRef.current?.setCameraPreset(next);
      return next;
    });
  }, []);

  const toggleMute = useCallback(() => {
    const next = !audio.isMuted();
    audio.setMuted(next);
    setMuted(next);
    savePrefs({ muted: next });
  }, []);

  const handleChangeVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    const shouldMute = clamped <= 0.001;
    audio.setVolume(clamped);
    audio.setMuted(shouldMute);
    setVolume(clamped);
    setMuted(shouldMute);
    savePrefs({ volume: clamped, muted: shouldMute });
  }, []);

  const handleChangeTempo = useCallback((nextTempo: MatchTempo) => {
    tempoRef.current = nextTempo;
    setTempo(nextTempo);
    engineRef.current?.setTempo(nextTempo);
    sceneRef.current?.setTempo(nextTempo);
    savePrefs({ tempo: nextTempo });
  }, []);

  const toggleNoCall = useCallback(
    (v: boolean) => {
      setNoCall(v);
      noCallRef.current = v;
      if (
        v &&
        activePromptRef.current?.type === 'claim' &&
        !activePromptRef.current.options.canRon
      ) {
        resolveHumanPrompt({ type: 'pass' });
      }
    },
    [resolveHumanPrompt],
  );

  const toggleRiichiSelect = useCallback(
    (val: boolean) => {
      riichiSelectRef.current = val;
      selectedUidRef.current = -1;
      setRiichiSelectMode(val);
      setHoverWaitPopup(null);
      setWaitTooltipText('');
      syncInteractionTo3D();
    },
    [syncInteractionTo3D],
  );

  const returnToTitle = useCallback(() => {
    engineRef.current?.stop();
    resetAllVfx();
    setRoundResultModal(null);
    setWinCinematic(null);
    setRecommendation(null);
    recommendationRef.current = null;
    setActivePrompt(null);
    activePromptRef.current = null;
    setHoverWaitPopup(null);
    setHoveredTableTile(null);
    setIsPracticeMatch(false);
    isPracticeMatchRef.current = false;
    setLastDiscardFeedback(null);
    setScreen('title');
    screenRef.current = 'title';
    document.body.dataset.state = 'title';
    sceneRef.current?.setMode('title');
  }, [resetAllVfx]);

  // Global keyboard bindings (Enter/Space on Title, P/Esc Pause, V Camera, M Mute, Arrow keys + Enter for 3D hand)
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.target instanceof HTMLInputElement ||
        ev.target instanceof HTMLSelectElement ||
        ev.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if (winCinematic) {
        return;
      }

      if (ev.key === '?' || (ev.key === '/' && ev.shiftKey) || ev.key === 'F1') {
        ev.preventDefault();
        setShowRules((v) => !v);
        return;
      }

      if (ev.key === 'Escape' && showPracticeRef.current) {
        ev.preventDefault();
        setShowPractice(false);
        return;
      }

      if (ev.key === 'Escape' && showRulesRef.current) {
        ev.preventDefault();
        setShowRules(false);
        return;
      }

      if (screenRef.current === 'title') {
        if (
          (ev.key === 'Enter' || ev.key === ' ') &&
          !showStats &&
          !showRulesRef.current &&
          !showPracticeRef.current
        ) {
          ev.preventDefault();
          startNewGame();
        }
        return;
      }

      if (showRulesRef.current || showPracticeRef.current) return;

      if (ev.key === 'Escape' || ev.key === 'p' || ev.key === 'P') {
        if (roundResultModal) return;
        if (showStats) {
          setShowStats(false);
          return;
        }
        if (screenRef.current === 'playing') {
          ev.preventDefault();
          setScreen('paused');
        } else if (screenRef.current === 'paused') {
          ev.preventDefault();
          setScreen('playing');
        }
        return;
      }

      if (screenRef.current !== 'playing') return;

      if (ev.key === 'v' || ev.key === 'V') {
        ev.preventDefault();
        cycleCamera();
        return;
      }

      if (ev.key === 'm' || ev.key === 'M') {
        ev.preventDefault();
        toggleMute();
        return;
      }

      // Keyboard navigation across the player's 3D hand tiles
      const prompt = activePromptRef.current;
      const st = stateRef.current;
      if (prompt?.type === 'self' && st) {
        const ordered = splitPlayerHand(st.players[0]).ordered;
        if (ordered.length === 0) return;

        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          const dir = ev.key === 'ArrowRight' ? 1 : -1;
          const cur = focusedIndexRef.current;
          const next =
            cur < 0
              ? dir > 0
                ? 0
                : ordered.length - 1
              : (cur + dir + ordered.length) % ordered.length;
          focusedIndexRef.current = next;
          const t = ordered[next];
          sceneRef.current?.setHighlightTileId(t.id);
          handle3DTileHover(t);
          syncInteractionTo3D();
        } else if (ev.key === 'Enter' && focusedIndexRef.current >= 0) {
          ev.preventDefault();
          const idx = focusedIndexRef.current;
          const t = ordered[idx];
          if (t) {
            const worldPos = sceneRef.current?.getSlotWorldPosByUid(t.uid) ?? {
              x: 0,
              y: 1.0,
              z: 8.05,
            };
            handle3DTileClick(t, worldPos);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cycleCamera,
    handle3DTileClick,
    handle3DTileHover,
    roundResultModal,
    showStats,
    startNewGame,
    syncInteractionTo3D,
    toggleMute,
    winCinematic,
  ]);

  // Derived HUD readouts for human seat
  const curState = stateRef.current || gameState;
  let waitHintText = '';
  let isFuriten = false;
  let humanHandCount = 0;
  let humanRiverCount = 0;
  let currentTenpaiPopup: WaitPopupInfo | null = null;

  if (curState) {
    const human = curState.players[0];
    humanHandCount = human.hand.length;
    humanRiverCount = human.discards.length;
    const baseHand = human.drawnTile
      ? human.hand.filter((t) => t.uid !== human.drawnTile!.uid)
      : human.hand;
    if (baseHand.length === 13 - 3 * human.melds.length) {
      const waits = getWaitingTiles(baseHand, human.melds);
      if (waits.length > 0) {
        waitHintText = `聴牌: ${waits.map(idToLabel).join('・')}`;
        currentTenpaiPopup = computeWaitDetails(curState, 0, baseHand, {
          mode: 'current_tenpai',
        });
      } else {
        const sh = calcShanten(toCounts(baseHand), human.melds.length);
        waitHintText = assistEnabled ? `${sh}向聴（あと${sh}手）` : `${sh}向聴`;
      }
      isFuriten =
        human.isTempFuriten ||
        human.isRiichiFuriten ||
        isDiscardFuriten(baseHand, human.melds, human.discards);
    }
  }

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-[#091913]"
      data-screen={screen}
      data-turn={curState ? curState.turn : -1}
      data-human-hand-count={humanHandCount}
      data-human-river-count={humanRiverCount}
      data-camera-preset={cameraPreset}
      data-render-tick={renderTick}
    >
      {/* Isolated WebGL 3D Canvas Container */}
      <div
        ref={canvasHostRef}
        data-testid="mahjong-canvas-host"
        className="fixed inset-0 w-full h-full"
        aria-label="3D麻雀卓と立体手牌"
      />

      {/* Graceful WebGL fallback notice if unavailable */}
      {webglError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-6 bg-[#091913]/95 text-center">
          <div className="max-w-md rounded-lg border border-[#d4a94f]/40 bg-[#0e241c] p-6">
            <h1 className="text-lg font-bold text-white mb-2">WebGL を初期化できませんでした</h1>
            <p className="text-xs text-slate-300">
              3D麻雀卓の表示にはWebGL対応ブラウザが必要です（詳細: {webglError}）。
            </p>
          </div>
        </div>
      )}

      {/* Title Screen */}
      {screen === 'title' && (
        <TitleOverlay
          mode={mode}
          aiLevel={aiLevel}
          onChangeMode={setMode}
          onChangeAiLevel={setAiLevel}
          onStart={() => startNewGame({ practice: false })}
          onOpenPractice={() => setShowPractice(true)}
          onOpenRules={() => setShowRules(true)}
          onOpenStats={() => setShowStats(true)}
        />
      )}

      {/* Active Playing HUD */}
      {(screen === 'playing' || screen === 'paused') && curState && (
        <PlayingHud
          state={curState}
          waitHintText={waitHintText}
          waitTooltipText={waitTooltipText}
          isFuriten={isFuriten}
          cutInEvent={cutInEvent}
          roundSplash={roundSplash}
          activePrompt={activePrompt}
          riichiSelectMode={riichiSelectMode}
          subChoices={subChoices}
          cameraPreset={cameraPreset}
          muted={muted}
          assistEnabled={assistEnabled}
          recommendation={recommendation}
          noCall={noCall}
          autoTsumogiri={autoTsumogiri}
          twoClick={twoClick}
          hoverWaitPopup={hoverWaitPopup}
          currentTenpaiPopup={currentTenpaiPopup}
          hoveredTableTile={hoveredTableTile}
          scoreDisplayMode={scoreDisplayMode}
          onToggleScoreDisplayMode={() =>
            setScoreDisplayMode((m) => (m === 'absolute' ? 'diff' : 'absolute'))
          }
          isPracticeMatch={isPracticeMatch}
          lastDiscardFeedback={lastDiscardFeedback}
          practiceStats={practiceStats}
          onOpenPractice={() => setShowPractice(true)}
          onDismissFeedback={() => setLastDiscardFeedback(null)}
          onResolvePrompt={resolveHumanPrompt}
          onToggleRiichiSelect={toggleRiichiSelect}
          onSetSubChoices={setSubChoices}
          onCycleCamera={cycleCamera}
          onToggleMute={toggleMute}
          onOpenRules={() => setShowRules(true)}
          onOpenStats={() => setShowStats(true)}
          onOpenPause={() => setScreen('paused')}
          onToggleAssist={(v) => {
            assistEnabledRef.current = v;
            setAssistEnabled(v);
            if (!v) {
              setWaitTooltipText('');
              setRecommendation(null);
              recommendationRef.current = null;
            } else if (stateRef.current && activePromptRef.current?.type === 'self') {
              const rec = recommendDiscard(
                stateRef.current,
                0,
                activePromptRef.current.legal.discards,
              );
              recommendationRef.current = rec;
              setRecommendation(rec);
            }
            syncInteractionTo3D();
          }}
          onToggleNoCall={toggleNoCall}
          onToggleAutoTsumogiri={setAutoTsumogiri}
          onToggleTwoClick={(v) => {
            setTwoClick(v);
            selectedUidRef.current = -1;
            syncInteractionTo3D();
          }}
        />
      )}

      {/* Round Result Modal (Exhaustive Draws & Multi-Ron) */}
      {roundResultModal && (
        <RoundResultModal
          state={roundResultModal.state}
          result={roundResultModal.result}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          onContinue={() => {
            const r = roundResultModal.resolve;
            setRoundResultModal(null);
            r();
          }}
        />
      )}

      {/* Unified Ceremonial Win Overlay */}
      {winCinematic && (
        <WinCinematicOverlay
          key={winCinematic.id}
          state={winCinematic.state}
          result={winCinematic.result}
          unifiedSingleWin={winCinematic.unifiedSingleWin}
          tempo={tempo}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          onDismiss={winCinematic.resolve}
        />
      )}

      {/* Game Over Modal */}
      {screen === 'gameover' && curState && (
        <GameOverModal
          state={curState}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          onPlayAgain={() => startNewGame({ practice: isPracticeMatch })}
          onReturnTitle={returnToTitle}
        />
      )}

      {/* Pause Modal */}
      {screen === 'paused' && (
        <PauseModal
          mode={mode}
          aiLevel={aiLevel}
          tempo={tempo}
          volume={volume}
          muted={muted}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          onChangeMode={setMode}
          onChangeAiLevel={setAiLevel}
          onChangeTempo={handleChangeTempo}
          onChangeVolume={handleChangeVolume}
          onToggleMute={toggleMute}
          onResume={() => setScreen('playing')}
          onNewGame={() => startNewGame({ practice: isPracticeMatch })}
          onReturnTitle={returnToTitle}
          onOpenRules={() => setShowRules(true)}
          onOpenPractice={() => {
            setScreen('playing');
            setShowPractice(true);
          }}
        />
      )}

      {/* Stats Modal */}
      {showStats && (
        <StatsModal
          stats={stats}
          onReset={setStats}
          onClose={() => setShowStats(false)}
        />
      )}

      {/* Rules & Yaku Guide Modal */}
      {showRules && <RulesModal onClose={() => setShowRules(false)} />}

      {/* Practice Mode Hub Modal (Nanikiru Drill + Practice Match) */}
      {showPractice && (
        <PracticeModeModal
          defaultMode={mode}
          defaultAiLevel={aiLevel}
          onStartPracticeMatch={(pMode, pAi) =>
            startNewGame({ practice: true, practiceMode: pMode, practiceAiLevel: pAi })
          }
          onClose={() => setShowPractice(false)}
        />
      )}
    </main>
  );
}
