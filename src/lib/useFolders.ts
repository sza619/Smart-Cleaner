import { useEffect, useMemo, useState } from 'react';

import { DeviceStorage, type MediaFolder } from './deviceStorage';
import { useLibrary } from './store';
import type { LibItem } from './types';

export type Folders = {
  /** Folder names with how many items they hold, biggest first. */
  list: { name: string; count: number }[];
  nameOf: (i: LibItem) => string | undefined;
};

let cache: { items: LibItem[]; folders: MediaFolder[] } | null = null;

const keyOf = (i: LibItem) => `${i.kind === 'video' ? 'v' : 'p'}${i.id.slice(i.id.lastIndexOf('/') + 1)}`;

/** The folder of every photo and video. Read once per library change and shared between screens. */
export function useFolders(): Folders {
  const { library } = useLibrary();
  const [folders, setFolders] = useState<MediaFolder[]>(() => cache?.folders ?? []);

  useEffect(() => {
    if (!library.items.length || cache?.items === library.items) return;
    let alive = true;
    DeviceStorage.mediaFolders().then((f) => {
      if (!f || !alive) return;
      cache = { items: library.items, folders: f };
      setFolders(f);
    });
    return () => {
      alive = false;
    };
  }, [library.items]);

  return useMemo(() => {
    const names = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const f of folders) {
      for (const id of f.images) names.set(`p${id}`, f.name);
      for (const id of f.videos) names.set(`v${id}`, f.name);
      // Two folders can share a name (for example "Camera" on the phone and the SD card).
      counts.set(f.name, (counts.get(f.name) ?? 0) + f.images.length + f.videos.length);
    }
    return {
      list: [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      nameOf: (i: LibItem) => names.get(keyOf(i)) ?? i.folder,
    };
  }, [folders]);
}
