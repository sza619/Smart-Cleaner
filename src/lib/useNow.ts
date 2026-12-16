import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * The current time, refreshed periodically and whenever the app returns to the foreground.
 * Keeps render functions pure (no Date.now() during render) while dates such as
 * "today" or "30 days ago" stay correct in a long-running app.
 */
export function useNow(refreshMs = 5 * 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, refreshMs);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') tick();
    });
    return () => {
      clearInterval(id);
      sub.remove();
    };
  }, [refreshMs]);
  return now;
}
