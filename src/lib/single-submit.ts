/**
 * Client-side guard for intentional form submissions. React's pending flag
 * updates after render, so a rapid double-click can otherwise enqueue two
 * server actions before the button becomes disabled.
 */
export type SingleSubmitGuard = {
  begin: () => boolean;
  end: () => void;
  isActive: () => boolean;
};

export function createSingleSubmitGuard(): SingleSubmitGuard {
  let active = false;
  return {
    begin() {
      if (active) return false;
      active = true;
      return true;
    },
    end() {
      active = false;
    },
    isActive() {
      return active;
    },
  };
}

/** Lazily initialize a ref-backed guard from an event handler or effect, never during render. */
export function ensureSingleSubmitGuard(
  ref: { current: SingleSubmitGuard | null },
): SingleSubmitGuard {
  if (!ref.current) ref.current = createSingleSubmitGuard();
  return ref.current;
}
