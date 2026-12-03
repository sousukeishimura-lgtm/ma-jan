import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { MAX_WS_PAYLOAD_BYTES } from './src/multiplayer/protocol.ts';
import { OnlineRoomManager } from './src/multiplayer/serverRoomManager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_WS_CONNECTIONS = Math.max(1, Number(process.env.MAX_WS_CONNECTIONS) || 256);
const DIST_DIR = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (process.env.APP_DEV !== '1' && fs.existsSync(path.join(DIST_DIR, 'index.html')));

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  const roomManager = new OnlineRoomManager({
    publicUrl: process.env.PUBLIC_URL?.trim() || null,
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.get('/api/online/config', (_req, res) => {
    res.json({
      onlineAvailable: true,
      wsPath: '/ws',
      publicUrl: roomManager.getPublicUrl(),
      activeRooms: roomManager.rooms.size,
    });
  });

  if (IS_PROD) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const reqUrl = req.url || '';
    const pathname = reqUrl.split('?')[0];
    if (pathname !== '/ws') {
      // Allow Vite HMR or reject unknown upgrade paths gracefully
      if (IS_PROD) {
        socket.destroy();
      }
      return;
    }

    if (wss.clients.size >= MAX_WS_CONNECTIONS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      roomManager.attachSocket(ws);
    });
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => {
      process.exit(1);
    }, 3000);
    forceTimer.unref?.();

    roomManager.shutdown();
    wss.close();
    httpServer.closeAllConnections?.();
    httpServer.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[Mahjong Server] listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'dev'})`,
    );
  });
}

startServer().catch((err) => {
  console.error('[Mahjong Server] fatal startup error:', err);
  process.exit(1);
});
