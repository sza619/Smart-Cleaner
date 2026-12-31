import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import {
  Album,
  Asset,
  AssetField,
  MediaSubtype,
  MediaType,
  Query,
  getPermissionsAsync,
  presentPermissionsPicker,
  requestPermissionsAsync,
  type AssetMetadata,
  type PermissionResponse,
} from 'expo-media-library';
import { Platform } from 'react-native';

import { BackgroundWork, DeviceStorage } from './deviceStorage';
import { base64ToBytes, fingerprintPng, type Fingerprint } from './hash';
import type { CompressLevel, LibItem, MediaSource } from './types';

export type Access = 'unknown' | 'granted' | 'limited' | 'denied' | 'undetermined';

const GRANULAR = ['photo', 'video'] as const;

function toAccess(r: PermissionResponse): Access {
  if (r.granted) return r.accessPrivileges === 'limited' ? 'limited' : 'granted';
  if (r.accessPrivileges === 'limited') return 'limited';
  // Not granted: we can still show the system prompt while the OS allows asking.
  return r.canAskAgain ? 'undetermined' : 'denied';
}

/**
 * The media library also reports "not granted" when only the optional photo-location permission is
 * missing (people who allowed photos before the app asked for it), so check the parts that matter.
 */
function settle(a: Access): Access {
  if (a === 'granted' || a === 'limited') return a;
  const real = DeviceStorage.mediaAccess();
  return real === 'full' ? 'granted' : real === 'limited' ? 'limited' : a;
}

export async function checkAccess(): Promise<Access> {
  try {
    return settle(toAccess(await getPermissionsAsync(false, [...GRANULAR])));
  } catch {
    return 'denied';
  }
}

export async function requestAccess(): Promise<Access> {
  try {
    return settle(toAccess(await requestPermissionsAsync(false, [...GRANULAR])));
  } catch {
    return 'denied';
  }
}

export async function manageLimitedAccess(): Promise<void> {
  try {
    await presentPermissionsPicker(['photo', 'video']);
  } catch {
    // Not available on this OS version.
  }
}

const SCREENSHOT_NAME = /^(screenshot|screen_shot|screen shot|scr_|capture d|bildschirmfoto|captura)/i;
const RECORDING_NAME = /^(screen[_ -]?record|screenrecorder|record_\d|screencast)/i;

/** Rejects if `p` takes longer than `ms`, so a stuck native call can never hang the app. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

const CHAT_FOLDER = /whatsapp|telegram|signal|messenger|instagram|snapchat|viber|wechat|imo|line|facebook|discord|tiktok/i;
const DOWNLOAD_FOLDER = /download/i;
const RECORDING_FOLDER = /screen ?record|screencast|recordings?$/i;
const SCREENSHOT_FOLDER = /screenshot/i;

type FolderTag = { folder: string; screenshot?: boolean; recording?: boolean; source?: MediaSource };

/** How a folder name is classified, or null when the app doesn't track it. */
export function classifyFolder(title: string): Omit<FolderTag, 'folder'> | null {
  if (SCREENSHOT_FOLDER.test(title)) return { screenshot: true };
  if (RECORDING_FOLDER.test(title)) return { recording: true };
  if (CHAT_FOLDER.test(title)) return { source: 'chat' };
  if (DOWNLOAD_FOLDER.test(title)) return { source: 'download' };
  return null;
}

/**
 * Items that sit in folders the app tracks (screenshots, screen recordings, chat apps, downloads).
 * Note: on Android, getAlbumsMetadata() returns one row per *file*, so album ids
 * must be de-duplicated before querying each album once.
 */
async function folderTags(): Promise<Map<string, FolderTag>> {
  const tags = new Map<string, FolderTag>();
  try {
    const albums = await withTimeout(Album.getAlbumsMetadata(), 20000, 'Album list');
    const wanted = new Map<string, string>();
    for (const meta of albums) {
      if (!meta) continue;
      const id = String(meta.id);
      const title = meta.title ?? '';
      if (!wanted.has(id) && classifyFolder(title)) wanted.set(id, title);
      if (wanted.size >= 40) break;
    }
    for (const [albumId, title] of wanted) {
      const cls = classifyFolder(title)!;
      try {
        const assets = await withTimeout(new Query().album(new Album(albumId)).exeForMetadata(), 20000, 'Folder');
        for (const a of assets) tags.set(String(a.id), { folder: title, ...cls });
      } catch {
        // Skip this folder.
      }
    }
  } catch {
    // Fall back to filename matching only.
  }
  return tags;
}

function toItem(m: AssetMetadata, tags: Map<string, FolderTag>): LibItem | null {
  if (m.mediaType !== MediaType.IMAGE && m.mediaType !== MediaType.VIDEO) return null;
  const id = String(m.id);
  const filename = m.filename ?? '';
  const subtypes = m.mediaSubtypes ?? [];
  const created = m.creationTime ?? m.modificationTime ?? 0;
  const kind = m.mediaType === MediaType.VIDEO ? 'video' : 'photo';
  const tag = tags.get(id);
  const screenshot =
    kind === 'photo' &&
    (subtypes.includes(MediaSubtype.SCREENSHOT) || !!tag?.screenshot || (Platform.OS === 'android' && SCREENSHOT_NAME.test(filename)));
  const recording =
    kind === 'video' && (subtypes.includes(MediaSubtype.SCREEN_RECORDING) || !!tag?.recording || RECORDING_NAME.test(filename));
  const item: LibItem = {
    id,
    kind,
    filename,
    width: m.width ?? 0,
    height: m.height ?? 0,
    duration: m.duration ?? 0,
    created,
    modified: m.modificationTime ?? created,
    screenshot,
    live: subtypes.includes(MediaSubtype.LIVE_PHOTO),
  };
  if (recording) item.recording = true;
  if (tag?.source) {
    item.source = tag.source;
    item.folder = tag.folder;
  }
  return item;
}

/** Reads metadata for every photo and video the app can access, newest first. */
export async function loadLibrary(): Promise<LibItem[]> {
  const [metas, tags] = await Promise.all([
    withTimeout(
      new Query()
        .within(AssetField.MEDIA_TYPE, [MediaType.IMAGE, MediaType.VIDEO])
        .orderBy({ key: AssetField.CREATION_TIME, ascending: false })
        .exeForMetadata(),
      90000,
      'Reading your photo library'
    ),
    folderTags(),
  ]);
  const items: LibItem[] = [];
  const seen = new Set<string>();
  for (const m of metas) {
    const it = toItem(m, tags);
    if (it && !seen.has(it.id)) {
      seen.add(it.id);
      items.push(it);
    }
  }
  items.sort((a, b) => b.created - a.created);
  return items;
}

/**
 * Exact file size in bytes, or null when it cannot be read cheaply
 * (for example iCloud-only items on iOS, which would need a download).
 */
export async function exactSize(item: LibItem): Promise<number | null> {
  try {
    const asset = new Asset(item.id);
    if (Platform.OS === 'ios') {
      if (await asset.getIsInCloud()) return null;
      // Slow-motion videos are exported on the fly to resolve a URI; skip them.
      if (item.kind === 'video') {
        const subtypes = await asset.getMediaSubtypes();
        if (subtypes.includes(MediaSubtype.HIGH_FRAME_RATE)) return null;
      }
    }
    const uri = await asset.getUri();
    if (!uri || !uri.startsWith('file:')) return null;
    const size = new File(uri).size;
    return typeof size === 'number' && size > 0 ? size : null;
  } catch {
    return null;
  }
}

/**
 * Deletes assets from the device. The OS shows its own confirmation dialog
 * (iOS always, Android 11+). Resolves to false if the user cancelled.
 */
export async function deleteAssets(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  try {
    await Asset.delete(ids.map((id) => new Asset(id)));
    return true;
  } catch (e) {
    console.warn('Delete failed or was cancelled', e);
    return false;
  }
}

/** Returns which of `ids` still exist on the device. */
export async function stillExisting(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  await Promise.all(
    ids.map(async (id) => {
      try {
        await new Asset(id).getMediaType();
        out.add(id);
      } catch {
        // gone
      }
    })
  );
  return out;
}

function safeDelete(uri: string | undefined) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // ignore
  }
}

/** Side of the square thumbnail fingerprints are computed from. */
export const PRINT_SIDE = 64;

/** Visual fingerprint of a photo, computed from a tiny downscaled copy. */
export async function fingerprint(item: LibItem): Promise<Fingerprint | null> {
  let outUri: string | undefined;
  const ctx = ImageManipulator.manipulate(item.id, { maxWidth: PRINT_SIDE * 3, maxHeight: PRINT_SIDE * 3 });
  try {
    ctx.resize({ width: PRINT_SIDE, height: PRINT_SIDE });
    const img = await ctx.renderAsync();
    try {
      const res = await img.saveAsync({ format: SaveFormat.PNG, base64: true });
      outUri = res.uri;
      if (!res.base64) return null;
      return fingerprintPng(base64ToBytes(res.base64));
    } finally {
      img.release();
    }
  } catch {
    return null;
  } finally {
    ctx.release();
    safeDelete(outUri);
  }
}

export type { CompressLevel } from './types';

export const COMPRESS_PRESETS: Record<CompressLevel, { label: string; maxSide: number; quality: number }> = {
  low: { label: 'Low', maxSide: 4096, quality: 0.85 },
  medium: { label: 'Medium', maxSide: 3072, quality: 0.7 },
  high: { label: 'High', maxSide: 2048, quality: 0.55 },
};

/** Videos: the shorter side at most (1080 for 1080p) and the target bitrate in bits per second. */
export const VIDEO_PRESETS: Record<CompressLevel, { shortSide: number; bitrate: number; detail: string }> = {
  low: { shortSide: 1080, bitrate: 8_000_000, detail: '1080p, high quality' },
  medium: { shortSide: 1080, bitrate: 5_000_000, detail: '1080p, good for phones' },
  high: { shortSide: 720, bitrate: 2_500_000, detail: '720p, smallest files' },
};

const AUDIO_BYTES_PER_MS = 20;

/** Rough share of a photo's size left after compressing, per level (for estimates only). */
export const EXPECTED_RATIO: Record<CompressLevel, number> = { low: 0.6, medium: 0.4, high: 0.25 };

/** About how big an item will be after compressing (never more than it is now). */
export function expectedBytes(item: LibItem, bytes: number, level: CompressLevel): number {
  if (item.kind === 'photo') return bytes * EXPECTED_RATIO[level];
  const target = item.duration * (VIDEO_PRESETS[level].bitrate / 8000 + AUDIO_BYTES_PER_MS);
  // Videos already near the target are skipped.
  return target > 0 && target < bytes * 0.9 ? target : bytes;
}

export type CompressResult = { uri: string; bytes: number; width: number; height: number };

/** Re-encodes a photo as JPEG into the cache directory. Caller must clean up `uri`. */
export async function compressPhoto(item: LibItem, level: CompressLevel): Promise<CompressResult> {
  const preset = COMPRESS_PRESETS[level];
  const longest = Math.max(item.width, item.height);
  const ctx = ImageManipulator.manipulate(item.id);
  try {
    if (longest > preset.maxSide) {
      if (item.width >= item.height) ctx.resize({ width: preset.maxSide });
      else ctx.resize({ height: preset.maxSide });
    }
    const img = await ctx.renderAsync();
    try {
      const res = await img.saveAsync({ format: SaveFormat.JPEG, compress: preset.quality });
      const bytes = new File(res.uri).size ?? 0;
      return { uri: res.uri, bytes, width: res.width, height: res.height };
    } finally {
      img.release();
    }
  } finally {
    ctx.release();
  }
}

export function discardTemp(uri: string | null | undefined) {
  safeDelete(uri ?? undefined);
}

/**
 * Saves a compressed copy of `original` into the photo library and returns the new asset id.
 * On Android the copy goes in the original's folder with its EXIF and date taken, so it sits in
 * the same spot in the gallery. Elsewhere it's added to the library as a new photo.
 */
export async function saveToLibrary(fileUri: string, original?: LibItem): Promise<string> {
  if (original) {
    const id = await BackgroundWork.saveCompressedCopy(fileUri, original.id);
    if (id) return id;
  }
  const asset = await Asset.create(fileUri);
  return asset.id;
}
