const HISTORY_SCROLL_SAVE_INTERVAL_MS = 250;

type HistoryScrollPosition = {
  stateKey: string;
  scrollKey: string;
  scrollTop: number;
};

export type PendingHistoryScrollSave = {
  timer: ReturnType<typeof setTimeout> | null;
  lastWriteAt: number;
  pending: HistoryScrollPosition | null;
};

export function queueHistoryScrollPosition(
  pendingScrollSaveRef: { current: PendingHistoryScrollSave | null },
  nextScrollState: HistoryScrollPosition
) {
  const state = pendingScrollSaveRef.current ?? {
    timer: null,
    lastWriteAt: 0,
    pending: null,
  };
  pendingScrollSaveRef.current = state;

  const elapsed = Date.now() - state.lastWriteAt;
  if (state.timer === null && elapsed >= HISTORY_SCROLL_SAVE_INTERVAL_MS) {
    state.lastWriteAt = Date.now();
    state.pending = null;
    writeHistoryScrollPosition(nextScrollState);
    return;
  }

  state.pending = nextScrollState;
  if (state.timer !== null) {
    return;
  }

  state.timer = setTimeout(
    () => {
      const current = pendingScrollSaveRef.current;
      if (!current) {
        return;
      }
      current.timer = null;
      const pending = current.pending;
      current.pending = null;
      if (pending) {
        current.lastWriteAt = Date.now();
        writeHistoryScrollPosition(pending);
      }
    },
    Math.max(0, HISTORY_SCROLL_SAVE_INTERVAL_MS - elapsed)
  );
}

export function cancelPendingHistoryScrollPosition(pendingScrollSaveRef: {
  current: PendingHistoryScrollSave | null;
}) {
  const state = pendingScrollSaveRef.current;
  if (state?.timer != null) {
    clearTimeout(state.timer);
  }
  pendingScrollSaveRef.current = null;
}

export function readHistoryScrollPosition(
  stateKey: string,
  scrollKey: string
): number | null {
  const scrollState = readHistoryScrollState(stateKey);
  const value = scrollState?.[scrollKey];
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }

  return value;
}

export function writeHistoryScrollPosition({
  stateKey,
  scrollKey,
  scrollTop,
}: HistoryScrollPosition) {
  if (globalThis.window === undefined || !Number.isFinite(scrollTop)) {
    return;
  }

  const currentState = getObjectHistoryState();
  const scrollState = readHistoryScrollState(stateKey);
  globalThis.history.replaceState(
    {
      ...currentState,
      [stateKey]: {
        ...scrollState,
        [scrollKey]: Math.max(0, scrollTop),
      },
    },
    "",
    globalThis.location.href
  );
}

export function hasWebStoredScrollPosition(
  value: number | null | undefined
): value is number {
  return typeof value === "number" && value > 0;
}

function readHistoryScrollState(
  stateKey: string
): Record<string, number> | null {
  const currentState = getObjectHistoryState();
  const value = currentState[stateKey];
  if (!isNumberRecord(value)) {
    return null;
  }

  return value;
}

function getObjectHistoryState(): Record<string, unknown> {
  if (globalThis.window === undefined) {
    return {};
  }

  const state = globalThis.history.state;
  if (state && typeof state === "object" && !Array.isArray(state)) {
    return state as Record<string, unknown>;
  }

  return {};
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return Object.values(value).every(
    (entry) => typeof entry === "number" && Number.isFinite(entry) && entry >= 0
  );
}
