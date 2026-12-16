const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Formats a byte count using decimal units (as phones report storage). */
export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const kb = 1000;
  const mb = kb * 1000;
  const gb = mb * 1000;
  if (bytes >= gb) return `${(bytes / gb).toFixed(bytes >= 100 * gb ? 0 : 2)} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(bytes >= 100 * mb ? 0 : digits)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${Math.round(bytes)} B`;
}

/** Splits a formatted size into its number and unit, e.g. "58.0 MB" -> ["58.0", "MB"]. */
export function splitBytes(bytes: number): [string, string] {
  const [num, unit] = formatBytes(bytes).split(' ');
  return [num ?? '0', unit ?? 'MB'];
}

export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '0:00';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "2025-03" style key for the month a timestamp falls in (local time). */
export function monthKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Parses a "2025-03" month key. Returns null when malformed. */
export function parseMonthKey(key: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

export function monthLabelShort(key: string): string {
  const p = parseMonthKey(key);
  if (!p) return key;
  return `${MONTHS[p.month - 1]} ${p.year}`;
}

export function monthLabelLong(key: string): string {
  const p = parseMonthKey(key);
  if (!p) return key;
  return `${MONTHS_LONG[p.month - 1]} ${p.year}`;
}

/** Local calendar day key, e.g. "2026-12-16". */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Number of whole calendar days from day key a to day key b (b - a). */
export function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number);
  const pb = b.split('-').map(Number);
  const ua = Date.UTC(pa[0], pa[1] - 1, pa[2]);
  const ub = Date.UTC(pb[0], pb[1] - 1, pb[2]);
  return Math.round((ub - ua) / 86400000);
}

export function formatDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} ${MONTHS_LONG[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
}

/** Human "how long ago" label for the swipe card. */
export function agoLabel(ts: number, now = Date.now()): string {
  const days = Math.floor((now - ts) / 86400000);
  if (days < 1) return 'TODAY';
  if (days < 2) return 'YESTERDAY';
  if (days < 7) return `${days} DAYS AGO`;
  if (days < 30) {
    const w = Math.floor(days / 7);
    return `${w} WK${w > 1 ? 'S' : ''} AGO`;
  }
  if (days < 365) {
    const mo = Math.floor(days / 30.44);
    return `${Math.max(1, mo)} MO. AGO`;
  }
  const y = Math.floor(days / 365.25);
  return `${Math.max(1, y)} YR${y > 1 ? 'S' : ''}. AGO`;
}

export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/** "today", "yesterday", "3 days ago", "5 months ago", "2 years ago". */
export function relativeDays(ts: number, now = Date.now()): string {
  const days = Math.floor((now - ts) / 86400000);
  if (days < 1) return 'today';
  if (days < 2) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  if (days < 365) {
    const mo = Math.max(1, Math.floor(days / 30.44));
    return `${mo} month${mo === 1 ? '' : 's'} ago`;
  }
  const y = Math.max(1, Math.floor(days / 365.25));
  return `${y} year${y === 1 ? '' : 's'} ago`;
}
