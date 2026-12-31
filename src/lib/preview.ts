import { router } from 'expo-router';
import { Alert } from 'react-native';

import { DeviceStorage, type FileKind } from './deviceStorage';
import { formatBytes } from './format';
import type { LibItem } from './types';
import { openViewer, type ViewerSession } from './viewer';

/** A file or folder in a list. */
export type Entry = {
  path: string;
  name: string;
  size: number;
  modified: number;
  kind: FileKind | 'folder';
  folder: string;
  /** For duplicates: which copy this is. */
  copy?: string;
  /** Inside a ZIP: can be listed, not opened. */
  zipped?: boolean;
};

/** Same types as FileScanner.kindOf, for files that don't come from the scan's list. */
const KINDS: [FileKind, RegExp][] = [
  ['image', /\.(jpe?g|png|webp|gif|heic|heif|bmp|dng)$/i],
  ['video', /\.(mp4|m4v|mov|mkv|webm|3gp|avi)$/i],
  ['audio', /\.(mp3|m4a|aac|wav|ogg|opus|amr|flac|wma)$/i],
  ['apk', /\.(apks?|xapk|apkm)$/i],
  ['archive', /\.(zip|rar|7z|tar|t?gz|bz2|xz)$/i],
  ['document', /\.(pdf|docx?|xlsx?|pptx?|txt|csv|od[tsp]|rtf|epub)$/i],
];

export function kindOf(name: string): FileKind {
  return KINDS.find(([, re]) => re.test(name))?.[0] ?? 'other';
}

/** "Download/Telegram" from "/storage/emulated/0/Download/Telegram/file.pdf". */
export function shortFolder(path: string): string {
  const parts = path.split('/');
  parts.pop();
  const i = parts.indexOf('0');
  const rel = (i >= 0 ? parts.slice(i + 1) : parts.slice(-2)).join('/');
  return rel || 'Phone storage';
}

export function fileEntry(path: string, size: number, modified: number, kind?: Entry['kind']): Entry {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return { path, name, size, modified, kind: kind ?? kindOf(name), folder: shortFolder(path) };
}

/** So the viewer can show a file that isn't in the photo library. */
function asItem(e: Entry): LibItem {
  return {
    id: `file://${e.path.split('/').map(encodeURIComponent).join('/')}`,
    kind: e.kind === 'image' ? 'photo' : 'video',
    filename: e.name,
    width: 0,
    height: 0,
    duration: 0,
    created: e.modified,
    modified: e.modified,
    screenshot: false,
    live: false,
    folder: e.folder,
    bytes: e.size,
  };
}

const playable = (e: Entry) => !e.zipped && (e.kind === 'image' || e.kind === 'video' || e.kind === 'audio');

export function openElsewhere(path: string) {
  if (!DeviceStorage.openFile(path)) {
    Alert.alert("Can't open this file", 'No app on your phone opens this type of file, or the file is gone.');
  }
}

async function describeApk(e: Entry) {
  const apk = await DeviceStorage.apkInfo(e.path).catch(() => null);
  if (!apk) {
    Alert.alert(e.name, `${formatBytes(e.size)}. This installer can't be read; it may be incomplete.`);
    return;
  }
  Alert.alert(
    `${apk.label} ${apk.version ?? ''}`.trim(),
    `${formatBytes(e.size)} installer. ${apk.installed ? `The app is already on your phone (version ${apk.installed}).` : 'The app is not installed on your phone.'}`
  );
}

/**
 * Shows what a file is before it's deleted: photos, videos and audio in the viewer (swipe through
 * `list`), folders and ZIPs as a list, installers by app name, anything else in the user's own app.
 * `pick` works with paths.
 */
export function openEntry(e: Entry, list: Entry[], pick?: ViewerSession['pick']) {
  if (e.zipped) return;
  if (playable(e)) {
    const media = list.filter(playable);
    const items = media.map(asItem);
    const paths = new Map(items.map((it, i) => [it.id, media[i].path]));
    openViewer({
      items,
      index: media.findIndex((m) => m.path === e.path),
      mode: 'view',
      pick: pick && { isOn: (id) => pick.isOn(paths.get(id)!), toggle: (id) => pick.toggle(paths.get(id)!) },
    });
  } else if (e.kind === 'folder' || /\.zip$/i.test(e.name)) {
    openContents(e.name, e.path);
  } else if (/\.apk$/i.test(e.name)) {
    describeApk(e);
  } else {
    openElsewhere(e.path);
  }
}

/** What the contents screen lists: these entries, or what's inside this folder or ZIP. */
type Contents = { title: string; source: Entry[] | string };

let contents: Contents | null = null;

export function openContents(title: string, source: Contents['source']) {
  contents = { title, source };
  router.push('/contents');
}

export function currentContents(): Contents | null {
  return contents;
}
