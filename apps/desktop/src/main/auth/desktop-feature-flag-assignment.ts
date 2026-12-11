import {
  type FeatureAssignmentRead,
  readFeatureAssignment,
} from "@repo/api/src/types/feature-assignment-boundary";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { writePersistentLog } from "../logging/durable-log-sink.js";
import {
  resolveDesktopMainDevModeOverride,
  subscribeToDesktopMainDevModeVerdicts,
} from "./desktop-feature-flag-dev-mode.js";

export type DesktopMainFeatureFlagAssignment = {
  subject: string | null;
  flags: Readonly<Record<string, boolean>>;
  delivery: FeatureAssignmentDelivery;
  organizationEvaluated?: readonly string[];
};

export type DesktopMainFeatureFlagAssignmentStore = {
  resolveFor(subject: string | null): Promise<void>;
  isEnabled(key: string): boolean;
  read(): DesktopMainFeatureFlagAssignment;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
};

const UNRESOLVED: DesktopMainFeatureFlagAssignment = {
  subject: null,
  flags: Object.freeze({}),
  delivery: FeatureAssignmentDelivery.Pending,
};

const RETRY_DELAYS_MS: readonly number[] = [250, 1000];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

type AssignmentFetchOutcome = {
  readonly payload: unknown;
  readonly failed: boolean;
};

async function attemptFetchAssignment(
  fetchAssignment: () => Promise<unknown>
): Promise<unknown> {
  try {
    return await fetchAssignment();
  } catch {
    return null;
  }
}

async function readAssignmentWithRetry(options: {
  fetchAssignment: () => Promise<unknown>;
  retryDelaysMs: readonly number[];
  isSuperseded: () => boolean;
}): Promise<AssignmentFetchOutcome | null> {
  for (let attempt = 0; attempt <= options.retryDelaysMs.length; attempt += 1) {
    if (attempt > 0) {
      await delay(options.retryDelaysMs[attempt - 1] ?? 0);
      if (options.isSuperseded()) {
        return null;
      }
    }
    const payload = await attemptFetchAssignment(options.fetchAssignment);
    if (payload !== null && payload !== undefined) {
      return { payload, failed: false };
    }
  }
  return { payload: null, failed: true };
}

export function createDesktopMainFeatureFlagAssignmentStore(deps: {
  fetchAssignment: () => Promise<unknown>;
  retryDelaysMs?: readonly number[];
  warn?: (message: string) => void;
}): DesktopMainFeatureFlagAssignmentStore {
  const retryDelaysMs = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
  const warn = deps.warn ?? writeAssignmentWarning;
  let lastWarning: AssignmentWarning | null = null;
  const noteRead = (warning: AssignmentWarning | null): void => {
    if (warning !== null && warning !== lastWarning) {
      warn(warning);
    }
    lastWarning = warning;
  };
  let assignment: DesktopMainFeatureFlagAssignment = UNRESOLVED;
  let generation = 0;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {}
    }
  };

  const settle = (at: number, next: DesktopMainFeatureFlagAssignment): void => {
    if (at !== generation) {
      return;
    }
    assignment = next;
    notify();
  };

  let refreshing: Promise<void> | null = null;
  const refreshCurrent = async (): Promise<void> => {
    const { subject, delivery } = assignment;
    if (!subject || delivery === FeatureAssignmentDelivery.Pending) {
      return;
    }
    const at = generation;
    const payload = await attemptFetchAssignment(deps.fetchAssignment);
    if (payload === null || payload === undefined) {
      noteRead(AssignmentWarning.ReadFailed);
      return;
    }
    const read = readFeatureAssignment(payload, subject);
    if (read.delivery !== FeatureAssignmentDelivery.Assigned) {
      return;
    }
    noteRead(warningForAssigned(read));
    const next = toAssignment(subject, read);
    if (!sameAssignment(next, assignment)) {
      settle(at, next);
    }
  };

  return {
    async resolveFor(subject) {
      generation += 1;
      const at = generation;
      lastWarning = null;
      assignment = { ...UNRESOLVED, subject };
      notify();
      if (!subject) {
        settle(at, {
          subject: null,
          flags: UNRESOLVED.flags,
          delivery: FeatureAssignmentDelivery.Unavailable,
        });
        return;
      }
      const outcome = await readAssignmentWithRetry({
        fetchAssignment: deps.fetchAssignment,
        retryDelaysMs,
        isSuperseded: () => at !== generation,
      });
      if (!outcome) {
        return;
      }
      if (outcome.failed) {
        noteRead(AssignmentWarning.ReadFailed);
        settle(at, {
          subject,
          flags: UNRESOLVED.flags,
          delivery: FeatureAssignmentDelivery.EvaluationFailed,
        });
        return;
      }
      const read = readFeatureAssignment(outcome.payload, subject);
      if (read.delivery === FeatureAssignmentDelivery.Assigned) {
        noteRead(warningForAssigned(read));
      }
      settle(at, toAssignment(subject, read));
    },
    isEnabled(key) {
      return assignment.flags[key] === true;
    },
    read() {
      return assignment;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh() {
      refreshing ??= refreshCurrent().finally(() => {
        refreshing = null;
      });
      return refreshing;
    },
  };
}

let publishedStore: DesktopMainFeatureFlagAssignmentStore | null = null;

export function publishDesktopMainFeatureFlagAssignmentStore(
  store: DesktopMainFeatureFlagAssignmentStore | null
): void {
  publishedStore = store;
}

export function isDesktopMainFeatureFlagEnabled(key: string): boolean {
  const override = resolveDesktopMainDevModeOverride(key);
  if (override !== undefined) {
    return override;
  }
  return publishedStore?.isEnabled(key) === true;
}

export function readDesktopMainFeatureFlagAssignment(): DesktopMainFeatureFlagAssignment | null {
  return publishedStore?.read() ?? null;
}

export function subscribeToDesktopMainFeatureFlagAssignment(
  listener: () => void
): () => void {
  const unsubscribeAssignment =
    publishedStore?.subscribe(listener) ?? (() => undefined);
  const unsubscribeDevMode = subscribeToDesktopMainDevModeVerdicts(listener);
  return () => {
    unsubscribeAssignment();
    unsubscribeDevMode();
  };
}

function toAssignment(
  subject: string,
  read: FeatureAssignmentRead
): DesktopMainFeatureFlagAssignment {
  const { delivery, flags, organizationEvaluated } = read;
  return {
    subject,
    flags,
    delivery,
    ...(organizationEvaluated ? { organizationEvaluated } : {}),
  };
}

function sameAssignment(
  a: DesktopMainFeatureFlagAssignment,
  b: DesktopMainFeatureFlagAssignment
): boolean {
  return (
    a.subject === b.subject &&
    a.delivery === b.delivery &&
    sameEntries(a.flags, b.flags) &&
    sameKeySet(a.organizationEvaluated, b.organizationEvaluated)
  );
}

function sameEntries(
  a: Readonly<Record<string, boolean>>,
  b: Readonly<Record<string, boolean>>
): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
  );
}

function sameKeySet(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined
): boolean {
  const left = new Set(a ?? []);
  const right = new Set(b ?? []);
  return left.size === right.size && [...left].every((key) => right.has(key));
}

const AssignmentWarning = {
  ReadFailed: "feature flag assignment read failed",
  NoOrganizationMarker:
    "feature flag assignment carried no organizationEvaluated; organization flags have no answer",
} as const;
type AssignmentWarning =
  (typeof AssignmentWarning)[keyof typeof AssignmentWarning];

function warningForAssigned(
  read: FeatureAssignmentRead
): AssignmentWarning | null {
  return read.organizationEvaluated
    ? null
    : AssignmentWarning.NoOrganizationMarker;
}

function writeAssignmentWarning(message: string): void {
  writePersistentLog("warn", "feature-flags", message);
}
