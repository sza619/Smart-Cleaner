export type MediaKind = 'photo' | 'video';

/** One photo or video from the device library, as indexed by the app. */
export type LibItem = {
  /** Native asset id. iOS: "ph://<localIdentifier>". Android: a content:// URI. Also usable as an image source. */
  id: string;
  kind: MediaKind;
  filename: string;
  width: number;
  height: number;
  /** Duration in milliseconds (videos only). */
  duration: number;
  /** Capture time in ms since epoch (falls back to modification time). */
  created: number;
  modified: number;
  screenshot: boolean;
  /** True when the item is a live photo (iOS). */
  live: boolean;
  /** True for screen recordings. */
  recording?: boolean;
  /** Where the item came from, when it sits in a folder the app tracks. */
  source?: MediaSource;
  /** Name of that folder, e.g. "WhatsApp Images". */
  folder?: string;
  /** Size, for files shown in the viewer that aren't part of the library. */
  bytes?: number;
};

/** Folders the app recognizes: chat apps and downloads. */
export type MediaSource = 'chat' | 'download';

export type Decision = 'keep' | 'trash' | 'fav';

export type TrashEntry = {
  id: string;
  /** Size in bytes (exact when known, otherwise an estimate). */
  bytes: number;
  addedAt: number;
  /** XP this entry earned when trashed (taken back if it's restored). Missing in older data. */
  xp?: number;
  /** Share of "groups cleaned" this entry counted for (taken back if restored). */
  groups?: number;
  /** Trashed by a swipe (restoring turns it into a keep). */
  swiped?: boolean;
  /** Size of the compressed copy that replaced it: deleting it only frees the difference. */
  copyBytes?: number;
};

/** What happens to a photo in a set of similar shots. */
export type PhotoAction = 'keep' | 'compress' | 'trash';

export type HistoryKind = 'deleted' | 'compressed' | 'files' | 'apps';

/** One day's worth of one kind of cleanup. */
export type HistoryEntry = {
  /** Day key, e.g. "2026-12-16". */
  day: string;
  kind: HistoryKind;
  count: number;
  bytes: number;
};

export type ThemePref = 'system' | 'light' | 'dark';

/** How strongly photos are compressed. */
export type CompressLevel = 'low' | 'medium' | 'high';

/** How a list of items is ordered. */
export type SortKey = 'largest' | 'smallest' | 'newest' | 'oldest';

export type Settings = {
  theme: ThemePref;
  sessionSize: number;
  haptics: boolean;
  /** Videos in the swipe deck start muted. */
  videoMuted: boolean;
  /** Chosen sort order per tool screen. */
  sorts: Record<string, SortKey>;
  /** The user opted in to the Apps tool (Android). */
  appsOptIn: boolean;
  /** The user opted in to the Files tool (Android). */
  filesOptIn: boolean;
  /** Last compression level used for similar shots. */
  compressLevel: CompressLevel;
  /** Also compress the best shot of each set (otherwise it stays untouched). */
  compressBest: boolean;
  /** A weekly notification when there are many new photos to review (Android). */
  reminders: boolean;
  /** Delete items that have been in the trash for 30 days when the app opens. Off by default. */
  autoEmptyTrash: boolean;
  /** The user closed the battery-saver hint on the compression screen. */
  batteryHintSeen: boolean;
};

export type Stats = {
  xp: number;
  reviewed: number;
  kept: number;
  trashed: number;
  favorited: number;
  /** Items actually removed from the device. */
  deleted: number;
  bytesFreed: number;
  sessions: number;
  decksCompleted: number;
  screenshotsCleared: number;
  groupsCleaned: number;
  compressed: number;
  streak: number;
  bestStreak: number;
  /** Day key of last activity. */
  lastActiveDay: string | null;
  todayKey: string | null;
  todayReviewed: number;
  questClaimedDay: string | null;
};

export type PersistedState = {
  version: 1;
  decisions: Record<string, Decision>;
  trash: TrashEntry[];
  stats: Stats;
  badges: Record<string, number>;
  settings: Settings;
  /** Deck keys that have already granted their completion reward. */
  completedDecks: string[];
  onboarded: boolean;
  /**
   * Photos the app created by compressing others, plus photos settled in a reviewed set (kept on
   * purpose, or already small enough). Their sets aren't offered again.
   */
  compressedOutputs: string[];
  /** What was cleaned, per day, oldest first. */
  history: HistoryEntry[];
};
