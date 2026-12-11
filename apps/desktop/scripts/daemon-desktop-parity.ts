/**
 * @file daemon-desktop-parity.ts
 * @description ISS-13459: the diff behind the daemon parity check. Desktop and
 * the headless daemon sync the same store; every request each one sends to a
 * sync route is reduced to what the cloud would store, and the two are
 * compared item by item, per lane.
 */

/** A sync request as the stub cloud recorded it, body already decoded. */
export type ParityRequest = { path: string; body: unknown };

/** The lanes compared, and the field of each request body holding its items. */
export const PARITY_LANE_ITEMS_FIELD = {
  sessions: "sessions",
  components: "components",
  invocationParts: "parts",
} as const;
export type ParityLane = keyof typeof PARITY_LANE_ITEMS_FIELD;

export const PARITY_LANES: readonly ParityLane[] = [
  "sessions",
  "components",
  "invocationParts",
];

/**
 * Envelope fields that describe one HTTP batch rather than the data in it.
 * `batchId` is minted per request, and the counts follow how a run happened to
 * split its items into batches, which depends on timing, not on composition.
 */
const BATCH_ONLY_FIELDS: ReadonlySet<string> = new Set([
  "batchId",
  "sessionCount",
  "componentCount",
]);

export type ParityLanePayloads = {
  /** Each distinct envelope, minus its items and batch-only fields. */
  envelopes: string[];
  /** Each distinct item, keyed by its canonical JSON. */
  items: string[];
};

export type ParityLaneDiff = {
  lane: ParityLane;
  onlyDesktop: string[];
  onlyDaemon: string[];
};

/** One lane's requests, reduced to sorted distinct envelopes and items. */
export function collectLanePayloads(
  requests: readonly ParityRequest[],
  lane: ParityLane
): ParityLanePayloads {
  const itemsField = PARITY_LANE_ITEMS_FIELD[lane];
  const envelopes = new Set<string>();
  const items = new Set<string>();
  for (const { body } of requests) {
    if (!isRecord(body)) {
      envelopes.add(canonicalJson(body));
      continue;
    }
    const envelope: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
      if (key === itemsField && Array.isArray(value)) {
        for (const item of value) {
          items.add(canonicalJson(item));
        }
      } else if (!BATCH_ONLY_FIELDS.has(key)) {
        envelope[key] = value;
      }
    }
    envelopes.add(canonicalJson(envelope));
  }
  return { envelopes: [...envelopes].sort(), items: [...items].sort() };
}

/** Every lane whose envelopes or items differ, with what only one side sent. */
export function diffParityPayloads(
  desktop: Record<ParityLane, readonly ParityRequest[]>,
  daemon: Record<ParityLane, readonly ParityRequest[]>
): ParityLaneDiff[] {
  const diffs: ParityLaneDiff[] = [];
  for (const lane of PARITY_LANES) {
    const left = collectLanePayloads(desktop[lane], lane);
    const right = collectLanePayloads(daemon[lane], lane);
    const leftAll = [...left.envelopes, ...left.items];
    const rightAll = new Set([...right.envelopes, ...right.items]);
    const leftSet = new Set(leftAll);
    const onlyDesktop = leftAll.filter((entry) => !rightAll.has(entry));
    const onlyDaemon = [...rightAll].filter((entry) => !leftSet.has(entry));
    if (onlyDesktop.length > 0 || onlyDaemon.length > 0) {
      diffs.push({ lane, onlyDesktop, onlyDaemon });
    }
  }
  return diffs;
}

/** JSON with object keys sorted, so key order never reads as a difference. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys(value[key])])
    );
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
