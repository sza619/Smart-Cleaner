import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

/**
 * Android-only access to installed apps and shared-storage files (local module in
 * modules/device-storage). Every call is a safe no-op where the module isn't available.
 */

export type AppInfo = {
  packageName: string;
  label: string;
  system: boolean;
  versionName: string;
  /** First install time (ms). */
  installed: number;
  updated: number;
  /** App code size in bytes; -1 when unknown. */
  appBytes: number;
  /** User data incl. cache, in bytes; -1 without usage access. */
  dataBytes: number;
  cacheBytes: number;
  /** Last time the app was used (ms); 0 when unknown or not used within Android's usage history. */
  lastUsed: number;
  /** file:// URI of a cached icon. */
  icon: string | null;
};

export type FileKind = 'apk' | 'document' | 'archive' | 'audio' | 'image' | 'video' | 'other';

export type FileEntry = {
  path: string;
  name: string;
  size: number;
  modified: number;
  kind: FileKind;
  /** Inside the Downloads folder. */
  downloads: boolean;
  /** Saved by WhatsApp or Telegram: which pile it belongs to. */
  chat?: ChatPile;
  /** APKs: this app is already installed in the same version or a newer one. */
  installed?: boolean;
};

export type ChatPile = 'status' | 'sent' | 'voice' | 'video' | 'photo' | 'document';

/** A whole folder that can go: generated thumbnails, or what an uninstalled app left behind. */
export type JunkDir = { path: string; type: 'thumbnails' | 'leftover'; bytes: number; count: number; modified: number };

/** Byte-for-byte identical files, oldest copy first. */
export type DuplicateFiles = { size: number; copies: { path: string; modified: number }[] };

export type EmptyDir = { path: string; name: string; modified: number };

export type FileScan = { files: FileEntry[]; emptyDirs: EmptyDir[]; totalFiles: number; totalBytes: number; junk?: JunkDir[]; duplicates?: DuplicateFiles[] };

/** A file in a folder, or in a ZIP (then `path` is its path inside the ZIP). */
export type InsideEntry = { path: string; name: string; size: number; modified: number; zipped: boolean };

/** `installed` is the version already on the phone, if any. */
export type ApkInfo = { label: string; version: string | null; installed: string | null };

export type DeleteResult = { deleted: number; bytes: number; failed: string[] };

/** A saved file scan. `complete` is false while only the quick index pass has finished. */
export type SavedFileScan = FileScan & { scannedAt: number; complete: boolean };

export type FileScanStatus = {
  running: boolean;
  /** "index": reading the system's file index; "walk": checking every folder; "hash": comparing files; "done". */
  phase: 'idle' | 'index' | 'walk' | 'hash' | 'done';
  /** Files and folders checked so far, and roughly how many there are. */
  checked: number;
  estimate: number;
  /** Files found worth reviewing. */
  found: number;
  startedAt: number;
};

export type CompressStatus = {
  running: boolean;
  done: number;
  total: number;
  setsDone: number;
  sets: number;
  /** Bytes saved so far. */
  saved: number;
  /** Asset id of the photo being worked on. */
  current: string | null;
  currentSet: string | null;
  /** The current item is a video; `itemPercent` is how far along it is. */
  currentVideo?: boolean;
  itemPercent?: number;
  startedAt: number;
  /** Set when the job has stopped but is saved to carry on later. */
  paused?: string | null;
};

/** One item for the native compressor. For videos, `maxSide` is the shorter side (1080 for 1080p). */
export type NativeCompressItem = {
  id: string;
  set: string;
  bytes: number;
  video: boolean;
  maxSide: number;
  quality: number;
  bitrate: number;
  worthIt: number;
};

/** Bytes per category; `apps` is -1 without usage access. */
export type StorageBreakdown = {
  total: number;
  free: number;
  photos: number;
  videos: number;
  audio: number;
  downloads: number;
  apps: number;
};

export type MediaFolder = { name: string; images: number[]; videos: number[] };

export type CompressOutcome =
  | { id: string; status: 'ok'; newId: string; before: number; after: number; width: number; height: number }
  | { id: string; status: 'skipped'; before: number; after: number }
  | { id: string; status: 'failed'; error: string };

export type WorkEvent =
  | (FileScanStatus & { kind: 'fileScan'; finished?: boolean; cancelled?: boolean; error?: string | null })
  | (CompressStatus & { kind: 'compress'; finished?: boolean; cancelled?: boolean; error?: string | null });

type Native = {
  hasUsageAccess(): boolean;
  openUsageAccessSettings(): boolean;
  listApps(includeSystem: boolean): Promise<AppInfo[]>;
  isInstalled(packageName: string): boolean;
  uninstall(packageName: string): boolean;
  openAppInfo(packageName: string): boolean;
  hasAllFilesAccess(): boolean;
  requestAllFilesAccess(): boolean;
  startFileScan(): boolean;
  cancelFileScan(): void;
  getFileScanStatus(): FileScanStatus;
  readFileScan(): Promise<string | null>;
  openFile(path: string): boolean;
  listInside(path: string): Promise<string>;
  apkInfo(path: string): Promise<ApkInfo | null>;
  deleteFiles(paths: string[]): Promise<DeleteResult>;
  startCompression(itemsJson: string): boolean;
  cancelCompression(): void;
  resumeCompression(): boolean;
  waitingCompression(): string | null;
  pendingCompression(): string[];
  workReport(): Promise<string>;
  saveCompressedCopy(fileUri: string, sourceId: string): Promise<string>;
  getCompressionStatus(): CompressStatus;
  readCompressionResults(): Promise<string>;
  ackCompressionResults(count: number): Promise<boolean>;
  mediaAccess(): 'full' | 'limited' | 'none';
  mediaFolders(): Promise<string>;
  storageBreakdown(): Promise<StorageBreakdown>;
  shareMedia(ids: string[], mimeType: string): boolean;
  deleteJunk(paths: string[]): Promise<DeleteResult>;
  clearAllCaches(): boolean;
  ignoresBatteryLimits(): boolean;
  requestIgnoreBatteryLimits(): boolean;
  setWeeklyReminder(on: boolean): void;
  hasNotificationPermission(): boolean;
  requestNotificationPermission(): boolean;
  addListener(event: 'onWork', cb: (e: WorkEvent) => void): { remove: () => void };
};

const native: Native | null = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('DeviceStorage') : null;

export const deviceStorageAvailable = native !== null;

export const DeviceStorage = {
  hasUsageAccess: () => native?.hasUsageAccess() ?? false,
  openUsageAccessSettings: () => native?.openUsageAccessSettings() ?? false,
  listApps: async (includeSystem: boolean): Promise<AppInfo[]> => (native ? native.listApps(includeSystem) : []),
  isInstalled: (pkg: string) => native?.isInstalled(pkg) ?? false,
  uninstall: (pkg: string) => native?.uninstall(pkg) ?? false,
  openAppInfo: (pkg: string) => native?.openAppInfo(pkg) ?? false,
  hasAllFilesAccess: () => native?.hasAllFilesAccess() ?? false,
  requestAllFilesAccess: () => native?.requestAllFilesAccess() ?? false,
  /** Opens a file in another app; false when it's gone or no app can show it. */
  openFile: (path: string) => native?.openFile(path) ?? false,
  /** What's in a folder (subfolders included) or a ZIP. Lists up to 1,000 of `total`. */
  listInside: async (path: string): Promise<{ total: number; entries: InsideEntry[] }> =>
    native ? JSON.parse(await native.listInside(path)) : { total: 0, entries: [] },
  apkInfo: async (path: string): Promise<ApkInfo | null> => (native ? native.apkInfo(path) : null),
  deleteFiles: async (paths: string[]): Promise<DeleteResult> =>
    native ? native.deleteFiles(paths) : { deleted: 0, bytes: 0, failed: paths },
  /** Removes thumbnail contents and leftover app folders (checked again natively). */
  deleteJunk: async (paths: string[]): Promise<DeleteResult> =>
    native ? native.deleteJunk(paths) : { deleted: 0, bytes: 0, failed: paths },
  /** Android's prompt to clear every app's cache (Android 11+ with all files access). */
  clearAllCaches: () => native?.clearAllCaches() ?? false,
  storageBreakdown: async (): Promise<StorageBreakdown | null> => (native ? native.storageBreakdown() : null),
  /** The folder of every photo and video, or null where unsupported. */
  mediaFolders: async (): Promise<MediaFolder[] | null> => {
    if (!native) return null;
    try {
      return JSON.parse(await native.mediaFolders()) as MediaFolder[];
    } catch {
      return null;
    }
  },
  /** Read access to photos and videos, regardless of optional extras; null where unsupported. */
  mediaAccess: () => native?.mediaAccess() ?? null,
  canShare: native !== null,
  shareMedia: (ids: string[], mimeType: string) => native?.shareMedia(ids, mimeType) ?? false,
  ignoresBatteryLimits: () => native?.ignoresBatteryLimits() ?? true,
  requestIgnoreBatteryLimits: () => native?.requestIgnoreBatteryLimits() ?? false,
  setWeeklyReminder: (on: boolean) => native?.setWeeklyReminder(on),
};

/** Long jobs that run natively in the background with a progress notification (Android). */
export const BackgroundWork = {
  available: native !== null && typeof native.startCompression === 'function',
  startFileScan: () => native?.startFileScan() ?? false,
  cancelFileScan: () => native?.cancelFileScan(),
  fileScanStatus: (): FileScanStatus | null => native?.getFileScanStatus() ?? null,
  async readFileScan(): Promise<SavedFileScan | null> {
    const raw = native ? await native.readFileScan() : null;
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SavedFileScan;
    } catch {
      return null;
    }
  },
  /** Starts a job, or adds to the one that's running or waiting. */
  startCompression: (items: NativeCompressItem[]) => native?.startCompression(JSON.stringify(items)) ?? false,
  cancelCompression: () => native?.cancelCompression(),
  resumeCompression: () => native?.resumeCompression() ?? false,
  /** Why a saved job isn't running ("storage", "time", "user", "closed", "error"), or null. */
  waitingCompression: () => native?.waitingCompression() ?? null,
  /** Ids still waiting to be compressed. */
  pendingCompression: () => native?.pendingCompression() ?? [],
  workReport: async () => (native ? native.workReport() : ''),
  /**
   * Asks once for what compression makes use of: where photos were taken (Android hides it
   * otherwise, and copies would lose the place) and showing progress. Resolves when answered;
   * the job works without either.
   */
  async askBeforeCompressing(): Promise<void> {
    if (!native) return;
    const { ACCESS_MEDIA_LOCATION, POST_NOTIFICATIONS } = PermissionsAndroid.PERMISSIONS;
    const api = Number(Platform.Version);
    const wanted = [api >= 29 ? ACCESS_MEDIA_LOCATION : null, api >= 33 ? POST_NOTIFICATIONS : null].filter((p) => p !== null);
    try {
      const missing: typeof wanted = [];
      for (const p of wanted) if (!(await PermissionsAndroid.check(p))) missing.push(p);
      if (missing.length) await PermissionsAndroid.requestMultiple(missing);
    } catch {
      // No activity to ask from: go ahead without.
    }
  },
  /** Saves a compressed file next to its original (same folder, EXIF, date). Null where unsupported. */
  saveCompressedCopy: async (fileUri: string, sourceId: string): Promise<string | null> =>
    native && typeof native.saveCompressedCopy === 'function' ? native.saveCompressedCopy(fileUri, sourceId) : null,
  compressionStatus: (): CompressStatus | null => native?.getCompressionStatus() ?? null,
  /** Finished results still on disk. Call `ack(count)` once they are applied and saved. */
  async readCompressionResults(): Promise<{ count: number; results: CompressOutcome[] }> {
    if (!native) return { count: 0, results: [] };
    try {
      return JSON.parse(await native.readCompressionResults());
    } catch {
      return { count: 0, results: [] };
    }
  },
  async ackCompressionResults(count: number) {
    if (native && count > 0) await native.ackCompressionResults(count);
  },
  /** Asks for notification permission once (Android 13+), so background progress is visible. */
  askForNotifications: () => {
    if (!native || native.hasNotificationPermission()) return;
    native.requestNotificationPermission();
  },
  subscribe(cb: (e: WorkEvent) => void): () => void {
    if (!native) return () => {};
    const sub = native.addListener('onWork', cb);
    return () => sub.remove();
  },
};

/** Total storage an app uses (code + data), or -1 when unknown. */
export function appTotalBytes(a: AppInfo): number {
  if (a.appBytes < 0) return -1;
  return a.appBytes + Math.max(0, a.dataBytes);
}

const DAY_MS = 86400000;
export const UNUSED_MS = 90 * DAY_MS;

/**
 * An app counts as unused when usage access is on, it has been installed for a while,
 * and it hasn't been opened in the last `days` days.
 */
export function isUnused(a: AppInfo, now: number, usageAccess: boolean, days = 90): boolean {
  if (!usageAccess) return false;
  if (now - a.installed < days * DAY_MS) return false;
  return a.lastUsed === 0 || now - a.lastUsed > days * DAY_MS;
}
