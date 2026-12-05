import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GameMode,
  GameState,
  M_LEAGUE_RULES,
  RoundResult,
  SANMA_RULES,
  STANDARD_DAN_RULES,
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
  FourPlayerRulePreset,
  GameEngine,
  HumanPromptPayload,
  LocalStats,
  LocalStats3p,
  MatchTempo,
  RenderExtra,
  VisualEvent,
  audio,
  getTempoDelayMs,
  loadPrefs,
  loadStats,
  loadStats3p,
  recordGameStatsForState,
  savePrefs,
  saveStats,
  saveStats3p,
} from './mahjong/runtime';
import type { User } from 'firebase/auth';
import {
  googleSignIn,
  initAuth,
  invalidateAccessToken,
  logout as googleSignOut,
} from './drive/auth';
import type { CloudSyncPayload } from './drive/driveSync';
import { DriveSyncModal } from './components/DriveSyncModal';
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
  resolveWinVfxPreset,
} from './mahjong/vfx';
import { RulesModal } from './components/RulesModal';
import { PracticeModeModal } from './components/PracticeModal';
import {
  OnlineEntryModal,
  OnlineWaitingRoom,
  RecoveryApprovalBanner,
} from './components/OnlineLobbyModal';
import {
  ClientActionPayload,
  ClientPromptPayload,
  ClientRoomState,
  OnlineRoomConfig,
  RoundEndSyncState,
  TurnTimerInfo,
  normalizeRoomCode,
} from './multiplayer/protocol';
import { hydrateClientGameState } from './multiplayer/projector';
import {
  OnlineClientAdapter,
  WsConnectionStatus,
  fetchOnlineServerConfig,
  loadSavedOnlineSession,
} from './multiplayer/clientAdapter';

type AppScreenState = 'title' | 'playing' | 'paused' | 'gameover';

function buildClaimKey(type: 'chi' | 'pon' | 'minkan', tiles: Tile[]): string {
  const uids = tiles.map((t) => t.uid).sort((a, b) => a - b);
  return `${type}:${uids.join(',')}`;
}

function translateClientPrompt(prompt: ClientPromptPayload): {
  humanPrompt: HumanPromptPayload;
  claimOptionLookup: Map<string, string>;
} {
  const claimOptionLookup = new Map<string, string>();
  if (prompt.type === 'self') {
    return {
      humanPrompt: {
        type: 'self',
        seat: 0,
        legal: prompt.legal,
      },
      claimOptionLookup,
    };
  }

  const chiOptions: Tile[][] = [];
  const ponOptions: Tile[][] = [];
  const minkanOptions: Tile[][] = [];

  for (const opt of prompt.options.chiOptions) {
    chiOptions.push(opt.tiles);
    claimOptionLookup.set(buildClaimKey('chi', opt.tiles), opt.optionId);
  }
  for (const opt of prompt.options.ponOptions) {
    ponOptions.push(opt.tiles);
    claimOptionLookup.set(buildClaimKey('pon', opt.tiles), opt.optionId);
  }
  for (const opt of prompt.options.minkanOptions) {
    minkanOptions.push(opt.tiles);
    claimOptionLookup.set(buildClaimKey('minkan', opt.tiles), opt.optionId);
  }

  return {
    humanPrompt: {
      type: 'claim',
      seat: 0,
      options: {
        canRon: prompt.options.canRon,
        ronScore: prompt.options.ronScore,
        chiOptions,
        ponOptions,
        minkanOptions,
      },
    },
    claimOptionLookup,
  };
}

interface MjVfxDebugApi {
  triggerCutIn: (
    kind: 'riichi' | 'double_riichi' | 'ron' | 'multi_ron' | 'tsumo' | 'call' | 'ankan',
    seat?: number,
    holdMs?: number,
  ) => void;
  triggerWin: (
    scenario: DebugWinScenarioKey,
    options?: {
      riichi?: boolean;
      skipAct2?: boolean;
      act2HoldMs?: number;
      only3d?: boolean;
      skipShowcase?: boolean;
    },
  ) => void;
  setupAnkanPrompt?: (count?: 1 | 2) => boolean;
  clear: () => void;
}

declare global {
  interface Window {
    __mjVfxDebug?: MjVfxDebugApi;
  }
}

const CAMERA_ORDER: CameraPreset[] = ['standard', 'closeup', 'overhead'];

const hoverFeedbackCache = new Map<
  string,
  { waitPopup: WaitPopupInfo | null; tooltipText: string }
>();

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

  const handKey = player.hand.map((t) => t.uid).join(',');
  const cacheKey = `${st.roundCount}:${st.drawCursor}:${st.discardSequence.length}:${st.kanCount}:${st.revealedDoraCount}:${handKey}:${player.melds.length}:${player.isRiichi ? 1 : 0}:${player.isTempFuriten ? 1 : 0}:${player.isRiichiFuriten ? 1 : 0}:${tile.uid}:${assistOn ? 1 : 0}:${simulateRiichi ? 1 : 0}`;
  const cached = hoverFeedbackCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let result: { waitPopup: WaitPopupInfo | null; tooltipText: string };
  const waitPopup = computeWaitDetails(st, 0, subHand, {
    mode: 'discard_preview',
    discardTile: tile,
    simulateRiichi,
  });
  if (waitPopup) {
    result = { waitPopup, tooltipText: '' };
  } else if (!assistOn) {
    result = { waitPopup: null, tooltipText: '' };
  } else {
    const pCount: 3 | 4 = st.players.length === 3 ? 3 : 4;
    const isSanma = pCount === 3;
    const isDoraTile = isTileDora(tile, getDoraIndicators(st), pCount);
    const doraTag = tile.isRed ? ' [赤ドラ]' : isDoraTile ? ' [ドラ]' : '';
    const sh = calcShanten(toCounts(subHand), player.melds.length, undefined, isSanma);
    result = {
      waitPopup: null,
      tooltipText: `${tileToLabel(tile)}${doraTag} · 切ると ${sh}向聴（あと${sh}手で聴牌）`,
    };
  }

  if (hoverFeedbackCache.size >= 64) {
    hoverFeedbackCache.clear();
  }
  hoverFeedbackCache.set(cacheKey, result);
  return result;
}

export default function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<MahjongScene3D | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const stateRef = useRef<GameState | null>(null);

  const [screen, setScreen] = useState<AppScreenState>('title');
  const screenRef = useRef<AppScreenState>('title');

  const initialPrefs = useRef(loadPrefs());
  const [mode, setMode] = useState<GameMode>('hanchan');
  const [playerCount, setPlayerCount] = useState<3 | 4>(() => {
    const p = new URLSearchParams(window.location.search).get('players');
    if (p === '3') return 3;
    if (p === '4') return 4;
    return initialPrefs.current.playerCount === 3 ? 3 : 4;
  });
  const [aiLevel, setAiLevel] = useState<number>(2);
  const modeRef = useRef<GameMode>('hanchan');
  const playerCountRef = useRef<3 | 4>(playerCount);
  const aiLevelRef = useRef<number>(2);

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
  const winShowcaseTimerRef = useRef<number | null>(null);

  const [activePrompt, setActivePrompt] = useState<HumanPromptPayload | null>(null);
  const activePromptRef = useRef<HumanPromptPayload | null>(null);
  const promptResolveRef = useRef<((action: SelfAction | ClaimAction) => void) | null>(null);

  const [riichiSelectMode, setRiichiSelectMode] = useState(false);
  const riichiSelectRef = useRef(false);

  const selectedUidRef = useRef(-1);
  const focusedIndexRef = useRef(-1);

  const [subChoices, setSubChoices] = useState<{
    type: 'chi' | 'pon' | 'ankan';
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
    initialSkipAct2?: boolean;
    act2HoldMsOverride?: number;
    audioCueAlreadyPlayed?: boolean;
    resolve: () => void;
  } | null>(null);

  const [recommendation, setRecommendation] = useState<RecommendationResult | null>(null);
  const recommendationRef = useRef<RecommendationResult | null>(null);

  const [showStats, setShowStats] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [showPractice, setShowPractice] = useState(false);
  const [showDriveSync, setShowDriveSync] = useState(false);
  const showRulesRef = useRef(false);
  const showPracticeRef = useRef(false);
  const showDriveSyncRef = useRef(false);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveNeedsAuth, setDriveNeedsAuth] = useState(true);
  const [driveSigningIn, setDriveSigningIn] = useState(false);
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
  const [stats3p, setStats3p] = useState<LocalStats3p>(() => loadStats3p());
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('standard');
  const [handSafeBottomPx, setHandSafeBottomPx] = useState<number>(148);

  const [volume, setVolume] = useState<number>(initialPrefs.current.volume);
  const [muted, setMuted] = useState<boolean>(initialPrefs.current.muted);
  const [tempo, setTempo] = useState<MatchTempo>(initialPrefs.current.tempo);
  const tempoRef = useRef<MatchTempo>(initialPrefs.current.tempo);
  const [rulePreset, setRulePreset] = useState<FourPlayerRulePreset>(
    initialPrefs.current.rulePreset ?? 'mleague',
  );
  const rulePresetRef = useRef<FourPlayerRulePreset>(
    initialPrefs.current.rulePreset ?? 'mleague',
  );

  const handleChangeRulePreset = useCallback((next: FourPlayerRulePreset) => {
    setRulePreset(next);
    rulePresetRef.current = next;
    savePrefs({ rulePreset: next });
  }, []);

  // Standard matches start clean (Assist OFF by default); Practice matches enable Assist ON
  const [assistEnabled, setAssistEnabled] = useState(false);
  const [noCall, setNoCall] = useState(false);
  const [autoWin, setAutoWin] = useState(false);
  const [autoTsumogiri, setAutoTsumogiri] = useState(false);
  const [twoClick, setTwoClick] = useState(false);
  const assistEnabledRef = useRef(false);
  const noCallRef = useRef(false);
  const autoWinRef = useRef(false);
  const autoTsumogiriRef = useRef(false);
  const twoClickRef = useRef(false);

  // Online Multiplayer State & Refs
  const onlineAdapterRef = useRef<OnlineClientAdapter | null>(null);
  const onlineAnimAbortRef = useRef<AbortController | null>(null);
  const onlinePromptMetaRef = useRef<{
    promptSeq: number;
    claimOptionLookup: Map<string, string>;
  } | null>(null);
  const lastOnlineRoundKeyRef = useRef<string>('');
  const [onlineAvailable, setOnlineAvailable] = useState<boolean | null>(null);
  const [onlineEntryOpen, setOnlineEntryOpen] = useState(false);
  const onlineEntryOpenRef = useRef(false);
  const [initialInviteCode, setInitialInviteCode] = useState('');
  const [onlineRoom, setOnlineRoom] = useState<ClientRoomState | null>(null);
  const onlineRoomRef = useRef<ClientRoomState | null>(null);
  const [onlineStatus, setOnlineStatus] = useState<WsConnectionStatus>('disconnected');
  const [onlineError, setOnlineError] = useState<{ code: string; message: string } | null>(null);
  const [recoveryPendingMsg, setRecoveryPendingMsg] = useState<string | null>(null);
  const [onlineTimer, setOnlineTimer] = useState<TurnTimerInfo | null>(null);
  const [onlineRoundEndSync, setOnlineRoundEndSync] = useState<RoundEndSyncState | null>(null);
  const [onlineRoundReadySent, setOnlineRoundReadySent] = useState(false);
  const onlineRoundReadySentRef = useRef(false);
  const [isOnlineMatch, setIsOnlineMatch] = useState(false);
  const isOnlineMatchRef = useRef(false);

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
    playerCountRef.current = playerCount;
  }, [playerCount]);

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
    showDriveSyncRef.current = showDriveSync;
  }, [showDriveSync]);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setDriveUser(user);
        setDriveAccessToken(token);
        setDriveNeedsAuth(false);
      },
      (user) => {
        setDriveUser(user);
        setDriveAccessToken(null);
        setDriveNeedsAuth(true);
      },
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    isPracticeMatchRef.current = isPracticeMatch;
  }, [isPracticeMatch]);

  useEffect(() => {
    noCallRef.current = noCall;
  }, [noCall]);

  useEffect(() => {
    autoWinRef.current = autoWin;
  }, [autoWin]);

  useEffect(() => {
    autoTsumogiriRef.current = autoTsumogiri;
  }, [autoTsumogiri]);

  useEffect(() => {
    twoClickRef.current = twoClick;
  }, [twoClick]);

  useEffect(() => {
    onlineEntryOpenRef.current = onlineEntryOpen;
  }, [onlineEntryOpen]);

  useEffect(() => {
    onlineRoomRef.current = onlineRoom;
  }, [onlineRoom]);

  useEffect(() => {
    isOnlineMatchRef.current = isOnlineMatch;
  }, [isOnlineMatch]);

  useEffect(() => {
    onlineRoundReadySentRef.current = onlineRoundReadySent;
  }, [onlineRoundReadySent]);

  useEffect(() => {
    tempoRef.current = tempo;
    audio.setVolume(volume);
    audio.setMuted(muted, true);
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
      // Online authoritative submission (zero seat parameters sent by client)
      if (isOnlineMatchRef.current) {
        const meta = onlinePromptMetaRef.current;
        const adapter = onlineAdapterRef.current;
        if (!meta || !adapter) return;

        let payload: ClientActionPayload | null = null;
        if (action.type === 'discard' || action.type === 'riichi') {
          payload = {
            promptSeq: meta.promptSeq,
            actionType: action.type,
            tileUid: action.tile.uid,
          };
        } else if (
          action.type === 'tsumo' ||
          action.type === 'kyushu' ||
          action.type === 'kita' ||
          action.type === 'pass'
        ) {
          payload = {
            promptSeq: meta.promptSeq,
            actionType: action.type,
          };
        } else if (action.type === 'ankan' || action.type === 'kakan') {
          payload = {
            promptSeq: meta.promptSeq,
            actionType: action.type,
            tileId: action.tileId,
          };
        } else if (action.type === 'ron') {
          payload = {
            promptSeq: meta.promptSeq,
            actionType: 'ron',
          };
        } else if (action.type === 'chi' || action.type === 'pon' || action.type === 'minkan') {
          const optId = meta.claimOptionLookup.get(buildClaimKey(action.type, action.tiles));
          if (!optId) return;
          payload = {
            promptSeq: meta.promptSeq,
            actionType: action.type,
            optionId: optId,
          };
        }

        if (!payload) return;

        onlinePromptMetaRef.current = null;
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
        adapter.sendGameAction(payload);
        return;
      }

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
    if (winShowcaseTimerRef.current !== null) {
      window.clearTimeout(winShowcaseTimerRef.current);
      winShowcaseTimerRef.current = null;
    }
    activeCutInIdRef.current = 0;
    setCutInEvent(null);
    setRoundSplash(null);
    sceneRef.current?.resetAllVfx();
    audio.stopCinematicSfx();
  }, []);

  const triggerRoundStartSplash = useCallback((curState: GameState) => {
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
  }, []);

  const playVisualEvent = useCallback(async (event: VisualEvent, signal: AbortSignal | null) => {
    const reduced = detectReducedMotion();
    const cur = stateRef.current;
    const playerNames = (cur?.players ?? []).map((p) => p.name);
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
  }, []);

  const applyOnlinePrompt = useCallback(
    (curState: GameState, prompt: ClientPromptPayload | null) => {
      if (!prompt) {
        onlinePromptMetaRef.current = null;
        activePromptRef.current = null;
        riichiSelectRef.current = false;
        selectedUidRef.current = -1;
        focusedIndexRef.current = -1;
        recommendationRef.current = null;
        setActivePrompt(null);
        setRiichiSelectMode(false);
        setSubChoices(null);
        setRecommendation(null);
        sceneRef.current?.setHighlightTileId(-1);
        syncInteractionTo3D();
        return;
      }

      const { humanPrompt, claimOptionLookup } = translateClientPrompt(prompt);
      onlinePromptMetaRef.current = {
        promptSeq: prompt.promptSeq,
        claimOptionLookup,
      };
      activePromptRef.current = humanPrompt;
      riichiSelectRef.current = false;
      selectedUidRef.current = -1;
      focusedIndexRef.current = -1;

      setActivePrompt(humanPrompt);
      setRiichiSelectMode(false);
      setSubChoices(null);

      if (humanPrompt.type === 'self' && assistEnabledRef.current) {
        const rec = recommendDiscard(curState, 0, humanPrompt.legal.discards);
        recommendationRef.current = rec;
        setRecommendation(rec);
      } else {
        recommendationRef.current = null;
        setRecommendation(null);
      }

      sceneRef.current?.syncState(curState, { prompt: humanPrompt.type });
      syncInteractionTo3D();
      setRenderTick((t) => t + 1);
    },
    [syncInteractionTo3D],
  );

  const sendOnlineRoundReady = useCallback(() => {
    if (onlineRoundReadySentRef.current) return;
    onlineRoundReadySentRef.current = true;
    setOnlineRoundReadySent(true);
    onlineAdapterRef.current?.sendRoundReady();
  }, []);

  const presentOnlineRoundEnd = useCallback(
    (curState: GameState, result: RoundResult, sync: RoundEndSyncState) => {
      onlinePromptMetaRef.current = null;
      activePromptRef.current = null;
      setActivePrompt(null);
      setSubChoices(null);
      setRiichiSelectMode(false);
      setOnlineTimer(null);
      setOnlineRoundEndSync(sync);
      const alreadyReady = sync.readySeats.includes(0);
      onlineRoundReadySentRef.current = alreadyReady;
      setOnlineRoundReadySent(alreadyReady);
      syncInteractionTo3D();

      if (result.type === 'win') {
        const singleWin = result.winners.length === 1;
        const reduced = detectReducedMotion();
        const anyRiichi = result.winners.some((w) => curState.players[w.seat]?.isRiichi);
        const winPreset = resolveWinVfxPreset(result, tempoRef.current, reduced, anyRiichi, 0);
        const firstWinner = result.winners[0];
        audio.playWinCue(winPreset.audioCue);
        sceneRef.current?.triggerWinCelebrationVfx(
          winPreset.tier,
          winPreset.perspective,
          reduced,
          firstWinner
            ? {
                winType: result.winType,
                winnerSeat: firstWinner.seat,
                loserSeat: result.loserSeat,
                winTileUid: firstWinner.winTile?.uid,
              }
            : undefined,
        );
        const openWinOverlay = () => {
          winShowcaseTimerRef.current = null;
          setWinCinematic({
            id: nextVfxEventId(),
            state: curState,
            result,
            unifiedSingleWin: singleWin,
            audioCueAlreadyPlayed: true,
            resolve: () => {
              if (singleWin) {
                sendOnlineRoundReady();
              } else {
                setWinCinematic(null);
                setRoundResultModal({
                  state: curState,
                  result,
                  resolve: sendOnlineRoundReady,
                });
              }
            },
          });
        };
        if (winShowcaseTimerRef.current !== null) {
          window.clearTimeout(winShowcaseTimerRef.current);
          winShowcaseTimerRef.current = null;
        }
        if (winPreset.tableShowcaseMs > 0) {
          winShowcaseTimerRef.current = window.setTimeout(
            openWinOverlay,
            winPreset.tableShowcaseMs,
          );
        } else {
          openWinOverlay();
        }
      } else {
        setRoundResultModal({
          state: curState,
          result,
          resolve: sendOnlineRoundReady,
        });
      }
    },
    [sendOnlineRoundReady, syncInteractionTo3D],
  );

  const startNewGame = useCallback(
    (opts?: {
      practice?: boolean;
      practiceMode?: GameMode;
      practiceAiLevel?: number;
      playerCount?: 3 | 4;
    }) => {
      if (isOnlineMatchRef.current || onlineRoomRef.current) {
        onlineAdapterRef.current?.leaveRoom();
        setOnlineRoom(null);
        setIsOnlineMatch(false);
        isOnlineMatchRef.current = false;
        setOnlineTimer(null);
        setOnlineRoundEndSync(null);
      }
      if (engineRef.current) {
        engineRef.current.stop();
      }
      resetAllVfx();

      const practice = opts?.practice ?? false;
      const runMode = opts?.practiceMode ?? modeRef.current;
      const runPlayers: 3 | 4 = practice ? 4 : opts?.playerCount ?? playerCountRef.current;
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

      const baseFourPlayerRules =
        rulePresetRef.current === 'standard_dan' ? STANDARD_DAN_RULES : M_LEAGUE_RULES;
      const st = createGameState({
        rules:
          runPlayers === 3
            ? { ...SANMA_RULES, mode: runMode }
            : { ...baseFourPlayerRules, mode: runMode },
        aiLevel: runAiLevel,
        names:
          runPlayers === 3
            ? ['あなた', 'CPU 南', 'CPU 西']
            : ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'],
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
            triggerRoundStartSplash(curState);
          }
          setRenderTick((t) => t + 1);
        },
        onAnimate: async (event: VisualEvent, signal: AbortSignal | null) => {
          await playVisualEvent(event, signal);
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
              const reduced = detectReducedMotion();
              const anyRiichi = result.winners.some((w) => curState.players[w.seat]?.isRiichi);
              const winPreset = resolveWinVfxPreset(result, tempoRef.current, reduced, anyRiichi, 0);
              const firstWinner = result.winners[0];
              audio.playWinCue(winPreset.audioCue);
              sceneRef.current?.triggerWinCelebrationVfx(
                winPreset.tier,
                winPreset.perspective,
                reduced,
                firstWinner
                  ? {
                      winType: result.winType,
                      winnerSeat: firstWinner.seat,
                      loserSeat: result.loserSeat,
                      winTileUid: firstWinner.winTile?.uid,
                    }
                  : undefined,
              );
              const openWinOverlay = () => {
                winShowcaseTimerRef.current = null;
                setWinCinematic({
                  id: nextVfxEventId(),
                  state: curState,
                  result,
                  unifiedSingleWin: singleWin,
                  audioCueAlreadyPlayed: true,
                  resolve: () => {
                    setWinCinematic(null);
                    if (singleWin) {
                      resolve();
                    } else {
                      setRoundResultModal({ state: curState, result, resolve });
                    }
                  },
                });
              };
              if (winShowcaseTimerRef.current !== null) {
                window.clearTimeout(winShowcaseTimerRef.current);
                winShowcaseTimerRef.current = null;
              }
              if (winPreset.tableShowcaseMs > 0) {
                winShowcaseTimerRef.current = window.setTimeout(
                  openWinOverlay,
                  winPreset.tableShowcaseMs,
                );
              } else {
                openWinOverlay();
              }
            } else {
              setRoundResultModal({ state: curState, result, resolve });
            }
          });
        },
        onGameEnd: (curState: GameState) => {
          if (!isPracticeMatchRef.current) {
            const { stats4p, stats3p: next3p } = recordGameStatsForState(curState);
            setStats(stats4p);
            setStats3p(next3p);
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
    [playVisualEvent, resetAllVfx, syncInteractionTo3D, triggerRoundStartSplash],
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
      onHandSafeBottomChange: (px) => setHandSafeBottomPx(px),
    });
    sceneRef.current = scene;

    // Seed a live 3D preview hand on the table for the Title Screen centerpiece
    const previewPlayers = playerCountRef.current;
    const preview = createGameState({
      seed: 20261124,
      rules:
        previewPlayers === 3
          ? { ...SANMA_RULES, mode: 'hanchan' }
          : { ...M_LEAGUE_RULES, mode: 'hanchan' },
      names:
        previewPlayers === 3
          ? ['あなた', 'CPU 南', 'CPU 西']
          : ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'],
    });
    startNewRound(preview);
    // Give seat 0 a 14th drawn tile for showcase symmetry
    const extraDraw = preview.wall[preview.drawCursor++];
    preview.players[0].drawnTile = extraDraw;
    preview.players[0].hand.push(extraDraw);
    stateRef.current = preview;
    setGameState(preview);
    scene.syncState(preview, { event: 'round_start' });

    // Initialize Online WebSocket Client Adapter
    const adapter = new OnlineClientAdapter({
      onStatusChange: (st) => setOnlineStatus(st),
      onRoomJoined: (room) => {
        setOnlineError(null);
        setRecoveryPendingMsg(null);
        setOnlineEntryOpen(false);
        setOnlineRoom(room);
        onlineRoomRef.current = room;
        // Clean ?room= from URL bar without reload once joined
        if (window.location.search.includes('room=')) {
          try {
            const url = new URL(window.location.href);
            url.searchParams.delete('room');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          } catch {
            // ignore
          }
        }
        // Push current client toggle prefs to server
        adapter.sendPrefs({
          noCall: noCallRef.current,
          autoWin: autoWinRef.current,
          autoTsumogiri: autoTsumogiriRef.current,
        });
      },
      onRoomState: (room) => {
        setOnlineRoom(room);
        onlineRoomRef.current = room;
      },
      onRoomLeft: () => {
        onlineAnimAbortRef.current?.abort();
        onlineAnimAbortRef.current = null;
        onlinePromptMetaRef.current = null;
        lastOnlineRoundKeyRef.current = '';
        setOnlineRoom(null);
        onlineRoomRef.current = null;
        setIsOnlineMatch(false);
        isOnlineMatchRef.current = false;
        setOnlineTimer(null);
        setOnlineRoundEndSync(null);
        setOnlineRoundReadySent(false);
        onlineRoundReadySentRef.current = false;
        setRoundResultModal(null);
        setWinCinematic(null);
        setActivePrompt(null);
        activePromptRef.current = null;
        resetAllVfx();
        setScreen('title');
        screenRef.current = 'title';
        document.body.dataset.state = 'title';
        sceneRef.current?.setMode('title');
      },
      onRoomError: (code, message) => {
        setRecoveryPendingMsg(null);
        setOnlineError({ code, message });
      },
      onRecoveryPending: (_roomCode, _nickname, message) => {
        setOnlineError(null);
        setRecoveryPendingMsg(message);
      },
      onRecoveryDenied: (message) => {
        setRecoveryPendingMsg(null);
        setOnlineError({ code: 'RECOVERY_DENIED', message });
      },
      onGameSnapshot: (payload) => {
        engineRef.current?.stop();
        onlineAnimAbortRef.current?.abort();
        onlineAnimAbortRef.current = null;
        if (winShowcaseTimerRef.current !== null) {
          window.clearTimeout(winShowcaseTimerRef.current);
          winShowcaseTimerRef.current = null;
        }
        setOnlineError(null);
        setRecoveryPendingMsg(null);
        setOnlineEntryOpen(false);
        setOnlineRoom(payload.room);
        onlineRoomRef.current = payload.room;
        setIsOnlineMatch(true);
        isOnlineMatchRef.current = true;
        setIsPracticeMatch(false);
        isPracticeMatchRef.current = false;

        const hydrated = hydrateClientGameState(payload.state);
        stateRef.current = hydrated;
        setGameState(hydrated);
        setOnlineTimer(payload.timer);
        setOnlineRoundEndSync(payload.roundEndSync);

        const roundKey = `${hydrated.roundCount}:${hydrated.honba}:${hydrated.dealer}`;
        const allRiversEmpty = hydrated.players.every((p) => p.discards.length === 0);
        const isFreshRound =
          !payload.roundEndSync &&
          allRiversEmpty &&
          lastOnlineRoundKeyRef.current !== roundKey;

        if (!payload.roundEndSync) {
          setWinCinematic(null);
          setRoundResultModal(null);
          setOnlineRoundReadySent(false);
          onlineRoundReadySentRef.current = false;
        }

        if (screenRef.current !== 'playing' && screenRef.current !== 'paused') {
          setScreen('playing');
          screenRef.current = 'playing';
          document.body.dataset.state = 'playing';
          sceneRef.current?.setMode('playing');
          sceneRef.current?.setTempo(tempoRef.current);
        }

        sceneRef.current?.syncState(
          hydrated,
          isFreshRound ? { event: 'round_start' } : undefined,
        );

        if (isFreshRound) {
          lastOnlineRoundKeyRef.current = roundKey;
          triggerRoundStartSplash(hydrated);
        }

        if (payload.roundEndSync && hydrated.lastRoundResult) {
          presentOnlineRoundEnd(hydrated, hydrated.lastRoundResult, payload.roundEndSync);
        } else {
          applyOnlinePrompt(hydrated, payload.prompt);
        }
        setRenderTick((t) => t + 1);
      },
      onGameEvent: (payload) => {
        const hydrated = hydrateClientGameState(payload.state);
        stateRef.current = hydrated;
        setGameState(hydrated);
        sceneRef.current?.syncState(hydrated);

        onlineAnimAbortRef.current?.abort();
        const ctrl = new AbortController();
        onlineAnimAbortRef.current = ctrl;
        void playVisualEvent(payload.event, ctrl.signal);
        setRenderTick((t) => t + 1);
      },
      onGamePrompt: (_version, prompt) => {
        const cur = stateRef.current;
        if (!cur) return;
        applyOnlinePrompt(cur, prompt);
      },
      onGameTimer: (_version, timer, roundEndSync) => {
        setOnlineTimer(timer);
        if (roundEndSync !== undefined) {
          setOnlineRoundEndSync(roundEndSync);
          if (roundEndSync && roundEndSync.readySeats.includes(0)) {
            onlineRoundReadySentRef.current = true;
            setOnlineRoundReadySent(true);
          }
        }
      },
      onRoundEnd: (payload) => {
        const hydrated = hydrateClientGameState(payload.state);
        stateRef.current = hydrated;
        setGameState(hydrated);
        sceneRef.current?.syncState(hydrated);
        presentOnlineRoundEnd(hydrated, payload.result, payload.roundEndSync);
        setRenderTick((t) => t + 1);
      },
      onGameOver: (payload) => {
        if (winShowcaseTimerRef.current !== null) {
          window.clearTimeout(winShowcaseTimerRef.current);
          winShowcaseTimerRef.current = null;
        }
        const hydrated = hydrateClientGameState(payload.state);
        stateRef.current = hydrated;
        setGameState(hydrated);
        setOnlineRoom(payload.room);
        onlineRoomRef.current = payload.room;
        setOnlineTimer(null);
        setOnlineRoundEndSync(null);
        setWinCinematic(null);
        setRoundResultModal(null);
        applyOnlinePrompt(hydrated, null);
        sceneRef.current?.syncState(hydrated);
        setScreen('gameover');
        screenRef.current = 'gameover';
        document.body.dataset.state = 'gameover';
        setRenderTick((t) => t + 1);
      },
    });
    onlineAdapterRef.current = adapter;

    void fetchOnlineServerConfig().then((cfg) => {
      setOnlineAvailable(cfg.onlineAvailable);
    });

    const params = new URLSearchParams(window.location.search);
    const inviteCodeParam = normalizeRoomCode(params.get('room') || '');
    const savedSession = loadSavedOnlineSession();

    if (savedSession) {
      adapter.reconnectSavedSession(savedSession);
    } else if (inviteCodeParam.length === 6) {
      setInitialInviteCode(inviteCodeParam);
      setOnlineEntryOpen(true);
    } else if (params.get('autostart') === '1') {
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
                : kind === 'ankan'
                  ? '暗槓'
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
          const reduced = detectReducedMotion();
          const anyRiichi = debugResult.winners.some((w) => clonedState.players[w.seat]?.isRiichi);
          const winPreset = resolveWinVfxPreset(debugResult, tempoRef.current, reduced, anyRiichi, 0);
          const firstWinner = debugResult.winners[0];
          if (winShowcaseTimerRef.current !== null) {
            window.clearTimeout(winShowcaseTimerRef.current);
            winShowcaseTimerRef.current = null;
          }
          audio.playWinCue(winPreset.audioCue);
          sceneRef.current?.triggerWinCelebrationVfx(
            winPreset.tier,
            winPreset.perspective,
            reduced,
            firstWinner
              ? {
                  winType: debugResult.winType,
                  winnerSeat: firstWinner.seat,
                  loserSeat: debugResult.loserSeat,
                  winTileUid: firstWinner.winTile?.uid,
                }
              : undefined,
          );
          if (options?.only3d) {
            setWinCinematic(null);
            return;
          }
          const openDebugOverlay = () => {
            winShowcaseTimerRef.current = null;
            setWinCinematic({
              id: nextVfxEventId(),
              state: clonedState,
              result: debugResult,
              unifiedSingleWin: debugResult.winners.length === 1,
              initialSkipAct2: options?.skipAct2,
              act2HoldMsOverride: options?.act2HoldMs,
              audioCueAlreadyPlayed: true,
              resolve: () => {
                setWinCinematic(null);
              },
            });
          };
          if (!options?.skipShowcase && !options?.skipAct2 && winPreset.tableShowcaseMs > 0) {
            setWinCinematic(null);
            winShowcaseTimerRef.current = window.setTimeout(
              openDebugOverlay,
              winPreset.tableShowcaseMs,
            );
          } else {
            openDebugOverlay();
          }
        },
        setupAnkanPrompt: (count = 1) => {
          const eng = engineRef.current;
          const curSt = stateRef.current;
          const existingPrompt = activePromptRef.current;
          if (!eng || !curSt || existingPrompt?.type !== 'self') return false;
          const p0 = curSt.players[0];
          const targetCount = count === 2 ? 2 : 1;
          // Gather all 4 copies of `targetCount` distinct tile IDs from remaining wall / other hands into seat 0
          const chosenIds: number[] = [];
          const tryCollectTileId = (tid: number): boolean => {
            const have = p0.hand.filter((t) => t.id === tid).length;
            const need = 4 - have;
            if (need <= 0) return true;
            const sources: Array<{ arr: Tile[]; idx: number }> = [];
            for (let wi = curSt.drawCursor; wi < curSt.drawLimit && sources.length < need; wi++) {
              if (curSt.wall[wi].id === tid) sources.push({ arr: curSt.wall, idx: wi });
            }
            for (let s = 1; s < curSt.players.length && sources.length < need; s++) {
              const h = curSt.players[s].hand;
              for (let hi = 0; hi < h.length && sources.length < need; hi++) {
                if (h[hi].id === tid) sources.push({ arr: h, idx: hi });
              }
            }
            if (sources.length < need) return false;
            const swapOutIndices: number[] = [];
            for (let hi = 0; hi < p0.hand.length && swapOutIndices.length < need; hi++) {
              const id = p0.hand[hi].id;
              if (id !== tid && !chosenIds.includes(id)) {
                swapOutIndices.push(hi);
              }
            }
            if (swapOutIndices.length < need) return false;
            for (let k = 0; k < need; k++) {
              const src = sources[k];
              const hIdx = swapOutIndices[k];
              const tmp = p0.hand[hIdx];
              p0.hand[hIdx] = src.arr[src.idx];
              src.arr[src.idx] = tmp;
            }
            return true;
          };
          // Prefer tile IDs including Red 5m (id 4) and East wind (id 27) for rich visual verification
          const preferred = [4, 27, 31, 0, 13, 22];
          for (const tid of preferred) {
            if (chosenIds.length >= targetCount) break;
            if (tryCollectTileId(tid)) chosenIds.push(tid);
          }
          if (chosenIds.length < targetCount) return false;
          p0.hand.sort((a, b) => a.id - b.id || Number(b.isRed) - Number(a.isRed) || a.uid - b.uid);
          p0.drawnTile = p0.hand[p0.hand.length - 1] ?? null;
          const freshLegal = eng.getSelfLegalActions(0);
          // Mutate existing legal object in place so the awaiting GameEngine loop sees updated ankans
          Object.assign(existingPrompt.legal, freshLegal);
          const nextPrompt: HumanPromptPayload = {
            type: 'self',
            seat: 0,
            legal: existingPrompt.legal,
          };
          activePromptRef.current = nextPrompt;
          setActivePrompt({ type: 'self', seat: 0, legal: { ...freshLegal } });
          setSubChoices(null);
          sceneRef.current?.syncState(curSt, { prompt: 'self' });
          syncInteractionTo3D();
          setRenderTick((t) => t + 1);
          return freshLegal.ankans.length >= targetCount;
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
      onlineAnimAbortRef.current?.abort();
      onlineAdapterRef.current?.disconnect();
      onlineAdapterRef.current = null;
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

  const handleGoogleSignIn = useCallback(async (): Promise<string | null> => {
    setDriveSigningIn(true);
    try {
      const result = await googleSignIn();
      setDriveUser(result.user);
      setDriveAccessToken(result.accessToken);
      setDriveNeedsAuth(false);
      return result.accessToken;
    } finally {
      setDriveSigningIn(false);
    }
  }, []);

  const handleGoogleSignOut = useCallback(async (): Promise<void> => {
    await googleSignOut();
    setDriveUser(null);
    setDriveAccessToken(null);
    setDriveNeedsAuth(true);
  }, []);

  const handleDriveTokenExpired = useCallback(() => {
    invalidateAccessToken();
    setDriveAccessToken(null);
    setDriveNeedsAuth(true);
  }, []);

  const handleApplySyncedProfile = useCallback(
    (payload: CloudSyncPayload) => {
      saveStats(payload.stats);
      setStats(payload.stats);
      if (payload.stats3p) {
        saveStats3p(payload.stats3p);
        setStats3p(payload.stats3p);
      }

      const nextVol = payload.prefs.volume;
      const nextMuted = payload.prefs.muted;
      const nextTempo = payload.prefs.tempo;
      const nextPlayerCount = payload.prefs.playerCount;

      audio.setVolume(nextVol);
      audio.setMuted(nextMuted);
      setVolume(nextVol);
      setMuted(nextMuted);

      tempoRef.current = nextTempo;
      setTempo(nextTempo);
      engineRef.current?.setTempo(nextTempo);
      sceneRef.current?.setTempo(nextTempo);

      savePrefs({
        volume: nextVol,
        muted: nextMuted,
        tempo: nextTempo,
        ...(nextPlayerCount ? { playerCount: nextPlayerCount } : {}),
      });
      setMode(payload.prefs.mode);
      setAiLevel(payload.prefs.aiLevel);
      if (nextPlayerCount) {
        setPlayerCount(nextPlayerCount);
        playerCountRef.current = nextPlayerCount;
      }
    },
    [],
  );

  const toggleNoCall = useCallback(
    (v: boolean) => {
      setNoCall(v);
      noCallRef.current = v;
      if (onlineRoomRef.current) {
        onlineAdapterRef.current?.sendPrefs({ noCall: v });
      }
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

  const toggleAutoWin = useCallback((v: boolean) => {
    setAutoWin(v);
    autoWinRef.current = v;
    if (onlineRoomRef.current) {
      onlineAdapterRef.current?.sendPrefs({ autoWin: v });
    }
  }, []);

  const toggleAutoTsumogiri = useCallback((v: boolean) => {
    setAutoTsumogiri(v);
    autoTsumogiriRef.current = v;
    if (onlineRoomRef.current) {
      onlineAdapterRef.current?.sendPrefs({ autoTsumogiri: v });
    }
  }, []);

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

  const handleLeaveOnlineRoom = useCallback(() => {
    onlineAnimAbortRef.current?.abort();
    onlineAnimAbortRef.current = null;
    onlinePromptMetaRef.current = null;
    lastOnlineRoundKeyRef.current = '';
    onlineAdapterRef.current?.leaveRoom();
    setOnlineRoom(null);
    onlineRoomRef.current = null;
    setIsOnlineMatch(false);
    isOnlineMatchRef.current = false;
    setOnlineTimer(null);
    setOnlineRoundEndSync(null);
    setOnlineRoundReadySent(false);
    onlineRoundReadySentRef.current = false;
    setOnlineError(null);
    setRecoveryPendingMsg(null);
    resetAllVfx();
    setRoundResultModal(null);
    setWinCinematic(null);
    setActivePrompt(null);
    activePromptRef.current = null;
    setScreen('title');
    screenRef.current = 'title';
    document.body.dataset.state = 'title';
    sceneRef.current?.setMode('title');
  }, [resetAllVfx]);

  const returnToTitle = useCallback(() => {
    if (isOnlineMatchRef.current || onlineRoomRef.current) {
      handleLeaveOnlineRoom();
      return;
    }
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
  }, [handleLeaveOnlineRoom, resetAllVfx]);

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

      if (ev.key === 'Escape' && showDriveSyncRef.current) {
        ev.preventDefault();
        setShowDriveSync(false);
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

      if (ev.key === 'Escape' && onlineEntryOpenRef.current) {
        ev.preventDefault();
        setOnlineEntryOpen(false);
        return;
      }

      if (screenRef.current === 'title') {
        if (
          (ev.key === 'Enter' || ev.key === ' ') &&
          !showStats &&
          !showDriveSyncRef.current &&
          !showRulesRef.current &&
          !showPracticeRef.current &&
          !onlineEntryOpenRef.current &&
          !onlineRoomRef.current
        ) {
          ev.preventDefault();
          startNewGame();
        }
        return;
      }

      if (showRulesRef.current || showPracticeRef.current || showDriveSyncRef.current) return;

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

      // Keyboard navigation & action shortcuts during active self/claim prompts
      const prompt = activePromptRef.current;
      const st = stateRef.current;
      if (prompt?.type === 'self' && st) {
        if (ev.key === ' ' && prompt.legal.canTsumo) {
          ev.preventDefault();
          resolveHumanPrompt({ type: 'tsumo' });
          return;
        }

        if ((ev.key === 'r' || ev.key === 'R') && prompt.legal.riichiDiscards.length > 0) {
          ev.preventDefault();
          toggleRiichiSelect(!riichiSelectRef.current);
          return;
        }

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
        } else if ((ev.key === 'n' || ev.key === 'N') && !riichiSelectRef.current && prompt.legal.canKita) {
          ev.preventDefault();
          resolveHumanPrompt({ type: 'kita' });
        } else if ((ev.key === 'k' || ev.key === 'K') && !riichiSelectRef.current) {
          if (prompt.legal.ankans.length === 1) {
            ev.preventDefault();
            resolveHumanPrompt({ type: 'ankan', tileId: prompt.legal.ankans[0] });
          } else if (prompt.legal.ankans.length > 1) {
            ev.preventDefault();
            const candidates = prompt.legal.ankans.map((tid) => {
              const raw = st.players[0].hand.filter((t) => t.id === tid);
              const normal = raw.filter((t) => !t.isRed);
              const red = raw.filter((t) => t.isRed);
              return red.length > 0 && normal.length >= 2
                ? [normal[0], ...red, ...normal.slice(1)]
                : raw;
            });
            setSubChoices({ type: 'ankan', candidates });
          } else if (prompt.legal.kakans.length === 1) {
            ev.preventDefault();
            resolveHumanPrompt({ type: 'kakan', tileId: prompt.legal.kakans[0] });
          }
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
      } else if (prompt?.type === 'claim') {
        if (ev.key === ' ' && prompt.options.canRon) {
          ev.preventDefault();
          resolveHumanPrompt({ type: 'ron' });
        } else if (ev.key === 'x' || ev.key === 'X') {
          ev.preventDefault();
          resolveHumanPrompt({ type: 'pass' });
        } else if ((ev.key === 'c' || ev.key === 'C') && prompt.options.chiOptions.length > 0) {
          ev.preventDefault();
          if (prompt.options.chiOptions.length === 1) {
            resolveHumanPrompt({ type: 'chi', tiles: prompt.options.chiOptions[0] });
          } else {
            setSubChoices({ type: 'chi', candidates: prompt.options.chiOptions });
          }
        } else if ((ev.key === 'k' || ev.key === 'K') && prompt.options.minkanOptions.length > 0) {
          ev.preventDefault();
          resolveHumanPrompt({ type: 'minkan', tiles: prompt.options.minkanOptions[0] });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cycleCamera,
    handle3DTileClick,
    handle3DTileHover,
    resolveHumanPrompt,
    roundResultModal,
    showStats,
    startNewGame,
    syncInteractionTo3D,
    toggleMute,
    toggleRiichiSelect,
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
    const isSanma = curState.players.length === 3;
    humanHandCount = human.hand.length;
    humanRiverCount = human.discards.length;
    const baseHand = human.drawnTile
      ? human.hand.filter((t) => t.uid !== human.drawnTile!.uid)
      : human.hand;
    if (baseHand.length === 13 - 3 * human.melds.length) {
      const waits = getWaitingTiles(baseHand, human.melds, isSanma, human.kitaTiles);
      if (waits.length > 0) {
        waitHintText = `聴牌: ${waits.map(idToLabel).join('・')}`;
        currentTenpaiPopup = computeWaitDetails(curState, 0, baseHand, {
          mode: 'current_tenpai',
        });
      } else {
        const sh = calcShanten(toCounts(baseHand), human.melds.length, undefined, isSanma);
        waitHintText = assistEnabled ? `${sh}向聴（あと${sh}手）` : `${sh}向聴`;
      }
      isFuriten =
        human.isTempFuriten ||
        human.isRiichiFuriten ||
        isDiscardFuriten(baseHand, human.melds, human.discards, isSanma, human.kitaTiles);
    }
  }

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-[#040707]"
      data-screen={screen}
      data-player-count={curState ? curState.players.length : playerCount}
      data-rule-preset={
        curState
          ? curState.players.length === 3
            ? 'sanma'
            : curState.rules.tobi
              ? 'standard_dan'
              : 'mleague'
          : playerCount === 3
            ? 'sanma'
            : rulePreset
      }
      data-online={isOnlineMatch ? '1' : '0'}
      data-room-code={onlineRoom?.roomCode ?? ''}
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
        <div className="fixed inset-0 z-40 flex items-center justify-center p-6 bg-[#060913]/95 text-center">
          <div className="max-w-md rounded-[6px] border border-[#d4a94f]/45 bg-[#10182a] p-6">
            <h1 className="text-lg font-bold text-white mb-2">WebGL を初期化できませんでした</h1>
            <p className="text-xs text-slate-300">
              3D麻雀卓の表示にはWebGL対応ブラウザが必要です（詳細: {webglError}）。
            </p>
          </div>
        </div>
      )}

      {/* Title Screen */}
      {screen === 'title' && (!onlineRoom || onlineRoom.phase !== 'lobby') && (
        <TitleOverlay
          mode={mode}
          playerCount={playerCount}
          rulePreset={rulePreset}
          aiLevel={aiLevel}
          stats={stats}
          stats3p={stats3p}
          onChangeMode={setMode}
          onChangeRulePreset={handleChangeRulePreset}
          onChangePlayerCount={(nextCount) => {
            setPlayerCount(nextCount);
            playerCountRef.current = nextCount;
            savePrefs({ playerCount: nextCount });
            // Live-update the 3D title preview table so switching 4p/3p visually updates the table
            if (screenRef.current === 'title' && sceneRef.current) {
              const baseFour =
                rulePresetRef.current === 'standard_dan' ? STANDARD_DAN_RULES : M_LEAGUE_RULES;
              const preview = createGameState({
                seed: 20261124,
                rules:
                  nextCount === 3
                    ? { ...SANMA_RULES, mode: modeRef.current }
                    : { ...baseFour, mode: modeRef.current },
                names:
                  nextCount === 3
                    ? ['あなた', 'CPU 南', 'CPU 西']
                    : ['あなた', 'CPU 南', 'CPU 西', 'CPU 北'],
              });
              startNewRound(preview);
              const extraDraw = preview.wall[preview.drawCursor++];
              preview.players[0].drawnTile = extraDraw;
              preview.players[0].hand.push(extraDraw);
              stateRef.current = preview;
              setGameState(preview);
              sceneRef.current.syncState(preview, { event: 'round_start' });
            }
          }}
          onChangeAiLevel={setAiLevel}
          onStart={() => startNewGame({ practice: false })}
          onOpenOnline={() => {
            setOnlineError(null);
            setRecoveryPendingMsg(null);
            setOnlineEntryOpen(true);
          }}
          onOpenPractice={() => setShowPractice(true)}
          onOpenRules={() => setShowRules(true)}
          onOpenStats={() => setShowStats(true)}
          onOpenDriveSync={() => setShowDriveSync(true)}
          driveConnected={Boolean(driveAccessToken && !driveNeedsAuth)}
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
          autoWin={autoWin}
          autoTsumogiri={autoTsumogiri}
          twoClick={twoClick}
          hoverWaitPopup={hoverWaitPopup}
          currentTenpaiPopup={currentTenpaiPopup}
          hoveredTableTile={hoveredTableTile}
          scoreDisplayMode={scoreDisplayMode}
          handSafeBottomPx={handSafeBottomPx}
          onToggleScoreDisplayMode={() =>
            setScoreDisplayMode((m) => (m === 'absolute' ? 'diff' : 'absolute'))
          }
          isPracticeMatch={isPracticeMatch}
          lastDiscardFeedback={lastDiscardFeedback}
          practiceStats={practiceStats}
          onOpenPractice={() => setShowPractice(true)}
          onDismissFeedback={() => setLastDiscardFeedback(null)}
          isOnline={isOnlineMatch}
          onlineRoom={onlineRoom}
          onlineTimer={onlineTimer}
          onlineConnectionStatus={onlineStatus}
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
          onToggleAutoWin={toggleAutoWin}
          onToggleAutoTsumogiri={toggleAutoTsumogiri}
          onToggleTwoClick={(v) => {
            setTwoClick(v);
            selectedUidRef.current = -1;
            syncInteractionTo3D();
          }}
        />
      )}

      {/* Host-Approved Cross-Tab Seat Recovery Banner During Active Match */}
      {isOnlineMatch &&
        onlineRoom?.isHost &&
        onlineRoom.pendingRecoveryRequests.length > 0 && (
          <RecoveryApprovalBanner
            requests={onlineRoom.pendingRecoveryRequests}
            onRespond={(reqId, approve) =>
              onlineAdapterRef.current?.respondSeatRecovery(reqId, approve)
            }
          />
        )}

      {/* Online Entry Modal (Create / Join Private Room) */}
      {onlineEntryOpen && !onlineRoom && (
        <OnlineEntryModal
          initialRoomCode={initialInviteCode}
          defaultPlayerCount={playerCount}
          onlineAvailable={onlineAvailable}
          connectionStatus={onlineStatus}
          errorMsg={onlineError?.message ?? null}
          errorCode={onlineError?.code ?? null}
          recoveryPendingMsg={recoveryPendingMsg}
          onCreateRoom={(nickname, cfg: Partial<OnlineRoomConfig>) => {
            setOnlineError(null);
            setRecoveryPendingMsg(null);
            onlineAdapterRef.current?.createRoom(nickname, {
              mode,
              playerCount,
              cpuLevel: (aiLevel === 1 || aiLevel === 3 ? aiLevel : 2) as 1 | 2 | 3,
              ...cfg,
            });
          }}
          onJoinRoom={(roomCode, nickname) => {
            setOnlineError(null);
            setRecoveryPendingMsg(null);
            onlineAdapterRef.current?.joinRoom(roomCode, nickname);
          }}
          onRequestRecovery={(roomCode, nickname) => {
            setOnlineError(null);
            onlineAdapterRef.current?.requestSeatRecovery(roomCode, nickname);
          }}
          onClose={() => {
            setOnlineEntryOpen(false);
            setOnlineError(null);
            setRecoveryPendingMsg(null);
          }}
        />
      )}

      {/* Online Waiting Room (Lobby) */}
      {onlineRoom && onlineRoom.phase === 'lobby' && (
        <OnlineWaitingRoom
          room={onlineRoom}
          connectionStatus={onlineStatus}
          errorMsg={onlineError?.message ?? null}
          onUpdateConfig={(patch) => onlineAdapterRef.current?.updateConfig(patch)}
          onToggleReady={(ready) => onlineAdapterRef.current?.setReady(ready)}
          onStartMatch={() => {
            setOnlineError(null);
            onlineAdapterRef.current?.startMatch();
          }}
          onLeaveRoom={handleLeaveOnlineRoom}
          onRespondRecovery={(reqId, approve) =>
            onlineAdapterRef.current?.respondSeatRecovery(reqId, approve)
          }
        />
      )}

      {/* Round Result Modal (Exhaustive Draws & Multi-Ron) */}
      {roundResultModal && (
        <RoundResultModal
          state={roundResultModal.state}
          result={roundResultModal.result}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          onlineRoundEndSync={isOnlineMatch ? onlineRoundEndSync : null}
          onlineReadySent={isOnlineMatch ? onlineRoundReadySent : false}
          onContinue={() => {
            if (isOnlineMatch) {
              sendOnlineRoundReady();
              return;
            }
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
          initialSkipAct2={winCinematic.initialSkipAct2}
          act2HoldMsOverride={winCinematic.act2HoldMsOverride}
          audioCueAlreadyPlayed={winCinematic.audioCueAlreadyPlayed}
          onlineRoundEndSync={isOnlineMatch ? onlineRoundEndSync : null}
          onlineReadySent={isOnlineMatch ? onlineRoundReadySent : false}
          onDismiss={winCinematic.resolve}
        />
      )}

      {/* Game Over Modal */}
      {screen === 'gameover' && curState && (
        <GameOverModal
          state={curState}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          isOnline={isOnlineMatch}
          isOnlineHost={Boolean(onlineRoom?.isHost)}
          onPlayAgain={() => {
            if (isOnlineMatch) {
              onlineAdapterRef.current?.rematch();
              return;
            }
            startNewGame({ practice: isPracticeMatch });
          }}
          onReturnTitle={returnToTitle}
          onLeaveOnline={handleLeaveOnlineRoom}
        />
      )}

      {/* Pause Modal */}
      {screen === 'paused' && (
        <PauseModal
          mode={mode}
          playerCount={playerCount}
          rulePreset={rulePreset}
          aiLevel={aiLevel}
          tempo={tempo}
          volume={volume}
          muted={muted}
          isPracticeMatch={isPracticeMatch}
          practiceStats={practiceStats}
          isOnline={isOnlineMatch}
          onLeaveOnline={handleLeaveOnlineRoom}
          onChangeMode={setMode}
          onChangePlayerCount={(nextCount) => {
            setPlayerCount(nextCount);
            playerCountRef.current = nextCount;
            savePrefs({ playerCount: nextCount });
          }}
          onChangeRulePreset={handleChangeRulePreset}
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
          stats3p={stats3p}
          initialPlayerCount={
            screen === 'playing' || screen === 'paused' || screen === 'gameover'
              ? curState?.players.length === 3
                ? 3
                : 4
              : playerCount
          }
          onReset={setStats}
          onReset3p={setStats3p}
          onOpenDriveSync={() => {
            setShowStats(false);
            setShowDriveSync(true);
          }}
          onClose={() => setShowStats(false)}
        />
      )}

      {/* Rules & Yaku Guide Modal */}
      {showRules && (
        <RulesModal
          initialPlayerCount={
            screen === 'playing' || screen === 'paused' || screen === 'gameover'
              ? curState?.players.length === 3
                ? 3
                : 4
              : playerCount
          }
          onClose={() => setShowRules(false)}
        />
      )}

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

      {/* Google Drive Sync Modal */}
      {showDriveSync && (
        <DriveSyncModal
          user={driveUser}
          accessToken={driveAccessToken}
          needsAuth={driveNeedsAuth}
          isSigningIn={driveSigningIn}
          stats={stats}
          stats3p={stats3p}
          playerCount={playerCount}
          volume={volume}
          muted={muted}
          tempo={tempo}
          mode={mode}
          aiLevel={aiLevel}
          onGoogleSignIn={handleGoogleSignIn}
          onSignOut={handleGoogleSignOut}
          onTokenExpired={handleDriveTokenExpired}
          onApplySyncedProfile={handleApplySyncedProfile}
          onClose={() => setShowDriveSync(false)}
        />
      )}
    </main>
  );
}
