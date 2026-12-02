#!/usr/bin/env node
/**
 * 1-command local launcher with Cloudflare Quick Tunnel (`cloudflared`)
 * Automatically detects the generated https://*.trycloudflare.com URL and
 * passes it as PUBLIC_URL to the Mahjong server so invite links work seamlessly.
 */
import { spawn } from 'node:child_process';

const PORT = process.env.PORT || '3000';
const mode = process.argv.includes('--prod') ? 'prod' : 'dev';

console.log('[Tunnel] Starting Cloudflare Quick Tunnel for port', PORT, '...');
const cf = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${PORT}`], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverProc = null;
let started = false;

function launchServer(publicUrl) {
  if (started) return;
  started = true;
  console.log(`\n[Tunnel] Public Invite Origin: ${publicUrl}\n`);
  const cmd = mode === 'prod' ? ['run', 'start'] : ['run', 'dev'];
  serverProc = spawn('npm', cmd, {
    stdio: 'inherit',
    env: { ...process.env, PORT, PUBLIC_URL: publicUrl },
  });
  serverProc.on('exit', (code) => {
    cf.kill();
    process.exit(code ?? 0);
  });
}

function scanChunk(chunk) {
  const text = chunk.toString('utf8');
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  if (match && !started) {
    launchServer(match[0]);
  }
}

cf.stdout.on('data', scanChunk);
cf.stderr.on('data', scanChunk);

cf.on('error', (err) => {
  console.error('[Tunnel] cloudflared not found or failed to start:', err.message);
  console.error('Install cloudflared or run `PUBLIC_URL=https://your-url npm run dev` directly.');
  process.exit(1);
});

process.on('SIGINT', () => {
  serverProc?.kill('SIGINT');
  cf.kill('SIGINT');
  process.exit(0);
});
