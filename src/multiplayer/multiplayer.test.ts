import assert from 'node:assert/strict';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import {
  GameState,
  RoundResult,
  Tile,
  createGameState,
  startNewRound,
} from '../mahjong/rules';
import {
  ClaimAction,
  ClaimOptions,
  SelfAction,
  decideSelfAction,
} from '../mahjong/advisor';
import { GameEngine } from '../mahjong/engine';
import {
  ClientGameState,
  ClientPromptPayload,
  ClientRoomState,
  ServerGameState,
  ServerToClientMessage,
  resolveRoundAdvanceTimeoutMs,
} from './protocol';
import {
  ParallelClaimResolver,
  projectGameStateForSeat,
  projectVisualEventForSeat,
  toRelativeSeat,
} from './projector';
import { OnlineRoomManager, RoomManagerOptions } from './serverRoomManager';

// ============================================================================
// Helper: Ephemeral Real WebSocket Test Harness
// ============================================================================

interface TestWsClient {
  ws: WebSocket;
  messages: ServerToClientMessage[];
  send: (msg: unknown) => void;
  waitFor: <T extends ServerToClientMessage['type']>(
    type: T,
    predicate?: (msg: Extract<ServerToClientMessage, { type: T }>) => boolean,
    timeoutMs?: number,
  ) => Promise<Extract<ServerToClientMessage, { type: T }>>;
  close: () => Promise<void>;
}

async function createTestServer(opts: RoomManagerOptions = {}) {
  const manager = new OnlineRoomManager({
    heartbeatIntervalMs: 0,
    gcSweepIntervalMs: 60,
    cpuDelayMs: 5,
    eventPaceMs: 0,
    cpuTakeoverTriggerDelayMs: 10,
    roundEndTimeoutOverrideMs: 400,
    ...opts,
  });

  const httpServer = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });
  wss.on('connection', (ws) => {
    manager.attachSocket(ws);
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address();
  assert(addr && typeof addr !== 'string');
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  const clients: TestWsClient[] = [];

  const connect = async (): Promise<TestWsClient> => {
    const ws = new WebSocket(wsUrl);
    const messages: ServerToClientMessage[] = [];
    const waiters: Array<{
      type: ServerToClientMessage['type'];
      predicate?: (msg: ServerToClientMessage) => boolean;
      resolve: (msg: ServerToClientMessage) => void;
    }> = [];

    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerToClientMessage;
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (w.type === msg.type && (!w.predicate || w.predicate(msg))) {
          waiters.splice(i, 1);
          w.resolve(msg);
        }
      }
    });

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });

    const client: TestWsClient = {
      ws,
      messages,
      send: (msg: unknown) => {
        ws.send(JSON.stringify(msg));
      },
      waitFor: <T extends ServerToClientMessage['type']>(
        type: T,
        predicate?: (msg: Extract<ServerToClientMessage, { type: T }>) => boolean,
        timeoutMs = 5000,
      ) => {
        // Check already buffered messages from newest to oldest or first matching unconsumed?
        // Only match messages arriving from now onward OR already buffered if called right after send.
        const existingIdx = messages.findIndex(
          (m) =>
            m.type === type &&
            (!predicate || predicate(m as Extract<ServerToClientMessage, { type: T }>)),
        );
        if (existingIdx >= 0) {
          const found = messages.splice(existingIdx, 1)[0] as Extract<
            ServerToClientMessage,
            { type: T }
          >;
          return Promise.resolve(found);
        }

        return new Promise<Extract<ServerToClientMessage, { type: T }>>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(
              new Error(
                `Timed out waiting for WS message "${type}" after ${timeoutMs}ms (received: ${messages.map((m) => m.type).join(', ')})`,
              ),
            );
          }, timeoutMs);
          waiters.push({
            type,
            predicate: predicate as ((msg: ServerToClientMessage) => boolean) | undefined,
            resolve: (m) => {
              clearTimeout(timer);
              const idx = messages.indexOf(m);
              if (idx >= 0) messages.splice(idx, 1);
              resolve(m as Extract<ServerToClientMessage, { type: T }>);
            },
          });
        });
      },
      close: () =>
        new Promise<void>((resolve) => {
          if (ws.readyState === WebSocket.CLOSED) {
            resolve();
            return;
          }
          ws.once('close', () => resolve());
          ws.close();
        }),
    };
    clients.push(client);
    return client;
  };

  const cleanup = async () => {
    for (const c of clients) {
      await c.close();
    }
    manager.shutdown();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  };

  return { manager, connect, cleanup };
}

function makeTile(id: number, uid: number, isRed = false): Tile {
  return { id, uid, isRed };
}

// ============================================================================
// 1. Pure Node Engine Simulation & CPU Latency Benchmark
// ============================================================================

test('Node-only GameEngine runs full CPU tonpuu match cleanly with low CPU decision latency', async () => {
  const st = createGameState({
    seed: 20261202,
    rules: { mode: 'tonpuu' },
    aiLevel: 2,
    names: ['CPU 東', 'CPU 南', 'CPU 西', 'CPU 北'],
  });
  let roundsCompleted = 0;

  const engine = new GameEngine(st, {
    headless: true,
    isHumanSeat: () => false,
    yieldToEventLoop: true,
    onRoundEnd: async () => {
      roundsCompleted++;
    },
  });

  const t0 = performance.now();
  await engine.runGame();
  const elapsedMs = performance.now() - t0;

  assert.equal(st.gameOver, true, 'Tonpuu match should complete to gameOver');
  assert.ok(roundsCompleted >= 4, `Expected at least 4 rounds, got ${roundsCompleted}`);

  const totalPoints =
    st.players.reduce((acc, p) => acc + p.score, 0) + st.riichiSticks * 1000;
  assert.equal(totalPoints, 100000, 'Total points + riichi sticks must remain 100,000');

  // Direct CPU decision latency micro-benchmark across 20 random hands
  const samples: number[] = [];
  for (let s = 1; s <= 20; s++) {
    const benchState = createGameState({ seed: 9000 + s, aiLevel: 2 });
    startNewRound(benchState);
    const draw = benchState.wall[benchState.drawCursor++];
    benchState.players[0].hand.push(draw);
    benchState.players[0].drawnTile = draw;
    const legal = {
      canTsumo: false,
      tsumoScore: null,
      riichiDiscards: [],
      ankans: [],
      kakans: [],
      discards: [...benchState.players[0].hand],
    };
    const start = performance.now();
    decideSelfAction(benchState, 0, legal);
    samples.push(performance.now() - start);
  }
  const avgMs = samples.reduce((a, b) => a + b, 0) / samples.length;
  const maxMs = Math.max(...samples);
  assert.ok(
    avgMs < 50 && maxMs < 200,
    `CPU decision latency too high: avg=${avgMs.toFixed(2)}ms max=${maxMs.toFixed(2)}ms (full game=${elapsedMs.toFixed(0)}ms)`,
  );
});

// ============================================================================
// 2. Shuffled Non-Sequential Tile UIDs per Round
// ============================================================================

test('startNewRound assigns unique, shuffled, non-sequential UIDs that do not leak tile.id', () => {
  const st = createGameState({ seed: 777123 });
  startNewRound(st);

  const allTiles: Tile[] = [
    ...st.players.flatMap((p) => p.hand),
    ...st.wall.slice(st.drawCursor),
    ...st.deadWall,
  ];
  assert.equal(allTiles.length, 136);

  const uidSet = new Set(allTiles.map((t) => t.uid));
  assert.equal(uidSet.size, 136, 'All 136 tile UIDs must be unique');

  // Verify UIDs are NOT monotonic with tile.id
  const sortedByUid = [...allTiles].sort((a, b) => a.uid - b.uid);
  let inversions = 0;
  for (let i = 1; i < sortedByUid.length; i++) {
    if (sortedByUid[i].id < sortedByUid[i - 1].id) inversions++;
  }
  assert.ok(
    inversions > 20,
    `Expected shuffled non-sequential UIDs (many tile.id inversions), got only ${inversions}`,
  );
});

// ============================================================================
// 3. SeatProjector: Complete 4-Seat Rotation & Zero-Leak Masking
// ============================================================================

test('SeatProjector rotates every seat field accurately for viewers 0..3 and masks all hidden info', () => {
  const st = createGameState({
    seed: 123456,
    names: ['Alice', 'Bob', 'Charlie', 'Dana'],
  });
  startNewRound(st);
  st.initialDealer = 1;
  st.dealer = 2;
  st.turn = 3;

  // Give seat 1 a meld claimed from seat 3
  const p1Tile = st.players[1].hand[0];
  const calledTile = makeTile(p1Tile.id, 9902);
  st.players[1].melds.push({
    type: 'pon',
    tiles: [p1Tile, makeTile(p1Tile.id, 9901), calledTile],
    from: 3,
    calledTile,
  });

  // Give seat 3 a discard called by seat 1
  const dTile = st.players[3].hand[0];
  st.players[3].discards.push({
    tile: dTile,
    isTsumogiri: false,
    isRiichiDeclare: false,
    calledBy: 1,
  });
  st.lastDiscard = {
    seat: 3,
    tile: dTile,
    isRiichiDeclare: false,
    isKakan: false,
  };
  st.discardSequence.push({ seat: 3, tileId: dTile.id, roundDiscardIdx: 0 });
  st.players[2].drawnTile = st.players[2].hand[0];
  st.players[2].isRiichi = true;
  st.players[2].riichiDiscardsSnapshot = 7;

  const serverState = st as unknown as ServerGameState;

  for (let viewer = 0; viewer < 4; viewer++) {
    const projected: ClientGameState = projectGameStateForSeat(serverState, viewer);

    assert.equal(projected.__viewSpace, 'relative');
    assert.equal(projected.viewerSeat, 0);
    assert.equal(projected.seed, 0, 'PRNG seed must be zeroed');

    // Rotated players & seat indices
    for (let rel = 0; rel < 4; rel++) {
      const abs = (viewer + rel) % 4;
      assert.equal(projected.players[rel].seat, rel);
      assert.equal(projected.players[rel].name, st.players[abs].name);
      assert.equal(
        projected.players[rel].riichiDiscardsSnapshot,
        st.players[abs].riichiDiscardsSnapshot,
        'Public riichiDiscardsSnapshot must be preserved for all seats (never collapsed to -1)',
      );

      if (rel === 0) {
        assert.ok(
          projected.players[0].hand.every((t) => t.id >= 0),
          'Viewer own hand must remain visible',
        );
      } else {
        assert.ok(
          projected.players[rel].hand.every((t) => t.id === -1 && !t.isRed && t.uid < 0),
          `Opponent relSeat=${rel} hand must be completely masked with negative sentinel UIDs`,
        );
        if (projected.players[rel].drawnTile) {
          assert.equal(projected.players[rel].drawnTile!.id, -1);
          assert.ok(projected.players[rel].drawnTile!.uid < 0);
        }
      }
    }

    // Rotated scalar seat fields
    assert.equal(projected.initialDealer, toRelativeSeat(1, viewer));
    assert.equal(projected.dealer, toRelativeSeat(2, viewer));
    assert.equal(projected.turn, toRelativeSeat(3, viewer));
    assert.equal(projected.lastDiscard?.seat, toRelativeSeat(3, viewer));
    assert.equal(projected.discardSequence[0].seat, toRelativeSeat(3, viewer));

    // Rotated meld.from & discard.calledBy
    const p1Rel = toRelativeSeat(1, viewer);
    const p3Rel = toRelativeSeat(3, viewer);
    assert.equal(projected.players[p1Rel].melds[0].from, p3Rel);
    assert.equal(projected.players[p3Rel].discards[0].calledBy, p1Rel);

    // Wall completely masked
    assert.ok(
      projected.wall.every((t) => t.id === -1 && t.uid < 0),
      'All wall tiles must be masked',
    );

    // Dead wall: only initial dora indicator (index 4) visible; ura-dora (index 5) & others masked
    assert.equal(projected.deadWall[4].id, st.deadWall[4].id);
    assert.equal(projected.deadWall[5].id, -1, 'Ura-dora must remain masked mid-round');
    assert.equal(projected.deadWall[0].id, -1, 'Rinshan tiles must remain masked');
  }

  // VisualEvent masking: opponent draw tile must be masked, self draw tile kept visible
  const drawEvt = { type: 'draw' as const, seat: 2, tile: st.players[2].hand[0] };
  const forSeat0 = projectVisualEventForSeat(drawEvt, 0);
  const forSeat2 = projectVisualEventForSeat(drawEvt, 2);
  assert.equal(forSeat0.type, 'draw');
  assert.equal(forSeat0.seat, 2);
  assert.equal(forSeat0.tile.id, -1);
  assert.equal(forSeat2.type, 'draw');
  assert.equal(forSeat2.seat, 0);
  assert.equal(forSeat2.tile.id, st.players[2].hand[0].id);
});

// ============================================================================
// 4. ParallelClaimResolver: Early Resolution & Double/Triple Ron Preservation
// ============================================================================

test('ParallelClaimResolver resolves early when unbeatable, while preserving Double and Triple Ron', () => {
  const emptyOpts = (): ClaimOptions => ({
    canRon: false,
    ronScore: null,
    ponOptions: [],
    minkanOptions: [],
    chiOptions: [],
  });

  // Case A: Single Ron candidate + Pon candidate -> Ron immediately resolves
  const rSingle = new ParallelClaimResolver([
    { seat: 1, options: { ...emptyOpts(), canRon: true } },
    { seat: 2, options: { ...emptyOpts(), ponOptions: [[makeTile(0, 1), makeTile(0, 2)]] } },
  ]);
  assert.equal(rSingle.submit(1, { type: 'ron' }), true, 'Single Ron should early-resolve');

  // Case B: Double Ron (seats 1 & 3 can Ron) + Chi (seat 2)
  const rDouble = new ParallelClaimResolver([
    { seat: 1, options: { ...emptyOpts(), canRon: true } },
    { seat: 2, options: { ...emptyOpts(), chiOptions: [[makeTile(1, 3), makeTile(2, 4)]] } },
    { seat: 3, options: { ...emptyOpts(), canRon: true } },
  ]);
  assert.equal(
    rDouble.submit(1, { type: 'ron' }),
    false,
    'First Ron must wait for second Ron candidate to preserve Double Ron',
  );
  assert.equal(
    rDouble.submit(3, { type: 'ron' }),
    true,
    'Second Ron completes all Ron candidates and skips Chi immediately',
  );
  const finalDouble = rDouble.finalizeWithPasses();
  assert.equal(finalDouble.get(1)?.type, 'ron');
  assert.equal(finalDouble.get(3)?.type, 'ron');
  assert.equal(finalDouble.get(2)?.type, 'pass');

  // Case C: Triple Ron (seats 1, 2, 3 all can Ron)
  const rTriple = new ParallelClaimResolver([
    { seat: 1, options: { ...emptyOpts(), canRon: true } },
    { seat: 2, options: { ...emptyOpts(), canRon: true } },
    { seat: 3, options: { ...emptyOpts(), canRon: true } },
  ]);
  assert.equal(rTriple.submit(1, { type: 'ron' }), false);
  assert.equal(rTriple.submit(2, { type: 'ron' }), false);
  assert.equal(rTriple.submit(3, { type: 'ron' }), true);
  const finalTriple = rTriple.finalizeWithPasses();
  assert.equal(finalTriple.get(1)?.type, 'ron');
  assert.equal(finalTriple.get(2)?.type, 'ron');
  assert.equal(finalTriple.get(3)?.type, 'ron');

  // Case D: Pon waits for Ron candidate; once Ron passes, resolves immediately over Chi
  const rPonVsRon = new ParallelClaimResolver([
    { seat: 1, options: { ...emptyOpts(), canRon: true } },
    { seat: 2, options: { ...emptyOpts(), ponOptions: [[makeTile(5, 10), makeTile(5, 11)]] } },
    { seat: 3, options: { ...emptyOpts(), chiOptions: [[makeTile(4, 12), makeTile(6, 13)]] } },
  ]);
  assert.equal(
    rPonVsRon.submit(2, { type: 'pon', tiles: [makeTile(5, 10), makeTile(5, 11)] }),
    false,
    'Pon cannot resolve while seat 1 might Ron',
  );
  assert.equal(
    rPonVsRon.submit(1, { type: 'pass' }),
    true,
    'Once Ron passes, Pon beats Chi and resolves immediately',
  );
});

// ============================================================================
// 5. Kokushi Ankan Ron Integration in GameEngine
// ============================================================================

test('GameEngine triggers unified parallel claim prompt for Kokushi Ankan Ron', async () => {
  const st = createGameState({
    seed: 4242,
    rules: { mode: 'tonpuu' },
    names: ['East', 'South', 'West', 'North'],
  });

  // Construct deterministic state after round start:
  // Seat 0 holds four 1m (id 0) and declares Ankan of 1m.
  // Seat 1 holds 12 other terminals/honors + extra 9m (pair), waiting on 1m for Kokushi Musou!
  let sawAnkanPrompt = false;
  let capturedResult: GameState['lastRoundResult'] = null;
  let injected = false;

  const engine = new GameEngine(st, {
    headless: false,
    cpuDelayMs: 0,
    isHumanSeat: (seat) => seat === 0 || seat === 1,
    onRender: (cur, extra) => {
      if (extra.event === 'round_start' && !injected) {
        injected = true;
        // Seat 0: 4x 1m + 9 non-1m tiles -> 13 tiles; next draw gives 14th tile (2p)
        cur.players[0].hand = [
          makeTile(0, 5001),
          makeTile(0, 5002),
          makeTile(0, 5003),
          makeTile(0, 5004),
          makeTile(2, 5005),
          makeTile(3, 5006),
          makeTile(4, 5007),
          makeTile(11, 5008),
          makeTile(12, 5009),
          makeTile(13, 5010),
          makeTile(20, 5011),
          makeTile(21, 5012),
          makeTile(22, 5013),
        ];
        // Seat 1: Kokushi waiting on 1m (id 0): 9m,9m, 1p,9p, 1s,9s, E,S,W,N, Wh,G,R
        cur.players[1].hand = [
          makeTile(8, 6001),
          makeTile(8, 6002),
          makeTile(9, 6003),
          makeTile(17, 6004),
          makeTile(18, 6005),
          makeTile(26, 6006),
          makeTile(27, 6007),
          makeTile(28, 6008),
          makeTile(29, 6009),
          makeTile(30, 6010),
          makeTile(31, 6011),
          makeTile(32, 6012),
          makeTile(33, 6013),
        ];
        // Ensure seat 0's first draw is a harmless tile (2p = id 10)
        cur.wall[cur.drawCursor] = makeTile(10, 7001);
      }
    },
    onSelfPrompt: async (_cur, seat, legal): Promise<SelfAction> => {
      if (seat === 0 && legal.ankans.includes(0)) {
        return { type: 'ankan', tileId: 0 };
      }
      return { type: 'discard', tile: legal.discards[0] };
    },
    onParallelClaimPrompt: async (_cur, candidates, kind) => {
      const res = new Map<number, ClaimAction>();
      if (kind === 'ankan') {
        sawAnkanPrompt = true;
        for (const c of candidates) {
          res.set(c.seat, c.options.canRon ? { type: 'ron' } : { type: 'pass' });
        }
      } else {
        for (const c of candidates) res.set(c.seat, { type: 'pass' });
      }
      return res;
    },
    onRoundEnd: async (_cur, result) => {
      capturedResult = result;
      engine.stop();
    },
  });

  await engine.runGame();

  assert.equal(sawAnkanPrompt, true, 'Ankan must trigger parallel claim prompt for Kokushi');
  const finalResult = capturedResult as RoundResult | null;
  assert.ok(finalResult && finalResult.type === 'win');
  assert.equal(finalResult.winType, 'chankan');
  assert.equal(finalResult.winners[0].seat, 1);
  assert.equal(finalResult.winners[0].score.isYakuman, true);
  assert.ok(
    resolveRoundAdvanceTimeoutMs(finalResult) === 32_000,
    'Yakuman round-end auto-advance timeout should scale to 32s',
  );
});

// ============================================================================
// 6. Live WebSocket Integration: Lobby, Perspective, Actions, Reconnect, Recovery, Takeover, GC
// ============================================================================

test('Live WS: 2-player create/join, duplicate nickname rejection, mid-match rejection, rotated perspectives, promptSeq validation', async () => {
  const srv = await createTestServer();
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'ホスト太郎',
      config: { mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 15 },
    });
    const hostJoined = await host.waitFor('room:joined');
    const roomCode = hostJoined.roomCode;
    assert.equal(roomCode.length, 6);
    assert.equal(hostJoined.room.isHost, true);
    assert.equal(hostJoined.room.canStart, true, '1 human + 3 CPU test start must be allowed');

    // Duplicate nickname rejected
    const dup = await srv.connect();
    dup.send({ type: 'room:join', roomCode, nickname: 'ホスト太郎' });
    const dupErr = await dup.waitFor('room:error');
    assert.equal(dupErr.code, 'DUPLICATE_NICKNAME');
    await dup.close();

    // Valid guest joins
    const guest = await srv.connect();
    guest.send({ type: 'room:join', roomCode, nickname: 'ゲスト花子' });
    const guestJoined = await guest.waitFor('room:joined');
    assert.equal(guestJoined.room.isHost, false);
    assert.equal(guestJoined.room.canStart, false, 'Must wait for guest ready');

    // Guest marks ready
    guest.send({ type: 'room:set_ready', ready: true });
    const hostReadyRoom = await host.waitFor('room:state', (m) => m.room.canStart);
    assert.equal(hostReadyRoom.room.connectedHumans, 2);

    // Host starts match
    host.send({ type: 'room:start' });
    const hostSnap = await host.waitFor('game:snapshot');
    const guestSnap = await guest.waitFor('game:snapshot');

    // Both clients see themselves at seat 0 and each other's concealed hands masked
    assert.equal(hostSnap.state.players[0].name, 'ホスト太郎');
    assert.equal(guestSnap.state.players[0].name, 'ゲスト花子');
    assert.equal(hostSnap.state.players[1].name, 'ゲスト花子');
    assert.equal(guestSnap.state.players[3].name, 'ホスト太郎');
    assert.ok(hostSnap.state.players[0].hand.every((t) => t.id >= 0));
    assert.ok(hostSnap.state.players[1].hand.every((t) => t.id === -1));
    assert.ok(guestSnap.state.players[0].hand.every((t) => t.id >= 0));
    assert.ok(guestSnap.state.players[3].hand.every((t) => t.id === -1));

    // Mid-match join rejected
    const late = await srv.connect();
    late.send({ type: 'room:join', roomCode, nickname: '途中参加' });
    const lateErr = await late.waitFor('room:error');
    assert.equal(lateErr.code, 'MATCH_IN_PROGRESS');
    await late.close();

    // Host (absSeat 0, dealer) gets first self prompt
    const promptMsg = await host.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'self',
    );
    const selfPrompt = promptMsg.prompt as Extract<ClientPromptPayload, { type: 'self' }>;
    const discardTile = selfPrompt.legal.discards[0];

    // Stale promptSeq is ignored
    host.send({
      type: 'game:action',
      payload: { promptSeq: selfPrompt.promptSeq - 1, actionType: 'discard', tileUid: discardTile.uid },
    });

    // Valid seat-less game:action succeeds and broadcasts discard event to guest
    host.send({
      type: 'game:action',
      payload: { promptSeq: selfPrompt.promptSeq, actionType: 'discard', tileUid: discardTile.uid },
    });
    const guestDiscardEvt = await guest.waitFor(
      'game:event',
      (m) => m.event.type === 'discard' && m.event.seat === 3,
    );
    assert.equal(guestDiscardEvt.event.type, 'discard');
    assert.equal(guestDiscardEvt.event.tile.uid, discardTile.uid);
  } finally {
    await srv.cleanup();
  }
});

test('Live WS: sessionStorage seatToken reconnect, invalid token rejection, and host-approved cross-tab recovery rotating token', async () => {
  const srv = await createTestServer({ graceWaitMs: 2500 });
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'HostA',
      config: { mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 15 },
    });
    const hostJoined = await host.waitFor('room:joined');
    const roomCode = hostJoined.roomCode;

    const guest = await srv.connect();
    guest.send({ type: 'room:join', roomCode, nickname: 'GuestB' });
    const guestJoined = await guest.waitFor('room:joined');
    const oldToken = guestJoined.seatToken;

    guest.send({ type: 'room:set_ready', ready: true });
    await host.waitFor('room:state', (m) => m.room.canStart);

    host.send({ type: 'room:start' });
    await host.waitFor('game:snapshot');
    await guest.waitFor('game:snapshot');

    // Invalid token rejected
    const attacker = await srv.connect();
    attacker.send({
      type: 'room:reconnect',
      roomCode,
      seatToken: '000000000000000000000000000000000000000000000000',
    });
    const badTokErr = await attacker.waitFor('room:error');
    assert.equal(badTokErr.code, 'INVALID_TOKEN');
    await attacker.close();

    // Guest disconnects (simulating tab reload)
    await guest.close();
    await host.waitFor('room:state', (m) =>
      m.room.seats.some((s) => s.name === 'GuestB' && s.connection === 'grace_wait'),
    );

    // Same tab reconnects automatically via saved seatToken
    const guestReloaded = await srv.connect();
    guestReloaded.send({ type: 'room:reconnect', roomCode, seatToken: oldToken });
    const rejoin = await guestReloaded.waitFor('room:joined');
    assert.equal(rejoin.seatToken, oldToken);
    const snap = await guestReloaded.waitFor('game:snapshot');
    assert.equal(snap.state.players[0].name, 'GuestB');

    // Now simulate cross-tab recovery: guest closes without token -> new device requests recovery
    await guestReloaded.close();
    await host.waitFor('room:state', (m) =>
      m.room.seats.some((s) => s.name === 'GuestB' && s.connection === 'grace_wait'),
    );

    const newDevice = await srv.connect();
    newDevice.send({ type: 'room:request_recovery', roomCode, nickname: 'GuestB' });
    await newDevice.waitFor('room:recovery_pending');

    const hostReqState = await host.waitFor(
      'room:state',
      (m) => m.room.pendingRecoveryRequests.length === 1,
    );
    const reqId = hostReqState.room.pendingRecoveryRequests[0].requestId;

    // Host approves recovery -> newDevice gets rotated token & snapshot
    host.send({ type: 'room:respond_recovery', requestId: reqId, approve: true });
    const recoveredJoin = await newDevice.waitFor('room:joined');
    assert.notEqual(
      recoveredJoin.seatToken,
      oldToken,
      'Host-approved recovery MUST rotate seatToken',
    );
    await newDevice.waitFor('game:snapshot');

    // Old token is now permanently revoked!
    const oldDevice = await srv.connect();
    oldDevice.send({ type: 'room:reconnect', roomCode, seatToken: oldToken });
    const revokedErr = await oldDevice.waitFor('room:error');
    assert.equal(revokedErr.code, 'INVALID_TOKEN');
    await oldDevice.close();
  } finally {
    await srv.cleanup();
  }
});

test('Live WS: grace_wait expiry triggers immediate cpu_takeover on active turn, host auto-transfer, and all-disconnected GC', async () => {
  const srv = await createTestServer({
    graceWaitMs: 120,
    allDisconnectedGcMs: 220,
    gcSweepIntervalMs: 40,
  });
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'HostOne',
      config: { mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 30 },
    });
    const hostJoined = await host.waitFor('room:joined');
    const roomCode = hostJoined.roomCode;

    const guest = await srv.connect();
    guest.send({ type: 'room:join', roomCode, nickname: 'GuestTwo' });
    await guest.waitFor('room:joined');
    guest.send({ type: 'room:set_ready', ready: true });
    await host.waitFor('room:state', (m) => m.room.canStart);

    host.send({ type: 'room:start' });
    await host.waitFor('game:snapshot');
    await guest.waitFor('game:snapshot');

    // Wait until host holds active self prompt (30s timer!)
    await host.waitFor('game:prompt', (m) => m.prompt !== null && m.prompt.type === 'self');

    // Host disconnects during their 30s turn!
    const t0 = performance.now();
    await host.close();

    // Within ~1s (NOT 30s!), host seat must enter cpu_takeover, host transfers to GuestTwo,
    // AND CPU immediately plays HostOne's discard!
    const transferredState = await guest.waitFor(
      'room:state',
      (m) =>
        m.room.isHost === true &&
        m.room.seats.some((s) => s.name === 'HostOne' && s.connection === 'cpu_takeover'),
      2500,
    );
    assert.equal(transferredState.room.isHost, true, 'Host must auto-transfer to GuestTwo');

    await guest.waitFor('game:event', (m) => m.event.type === 'discard', 2500);
    const takeoverElapsed = performance.now() - t0;
    assert.ok(
      takeoverElapsed < 3000,
      `CPU takeover should trigger immediately after graceWaitMs (not wait 30s); took ${takeoverElapsed.toFixed(0)}ms`,
    );

    // Now guest also disconnects -> all humans disconnected -> room GC destroys it
    await guest.close();
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 3000;
      const poll = () => {
        if (srv.manager.rooms.size === 0) {
          resolve();
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error(`Room was not garbage-collected; remaining=${srv.manager.rooms.size}`));
          return;
        }
        setTimeout(poll, 30);
      };
      poll();
    });
    assert.equal(srv.manager.rooms.size, 0);
  } finally {
    await srv.cleanup();
  }
});

test('Live WS: game:prefs immediate resolution (autoTsumogiri self prompt & noCall claim prompt) and cpu_takeover ignores game:action', async () => {
  const srv = await createTestServer({
    claimTimerMs: 15_000,
    graceWaitMs: 80,
  });
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'HostPref',
      config: { mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 30 },
    });
    const hostJoined = await host.waitFor('room:joined');
    const roomCode = hostJoined.roomCode;

    const guest = await srv.connect();
    guest.send({ type: 'room:join', roomCode, nickname: 'GuestPref' });
    await guest.waitFor('room:joined');
    guest.send({ type: 'room:set_ready', ready: true });
    await host.waitFor('room:state', (m) => m.room.canStart);

    host.send({ type: 'room:start' });
    await host.waitFor('game:snapshot');
    await guest.waitFor('game:snapshot');

    // Wait for host's first self prompt
    const firstPromptMsg = await host.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'self',
    );
    const firstSelf = firstPromptMsg.prompt as Extract<ClientPromptPayload, { type: 'self' }>;
    const hostDiscardTile = firstSelf.legal.discards[0];

    // Configure guest hand deterministically so hostDiscardTile triggers a non-Ron Pon claim on seat 1
    const internalRoom = srv.manager.rooms.get(roomCode);
    assert(internalRoom && internalRoom.serverState);
    const targetId = hostDiscardTile.id;
    const altBase = targetId === 27 ? 28 : 27;
    const fillerIds = [0, 4, 8, 9, 13, 17, 18, 22, 26, altBase, altBase === 28 ? 29 : 28];
    internalRoom.serverState.players[1].hand = [
      makeTile(targetId, 95001),
      makeTile(targetId, 95002),
      ...fillerIds.map((id, idx) => makeTile(id, 95003 + idx)),
    ];

    // Host discards -> guest receives long 15s claim prompt
    host.send({
      type: 'game:action',
      payload: {
        promptSeq: firstSelf.promptSeq,
        actionType: 'discard',
        tileUid: hostDiscardTile.uid,
      },
    });
    const claimPromptMsg = await guest.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'claim',
    );
    assert.equal(claimPromptMsg.prompt?.type, 'claim');

    // Guest enables noCall mid-claim -> must resolve claim immediately without waiting 15s
    const tClaim = performance.now();
    guest.send({ type: 'game:prefs', prefs: { noCall: true } });
    await guest.waitFor('game:prompt', (m) => m.prompt === null, 1500);
    const guestTurnPrompt = await guest.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'self',
      2000,
    );
    assert.ok(
      performance.now() - tClaim < 2000,
      'noCall toggle during active claim prompt should pass immediately',
    );

    // Ensure guest prompt is non-tsumo & non-kyushu (clear draw/hand if needed) and test autoTsumogiri immediate resolution
    const guestSelf = guestTurnPrompt.prompt as Extract<ClientPromptPayload, { type: 'self' }>;
    if (!guestSelf.legal.canTsumo && !guestSelf.legal.canKyushu) {
      const tSelf = performance.now();
      guest.send({ type: 'game:prefs', prefs: { autoTsumogiri: true } });
      await guest.waitFor('game:prompt', (m) => m.prompt === null, 1500);
      await host.waitFor('game:event', (m) => m.event.type === 'discard' && m.event.seat === 1, 1500);
      assert.ok(
        performance.now() - tSelf < 1500,
        'autoTsumogiri toggle during active self prompt should discard immediately',
      );
    }

    // Wait for host's next turn (enable host noCall first so claim prompts don't stall for 15s)
    host.send({ type: 'game:prefs', prefs: { noCall: true } });
    const nextHostPromptMsg = await host.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'self',
      3000,
    );
    const nextHostSelf = nextHostPromptMsg.prompt as Extract<ClientPromptPayload, { type: 'self' }>;

    // Simulate cpu_takeover state on host seat while socket still attempts to send game:action
    internalRoom.seats[0].connection = 'cpu_takeover';
    host.send({
      type: 'game:action',
      payload: {
        promptSeq: nextHostSelf.promptSeq,
        actionType: 'discard',
        tileUid: nextHostSelf.legal.discards[0].uid,
      },
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      internalRoom.activeSelfPrompt && internalRoom.activeSelfPrompt.promptSeq === nextHostSelf.promptSeq,
      'cpu_takeover seat must reject/ignore client game:action',
    );
  } finally {
    await srv.cleanup();
  }
});

test('Live WS: per-socket sliding window rate limit returns RATE_LIMIT error and closes abusive sockets', async () => {
  const srv = await createTestServer({
    rateLimitWindowMs: 1000,
    rateLimitMaxMessages: 4,
    rateLimitMaxViolations: 2,
  });
  try {
    const client = await srv.connect();
    for (let i = 0; i < 4; i++) {
      client.send({ type: 'room:set_ready', ready: i % 2 === 0 });
    }
    // 5th message hits rate limit -> RATE_LIMIT error
    client.send({ type: 'room:set_ready', ready: true });
    const err = await client.waitFor('room:error');
    assert.equal(err.code, 'RATE_LIMIT');

    // 6th message hits 2nd violation -> closes socket with 1008
    const closedPromise = new Promise<number>((resolve) => {
      client.ws.once('close', (code) => resolve(code));
    });
    client.send({ type: 'room:set_ready', ready: false });
    const closeCode = await closedPromise;
    assert.equal(closeCode, 1008);
  } finally {
    await srv.cleanup();
  }
});

test('Live WS: pendingRecoveries TTL expiration, cleanup on original seat reconnect, and early GC when zero recoverable humans remain', async () => {
  const srv = await createTestServer({
    graceWaitMs: 2500,
    recoveryTtlMs: 120,
    allTakeoverGcMs: 120,
    allDisconnectedGcMs: 60_000,
    gcSweepIntervalMs: 40,
  });
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'HostRec',
      config: { mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 30 },
    });
    const hostJoined = await host.waitFor('room:joined');
    const roomCode = hostJoined.roomCode;

    const guest = await srv.connect();
    guest.send({ type: 'room:join', roomCode, nickname: 'GuestRec' });
    const guestJoined = await guest.waitFor('room:joined');
    const guestToken = guestJoined.seatToken;
    guest.send({ type: 'room:set_ready', ready: true });
    await host.waitFor('room:state', (m) => m.room.canStart);

    host.send({ type: 'room:start' });
    await host.waitFor('game:snapshot');
    await guest.waitFor('game:snapshot');

    // Guest disconnects -> grace_wait
    await guest.close();
    await host.waitFor('room:state', (m) =>
      m.room.seats.some((s) => s.name === 'GuestRec' && s.connection === 'grace_wait'),
    );

    // 1. Recovery request expires after TTL via runGcSweep
    const requester1 = await srv.connect();
    requester1.send({ type: 'room:request_recovery', roomCode, nickname: 'GuestRec' });
    await requester1.waitFor('room:recovery_pending');
    await host.waitFor('room:state', (m) => m.room.pendingRecoveryRequests.length === 1);

    const deniedTtl = await requester1.waitFor('room:recovery_denied', undefined, 2000);
    assert.ok(deniedTtl.message.includes('タイムアウト'));
    await host.waitFor('room:state', (m) => m.room.pendingRecoveryRequests.length === 0, 2000);

    // 2. Original seat reconnect clears any newly submitted pending recovery request
    const requester2 = await srv.connect();
    requester2.send({ type: 'room:request_recovery', roomCode, nickname: 'GuestRec' });
    await requester2.waitFor('room:recovery_pending');
    await host.waitFor('room:state', (m) => m.room.pendingRecoveryRequests.length === 1);

    const guestRejoined = await srv.connect();
    guestRejoined.send({ type: 'room:reconnect', roomCode, seatToken: guestToken });
    await guestRejoined.waitFor('room:joined');

    const deniedByReconnect = await requester2.waitFor('room:recovery_denied', undefined, 2000);
    assert.ok(deniedByReconnect.message.includes('再接続'));
    await host.waitFor('room:state', (m) => m.room.pendingRecoveryRequests.length === 0, 2000);

    // 3. Explicit leaves put all seats into cpu_takeover (0 recoverable humans) -> early GC runs well before allDisconnectedGcMs (60s)
    host.send({ type: 'room:leave' });
    guestRejoined.send({ type: 'room:leave' });
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 2000;
      const poll = () => {
        if (srv.manager.rooms.size === 0) {
          resolve();
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error('Expected early GC when 0 recoverable humans remain'));
          return;
        }
        setTimeout(poll, 30);
      };
      poll();
    });
    assert.equal(srv.manager.rooms.size, 0);
  } finally {
    await srv.cleanup();
  }
});

test('OnlineClientAdapter preserves stateVersion until stateVersion===1 snapshot and caps auto-reconnect at MAX_RECONNECT_ATTEMPTS', async () => {
  const { MAX_RECONNECT_ATTEMPTS, OnlineClientAdapter } = await import('./clientAdapter');
  assert.equal(MAX_RECONNECT_ATTEMPTS, 10);

  const g = globalThis as unknown as {
    window?: unknown;
    WebSocket?: unknown;
  };
  const prevWindow = g.window;
  const prevWebSocket = g.WebSocket;

  const sockets: Array<{
    readyState: number;
    onopen: (() => void) | null;
    onmessage: ((evt: { data: string }) => void) | null;
    onclose: (() => void) | null;
    onerror: (() => void) | null;
    send: (data: string) => void;
    close: () => void;
  }> = [];

  class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    readyState = FakeWebSocket.CONNECTING;
    onopen: (() => void) | null = null;
    onmessage: ((evt: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    sent: string[] = [];
    constructor(_url: string) {
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
  }

  g.window = {
    location: { protocol: 'http:', host: 'localhost:3000', hostname: 'localhost', origin: 'http://localhost:3000' },
    setTimeout: (fn: () => void) => setTimeout(fn, 1),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };
  g.WebSocket = FakeWebSocket;

  try {
    const errors: Array<{ code: string; message: string }> = [];
    let snapshotCount = 0;
    const adapter = new OnlineClientAdapter({
      onRoomError: (code, message) => errors.push({ code, message }),
      onGameSnapshot: () => {
        snapshotCount++;
      },
    });

    adapter.createRoom('Tester');
    assert.equal(sockets.length, 1);
    const ws = sockets[0];
    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();

    const dummyState = {} as ClientGameState;
    const dummyRoom = {} as ClientRoomState;

    // Receive match 1 snapshot at stateVersion 15
    ws.onmessage?.({
      data: JSON.stringify({
        type: 'game:snapshot',
        stateVersion: 15,
        state: dummyState,
        room: dummyRoom,
        timer: null,
        prompt: null,
        roundEndSync: null,
      }),
    });
    assert.equal(adapter.getLastStateVersion(), 15);

    // Calling startMatch / rematch does NOT eagerly zero lastStateVersion
    adapter.startMatch();
    assert.equal(adapter.getLastStateVersion(), 15);
    adapter.rematch();
    assert.equal(adapter.getLastStateVersion(), 15);

    // Stale version 14 is still dropped, while stateVersion === 1 (new match start) resets cleanly
    ws.onmessage?.({
      data: JSON.stringify({
        type: 'game:snapshot',
        stateVersion: 14,
        state: dummyState,
        room: dummyRoom,
        timer: null,
        prompt: null,
        roundEndSync: null,
      }),
    });
    assert.equal(snapshotCount, 1);

    ws.onmessage?.({
      data: JSON.stringify({
        type: 'game:snapshot',
        stateVersion: 1,
        state: dummyState,
        room: dummyRoom,
        timer: null,
        prompt: null,
        roundEndSync: null,
      }),
    });
    assert.equal(snapshotCount, 2);
    assert.equal(adapter.getLastStateVersion(), 1);

    // Activate session and simulate repeated drops up to MAX_RECONNECT_ATTEMPTS
    ws.onmessage?.({
      data: JSON.stringify({
        type: 'room:joined',
        roomCode: 'ABCDEF',
        seatToken: 'a'.repeat(32),
        nickname: 'Tester',
        room: dummyRoom,
      }),
    });

    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      const cur = sockets[sockets.length - 1];
      cur.onclose?.();
      await new Promise((r) => setTimeout(r, 10));
    }
    // 11th close exceeds MAX_RECONNECT_ATTEMPTS -> stops retrying & notifies CONNECTION_FAILED
    const last = sockets[sockets.length - 1];
    last.onclose?.();
    assert.equal(adapter.getStatus(), 'disconnected');
    assert.ok(errors.some((e) => e.code === 'CONNECTION_FAILED'));
  } finally {
    g.window = prevWindow;
    g.WebSocket = prevWebSocket;
  }
});

test('Live WS: malformed payloads (null/missing game:prefs, bad action/config) return INVALID_INPUT without crashing server', async () => {
  const srv = await createTestServer();
  try {
    const host = await srv.connect();
    host.send({ type: 'room:create', nickname: 'SafeHost' });
    await host.waitFor('room:joined');

    // prefs: null -> INVALID_INPUT
    host.send({ type: 'game:prefs', prefs: null });
    const err1 = await host.waitFor('room:error');
    assert.equal(err1.code, 'INVALID_INPUT');

    // missing prefs -> INVALID_INPUT
    host.send({ type: 'game:prefs' });
    const err2 = await host.waitFor('room:error');
    assert.equal(err2.code, 'INVALID_INPUT');

    // array prefs -> INVALID_INPUT
    host.send({ type: 'game:prefs', prefs: ['bad'] });
    const err3 = await host.waitFor('room:error');
    assert.equal(err3.code, 'INVALID_INPUT');

    // non-object game:action payload -> INVALID_INPUT
    host.send({ type: 'game:action', payload: null });
    const err4 = await host.waitFor('room:error');
    assert.equal(err4.code, 'INVALID_INPUT');

    // non-object room:update_config -> INVALID_INPUT
    host.send({ type: 'room:update_config', config: 'bad' });
    const err5 = await host.waitFor('room:error');
    assert.equal(err5.code, 'INVALID_INPUT');

    // Server remains healthy and accepts subsequent valid prefs update
    host.send({ type: 'game:prefs', prefs: { autoTsumogiri: true } });
    const okState = await host.waitFor('room:state', (m) => m.room.myPrefs.autoTsumogiri === true);
    assert.equal(okState.room.myPrefs.autoTsumogiri, true);
  } finally {
    await srv.cleanup();
  }
});

test('Live WS: final Oorasu round delivers game:round_end with pre-advance roundNumber/dealer before transitioning to game:over', async () => {
  const srv = await createTestServer({
    roundEndTimeoutOverrideMs: 5000,
  });
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'FinalHost',
      config: { mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 30, cpuLevel: 2 },
    });
    const joined = await host.waitFor('room:joined');
    const roomCode = joined.roomCode;

    host.send({ type: 'room:start' });
    await host.waitFor('game:snapshot');

    const promptMsg = await host.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'self',
    );
    const selfPrompt = promptMsg.prompt as Extract<ClientPromptPayload, { type: 'self' }>;
    const discardTile = selfPrompt.legal.discards[0];

    // Configure Oorasu (East 4: roundWind=0, roundNumber=3) with dealer at seat 2,
    // and give CPU seat 3 a ready Yakuhai Ron hand waiting on discardTile.id.
    const internalRoom = srv.manager.rooms.get(roomCode);
    assert(internalRoom && internalRoom.serverState);
    const st = internalRoom.serverState;
    st.roundWind = 0;
    st.roundNumber = 3;
    st.dealer = 2;
    st.honba = 1;
    st.players[0].score = 24000;
    st.players[1].score = 25000;
    st.players[2].score = 26000;
    st.players[3].score = 25000;

    const yakuId = discardTile.id === 31 ? 32 : 31;
    st.players[3].hand = [
      makeTile(0, 98001),
      makeTile(1, 98002),
      makeTile(2, 98003),
      makeTile(12, 98004),
      makeTile(13, 98005),
      makeTile(14, 98006),
      makeTile(24, 98007),
      makeTile(25, 98008),
      makeTile(26, 98009),
      makeTile(yakuId, 98010),
      makeTile(yakuId, 98011),
      makeTile(yakuId, 98012),
      makeTile(discardTile.id, 98013),
    ];
    st.players[3].melds = [];
    st.players[3].discards = [];
    st.players[3].isTempFuriten = false;
    st.players[3].isRiichiFuriten = false;

    // Host discards -> CPU seat 3 Rons -> ends match (Oorasu non-dealer win)
    host.send({
      type: 'game:action',
      payload: {
        promptSeq: selfPrompt.promptSeq,
        actionType: 'discard',
        tileUid: discardTile.uid,
      },
    });

    const roundEndMsg = await host.waitFor('game:round_end', undefined, 3000);
    assert.equal(roundEndMsg.result.type, 'win');
    assert.equal(roundEndMsg.state.roundWind, 0, 'Final round wind must remain East during round_end');
    assert.equal(roundEndMsg.state.roundNumber, 3, 'Final roundNumber must remain 3 (not advance)');
    assert.equal(roundEndMsg.state.dealer, 2, 'Final dealer must remain seat 2 during round_end');
    assert.equal(roundEndMsg.state.honba, 1, 'Final honba must remain 1 during round_end');
    assert.equal(roundEndMsg.state.gameOver, true);

    // Must wait for game:round_ready before game:over is emitted
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(
      host.messages.some((m) => m.type === 'game:over'),
      false,
      'game:over must wait until players acknowledge game:round_end',
    );

    host.send({ type: 'game:round_ready' });
    const gameOverMsg = await host.waitFor('game:over', undefined, 2000);
    assert.equal(gameOverMsg.state.gameOver, true);
  } finally {
    await srv.cleanup();
  }
});

test('Sanma SeatProjector rotates 3 seats cleanly (no phantom seat 3) and exposes kitaTiles while masking opponent hands', () => {
  const st = startNewRound(
    createGameState({
      seed: 8801,
      rules: { playerCount: 3, mode: 'hanchan' },
      names: ['東プレイヤー', '南プレイヤー', '西プレイヤー'],
    }),
  );
  st.dealer = 2;
  st.turn = 1;
  st.players[0].kitaTiles = [makeTile(30, 88101)];
  st.players[2].kitaTiles = [makeTile(30, 88102), makeTile(30, 88103)];
  st.lastDiscard = {
    seat: 2,
    tile: makeTile(10, 88104),
    isRiichiDeclare: false,
    isKakan: false,
  };

  const viewForSeat1 = projectGameStateForSeat(st, 1);
  assert.equal(viewForSeat1.players.length, 3, 'Sanma projected state must contain exactly 3 players');
  assert.equal(viewForSeat1.players[0].name, '南プレイヤー');
  assert.equal(viewForSeat1.players[1].name, '西プレイヤー');
  assert.equal(viewForSeat1.players[2].name, '東プレイヤー');
  assert.equal(viewForSeat1.dealer, 1, 'Abs seat 2 from viewer 1 is rel seat 1');
  assert.equal(viewForSeat1.turn, 0, 'Abs seat 1 from viewer 1 is rel seat 0');
  assert.equal(viewForSeat1.lastDiscard?.seat, 1);
  assert.equal(viewForSeat1.players[0].hand.every((t) => t.id >= 0), true, 'Own hand visible');
  assert.equal(viewForSeat1.players[1].hand.every((t) => t.id === -1), true, 'Opponent 1 masked');
  assert.equal(viewForSeat1.players[2].hand.every((t) => t.id === -1), true, 'Opponent 2 masked');
  assert.equal(viewForSeat1.players[1].kitaTiles.length, 2, 'Opponent kitaTiles openly visible');
  assert.equal(viewForSeat1.players[2].kitaTiles.length, 1, 'Opponent kitaTiles openly visible');
});

test('Live WS Sanma: 3-player room creation, 4th join rejected ROOM_FULL, safe 4->3 seat compaction & 4-human guard', async () => {
  const srv = await createTestServer();
  try {
    // Part A: Direct 3-player room creation + 4th player ROOM_FULL
    const h3 = await srv.connect();
    h3.send({
      type: 'room:create',
      nickname: '三麻ホスト',
      config: { playerCount: 3, mode: 'tonpuu', shuffleSeats: false },
    });
    const h3Joined = await h3.waitFor('room:joined');
    assert.equal(h3Joined.room.config.playerCount, 3);
    assert.equal(h3Joined.room.seats.length, 3);

    const g1 = await srv.connect();
    g1.send({ type: 'room:join', roomCode: h3Joined.roomCode, nickname: '三麻ゲスト1' });
    await g1.waitFor('room:joined');

    const g2 = await srv.connect();
    g2.send({ type: 'room:join', roomCode: h3Joined.roomCode, nickname: '三麻ゲスト2' });
    await g2.waitFor('room:joined');

    const g4 = await srv.connect();
    g4.send({ type: 'room:join', roomCode: h3Joined.roomCode, nickname: '満席テスト' });
    const fullErr = await g4.waitFor('room:error');
    assert.equal(fullErr.code, 'ROOM_FULL');
    assert.ok(fullErr.message.includes('3人'));
    await g4.close();
    await g2.close();
    await g1.close();
    await h3.close();

    // Part B: 4p room with 4 humans rejects switching to 3p; after seat 2 leaves (humans at 0, 1, 3), switching 4->3 compacts to 0, 1, 2 and resets guest ready
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'Host4to3',
      config: { playerCount: 4, mode: 'tonpuu', shuffleSeats: false },
    });
    const hostJoined = await host.waitFor('room:joined');
    const code = hostJoined.roomCode;

    const p1 = await srv.connect();
    p1.send({ type: 'room:join', roomCode: code, nickname: 'SeatOne' });
    await p1.waitFor('room:joined');

    const p2 = await srv.connect();
    p2.send({ type: 'room:join', roomCode: code, nickname: 'SeatTwo' });
    await p2.waitFor('room:joined');

    const p3 = await srv.connect();
    p3.send({ type: 'room:join', roomCode: code, nickname: 'SeatThree' });
    await p3.waitFor('room:joined');

    // 4 humans seated -> switching to 3p must fail with INVALID_INPUT
    host.send({ type: 'room:update_config', config: { playerCount: 3 } });
    const rejectErr = await host.waitFor('room:error');
    assert.equal(rejectErr.code, 'INVALID_INPUT');
    assert.ok(rejectErr.message.includes('4人'));

    // Guests mark ready, then SeatTwo leaves (leaving humans at absSeats 0, 1, 3)
    p1.send({ type: 'room:set_ready', ready: true });
    p3.send({ type: 'room:set_ready', ready: true });
    p2.send({ type: 'room:leave' });
    await host.waitFor('room:state', (m) => m.room.connectedHumans === 3);

    // Host switches 4 -> 3 -> compacts SeatThree from absSeat 3 to absSeat 2 & resets guest ready=false
    host.send({ type: 'room:update_config', config: { playerCount: 3 } });
    const compactedHost = await host.waitFor(
      'room:state',
      (m) => m.room.config.playerCount === 3 && m.room.seats.length === 3,
    );
    const compactedP3 = await p3.waitFor(
      'room:state',
      (m) => m.room.config.playerCount === 3 && m.room.seats.length === 3,
    );
    assert.equal(compactedHost.room.connectedHumans, 3);
    assert.equal(compactedP3.room.myAbsSeat, 2, 'SeatThree must be compacted from seat 3 to seat 2');
    assert.equal(
      compactedHost.room.seats.every((s) => s.isHost || s.ready === false),
      true,
      'Non-host ready flags must reset when playerCount changes',
    );
    assert.equal(compactedHost.room.canStart, false, 'Cannot start until guests re-confirm ready');

    // SeatThree can still send room:set_ready using updated binding after compaction
    p1.send({ type: 'room:set_ready', ready: true });
    p3.send({ type: 'room:set_ready', ready: true });
    const ready3p = await host.waitFor(
      'room:state',
      (m) => m.room.config.playerCount === 3 && m.room.canStart === true,
    );
    assert.equal(ready3p.room.config.playerCount, 3);
    assert.equal(ready3p.room.connectedHumans, 3);
  } finally {
    await srv.cleanup();
  }
});

test('Live WS Sanma: kita action executes over WS, pauses autoTsumogiri when canKita, and supports Kita Chankan Ron', async () => {
  const srv = await createTestServer({ claimTimerMs: 10_000 });
  try {
    const host = await srv.connect();
    host.send({
      type: 'room:create',
      nickname: 'SanmaHost',
      config: { playerCount: 3, mode: 'tonpuu', shuffleSeats: false, turnTimerSec: 30 },
    });
    const hostJoined = await host.waitFor('room:joined');
    const roomCode = hostJoined.roomCode;

    const guest = await srv.connect();
    guest.send({ type: 'room:join', roomCode, nickname: 'SanmaGuest' });
    await guest.waitFor('room:joined');
    guest.send({ type: 'room:set_ready', ready: true });
    await host.waitFor('room:state', (m) => m.room.canStart);

    host.send({ type: 'room:start' });
    const hostSnap = await host.waitFor('game:snapshot');
    const guestSnap = await guest.waitFor('game:snapshot');
    assert.equal(hostSnap.state.players.length, 3);
    assert.equal(guestSnap.state.players.length, 3);

    // Wait for host's initial self prompt
    const firstPromptMsg = await host.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'self',
    );
    const firstSelf = firstPromptMsg.prompt as Extract<ClientPromptPayload, { type: 'self' }>;

    // Inject North (id=30) into host's hand and set guest waiting on North (4z) for Kita Chankan Ron!
    const internalRoom = srv.manager.rooms.get(roomCode);
    assert(internalRoom && internalRoom.serverState);
    const st = internalRoom.serverState;
    const northTile = makeTile(30, 99801);
    st.players[0].hand = [
      makeTile(0, 99802),
      makeTile(0, 99803),
      makeTile(8, 99804),
      makeTile(8, 99805),
      makeTile(10, 99806),
      makeTile(11, 99807),
      makeTile(12, 99808),
      makeTile(19, 99809),
      makeTile(20, 99810),
      makeTile(21, 99811),
      makeTile(31, 99812),
      makeTile(31, 99813),
      makeTile(32, 99814),
      northTile,
    ];
    st.players[0].drawnTile = northTile;
    // Update activeSelfPrompt legal so kita is allowed on this promptSeq
    if (internalRoom.activeSelfPrompt) {
      internalRoom.activeSelfPrompt.legal.canKita = true;
      internalRoom.activeSelfPrompt.legal.discards = st.players[0].hand.slice();
    }

    // Enabling autoTsumogiri while canKita=true must NOT auto-discard
    host.send({ type: 'game:prefs', prefs: { autoTsumogiri: true } });
    await host.waitFor('room:state', (m) => m.room.myPrefs.autoTsumogiri === true);
    assert.ok(
      internalRoom.activeSelfPrompt && internalRoom.activeSelfPrompt.promptSeq === firstSelf.promptSeq,
      'autoTsumogiri must NOT auto-discard when canKita is true',
    );

    // Seat 1 (guest) waits on North (id=30) with 白 triplet
    st.players[1].hand = [
      makeTile(10, 99821),
      makeTile(11, 99822),
      makeTile(12, 99823),
      makeTile(13, 99824),
      makeTile(14, 99825),
      makeTile(15, 99826),
      makeTile(22, 99827),
      makeTile(23, 99828),
      makeTile(24, 99829),
      makeTile(31, 99830),
      makeTile(31, 99831),
      makeTile(31, 99832),
      makeTile(30, 99833),
    ];
    st.players[1].discards = [];
    st.players[1].isTempFuriten = false;
    st.players[1].isRiichiFuriten = false;

    // Host sends actionType: 'kita' -> guest receives Kita Chankan Ron claim prompt
    host.send({
      type: 'game:action',
      payload: { promptSeq: firstSelf.promptSeq, actionType: 'kita' },
    });

    const guestClaimMsg = await guest.waitFor(
      'game:prompt',
      (m) => m.prompt !== null && m.prompt.type === 'claim',
      3000,
    );
    const guestClaim = guestClaimMsg.prompt as Extract<ClientPromptPayload, { type: 'claim' }>;
    assert.equal(guestClaim.options.canRon, true, 'Guest waiting on North must get Kita Chankan Ron prompt');
    assert.equal(
      guestClaim.options.ronScore?.yakuList.some((y) => y.name === '槍槓'),
      true,
      'Kita Chankan Ron must award 槍槓',
    );

    // Guest declares Ron -> round ends with Chankan win
    guest.send({
      type: 'game:action',
      payload: { promptSeq: guestClaim.promptSeq, actionType: 'ron' },
    });
    const roundEnd = await guest.waitFor('game:round_end', undefined, 3000);
    assert.equal(roundEnd.result.type, 'win');
    if (roundEnd.result.type === 'win') {
      assert.equal(roundEnd.result.winType, 'chankan');
      assert.equal(roundEnd.result.winners[0].seat, 0, 'Guest sees themselves as rel seat 0 winner');
    }
  } finally {
    await srv.cleanup();
  }
});



