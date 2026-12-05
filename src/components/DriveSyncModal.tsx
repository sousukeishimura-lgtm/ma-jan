import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  Download,
  FilePlus2,
  FolderOpen,
  HardDrive,
  LogOut,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type { GameMode } from '../mahjong/rules';
import type { LocalStats, LocalStats3p, MatchTempo } from '../mahjong/runtime';
import {
  type CloudProfileInspectResult,
  type CloudSyncPayload,
  DriveApiError,
  type DriveFileItem,
  type FileSyncDiffItem,
  type LocalSyncFileEntry,
  PROFILE_SYNC_FILENAME,
  SYNC_FOLDER_NAME,
  buildCloudSyncPayload,
  computeLocalVsDrivePlan,
  deleteDriveFile,
  downloadDriveFileBlob,
  ensureSyncFolder,
  findSyncFolder,
  inspectCloudProfileSync,
  listDriveFiles,
  uploadCloudProfileSync,
  uploadFileToDrive,
} from '../drive/driveSync';
import { isAuthEnvironmentSupported } from '../drive/auth';
import { ModalShell } from './GameOverlays';

// ============================================================================
// Official "Sign in with Google" Button Component
// ============================================================================

export const GoogleSignInButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
}> = ({ onClick, disabled = false }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="gsi-material-button"
    data-testid="google-signin-btn"
  >
    <div className="gsi-material-button-state" />
    <div className="gsi-material-button-content-wrapper">
      <div className="gsi-material-button-icon">
        <svg
          version="1.1"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 48 48"
          className="block"
        >
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
          <path fill="none" d="M0 0h48v48H0z" />
        </svg>
      </div>
      <span className="gsi-material-button-contents">Sign in with Google</span>
      <span className="hidden">Sign in with Google</span>
    </div>
  </button>
);

// ============================================================================
// Confirmation Dialog State & Helper Formatters
// ============================================================================

interface PendingConfirmation {
  title: string;
  description: string;
  items: string[];
  confirmLabel: string;
  danger?: boolean;
  execute: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso: string | number | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'number' ? new Date(iso) : new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const AI_LEVEL_TEXT: Record<number, string> = {
  1: '気まぐれ',
  2: '牌効率',
  3: '押し引き',
};

const DIFF_STATUS_LABEL: Record<
  FileSyncDiffItem['status'],
  { label: string; badgeClass: string }
> = {
  upload_new: {
    label: '新規アップロード予定',
    badgeClass: 'border-amber-400/45 bg-amber-950/35 text-amber-200',
  },
  upload_update: {
    label: '端末側が新しい（上書き可）',
    badgeClass: 'border-[#d9b25a]/55 bg-[#201a0d] text-[#f5dfa3]',
  },
  in_sync: {
    label: '同期済み',
    badgeClass: 'border-emerald-400/40 bg-emerald-950/35 text-emerald-300',
  },
  drive_newer: {
    label: 'ドライブ側が新しい',
    badgeClass: 'border-sky-400/45 bg-sky-950/35 text-sky-200',
  },
  drive_only: {
    label: 'ドライブのみ',
    badgeClass: 'border-white/15 bg-white/5 text-[#cfc8b8]',
  },
};

// ============================================================================
// Main Drive Sync Modal
// ============================================================================

export interface DriveSyncModalProps {
  user: User | null;
  accessToken: string | null;
  needsAuth: boolean;
  isSigningIn: boolean;
  stats: LocalStats;
  stats3p?: LocalStats3p;
  playerCount?: 3 | 4;
  volume: number;
  muted: boolean;
  tempo: MatchTempo;
  mode: GameMode;
  aiLevel: number;
  onGoogleSignIn: () => Promise<string | null>;
  onSignOut: () => Promise<void>;
  onTokenExpired: () => void;
  onApplySyncedProfile: (payload: CloudSyncPayload) => void;
  onClose: () => void;
}

export const DriveSyncModal: React.FC<DriveSyncModalProps> = ({
  user,
  accessToken,
  needsAuth,
  isSigningIn,
  stats,
  stats3p,
  playerCount = 4,
  volume,
  muted,
  tempo,
  mode,
  aiLevel,
  onGoogleSignIn,
  onSignOut,
  onTokenExpired,
  onApplySyncedProfile,
  onClose,
}) => {
  const [tab, setTab] = useState<'files' | 'profile'>('files');
  const [driveScope, setDriveScope] = useState<'sync_folder' | 'all_drive'>('sync_folder');
  const [searchQuery, setSearchQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');

  const [syncFolder, setSyncFolder] = useState<DriveFileItem | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [profileInspect, setProfileInspect] = useState<CloudProfileInspectResult | null>(null);

  const [localFiles, setLocalFiles] = useState<LocalSyncFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [previewFile, setPreviewFile] = useState<{
    name: string;
    content: string;
    truncated: boolean;
  } | null>(null);

  const [showCreateNote, setShowCreateNote] = useState(false);
  const [newFileName, setNewFileName] = useState('mahjong_memo.txt');
  const [newFileContent, setNewFileContent] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const envSupported = isAuthEnvironmentSupported();
  const isAuthenticated = Boolean(accessToken && !needsAuth);

  // Set webkitdirectory attribute imperatively so TypeScript strict props stay clean
  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, [isAuthenticated, tab]);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof DriveApiError && err.isAuthError) {
        onTokenExpired();
        setErrorMsg('Googleの認証期限が切れました。「Sign in with Google」から再度サインインしてください。');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Googleドライブとの通信に失敗しました。';
      setErrorMsg(msg);
    },
    [onTokenExpired],
  );

  const refreshDriveData = useCallback(
    async (tokenOverride?: string) => {
      const token = tokenOverride ?? accessToken;
      if (!token) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const folder = await findSyncFolder(token);
        setSyncFolder(folder);

        if (driveScope === 'sync_folder') {
          if (folder) {
            const files = await listDriveFiles(token, {
              folderId: folder.id,
              query: appliedQuery,
              pageSize: 80,
            });
            setDriveFiles(files);
          } else {
            setDriveFiles([]);
          }
        } else {
          const files = await listDriveFiles(token, {
            folderId: null,
            query: appliedQuery,
            pageSize: 60,
          });
          setDriveFiles(files);
        }

        const profile = await inspectCloudProfileSync(token);
        setProfileInspect(profile);
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoading(false);
      }
    },
    [accessToken, appliedQuery, driveScope, handleApiError],
  );

  useEffect(() => {
    if (isAuthenticated) {
      void refreshDriveData();
    } else {
      setDriveFiles([]);
      setProfileInspect(null);
      setSyncFolder(null);
    }
  }, [isAuthenticated, refreshDriveData]);

  const handleSignInClick = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const token = await onGoogleSignIn();
      if (token) {
        setStatusNotice('Googleアカウントと連携しました。ドライブの内容を読み込みました。');
        await refreshDriveData(token);
      }
    } catch (err) {
      handleApiError(err);
    }
  };

  const handleLocalSelection = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const entries: LocalSyncFileEntry[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      entries.push({
        name: f.name,
        relativePath: rel,
        size: f.size,
        lastModified: f.lastModified,
        mimeType: f.type || 'application/octet-stream',
        file: f,
      });
    }
    setLocalFiles((prev) => {
      const byName = new Map<string, LocalSyncFileEntry>();
      for (const item of prev) byName.set(item.name, item);
      for (const item of entries) byName.set(item.name, item);
      return Array.from(byName.values());
    });
    setStatusNotice(`${entries.length}件のローカルファイルを同期対象に追加しました。`);
    setErrorMsg(null);
  };

  const diffItems = useMemo(
    () => computeLocalVsDrivePlan(localFiles, driveFiles),
    [localFiles, driveFiles],
  );

  const pendingUploadItems = useMemo(
    () =>
      diffItems.filter(
        (d) =>
          (d.status === 'upload_new' || d.status === 'upload_update') &&
          Boolean(d.localFile?.file),
      ),
    [diffItems],
  );

  const runConfirmedAction = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setPendingConfirm(null);
    setBusyMessage('Googleドライブと同期中…');
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      await action.execute();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyMessage(null);
    }
  };

  // --------------------------------------------------------------------------
  // Confirmed Drive Operations (Every Mutating / Destructive Call Has Dialog)
  // --------------------------------------------------------------------------

  const requestSyncSelectedFiles = () => {
    if (!accessToken || pendingUploadItems.length === 0) return;
    const newItems = pendingUploadItems.filter((i) => i.status === 'upload_new');
    const overwriteItems = pendingUploadItems.filter((i) => i.status === 'upload_update');
    const folderLabel =
      driveScope === 'sync_folder'
        ? `Googleドライブの「${SYNC_FOLDER_NAME}」フォルダ`
        : 'Googleドライブ（マイドライブ直下 / 既存ファイルを上書き）';

    setPendingConfirm({
      title: '選択ファイルをGoogleドライブへ同期しますか？',
      description: `${folderLabel}に対して、合計 ${pendingUploadItems.length} 件のファイルをアップロードします（新規 ${newItems.length} 件・上書き更新 ${overwriteItems.length} 件）。`,
      items: pendingUploadItems.map((item) =>
        item.status === 'upload_update'
          ? `【上書き更新】${item.name}（${formatBytes(item.localFile?.size ?? 0)}）`
          : `【新規作成】${item.name}（${formatBytes(item.localFile?.size ?? 0)}）`,
      ),
      confirmLabel: `${pendingUploadItems.length}件を同期する`,
      execute: async () => {
        const folder =
          driveScope === 'sync_folder' ? await ensureSyncFolder(accessToken) : null;
        for (const item of pendingUploadItems) {
          const lf = item.localFile?.file;
          if (!lf) continue;
          await uploadFileToDrive(accessToken, {
            name: lf.name,
            content: lf,
            mimeType: lf.type || 'application/octet-stream',
            folderId: folder?.id ?? null,
            existingFileId: item.driveFile?.id ?? null,
          });
        }
        setStatusNotice(`${pendingUploadItems.length}件のファイルをGoogleドライブへ同期しました。`);
        await refreshDriveData();
      },
    });
  };

  const requestOverwriteSingleLocalFile = (item: FileSyncDiffItem) => {
    if (!accessToken || !item.localFile?.file) return;
    const lf = item.localFile.file;
    const isUpdate = Boolean(item.driveFile);
    setPendingConfirm({
      title: isUpdate ? 'Googleドライブのファイルを上書きしますか？' : 'Googleドライブへ新規アップロードしますか？',
      description: isUpdate
        ? `ドライブ上の既存ファイル「${item.name}」の内容を、この端末のファイル（${formatBytes(lf.size)}）で上書き更新します。`
        : `Googleドライブの「${SYNC_FOLDER_NAME}」フォルダに「${item.name}」を新規作成します。`,
      items: [`${isUpdate ? '【上書き】' : '【新規】'}${item.name} (${formatBytes(lf.size)})`],
      confirmLabel: isUpdate ? '上書き更新する' : 'アップロードする',
      execute: async () => {
        const folder =
          driveScope === 'sync_folder' && !item.driveFile
            ? await ensureSyncFolder(accessToken)
            : null;
        await uploadFileToDrive(accessToken, {
          name: lf.name,
          content: lf,
          mimeType: lf.type || 'application/octet-stream',
          folderId: folder?.id ?? null,
          existingFileId: item.driveFile?.id ?? null,
        });
        setStatusNotice(`「${lf.name}」をGoogleドライブへ保存しました。`);
        await refreshDriveData();
      },
    });
  };

  const requestCreateNoteFile = () => {
    if (!accessToken) return;
    const cleanName = newFileName.trim();
    if (!cleanName) {
      setErrorMsg('作成するファイル名を入力してください。');
      return;
    }
    const existing = driveFiles.find((f) => f.name === cleanName && f.mimeType !== 'application/vnd.google-apps.folder');
    setPendingConfirm({
      title: existing
        ? `既存ファイル「${cleanName}」を上書きしますか？`
        : `Googleドライブに「${cleanName}」を新規作成しますか？`,
      description: existing
        ? `同じ名前のファイルが既に存在します。入力した内容で「${cleanName}」を上書き更新します。`
        : `「${SYNC_FOLDER_NAME}」フォルダ内に新しいテキストファイル「${cleanName}」を作成します。`,
      items: [`${existing ? '【上書き】' : '【新規作成】'}${cleanName} (${newFileContent.length}文字)`],
      confirmLabel: existing ? '上書き保存する' : '作成して保存',
      execute: async () => {
        const folder =
          driveScope === 'sync_folder' && !existing
            ? await ensureSyncFolder(accessToken)
            : null;
        const mimeType = cleanName.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8';
        await uploadFileToDrive(accessToken, {
          name: cleanName,
          content: newFileContent,
          mimeType,
          folderId: folder?.id ?? null,
          existingFileId: existing?.id ?? null,
        });
        setShowCreateNote(false);
        setNewFileContent('');
        setStatusNotice(`「${cleanName}」をGoogleドライブに保存しました。`);
        await refreshDriveData();
      },
    });
  };

  const requestDeleteDriveFile = (df: DriveFileItem) => {
    if (!accessToken) return;
    setPendingConfirm({
      title: 'Googleドライブからファイルを削除しますか？',
      description: `選択したファイル「${df.name}」をGoogleドライブから完全に削除します。この操作は元に戻せません。`,
      items: [`【削除対象】${df.name}（更新: ${formatDateTime(df.modifiedTime)}）`],
      confirmLabel: '削除する',
      danger: true,
      execute: async () => {
        await deleteDriveFile(accessToken, df.id);
        setStatusNotice(`「${df.name}」をGoogleドライブから削除しました。`);
        if (previewFile?.name === df.name) setPreviewFile(null);
        await refreshDriveData();
      },
    });
  };

  const handleDownloadFile = async (df: DriveFileItem, previewOnly = false) => {
    if (!accessToken) return;
    setBusyMessage(`「${df.name}」を取得中…`);
    setErrorMsg(null);
    try {
      const { blob, filename } = await downloadDriveFileBlob(accessToken, df);
      if (previewOnly) {
        const text = await blob.text();
        const limit = 8000;
        setPreviewFile({
          name: filename,
          content: text.slice(0, limit),
          truncated: text.length > limit,
        });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatusNotice(`「${filename}」をダウンロードしました。`);
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyMessage(null);
    }
  };

  const requestUploadProfileSync = () => {
    if (!accessToken) return;
    const existing = profileInspect?.file ?? null;
    const payload = buildCloudSyncPayload({
      stats,
      stats3p,
      volume,
      muted,
      tempo,
      mode,
      aiLevel,
      playerCount,
    });
    const sanmaSummary = stats3p
      ? `三麻戦績: ${stats3p.games}戦 (${stats3p.ranks.join(' / ')}) · 最高点 ${stats3p.games > 0 ? `${stats3p.bestScore.toLocaleString()}点` : '—'}`
      : null;
    setPendingConfirm({
      title: existing
        ? 'Googleドライブの戦績・設定データを上書き保存しますか？'
        : 'Googleドライブへ戦績・設定データを新規保存しますか？',
      description: existing
        ? `Googleドライブ上の「${SYNC_FOLDER_NAME}/${PROFILE_SYNC_FILENAME}」を、この端末の現在の戦績（四麻${stats.games}戦${stats3p ? `・三麻${stats3p.games}戦` : ''}）と環境設定で上書き更新します。`
        : `Googleドライブに「${SYNC_FOLDER_NAME}/${PROFILE_SYNC_FILENAME}」を作成し、戦績（四麻${stats.games}戦${stats3p ? `・三麻${stats3p.games}戦` : ''}）と環境設定を保存します。`,
      items: [
        `ファイル: ${SYNC_FOLDER_NAME}/${PROFILE_SYNC_FILENAME}`,
        `四麻戦績: ${stats.games}戦 (${stats.ranks.join(' / ')}) · 最高点 ${stats.games > 0 ? `${stats.bestScore.toLocaleString()}点` : '—'}`,
        ...(sanmaSummary ? [sanmaSummary] : []),
        `設定: ${playerCount === 3 ? '三麻' : '四麻'} / ${mode === 'tonpuu' ? '東風' : '半荘'} / CPU:${AI_LEVEL_TEXT[aiLevel] ?? '牌効率'} / テンポ:${tempo === 'fast' ? '速い' : '標準'}`,
      ],
      confirmLabel: existing ? 'ドライブへ上書き保存' : 'ドライブへ保存',
      execute: async () => {
        await uploadCloudProfileSync(accessToken, payload, existing?.id ?? null);
        setStatusNotice('戦績・環境設定をGoogleドライブに保存しました。');
        await refreshDriveData();
      },
    });
  };

  const requestRestoreProfileSync = () => {
    const cloudPayload = profileInspect?.payload;
    if (!cloudPayload) return;
    const cloud3p = cloudPayload.stats3p;
    setPendingConfirm({
      title: 'Googleドライブの戦績・設定でこの端末を上書き復元しますか？',
      description:
        'このブラウザに保存されている現在の戦績・環境設定を、Googleドライブのデータで上書きします。',
      items: [
        `復元元: ${SYNC_FOLDER_NAME}/${PROFILE_SYNC_FILENAME}（更新: ${formatDateTime(cloudPayload.updatedAt)}）`,
        `四麻戦績: ${cloudPayload.stats.games}戦 (${cloudPayload.stats.ranks.join(' / ')}) · 最高点 ${cloudPayload.stats.games > 0 ? `${cloudPayload.stats.bestScore.toLocaleString()}点` : '—'}`,
        ...(cloud3p
          ? [
              `三麻戦績: ${cloud3p.games}戦 (${cloud3p.ranks.join(' / ')}) · 最高点 ${cloud3p.games > 0 ? `${cloud3p.bestScore.toLocaleString()}点` : '—'}`,
            ]
          : []),
        `設定: ${cloudPayload.prefs.playerCount === 3 ? '三麻' : '四麻'} / ${cloudPayload.prefs.mode === 'tonpuu' ? '東風' : '半荘'} / CPU:${AI_LEVEL_TEXT[cloudPayload.prefs.aiLevel] ?? '牌効率'} / テンポ:${cloudPayload.prefs.tempo === 'fast' ? '速い' : '標準'}`,
      ],
      confirmLabel: 'この端末へ復元する',
      execute: async () => {
        onApplySyncedProfile(cloudPayload);
        setStatusNotice('Googleドライブから戦績・環境設定を復元しました。');
      },
    });
  };

  const localAvgRank =
    stats.games > 0
      ? ((stats.ranks[0] * 1 + stats.ranks[1] * 2 + stats.ranks[2] * 3 + stats.ranks[3] * 4) / stats.games).toFixed(2)
      : '—';
  const local3pAvgRank =
    stats3p && stats3p.games > 0
      ? ((stats3p.ranks[0] * 1 + stats3p.ranks[1] * 2 + stats3p.ranks[2] * 3) / stats3p.games).toFixed(2)
      : '—';
  const cloudStats = profileInspect?.payload?.stats ?? null;
  const cloudStats3p = profileInspect?.payload?.stats3p ?? null;
  const cloudAvgRank =
    cloudStats && cloudStats.games > 0
      ? (
          (cloudStats.ranks[0] * 1 +
            cloudStats.ranks[1] * 2 +
            cloudStats.ranks[2] * 3 +
            cloudStats.ranks[3] * 4) /
          cloudStats.games
        ).toFixed(2)
      : '—';
  const cloud3pAvgRank =
    cloudStats3p && cloudStats3p.games > 0
      ? (
          (cloudStats3p.ranks[0] * 1 +
            cloudStats3p.ranks[1] * 2 +
            cloudStats3p.ranks[2] * 3) /
          cloudStats3p.games
        ).toFixed(2)
      : '—';

  return (
    <>
      <ModalShell
        titleId="drive-sync-title"
        title="Googleドライブ同期"
        subtitle="手元ファイルや戦績・設定をGoogleドライブと安全に同期します"
        maxWidthClass="max-w-[880px]"
        scrollable
        headerAction={
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-semibold rounded-[4px] bg-[#141e36] hover:bg-[#1e2d4f] border border-[#d9b25a]/35 text-[#f3ecdc] cursor-pointer whitespace-nowrap transition-colors"
          >
            閉じる
          </button>
        }
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs text-[#9aa39c]">
            <span>
              {isAuthenticated
                ? `同期フォルダ: ${SYNC_FOLDER_NAME}（変更・削除前は必ず確認ダイアログを表示）`
                : 'Googleアカウントでサインインすると同期機能を利用できます'}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-[4px] mjs-btn-bevel text-xs font-bold text-[#141008] bg-gradient-to-b from-[#eed07c] to-[#cfa346] hover:from-[#f6dd96] hover:to-[#dbb052] cursor-pointer whitespace-nowrap transition-colors"
            >
              閉じる
            </button>
          </div>
        }
      >
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Account Connection Banner */}
          <div className="rounded-[4px] border border-[#d9b25a]/30 bg-[#0d1612] p-4 flex flex-wrap items-center justify-between gap-3">
            {!envSupported ? (
              <div className="text-xs sm:text-sm text-amber-200 leading-relaxed">
                現在オフライン単体HTMLファイル（file://）上で実行中のため、Googleサインインを利用できません。公開サーバーURLから開いてご利用ください。
              </div>
            ) : !isAuthenticated ? (
              <>
                <div className="space-y-1 min-w-[220px] flex-1">
                  <div className="text-sm font-semibold text-[#f7f2e6] flex items-center gap-2">
                    <Cloud className="w-4 h-4 text-[#d9b25a]" />
                    <span>Googleドライブ未連携</span>
                  </div>
                  <p className="text-xs text-[#b7b1a1] leading-relaxed">
                    サインインすると、ローカルファイルや戦績・設定をGoogleドライブと同期できます（アクセストークンはメモリ内のみで安全に管理されます）。
                  </p>
                </div>
                <GoogleSignInButton onClick={() => void handleSignInClick()} disabled={isSigningIn} />
              </>
            ) : (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt=""
                      className="w-9 h-9 rounded-full border border-[#d9b25a]/50 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full border border-[#d9b25a]/50 bg-[#182c23] flex items-center justify-center text-sm font-bold text-[#f5dfa3] shrink-0">
                      {(user?.displayName || user?.email || 'G').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#f7f2e6] truncate">
                      {user?.displayName || 'Googleユーザー'}
                    </div>
                    <div className="text-xs text-[#9aa39c] truncate">
                      {user?.email || 'Google Drive 接続中'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading || Boolean(busyMessage)}
                    onClick={() => void refreshDriveData()}
                    className="px-3 py-1.5 rounded-[3px] text-xs border border-white/15 bg-[#12221c] hover:border-[#d9b25a]/60 text-[#efe9dc] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    最新状態を取得
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSignOut()}
                    className="px-3 py-1.5 rounded-[3px] text-xs border border-white/15 bg-[#121a17] hover:border-rose-400/50 hover:text-rose-200 text-[#cfc8b8] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    サインアウト
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Feedback Notices */}
          {busyMessage && (
            <div className="rounded-[4px] border border-[#d9b25a]/40 bg-[#1a170e] px-3.5 py-2.5 text-xs text-[#f5dfa3] flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{busyMessage}</span>
            </div>
          )}
          {statusNotice && (
            <div className="rounded-[4px] border border-emerald-500/40 bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-200">
              {statusNotice}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-[4px] border border-rose-500/45 bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {isAuthenticated && (
            <>
              {/* Mode Tabs */}
              <div
                className="grid grid-cols-2 gap-1 p-1 rounded-[4px] border border-white/12 bg-[#0d1512]"
                role="tablist"
                aria-label="Googleドライブ同期メニュー"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'files'}
                  onClick={() => setTab('files')}
                  className={`py-2 rounded-[3px] text-xs sm:text-sm font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                    tab === 'files'
                      ? 'bg-[#d9b25a] text-[#090e0c]'
                      : 'text-[#d8d1c1] hover:text-white'
                  }`}
                >
                  ファイル同期（ドライブ ⇔ 端末）
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'profile'}
                  onClick={() => setTab('profile')}
                  className={`py-2 rounded-[3px] text-xs sm:text-sm font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                    tab === 'profile'
                      ? 'bg-[#d9b25a] text-[#090e0c]'
                      : 'text-[#d8d1c1] hover:text-white'
                  }`}
                >
                  戦績・設定の同期
                </button>
              </div>

              {/* TAB 1: File Sync */}
              {tab === 'files' && (
                <div className="space-y-4">
                  {/* Toolbar: Local File/Folder Picker + Scope + Search */}
                  <div className="rounded-[4px] border border-white/12 bg-[#0c1411] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            handleLocalSelection(e.target.files);
                            e.currentTarget.value = '';
                          }}
                        />
                        <input
                          ref={folderInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            handleLocalSelection(e.target.files);
                            e.currentTarget.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-[3px] text-xs font-semibold border border-[#d9b25a]/45 bg-[#18150c] hover:bg-[#241f11] text-[#f5dfa3] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          ローカルファイルを選択
                        </button>
                        <button
                          type="button"
                          onClick={() => folderInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-[3px] text-xs font-semibold border border-white/15 bg-[#111c18] hover:border-[#d9b25a]/60 text-[#efe9dc] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          フォルダを選択
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCreateNote((v) => !v)}
                          className="px-3 py-1.5 rounded-[3px] text-xs border border-white/15 bg-[#111c18] hover:border-[#d9b25a]/60 text-[#efe9dc] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <FilePlus2 className="w-3.5 h-3.5" />
                          新規ファイル作成
                        </button>
                        {localFiles.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setLocalFiles([])}
                            className="px-2.5 py-1.5 rounded-[3px] text-xs text-[#9aa39c] hover:text-white cursor-pointer"
                          >
                            選択解除
                          </button>
                        )}
                      </div>

                      {pendingUploadItems.length > 0 && (
                        <button
                          type="button"
                          onClick={requestSyncSelectedFiles}
                          disabled={Boolean(busyMessage)}
                          className="px-4 py-1.5 rounded-[3px] text-xs font-bold bg-gradient-to-b from-[#e4c16f] to-[#c99e44] text-[#090e0c] hover:from-[#edd086] hover:to-[#d4aa50] cursor-pointer whitespace-nowrap"
                        >
                          選択ファイルを同期（{pendingUploadItems.length}件）
                        </button>
                      )}
                    </div>

                    {/* Scope Switch + Search */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                      <div className="inline-flex rounded-[3px] border border-white/12 bg-[#09110e] p-0.5">
                        <button
                          type="button"
                          onClick={() => setDriveScope('sync_folder')}
                          className={`px-3 py-1 rounded-[2px] text-xs transition-colors cursor-pointer whitespace-nowrap ${
                            driveScope === 'sync_folder'
                              ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                              : 'text-[#d8d1c1] hover:text-white'
                          }`}
                        >
                          {SYNC_FOLDER_NAME} フォルダ
                        </button>
                        <button
                          type="button"
                          onClick={() => setDriveScope('all_drive')}
                          className={`px-3 py-1 rounded-[2px] text-xs transition-colors cursor-pointer whitespace-nowrap ${
                            driveScope === 'all_drive'
                              ? 'bg-[#d9b25a] text-[#090e0c] font-bold'
                              : 'text-[#d8d1c1] hover:text-white'
                          }`}
                        >
                          マイドライブ全体
                        </button>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          setAppliedQuery(searchQuery);
                        }}
                        className="flex items-center gap-1.5 flex-1 min-w-[200px] max-w-[320px]"
                      >
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 text-[#8c958f] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="ファイル名で検索…"
                            className="w-full pl-8 pr-2.5 py-1.5 rounded-[3px] bg-[#09110e] border border-white/15 focus:border-[#d9b25a] focus:outline-none text-xs text-[#f7f2e6]"
                          />
                        </div>
                        <button
                          type="submit"
                          className="px-2.5 py-1.5 rounded-[3px] text-xs border border-white/15 bg-[#12221c] hover:border-[#d9b25a]/60 text-[#efe9dc] cursor-pointer whitespace-nowrap"
                        >
                          検索
                        </button>
                      </form>
                    </div>
                  </div>

                  {/* Inline New File Composer */}
                  {showCreateNote && (
                    <div className="rounded-[4px] border border-[#d9b25a]/35 bg-[#0e1713] p-4 space-y-3">
                      <div className="text-xs font-semibold text-[#f5dfa3]">
                        新規テキスト / JSONファイルをドライブへ作成
                      </div>
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={newFileName}
                          onChange={(e) => setNewFileName(e.target.value)}
                          placeholder="ファイル名 (例: note.txt, backup.json)"
                          className="w-full px-3 py-1.5 rounded-[3px] bg-[#09110e] border border-white/15 focus:border-[#d9b25a] focus:outline-none text-xs text-[#f7f2e6]"
                        />
                        <textarea
                          rows={4}
                          value={newFileContent}
                          onChange={(e) => setNewFileContent(e.target.value)}
                          placeholder="保存する内容を入力..."
                          className="w-full px-3 py-2 rounded-[3px] bg-[#0b1124] border border-white/15 focus:border-[#d9b25a] focus:outline-none text-xs font-score text-[#f7f2e6]"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCreateNote(false)}
                          className="px-3 py-1.5 rounded-[3px] text-xs border border-white/15 text-[#d8d1c1] cursor-pointer"
                        >
                          キャンセル
                        </button>
                        <button
                          type="button"
                          onClick={requestCreateNoteFile}
                          className="px-4 py-1.5 rounded-[3px] text-xs font-bold bg-[#d9b25a] text-[#090e0c] hover:bg-[#e5c16e] cursor-pointer"
                        >
                          ドライブへ保存…
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Sync Diff & Drive Files List */}
                  <div className="rounded-[4px] border border-white/12 bg-[#0a120f] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-xs text-[#cbbda0]">
                      <span>
                        {driveScope === 'sync_folder'
                          ? syncFolder
                            ? `フォルダ「${SYNC_FOLDER_NAME}」内の同期リスト`
                            : `フォルダ「${SYNC_FOLDER_NAME}」はまだ作成されていません（初回アップロード時に自動作成）`
                          : 'マイドライブのファイル一覧'}
                      </span>
                      <span className="font-score tabular-nums">{diffItems.length}件</span>
                    </div>

                    {loading ? (
                      <div className="py-10 text-center text-xs text-[#9aa39c]">
                        Googleドライブからファイル一覧を読み込み中…
                      </div>
                    ) : diffItems.length === 0 ? (
                      <div className="py-10 px-4 text-center text-xs text-[#9aa39c] space-y-1">
                        <p>表示するファイルがありません。</p>
                        <p>
                          上の「ローカルファイルを選択」からファイルを選ぶか、「新規ファイル作成」でGoogleドライブへ保存できます。
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-white/8 max-h-[300px] overflow-y-auto">
                        {diffItems.map((item) => {
                          const badge = DIFF_STATUS_LABEL[item.status];
                          const df = item.driveFile;
                          const lf = item.localFile;
                          return (
                            <div
                              key={item.key}
                              className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 hover:bg-white/[0.02]"
                            >
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs sm:text-sm font-medium text-[#f7f2e6] truncate max-w-[260px]">
                                    {item.name}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-[2px] border text-[10px] font-medium ${badge.badgeClass}`}
                                  >
                                    {badge.label}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[#8f9992] flex flex-wrap gap-x-3 gap-y-0.5 font-score">
                                  {lf && (
                                    <span>
                                      端末: {formatBytes(lf.size)} · {formatDateTime(lf.lastModified)}
                                    </span>
                                  )}
                                  {df && (
                                    <span>
                                      ドライブ: {formatBytes(df.size)} · {formatDateTime(df.modifiedTime)}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {lf?.file && (
                                  <button
                                    type="button"
                                    onClick={() => requestOverwriteSingleLocalFile(item)}
                                    className="px-2.5 py-1 rounded-[2px] text-[11px] border border-[#d9b25a]/45 bg-[#19150b] hover:bg-[#251f10] text-[#f5dfa3] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  >
                                    <Upload className="w-3 h-3" />
                                    {df ? '上書き' : '保存'}
                                  </button>
                                )}
                                {df && (
                                  <>
                                    {(df.mimeType.startsWith('text/') ||
                                      df.mimeType === 'application/json' ||
                                      df.mimeType === 'application/vnd.google-apps.document' ||
                                      df.mimeType === 'application/vnd.google-apps.spreadsheet') && (
                                      <button
                                        type="button"
                                        onClick={() => void handleDownloadFile(df, true)}
                                        className="px-2.5 py-1 rounded-[2px] text-[11px] border border-white/15 bg-[#111c18] hover:border-[#d9b25a]/60 text-[#efe9dc] cursor-pointer whitespace-nowrap"
                                      >
                                        中身を見る
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleDownloadFile(df, false)}
                                      className="px-2.5 py-1 rounded-[2px] text-[11px] border border-white/15 bg-[#111c18] hover:border-[#d9b25a]/60 text-[#efe9dc] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                    >
                                      <Download className="w-3 h-3" />
                                      DL
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => requestDeleteDriveFile(df)}
                                      aria-label={`${df.name} を削除`}
                                      className="px-2 py-1 rounded-[2px] text-[11px] border border-white/12 bg-[#161010] hover:border-rose-400/55 hover:text-rose-200 text-[#c9a3a3] cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Inline File Content Preview */}
                  {previewFile && (
                    <div className="rounded-[4px] border border-[#d9b25a]/35 bg-[#09100d] p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#f5dfa3]">
                          プレビュー: {previewFile.name}
                          {previewFile.truncated ? '（先頭8,000文字を表示）' : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPreviewFile(null)}
                          className="text-[#9aa39c] hover:text-white cursor-pointer"
                        >
                          閉じる
                        </button>
                      </div>
                      <pre className="max-h-44 overflow-auto rounded bg-black/45 border border-white/10 p-2.5 text-[11px] font-score text-[#e4dfd2] whitespace-pre-wrap break-all">
                        {previewFile.content}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: Profile / Stats / Settings Sync */}
              {tab === 'profile' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Local Card */}
                    <div className="rounded-[4px] border border-white/14 bg-[#0c1511] p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#f7f2e6]">
                          <HardDrive className="w-4 h-4 text-[#d9b25a]" />
                          <span>この端末（ローカル）</span>
                        </div>
                        <span className="text-[11px] text-[#9aa39c]">現在のデータ</span>
                      </div>
                      <dl className="space-y-1.5 text-xs">
                        <div className="flex justify-between">
                          <dt className="text-[#9aa39c]">四麻（対局 / 平均順位）</dt>
                          <dd className="font-score tabular-nums text-[#f7f2e6]">
                            {stats.games}戦 · 平均 {localAvgRank}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#9aa39c]">四麻 1/2/3/4位 · 最高点</dt>
                          <dd className="font-score tabular-nums text-[#f7f2e6]">
                            {stats.ranks.join('/')} ·{' '}
                            {stats.games > 0 ? `${stats.bestScore.toLocaleString()}点` : '—'}
                          </dd>
                        </div>
                        {stats3p && (
                          <>
                            <div className="flex justify-between pt-1 border-t border-white/8">
                              <dt className="text-[#9aa39c]">三麻（対局 / 平均順位）</dt>
                              <dd className="font-score tabular-nums text-[#f7f2e6]">
                                {stats3p.games}戦 · 平均 {local3pAvgRank}
                              </dd>
                            </div>
                            <div className="flex justify-between">
                              <dt className="text-[#9aa39c]">三麻 1/2/3位 · 最高点</dt>
                              <dd className="font-score tabular-nums text-[#f7f2e6]">
                                {stats3p.ranks.join('/')} ·{' '}
                                {stats3p.games > 0 ? `${stats3p.bestScore.toLocaleString()}点` : '—'}
                              </dd>
                            </div>
                          </>
                        )}
                        <div className="flex justify-between pt-1 border-t border-white/8">
                          <dt className="text-[#9aa39c]">設定</dt>
                          <dd className="text-[#e2dac8]">
                            {playerCount === 3 ? '三麻' : '四麻'} ·{' '}
                            {mode === 'tonpuu' ? '東風' : '半荘'} · CPU:{AI_LEVEL_TEXT[aiLevel] ?? '牌効率'} · テンポ:{tempo === 'fast' ? '速い' : '標準'}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {/* Cloud Card */}
                    <div className="rounded-[4px] border border-[#d9b25a]/30 bg-[#0d1612] p-4 space-y-3">
                      <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[#f5dfa3]">
                          <Cloud className="w-4 h-4 text-[#d9b25a]" />
                          <span>Googleドライブ</span>
                        </div>
                        <span className="text-[11px] text-[#9aa39c]">
                          {profileInspect?.file
                            ? `更新: ${formatDateTime(profileInspect.file.modifiedTime)}`
                            : '未保存'}
                        </span>
                      </div>
                      {cloudStats && profileInspect?.payload ? (
                        <dl className="space-y-1.5 text-xs">
                          <div className="flex justify-between">
                            <dt className="text-[#9aa39c]">四麻（対局 / 平均順位）</dt>
                            <dd className="font-score tabular-nums text-[#f7f2e6]">
                              {cloudStats.games}戦 · 平均 {cloudAvgRank}
                            </dd>
                          </div>
                          <div className="flex justify-between">
                            <dt className="text-[#9aa39c]">四麻 1/2/3/4位 · 最高点</dt>
                            <dd className="font-score tabular-nums text-[#f7f2e6]">
                              {cloudStats.ranks.join('/')} ·{' '}
                              {cloudStats.games > 0 ? `${cloudStats.bestScore.toLocaleString()}点` : '—'}
                            </dd>
                          </div>
                          {cloudStats3p && (
                            <>
                              <div className="flex justify-between pt-1 border-t border-white/8">
                                <dt className="text-[#9aa39c]">三麻（対局 / 平均順位）</dt>
                                <dd className="font-score tabular-nums text-[#f7f2e6]">
                                  {cloudStats3p.games}戦 · 平均 {cloud3pAvgRank}
                                </dd>
                              </div>
                              <div className="flex justify-between">
                                <dt className="text-[#9aa39c]">三麻 1/2/3位 · 最高点</dt>
                                <dd className="font-score tabular-nums text-[#f7f2e6]">
                                  {cloudStats3p.ranks.join('/')} ·{' '}
                                  {cloudStats3p.games > 0
                                    ? `${cloudStats3p.bestScore.toLocaleString()}点`
                                    : '—'}
                                </dd>
                              </div>
                            </>
                          )}
                          <div className="flex justify-between pt-1 border-t border-white/8">
                            <dt className="text-[#9aa39c]">設定 ({profileInspect.payload.deviceLabel})</dt>
                            <dd className="text-[#e2dac8]">
                              {profileInspect.payload.prefs.playerCount === 3 ? '三麻' : '四麻'} ·{' '}
                              {profileInspect.payload.prefs.mode === 'tonpuu' ? '東風' : '半荘'} · CPU:
                              {AI_LEVEL_TEXT[profileInspect.payload.prefs.aiLevel] ?? '牌効率'} · テンポ:
                              {profileInspect.payload.prefs.tempo === 'fast' ? '速い' : '標準'}
                            </dd>
                          </div>
                        </dl>
                      ) : (
                        <div className="py-6 text-center text-xs text-[#9aa39c]">
                          まだドライブ上に戦績・設定ファイル（{PROFILE_SYNC_FILENAME}）がありません。
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                    <button
                      type="button"
                      disabled={!profileInspect?.payload || Boolean(busyMessage)}
                      onClick={requestRestoreProfileSync}
                      className="px-4 py-2 rounded-[3px] text-xs sm:text-sm font-semibold border border-white/15 bg-[#111d18] hover:border-[#d9b25a]/60 text-[#efe9dc] disabled:opacity-45 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-4 h-4" />
                      ドライブ → この端末へ復元
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={requestUploadProfileSync}
                      className="px-5 py-2 rounded-[3px] text-xs sm:text-sm font-bold bg-gradient-to-b from-[#e4c16f] to-[#c99e44] text-[#090e0c] hover:from-[#edd086] hover:to-[#d4aa50] disabled:opacity-45 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="w-4 h-4" />
                      この端末 → ドライブへ保存
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </ModalShell>

      {/* Mandatory Explicit Confirmation Dialog Before Any Mutating / Destructive Action */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-[#050814]/88"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
        >
          <div className="w-full max-w-[460px] rounded-[6px] mjs-panel-lacquer border border-[#d9b25a]/55 text-[#f3ecdc] shadow-[0_24px_64px_rgba(0,0,0,0.9)] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldAlert
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  pendingConfirm.danger ? 'text-rose-400' : 'text-[#f5dfa3]'
                }`}
              />
              <div className="space-y-1.5 min-w-0">
                <h3
                  id="drive-confirm-title"
                  className="font-wa-title text-base font-bold text-[#f7f2e6]"
                >
                  {pendingConfirm.title}
                </h3>
                <p className="text-xs text-[#cbbda0] leading-relaxed">
                  {pendingConfirm.description}
                </p>
              </div>
            </div>

            {pendingConfirm.items.length > 0 && (
              <ul className="max-h-40 overflow-y-auto rounded-[3px] border border-white/10 bg-black/40 px-3 py-2 space-y-1 text-[11px] font-score text-[#e8e1d1]">
                {pendingConfirm.items.map((line, i) => (
                  <li key={i} className="truncate">
                    {line}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="px-4 py-1.5 rounded-[3px] text-xs border border-white/15 text-[#d8d1c1] hover:border-white/35 cursor-pointer whitespace-nowrap"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => void runConfirmedAction()}
                className={`px-5 py-1.5 rounded-[3px] text-xs font-bold cursor-pointer whitespace-nowrap ${
                  pendingConfirm.danger
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-[#d9b25a] hover:bg-[#e5c16e] text-[#090e0c]'
                }`}
              >
                {pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
