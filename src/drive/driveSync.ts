import type { GameMode } from '../mahjong/rules.ts';
import type { LocalStats, LocalStats3p, MatchTempo, UserPrefs } from '../mahjong/runtime.ts';

// ============================================================================
// Constants & Types
// ============================================================================

export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const SYNC_FOLDER_NAME = '四麻3D_Sync';
export const PROFILE_SYNC_FILENAME = 'yonma3d_profile_sync.json';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  webViewLink?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
}

export interface CloudSyncPayload {
  version: 1;
  appName: 'yonma-3d';
  updatedAt: string;
  deviceLabel: string;
  stats: LocalStats;
  stats3p?: LocalStats3p;
  prefs: UserPrefs & {
    mode: GameMode;
    aiLevel: number;
    playerCount?: 3 | 4;
  };
}

export interface CloudProfileInspectResult {
  folder: DriveFileItem | null;
  file: DriveFileItem | null;
  payload: CloudSyncPayload | null;
}

export interface LocalSyncFileEntry {
  name: string;
  relativePath: string;
  size: number;
  lastModified: number;
  mimeType: string;
  file?: File;
}

export type SyncDiffStatus = 'upload_new' | 'upload_update' | 'in_sync' | 'drive_newer' | 'drive_only';

export interface FileSyncDiffItem {
  key: string;
  name: string;
  status: SyncDiffStatus;
  localFile: LocalSyncFileEntry | null;
  driveFile: DriveFileItem | null;
}

export class DriveApiError extends Error {
  readonly status: number;
  readonly isAuthError: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.isAuthError = status === 401;
  }
}

// ============================================================================
// Payload Normalization & Diff Computation (Pure & Testable)
// ============================================================================

export function buildCloudSyncPayload(params: {
  stats: LocalStats;
  stats3p?: LocalStats3p;
  volume: number;
  muted: boolean;
  tempo: MatchTempo;
  mode: GameMode;
  aiLevel: number;
  playerCount?: 3 | 4;
  deviceLabel?: string;
}): CloudSyncPayload {
  const payload: CloudSyncPayload = {
    version: 1,
    appName: 'yonma-3d',
    updatedAt: new Date().toISOString(),
    deviceLabel: params.deviceLabel || detectDeviceLabel(),
    stats: {
      games: Math.max(0, Math.floor(params.stats.games || 0)),
      ranks: [
        Math.max(0, Math.floor(params.stats.ranks?.[0] || 0)),
        Math.max(0, Math.floor(params.stats.ranks?.[1] || 0)),
        Math.max(0, Math.floor(params.stats.ranks?.[2] || 0)),
        Math.max(0, Math.floor(params.stats.ranks?.[3] || 0)),
      ],
      bestScore: Number.isFinite(params.stats.bestScore) ? params.stats.bestScore : 25000,
    },
    prefs: {
      volume: Math.max(0, Math.min(1, Number.isFinite(params.volume) ? params.volume : 0.78)),
      muted: Boolean(params.muted),
      tempo: params.tempo === 'fast' ? 'fast' : 'normal',
      mode: params.mode === 'tonpuu' ? 'tonpuu' : 'hanchan',
      aiLevel: params.aiLevel === 1 || params.aiLevel === 3 ? params.aiLevel : 2,
      ...(params.playerCount === 3 || params.playerCount === 4
        ? { playerCount: params.playerCount }
        : {}),
    },
  };
  if (params.stats3p) {
    payload.stats3p = {
      games: Math.max(0, Math.floor(params.stats3p.games || 0)),
      ranks: [
        Math.max(0, Math.floor(params.stats3p.ranks?.[0] || 0)),
        Math.max(0, Math.floor(params.stats3p.ranks?.[1] || 0)),
        Math.max(0, Math.floor(params.stats3p.ranks?.[2] || 0)),
      ],
      bestScore: Number.isFinite(params.stats3p.bestScore) ? params.stats3p.bestScore : 35000,
    };
  }
  return payload;
}

export function parseCloudSyncPayload(raw: unknown): CloudSyncPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawStats = obj.stats as Partial<LocalStats> | undefined;
  const rawStats3p = obj.stats3p as Partial<LocalStats3p> | undefined;
  const rawPrefs = obj.prefs as Partial<CloudSyncPayload['prefs']> | undefined;
  if (!rawStats || typeof rawStats.games !== 'number' || !Array.isArray(rawStats.ranks) || rawStats.ranks.length !== 4) {
    return null;
  }
  let parsedStats3p: LocalStats3p | undefined;
  if (
    rawStats3p &&
    typeof rawStats3p.games === 'number' &&
    Number.isFinite(rawStats3p.games) &&
    Array.isArray(rawStats3p.ranks) &&
    rawStats3p.ranks.length === 3
  ) {
    parsedStats3p = {
      games: Math.max(0, Math.floor(rawStats3p.games)),
      ranks: [
        Math.max(0, Math.floor(Number(rawStats3p.ranks[0]) || 0)),
        Math.max(0, Math.floor(Number(rawStats3p.ranks[1]) || 0)),
        Math.max(0, Math.floor(Number(rawStats3p.ranks[2]) || 0)),
      ],
      bestScore:
        typeof rawStats3p.bestScore === 'number' && Number.isFinite(rawStats3p.bestScore)
          ? rawStats3p.bestScore
          : 35000,
    };
  }
  return {
    version: 1,
    appName: 'yonma-3d',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString(),
    deviceLabel: typeof obj.deviceLabel === 'string' ? obj.deviceLabel : '別の端末',
    stats: {
      games: Math.max(0, Math.floor(rawStats.games)),
      ranks: [
        Math.max(0, Math.floor(Number(rawStats.ranks[0]) || 0)),
        Math.max(0, Math.floor(Number(rawStats.ranks[1]) || 0)),
        Math.max(0, Math.floor(Number(rawStats.ranks[2]) || 0)),
        Math.max(0, Math.floor(Number(rawStats.ranks[3]) || 0)),
      ],
      bestScore: typeof rawStats.bestScore === 'number' && Number.isFinite(rawStats.bestScore)
        ? rawStats.bestScore
        : 25000,
    },
    ...(parsedStats3p ? { stats3p: parsedStats3p } : {}),
    prefs: {
      volume:
        typeof rawPrefs?.volume === 'number' && Number.isFinite(rawPrefs.volume)
          ? Math.max(0, Math.min(1, rawPrefs.volume))
          : 0.78,
      muted: Boolean(rawPrefs?.muted),
      tempo: rawPrefs?.tempo === 'fast' ? 'fast' : 'normal',
      mode: rawPrefs?.mode === 'tonpuu' ? 'tonpuu' : 'hanchan',
      aiLevel: rawPrefs?.aiLevel === 1 || rawPrefs?.aiLevel === 3 ? rawPrefs.aiLevel : 2,
      ...(rawPrefs?.playerCount === 3 || rawPrefs?.playerCount === 4
        ? { playerCount: rawPrefs.playerCount }
        : {}),
    },
  };
}

export function computeLocalVsDrivePlan(
  localFiles: LocalSyncFileEntry[],
  driveFiles: DriveFileItem[],
): FileSyncDiffItem[] {
  const driveByName = new Map<string, DriveFileItem>();
  for (const df of driveFiles) {
    if (df.mimeType === 'application/vnd.google-apps.folder') continue;
    const prev = driveByName.get(df.name);
    if (!prev || Date.parse(df.modifiedTime) > Date.parse(prev.modifiedTime)) {
      driveByName.set(df.name, df);
    }
  }

  const matchedDriveIds = new Set<string>();
  const items: FileSyncDiffItem[] = [];

  for (const lf of localFiles) {
    const df = driveByName.get(lf.name) ?? null;
    if (!df) {
      items.push({
        key: `local:${lf.relativePath}`,
        name: lf.name,
        status: 'upload_new',
        localFile: lf,
        driveFile: null,
      });
      continue;
    }

    matchedDriveIds.add(df.id);
    const driveMtime = Date.parse(df.modifiedTime) || 0;
    const localMtime = lf.lastModified || 0;
    const sameSize = df.size === lf.size;
    // Allow 2-second timestamp slack for Drive metadata rounding
    if (sameSize && Math.abs(localMtime - driveMtime) <= 2000) {
      items.push({
        key: `both:${df.id}`,
        name: lf.name,
        status: 'in_sync',
        localFile: lf,
        driveFile: df,
      });
    } else if (driveMtime > localMtime + 2000) {
      items.push({
        key: `both:${df.id}`,
        name: lf.name,
        status: 'drive_newer',
        localFile: lf,
        driveFile: df,
      });
    } else {
      items.push({
        key: `both:${df.id}`,
        name: lf.name,
        status: 'upload_update',
        localFile: lf,
        driveFile: df,
      });
    }
  }

  for (const df of driveFiles) {
    if (df.mimeType === 'application/vnd.google-apps.folder') continue;
    if (matchedDriveIds.has(df.id)) continue;
    items.push({
      key: `drive:${df.id}`,
      name: df.name,
      status: 'drive_only',
      localFile: null,
      driveFile: df,
    });
  }

  return items;
}

function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Safari';
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Win/i.test(ua)) return 'Windows Browser';
  return 'Web Browser';
}

// ============================================================================
// HTTP Helpers for Google Drive API v3
// ============================================================================

async function parseDriveErrorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { message?: string } };
    if (data?.error?.message) return data.error.message;
  } catch {
    // ignore JSON error
  }
  return `Google Drive API エラー (HTTP ${res.status})`;
}

async function driveFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const msg = await parseDriveErrorMessage(res);
    throw new DriveApiError(msg, res.status);
  }
  return res;
}

function normalizeDriveFile(raw: Record<string, unknown>): DriveFileItem {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    mimeType: String(raw.mimeType ?? 'application/octet-stream'),
    size: Number(raw.size ?? 0) || 0,
    modifiedTime: String(raw.modifiedTime ?? new Date(0).toISOString()),
    webViewLink: typeof raw.webViewLink === 'string' ? raw.webViewLink : undefined,
    parents: Array.isArray(raw.parents) ? raw.parents.map(String) : undefined,
    appProperties:
      raw.appProperties && typeof raw.appProperties === 'object'
        ? (raw.appProperties as Record<string, string>)
        : undefined,
  };
}

function escapeDriveQueryLiteral(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

// ============================================================================
// Drive API Operations
// ============================================================================

export async function findSyncFolder(token: string): Promise<DriveFileItem | null> {
  const q = `name = '${escapeDriveQueryLiteral(SYNC_FOLDER_NAME)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const params = new URLSearchParams({
    q,
    spaces: 'drive',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties)',
    pageSize: '5',
    orderBy: 'modifiedTime desc',
  });
  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  const data = (await res.json()) as { files?: Array<Record<string, unknown>> };
  if (!data.files || data.files.length === 0) return null;
  return normalizeDriveFile(data.files[0]);
}

export async function ensureSyncFolder(token: string): Promise<DriveFileItem> {
  const existing = await findSyncFolder(token);
  if (existing) return existing;
  const res = await driveFetch(`${DRIVE_API_BASE}/files?fields=id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: SYNC_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { yonma3dFolder: 'true' },
    }),
  });
  return normalizeDriveFile((await res.json()) as Record<string, unknown>);
}

export async function listDriveFiles(
  token: string,
  options: { folderId?: string | null; query?: string; pageSize?: number } = {},
): Promise<DriveFileItem[]> {
  const clauses: string[] = ['trashed = false'];
  if (options.folderId) {
    clauses.push(`'${escapeDriveQueryLiteral(options.folderId)}' in parents`);
  }
  const search = options.query?.trim();
  if (search) {
    clauses.push(`name contains '${escapeDriveQueryLiteral(search)}'`);
  }
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    spaces: 'drive',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties)',
    pageSize: String(options.pageSize ?? 50),
    orderBy: 'folder,modifiedTime desc',
  });
  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  const data = (await res.json()) as { files?: Array<Record<string, unknown>> };
  return (data.files ?? []).map(normalizeDriveFile);
}

export async function downloadDriveFileBlob(
  token: string,
  file: Pick<DriveFileItem, 'id' | 'mimeType' | 'name'>,
): Promise<{ blob: Blob; filename: string }> {
  // Export Google Docs/Sheets/Slides into portable formats when downloading
  let exportMime: string | null = null;
  let ext = '';
  if (file.mimeType === 'application/vnd.google-apps.document') {
    exportMime = 'text/plain';
    ext = '.txt';
  } else if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
    exportMime = 'text/csv';
    ext = '.csv';
  } else if (file.mimeType === 'application/vnd.google-apps.presentation') {
    exportMime = 'application/pdf';
    ext = '.pdf';
  }

  if (exportMime) {
    const params = new URLSearchParams({ mimeType: exportMime });
    const res = await driveFetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?${params.toString()}`,
      token,
    );
    const blob = await res.blob();
    const filename = file.name.endsWith(ext) ? file.name : `${file.name}${ext}`;
    return { blob, filename };
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`,
    token,
  );
  const blob = await res.blob();
  return { blob, filename: file.name };
}

export async function uploadFileToDrive(
  token: string,
  params: {
    name: string;
    content: Blob | string;
    mimeType: string;
    folderId?: string | null;
    existingFileId?: string | null;
    appProperties?: Record<string, string>;
  },
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType || 'application/octet-stream',
  };
  if (params.appProperties) {
    metadata.appProperties = params.appProperties;
  }
  if (!params.existingFileId && params.folderId) {
    metadata.parents = [params.folderId];
  }

  const bodyBlob =
    typeof params.content === 'string'
      ? new Blob([params.content], { type: metadata.mimeType as string })
      : params.content;

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' }),
  );
  form.append('file', bodyBlob);

  const fields = 'id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties';
  const url = params.existingFileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(params.existingFileId)}?uploadType=multipart&fields=${encodeURIComponent(fields)}`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(fields)}`;

  const res = await driveFetch(url, token, {
    method: params.existingFileId ? 'PATCH' : 'POST',
    body: form,
  });
  return normalizeDriveFile((await res.json()) as Record<string, unknown>);
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, token, {
    method: 'DELETE',
  });
}

export async function inspectCloudProfileSync(token: string): Promise<CloudProfileInspectResult> {
  const folder = await findSyncFolder(token);
  let targetFile: DriveFileItem | null = null;
  if (folder) {
    const files = await listDriveFiles(token, {
      folderId: folder.id,
      query: PROFILE_SYNC_FILENAME,
      pageSize: 10,
    });
    targetFile = files.find((f) => f.name === PROFILE_SYNC_FILENAME) ?? null;
  } else {
    const q = `name = '${escapeDriveQueryLiteral(PROFILE_SYNC_FILENAME)}' and trashed = false`;
    const params = new URLSearchParams({
      q,
      spaces: 'drive',
      fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,parents,appProperties)',
      pageSize: '5',
      orderBy: 'modifiedTime desc',
    });
    const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
    const data = (await res.json()) as { files?: Array<Record<string, unknown>> };
    if (data.files && data.files.length > 0) {
      targetFile = normalizeDriveFile(data.files[0]);
    }
  }

  if (!targetFile) {
    return { folder, file: null, payload: null };
  }

  const { blob } = await downloadDriveFileBlob(token, targetFile);
  try {
    const parsed = JSON.parse(await blob.text()) as unknown;
    return {
      folder,
      file: targetFile,
      payload: parseCloudSyncPayload(parsed),
    };
  } catch {
    return { folder, file: targetFile, payload: null };
  }
}

export async function uploadCloudProfileSync(
  token: string,
  payload: CloudSyncPayload,
  existingFileId?: string | null,
): Promise<{ folder: DriveFileItem; file: DriveFileItem }> {
  const folder = await ensureSyncFolder(token);
  const file = await uploadFileToDrive(token, {
    name: PROFILE_SYNC_FILENAME,
    content: JSON.stringify(payload, null, 2),
    mimeType: 'application/json',
    folderId: folder.id,
    existingFileId: existingFileId ?? null,
    appProperties: { yonma3dSync: 'profile' },
  });
  return { folder, file };
}
