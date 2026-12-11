import { ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY } from "@repo/api/src/types/attribution-evidence-policy-flag";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import {
  readDesktopMainFeatureFlagAssignment,
  subscribeToDesktopMainFeatureFlagAssignment,
} from "../auth/desktop-feature-flag-assignment.js";
import { resolveDesktopMainDevModeOverride } from "../auth/desktop-feature-flag-dev-mode.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { noteParsePolicyFlipForOwners } from "./attribution-owners-derived.js";
import {
  effectiveParsePolicy,
  setEffectiveParsePolicy,
} from "./effective-parse-policy.js";
import {
  type ParsePolicy,
  parsePolicyFor,
  sameParsePolicy,
} from "./parse-policy.js";

export function readAttributionEvidenceOverride(): boolean | undefined {
  return resolveDesktopMainDevModeOverride(
    ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY
  );
}

export function readAttributionEvidenceVerdict(): boolean | undefined {
  const assignment = readDesktopMainFeatureFlagAssignment();
  if (
    assignment?.delivery !== FeatureAssignmentDelivery.Assigned ||
    !Object.hasOwn(assignment.flags, ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY) ||
    !assignment.organizationEvaluated?.includes(
      ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY
    )
  ) {
    return;
  }
  return assignment.flags[ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY] === true;
}

export type ParsePolicyControllerDeps = {
  readPersisted: () => string | null;
  persist: (onForOrganization: string | null) => void;
  readOrganization: () => string | null;
  readVerdict: () => boolean | undefined;
  readOverride?: () => boolean | undefined;
  subscribe: (listener: () => void) => () => void;
  onFlip: (policy: ParsePolicy) => void;
  holdMs?: number;
  schedule?: (run: () => void, ms: number) => () => void;
};

export const PARSE_POLICY_FLIP_HOLD_MS = 30_000;

export type ParsePolicyController = {
  start: () => void;
  dispose: () => void;
};

export function createParsePolicyController(
  deps: ParsePolicyControllerDeps
): ParsePolicyController {
  const holdMs = deps.holdMs ?? PARSE_POLICY_FLIP_HOLD_MS;
  const schedule = deps.schedule ?? scheduleUnref;
  let unsubscribe: (() => void) | null = null;
  const readOverride = deps.readOverride ?? noOverride;
  let cancelHold: (() => void) | null = null;
  const differs = (attributionEvidence: boolean): boolean =>
    !sameParsePolicy(
      parsePolicyFor(attributionEvidence),
      effectiveParsePolicy()
    );
  const persistedVerdict = (): boolean => {
    const onFor = deps.readPersisted();
    const organization = deps.readOrganization();
    return onFor !== null && (organization === null || organization === onFor);
  };
  const target = (): { attributionEvidence: boolean; answered: boolean } => {
    const answered = readOverride() ?? deps.readVerdict();
    return answered === undefined
      ? { attributionEvidence: persistedVerdict(), answered: false }
      : { attributionEvidence: answered, answered: true };
  };
  const recordAnswer = (): void => {
    const answer = deps.readVerdict();
    const organization = deps.readOrganization();
    if (answer === undefined || organization === null) {
      return;
    }
    const onFor = answer ? organization : null;
    if (onFor === deps.readPersisted()) {
      return;
    }
    if (readOverride() === undefined && differs(answer)) {
      return;
    }
    deps.persist(onFor);
  };
  const flipIfStillChanged = (): void => {
    cancelHold = null;
    const next = parsePolicyFor(target().attributionEvidence);
    if (sameParsePolicy(next, effectiveParsePolicy())) {
      return;
    }
    noteParsePolicyFlipForOwners();
    setEffectiveParsePolicy(next);
    recordAnswer();
    deps.onFlip(next);
  };
  const reconcile = (): void => {
    recordAnswer();
    const next = target();
    if (!differs(next.attributionEvidence)) {
      if (next.answered) {
        cancelHold?.();
        cancelHold = null;
      }
      return;
    }
    const resetToOff = !(next.answered || next.attributionEvidence);
    if (holdMs <= 0 || resetToOff) {
      cancelHold?.();
      flipIfStillChanged();
      return;
    }
    cancelHold ??= schedule(flipIfStillChanged, holdMs);
  };
  return {
    start() {
      setEffectiveParsePolicy(parsePolicyFor(persistedVerdict()));
      unsubscribe ??= deps.subscribe(reconcile);
      reconcile();
    },
    dispose() {
      unsubscribe?.();
      unsubscribe = null;
      cancelHold?.();
      cancelHold = null;
    },
  };
}

function noOverride(): undefined {
  return;
}

function scheduleUnref(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  timer.unref?.();
  return () => clearTimeout(timer);
}

const flipListeners = new Set<(policy: ParsePolicy) => void>();

export function notifyParsePolicyFlip(policy: ParsePolicy): void {
  for (const listener of flipListeners) {
    try {
      listener(policy);
    } catch {}
  }
}

export function subscribeParsePolicyFlips(
  listener: (policy: ParsePolicy) => void
): () => void {
  flipListeners.add(listener);
  return () => {
    flipListeners.delete(listener);
  };
}

const PUSH_RETRY_DELAYS_MS: readonly number[] = [1000, 5000];

export function createParsePolicyPusher(deps: {
  push: (policy: ParsePolicy) => Promise<unknown>;
  expectedRevision: (policy: ParsePolicy) => number;
  log: (message: string) => void;
  retryDelaysMs?: readonly number[];
  wait?: (ms: number) => Promise<void>;
}): (policy: ParsePolicy) => Promise<boolean> {
  const delays = deps.retryDelaysMs ?? PUSH_RETRY_DELAYS_MS;
  const wait = deps.wait ?? waitMs;
  let generation = 0;
  return async (policy) => {
    generation += 1;
    const at = generation;
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      if (attempt > 0) {
        await wait(delays[attempt - 1] ?? 0);
        if (at !== generation) {
          return false;
        }
      }
      if (await pushedAndConfirmed(deps, policy)) {
        return true;
      }
    }
    deps.log(
      `parse policy push to the db host not confirmed after ${delays.length + 1} attempts`
    );
    return false;
  };
}

async function pushedAndConfirmed(
  deps: {
    push: (policy: ParsePolicy) => Promise<unknown>;
    expectedRevision: (policy: ParsePolicy) => number;
    log: (message: string) => void;
  },
  policy: ParsePolicy
): Promise<boolean> {
  try {
    const revision = await deps.push(policy);
    if (revision === deps.expectedRevision(policy)) {
      return true;
    }
    deps.log(
      `parse policy push answered revision ${String(revision)}, not ${deps.expectedRevision(policy)}`
    );
  } catch (error) {
    deps.log(
      `parse policy push to the db host failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return false;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function startDesktopParsePolicyController(deps: {
  settings: Pick<
    SettingsStore,
    | "getAttributionEvidenceParsePolicyOrganizationId"
    | "setAttributionEvidenceParsePolicyOrganizationId"
  >;
  readOrganization: () => string | null;
}): ParsePolicyController {
  const controller = createParsePolicyController({
    readPersisted: () =>
      deps.settings.getAttributionEvidenceParsePolicyOrganizationId(),
    persist: (onFor) =>
      deps.settings.setAttributionEvidenceParsePolicyOrganizationId(onFor),
    readOrganization: deps.readOrganization,
    readVerdict: readAttributionEvidenceVerdict,
    readOverride: readAttributionEvidenceOverride,
    subscribe: subscribeToDesktopMainFeatureFlagAssignment,
    onFlip: notifyParsePolicyFlip,
  });
  controller.start();
  return controller;
}
