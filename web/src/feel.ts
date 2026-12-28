// Short vibrations. Only for what a finger just did, and for timers.
const PATTERN = { tick: 12, far: 8, grab: 15, ring: [600, 200, 600, 200, 600] } as const;

export function feel(what: keyof typeof PATTERN) {
  // Browsers refuse it, with a warning, before the first tap on a page.
  if (navigator.userActivation?.hasBeenActive === false) return;
  const p = PATTERN[what];
  navigator.vibrate?.(typeof p === 'number' ? p : [...p]);
}
