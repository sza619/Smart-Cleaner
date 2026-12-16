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

type Native = {
  hasUsageAccess(): boolean;
  openUsageAccessSettings(): boolean;
  listApps(includeSystem: boolean): Promise<AppInfo[]>;
  isInstalled(packageName: string): boolean;
  uninstall(packageName: string): boolean;
  openAppInfo(packageName: string): boolean;
  hasAllFilesAccess(): boolean;
  requestAllFilesAccess(): boolean;
  scanFiles(): Promise<FileScan>;
  deleteFiles(paths: string[]): Promise<DeleteResult>;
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
  scanFiles: async (): Promise<FileScan> => (native ? native.scanFiles() : { files: [], emptyDirs: [], totalFiles: 0, totalBytes: 0 }),
  deleteFiles: async (paths: string[]): Promise<DeleteResult> =>
    native ? native.deleteFiles(paths) : { deleted: 0, bytes: 0, failed: paths },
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
