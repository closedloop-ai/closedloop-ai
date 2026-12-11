import type { Layout, LayoutStorage } from "react-resizable-panels";

const LEGACY_KEY_PREFIX = "react-resizable-panels:";

function parseObject(serialized: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
  }
  return undefined;
}

function isValidSize(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function isPersistedLayout(serialized: string): boolean {
  const parsed = parseObject(serialized);
  if (!parsed) {
    return false;
  }
  const values = Object.values(parsed);
  return values.length > 0 && values.every(isValidSize);
}

export function legacyLayoutStorageKey(autoSaveId: string): string {
  return `${LEGACY_KEY_PREFIX}${autoSaveId}`;
}

function legacySizesFor(
  entry: unknown,
  panelCount: number,
): readonly number[] | undefined {
  if (typeof entry !== "object" || entry === null) {
    return undefined;
  }
  const { layout } = entry as { layout?: unknown };
  if (!Array.isArray(layout) || layout.length !== panelCount) {
    return undefined;
  }
  if (!layout.every(isValidSize)) {
    return undefined;
  }
  const sizes = layout as number[];
  return sizes.some((size) => size > 0) ? sizes : undefined;
}

export function migrateLegacyLayout(
  serialized: string,
  panelIds: readonly string[],
): Layout | undefined {
  if (panelIds.length === 0) {
    return undefined;
  }
  const parsed = parseObject(serialized);
  if (!parsed) {
    return undefined;
  }
  const candidates = Object.values(parsed)
    .map((entry) => legacySizesFor(entry, panelIds.length))
    .filter((sizes): sizes is readonly number[] => sizes !== undefined);
  if (candidates.length !== 1) {
    return undefined;
  }
  const sizes = candidates[0];
  const layout: Layout = {};
  panelIds.forEach((panelId, index) => {
    layout[panelId] = sizes[index] as number;
  });
  return layout;
}

function readRaw(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function coversDeclaredPanels(
  serialized: string,
  panelIds: readonly string[]
): boolean {
  const parsed = parseObject(serialized);
  if (!parsed) {
    return false;
  }
  return panelIds.every((panelId) => isValidSize(parsed[panelId]));
}

export function createResizableLayoutStorage(
  autoSaveId: string,
  panelIds: readonly string[],
): LayoutStorage {
  const cache = new Map<string, string | null>();

  function compute(key: string): string | null {
    const raw = readRaw(key);
    if (raw !== null && isPersistedLayout(raw)) {
      return raw;
    }
    const legacy = readRaw(legacyLayoutStorageKey(autoSaveId));
    if (legacy === null) {
      return null;
    }
    const migrated = migrateLegacyLayout(legacy, panelIds);
    return migrated ? JSON.stringify(migrated) : null;
  }

  return {
    getItem(key: string): string | null {
      const cached = cache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const value = compute(key);
      cache.set(key, value);
      return value;
    },
    setItem(key: string, value: string): void {
      if (!coversDeclaredPanels(value, panelIds)) {
        return;
      }
      cache.set(key, value);
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
      }
    },
  };
}
