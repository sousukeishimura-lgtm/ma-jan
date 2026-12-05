import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DriveApiError,
  type DriveFileItem,
  type LocalSyncFileEntry,
  buildCloudSyncPayload,
  computeLocalVsDrivePlan,
  parseCloudSyncPayload,
} from './driveSync.ts';

test('buildCloudSyncPayload & parseCloudSyncPayload round-trip and sanitize invalid fields', () => {
  const payload = buildCloudSyncPayload({
    stats: { games: 12, ranks: [4, 3, 3, 2], bestScore: 54200 },
    stats3p: { games: 7, ranks: [3, 2, 2], bestScore: 68500 },
    volume: 0.65,
    muted: false,
    tempo: 'fast',
    mode: 'hanchan',
    aiLevel: 3,
    playerCount: 3,
    deviceLabel: 'Test Runner',
  });

  const parsed = parseCloudSyncPayload(JSON.parse(JSON.stringify(payload)));
  assert.ok(parsed);
  assert.equal(parsed.stats.games, 12);
  assert.deepEqual(parsed.stats.ranks, [4, 3, 3, 2]);
  assert.equal(parsed.stats.bestScore, 54200);
  assert.ok(parsed.stats3p);
  assert.equal(parsed.stats3p.games, 7);
  assert.deepEqual(parsed.stats3p.ranks, [3, 2, 2]);
  assert.equal(parsed.stats3p.bestScore, 68500);
  assert.equal(parsed.prefs.volume, 0.65);
  assert.equal(parsed.prefs.tempo, 'fast');
  assert.equal(parsed.prefs.mode, 'hanchan');
  assert.equal(parsed.prefs.aiLevel, 3);
  assert.equal(parsed.prefs.playerCount, 3);
  assert.equal(parsed.deviceLabel, 'Test Runner');

  // Backward compatibility: legacy 4p-only backups without stats3p or playerCount still parse cleanly
  const legacyRaw = {
    schemaVersion: 1,
    updatedAt: '2026-11-01T00:00:00.000Z',
    deviceLabel: 'Legacy Browser',
    stats: { games: 5, ranks: [2, 1, 1, 1], bestScore: 43000 },
    prefs: { volume: 0.8, muted: false, tempo: 'normal', mode: 'tonpuu', aiLevel: 2 },
  };
  const parsedLegacy = parseCloudSyncPayload(legacyRaw);
  assert.ok(parsedLegacy);
  assert.equal(parsedLegacy.stats.games, 5);
  assert.equal(parsedLegacy.stats3p, undefined);
  assert.equal(parsedLegacy.prefs.playerCount, undefined);

  assert.equal(parseCloudSyncPayload(null), null);
  assert.equal(parseCloudSyncPayload({ stats: { games: 1, ranks: [1] } }), null);
});

test('computeLocalVsDrivePlan classifies upload_new, upload_update, in_sync, drive_newer, and drive_only accurately', () => {
  const baseTime = Date.UTC(2026, 11, 1, 12, 0, 0);

  const localFiles: LocalSyncFileEntry[] = [
    {
      name: 'new_local.json',
      relativePath: 'new_local.json',
      size: 120,
      lastModified: baseTime,
      mimeType: 'application/json',
    },
    {
      name: 'same_file.txt',
      relativePath: 'same_file.txt',
      size: 512,
      lastModified: baseTime,
      mimeType: 'text/plain',
    },
    {
      name: 'local_newer.txt',
      relativePath: 'local_newer.txt',
      size: 900,
      lastModified: baseTime + 30_000,
      mimeType: 'text/plain',
    },
    {
      name: 'drive_newer.txt',
      relativePath: 'drive_newer.txt',
      size: 400,
      lastModified: baseTime - 30_000,
      mimeType: 'text/plain',
    },
  ];

  const driveFiles: DriveFileItem[] = [
    {
      id: 'd1',
      name: 'same_file.txt',
      mimeType: 'text/plain',
      size: 512,
      modifiedTime: new Date(baseTime + 500).toISOString(),
    },
    {
      id: 'd2',
      name: 'local_newer.txt',
      mimeType: 'text/plain',
      size: 800,
      modifiedTime: new Date(baseTime).toISOString(),
    },
    {
      id: 'd3',
      name: 'drive_newer.txt',
      mimeType: 'text/plain',
      size: 420,
      modifiedTime: new Date(baseTime).toISOString(),
    },
    {
      id: 'd4',
      name: 'cloud_only.md',
      mimeType: 'text/markdown',
      size: 64,
      modifiedTime: new Date(baseTime).toISOString(),
    },
    {
      id: 'folder1',
      name: 'SubFolder',
      mimeType: 'application/vnd.google-apps.folder',
      size: 0,
      modifiedTime: new Date(baseTime).toISOString(),
    },
  ];

  const plan = computeLocalVsDrivePlan(localFiles, driveFiles);
  const byName = new Map(plan.map((item) => [item.name, item]));

  assert.equal(byName.get('new_local.json')?.status, 'upload_new');
  assert.equal(byName.get('same_file.txt')?.status, 'in_sync');
  assert.equal(byName.get('local_newer.txt')?.status, 'upload_update');
  assert.equal(byName.get('drive_newer.txt')?.status, 'drive_newer');
  assert.equal(byName.get('cloud_only.md')?.status, 'drive_only');
  assert.equal(byName.has('SubFolder'), false);
});

test('DriveApiError flags 401 responses as auth expiration errors', () => {
  const err401 = new DriveApiError('Invalid Credentials', 401);
  assert.equal(err401.isAuthError, true);
  assert.equal(err401.status, 401);

  const err404 = new DriveApiError('Not Found', 404);
  assert.equal(err404.isAuthError, false);
});
