/**
 * Estimates the time left for a long-running job (such as the look-alike scan)
 * from its recent throughput. Uses an exponentially weighted average of the rate,
 * so a short stall or burst does not make the estimate jump around.
 */
export type EtaEstimator = {
  /** Records that `done` items were finished by time `now` (ms). */
  update: (done: number, now: number) => void;
  /** Milliseconds left for `remaining` items, or null while there's not enough data yet. */
  estimate: (remaining: number) => number | null;
  /** Forgets the measured rate (for example after the app was in the background). */
  reset: () => void;
};

/** Items that must be finished before an estimate is shown. */
export const ETA_WARMUP_ITEMS = 20;

export function createEtaEstimator(smoothing = 0.25): EtaEstimator {
  let lastDone = -1;
  let lastTime = 0;
  let measured = 0;
  let rate = 0; // items per ms

  return {
    update(done, now) {
      if (lastDone < 0 || done < lastDone || now < lastTime) {
        lastDone = done;
        lastTime = now;
        return;
      }
      const dn = done - lastDone;
      const dt = now - lastTime;
      if (dn <= 0 || dt <= 0) return;
      const sample = dn / dt;
      rate = rate === 0 ? sample : rate + smoothing * (sample - rate);
      measured += dn;
      lastDone = done;
      lastTime = now;
    },
    estimate(remaining) {
      if (remaining <= 0) return 0;
      if (measured < ETA_WARMUP_ITEMS || rate <= 0) return null;
      return remaining / rate;
    },
    reset() {
      lastDone = -1;
      lastTime = 0;
      measured = 0;
      rate = 0;
    },
  };
}

/** "about 4 min left", "less than a minute left", "about 1 h 20 min left". */
export function formatEta(ms: number | null): string {
  if (ms === null) return 'Estimating time…';
  const sec = Math.round(ms / 1000);
  if (sec < 60) return 'Less than a minute left';
  const min = Math.round(sec / 60);
  if (min < 60) return `About ${min} min left`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `About ${h} h ${m} min left` : `About ${h} h left`;
}
