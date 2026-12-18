import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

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
};

export type EmptyDir = { path: string; name: string; modified: number };

export type FileScan = { files: FileEntry[]; emptyDirs: EmptyDir[]; totalFiles: number; totalBytes: number };

export type DeleteResult = { deleted: number; bytes: number; failed: string[] };

/** A saved file scan. `complete` is false while only the quick index pass has finished. */
export type SavedFileScan = FileScan & { scannedAt: number; complete: boolean };

export type FileScanStatus = {
  running: boolean;
  /** "index": reading the system's file index; "walk": checking every folder; "done". */
  phase: 'idle' | 'index' | 'walk' | 'done';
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
  startedAt: number;
};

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
  deleteFiles(paths: string[]): Promise<DeleteResult>;
  startCompression(itemsJson: string, maxSide: number, quality: number, worthIt: number): boolean;
  cancelCompression(): void;
  saveCompressedCopy(fileUri: string, sourceId: string): Promise<string>;
  getCompressionStatus(): CompressStatus;
  takeCompressionResults(): Promise<string>;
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
  deleteFiles: async (paths: string[]): Promise<DeleteResult> =>
    native ? native.deleteFiles(paths) : { deleted: 0, bytes: 0, failed: paths },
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
  startCompression: (items: { id: string; set: string; bytes: number }[], maxSide: number, quality: number, worthIt: number) =>
    native?.startCompression(JSON.stringify(items), maxSide, quality, worthIt) ?? false,
  cancelCompression: () => native?.cancelCompression(),
  /** Saves a compressed file next to its original (same folder, EXIF, date). Null where unsupported. */
  saveCompressedCopy: async (fileUri: string, sourceId: string): Promise<string | null> =>
    native && typeof native.saveCompressedCopy === 'function' ? native.saveCompressedCopy(fileUri, sourceId) : null,
  compressionStatus: (): CompressStatus | null => native?.getCompressionStatus() ?? null,
  async takeCompressionResults(): Promise<CompressOutcome[]> {
    if (!native) return [];
    try {
      return JSON.parse(await native.takeCompressionResults()) as CompressOutcome[];
    } catch {
      return [];
    }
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

export const UNUSED_MS = 90 * 86400000;

/**
 * An app counts as unused when usage access is on, it has been installed for a while,
 * and it hasn't been opened in the last 90 days.
 */
export function isUnused(a: AppInfo, now: number, usageAccess: boolean): boolean {
  if (!usageAccess) return false;
  if (now - a.installed < UNUSED_MS) return false;
  return a.lastUsed === 0 || now - a.lastUsed > UNUSED_MS;
}
