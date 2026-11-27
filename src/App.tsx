import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GameMode,
  GameState,
  RoundResult,
  Tile,
  calcShanten,
  createGameState,
  getDoraIndicators,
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
  evaluateDiscardFeedback,
  getVisibleCounts,
  recommendDiscard,
} from './mahjong/advisor';
import {
  GameEngine,
  HumanPromptPayload,
  LocalStats,
  RenderExtra,
  VisualEvent,
  audio,
  loadStats,
  recordGameStats,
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
import { RulesModal } from './components/RulesModal';
import { PracticeModeModal } from './components/PracticeModal';

type AppScreenState = 'title' | 'playing' | 'paused' | 'gameover';

const CAMERA_ORDER: CameraPreset[] = ['standard', 'closeup', 'overhead'];

function computeAssistTooltip(st: GameState, tile: Tile, assistOn: boolean): string {
  const player = st.players[0];
  const subHand = player.hand.filter((t) => t.uid !== tile.uid);
  if (subHand.length !== 13 - 3 * player.melds.length) return '';

  const isDoraTile = isTileDora(tile, getDoraIndicators(st));
  const doraTag = tile.isRed ? ' [赤ドラ]' : isDoraTile ? ' [ドラ]' : '';

  const waits = getWaitingTiles(subHand, player.melds);
  if (waits.length > 0) {
    const vis = getVisibleCounts(st, 0);
    const parts = waits.map((wid) => {
      const rem = Math.max(0, 4 - vis[wid]);
      return `${idToLabel(wid)}(残${rem})`;
    });
    return `${tileToLabel(tile)}${doraTag} 切りで聴牌！ 待ち: ${parts.join('・')}`;
  }

  if (!assistOn) return '';
  const sh = calcShanten(toCounts(subHand), player.melds.length);
  return `${tileToLabel(tile)}${doraTag} · 切ると ${sh}向聴（あと${sh}手で聴牌）`;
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
  const [statusText, setStatusText] = useState('対局準備中');
  const [waitTooltipText, setWaitTooltipText] = useState('');
  const [callBanner, setCallBanner] = useState<string | null>(null);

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
    state: GameState;
    result: RoundResult & { type: 'win' };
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
  const [muted, setMuted] = useState(false);

  const [assistEnabled, setAssistEnabled] = useState(true);
  const [noCall, setNoCall] = useState(false);
  const [autoTsumogiri, setAutoTsumogiri] = useState(false);
  const [twoClick, setTwoClick] = useState(false);
  const assistEnabledRef = useRef(true);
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
      return;
    }
    const pool = riichiSelectRef.current
      ? prompt.legal.riichiDiscards
      : prompt.legal.discards;
    const isAllowed = pool.some((t) => t.uid === tile.uid);
    if (isAllowed) {
      setWaitTooltipText(computeAssistTooltip(st, tile, assistEnabledRef.current));
    } else {
      setWaitTooltipText('');
    }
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
        setWaitTooltipText(computeAssistTooltip(st, tile, assistEnabledRef.current));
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
  const clickCbRef = useRef(handle3DTileClick);
  hoverCbRef.current = handle3DTileHover;
  clickCbRef.current = handle3DTileClick;

  const startNewGame = useCallback(
    (opts?: { practice?: boolean; practiceMode?: GameMode; practiceAiLevel?: number }) => {
      if (engineRef.current) {
        engineRef.current.stop();
      }
      sceneRef.current?.cancelAnimations();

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
      if (practice) {
        setAssistEnabled(true);
        assistEnabledRef.current = true;
      }

      setActivePrompt(null);
      setRiichiSelectMode(false);
      setSubChoices(null);
      setWaitTooltipText('');
      setCallBanner(null);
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

    const engine = new GameEngine(st, {
      cpuDelayMs: 220,
      isNoCallMode: () => noCallRef.current,
      isAutoTsumogiri: () => autoTsumogiriRef.current,
      isPaused: () => screenRef.current === 'paused',
      onRender: (curState: GameState, extra: RenderExtra) => {
        stateRef.current = curState;
        sceneRef.current?.syncState(curState, extra);
        syncInteractionTo3D();

        if (!activePromptRef.current && extra.event) {
          const ev = extra.event;
          if (
            ev === 'pon' ||
            ev === 'chi' ||
            ev === 'minkan' ||
            ev === 'ankan' ||
            ev === 'kakan'
          ) {
            const labels: Record<string, string> = {
              pon: 'ポン',
              chi: 'チー',
              minkan: '大明槓',
              ankan: '暗槓',
              kakan: '加槓',
            };
            if (typeof extra.seat === 'number') {
              setStatusText(`${curState.players[extra.seat].name} が ${labels[ev]}`);
            }
          } else if (ev === 'riichi_confirmed' && typeof extra.seat === 'number') {
            setStatusText(`${curState.players[extra.seat].name} が リーチ`);
          } else if (ev === 'draw' && typeof extra.seat === 'number') {
            setStatusText(`${curState.players[extra.seat].name} の手番`);
          } else if (ev === 'round_start') {
            setStatusText('対局中');
          }
        }
        setRenderTick((t) => t + 1);
      },
      onAnimate: async (event: VisualEvent, signal: AbortSignal | null) => {
        if (event.type === 'call_banner') {
          setCallBanner(event.label);
          if (sceneRef.current?.enabled) {
            await sceneRef.current.animateEvent(event, signal);
          } else {
            if (event.label === 'ロン' || event.label === 'ツモ') audio.playWin();
            else audio.playCall();
          }
          setCallBanner(null);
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
        sceneRef.current?.cancelAnimations();
        setCallBanner(null);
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
          setStatusText('あなたの手番：立体手牌をクリックして打牌');
          if (assistEnabledRef.current) {
            const rec = recommendDiscard(curState, 0, prompt.legal.discards);
            recommendationRef.current = rec;
            setRecommendation(rec);
          } else {
            recommendationRef.current = null;
            setRecommendation(null);
          }
        } else {
          setStatusText('鳴き・ロンの選択');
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
            setWinCinematic({
              state: curState,
              result,
              resolve: () => {
                setWinCinematic(null);
                setRoundResultModal({ state: curState, result, resolve });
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
    void engine.runGame().catch((err) => {
      setStatusText(`エラー: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, [syncInteractionTo3D]);

  // Mount Three.js scene ONCE
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const scene = new MahjongScene3D(host, {
      onHoverTile: (tile) => hoverCbRef.current(tile),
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

    return () => {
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
      setStatusText(
        val ? 'リーチ宣言牌を立体手牌から選択' : 'あなたの手番：立体手牌をクリックして打牌',
      );
      syncInteractionTo3D();
    },
    [syncInteractionTo3D],
  );

  const returnToTitle = useCallback(() => {
    engineRef.current?.stop();
    sceneRef.current?.cancelAnimations();
    setRoundResultModal(null);
    setWinCinematic(null);
    setRecommendation(null);
    recommendationRef.current = null;
    setActivePrompt(null);
    activePromptRef.current = null;
    setIsPracticeMatch(false);
    isPracticeMatchRef.current = false;
    setLastDiscardFeedback(null);
    setScreen('title');
    screenRef.current = 'title';
    document.body.dataset.state = 'title';
    sceneRef.current?.setMode('title');
  }, []);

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
        if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Escape') {
          ev.preventDefault();
          winCinematic.resolve();
        }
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

  const lastDiscardText = curState?.lastDiscard
    ? `${curState.players[curState.lastDiscard.seat].name} が ${tileToLabel(curState.lastDiscard.tile)} を打牌`
    : '';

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
        waitHintText = `聴牌待ち: ${waits.map(idToLabel).join('・')}`;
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
          statusText={statusText}
          lastDiscardText={lastDiscardText}
          waitHintText={waitHintText}
          waitTooltipText={waitTooltipText}
          isFuriten={isFuriten}
          callBanner={callBanner}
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

      {/* Round Result Modal */}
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

      {/* Win Cinematic Grand Cut-in Overlay */}
      {winCinematic && (
        <WinCinematicOverlay
          state={winCinematic.state}
          result={winCinematic.result}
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
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          onChangeMode={setMode}
          onChangeAiLevel={setAiLevel}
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
