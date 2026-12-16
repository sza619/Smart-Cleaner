import { AppState } from 'react-native';

/**
 * Resolves when the user comes back to the app after a system screen (an uninstall
 * prompt, a Settings page) took over. Resolves early if the app never left within
 * `leaveMs` (the screen didn't open), and gives up after `maxMs`.
 */
export function waitForReturn(leaveMs = 2500, maxMs = 180000): Promise<void> {
  return new Promise((resolve) => {
    let left = AppState.currentState !== 'active';
    const done = () => {
      sub.remove();
      clearTimeout(leaveTimer);
      clearTimeout(maxTimer);
      resolve();
    };
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') left = true;
      else if (left) done();
    });
    const leaveTimer = setTimeout(() => {
      if (!left) done();
    }, leaveMs);
    const maxTimer = setTimeout(done, maxMs);
  });
}
