import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";
import { parseFeatureFlagOverrides } from "@repo/api/src/types/feature-flag-overrides";
import { isStaffEmail } from "@repo/api/src/types/staff-email";
import type { DesktopMainFeatureFlagAssignmentStore } from "./desktop-feature-flag-assignment.js";

export type DesktopMainDevMode = {
  resolveFor(subject: string | null): Promise<void>;
  setRendererOverrides(payload: unknown): void;
  isEligible(): boolean;
  overrideFor(key: string): boolean | undefined;
  recordChecked(key: string): void;
  readChecked(): string[];
  subscribeChecked(listener: () => void): () => void;
  subscribeVerdicts(listener: () => void): () => void;
};

const MAX_CHECKED_KEYS = 200;
const IDENTITY_RETRY_MS = 5000;

export function createDesktopMainDevMode(deps: {
  assignment: Pick<DesktopMainFeatureFlagAssignmentStore, "read" | "isEnabled">;
  fetchIdentity: () => Promise<DesktopIdentity | null>;
}): DesktopMainDevMode {
  let generation = 0;
  let currentSubject: string | null = null;
  let staffSubject: string | null = null;
  let identityResolved = false;
  let identityInFlight: Promise<void> | null = null;
  let nextIdentityRetryAt = 0;
  let overrides: Readonly<Record<string, boolean>> = parseFeatureFlagOverrides(
    {}
  );
  let checked = new Set<string>();
  const checkedListeners = new Set<() => void>();
  const verdictListeners = new Set<() => void>();

  const notify = (listeners: Set<() => void>): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {}
    }
  };

  const refreshIdentity = (subject: string, at: number): Promise<void> => {
    nextIdentityRetryAt = Date.now() + IDENTITY_RETRY_MS;
    const pending = Promise.resolve()
      .then(() => deps.fetchIdentity())
      .then((identity) => {
        if (at !== generation || identity?.userId !== subject) {
          return;
        }
        identityResolved = true;
        if (isStaffEmail(identity.email)) {
          staffSubject = subject;
          notify(verdictListeners);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (identityInFlight === pending) {
          identityInFlight = null;
        }
      });
    identityInFlight = pending;
    return pending;
  };

  const retryIdentityIfNeeded = (): void => {
    const subject = currentSubject;
    if (
      !subject ||
      identityResolved ||
      identityInFlight ||
      Date.now() < nextIdentityRetryAt ||
      deps.assignment.read().subject !== subject ||
      !deps.assignment.isEnabled(DEV_MODE_FLAG_KEY)
    ) {
      return;
    }
    refreshIdentity(subject, generation).catch(() => undefined);
  };

  return {
    async resolveFor(subject) {
      generation += 1;
      const at = generation;
      currentSubject = subject;
      staffSubject = null;
      identityResolved = false;
      identityInFlight = null;
      nextIdentityRetryAt = 0;
      overrides = parseFeatureFlagOverrides({});
      checked = new Set();
      notify(verdictListeners);
      notify(checkedListeners);
      if (!subject) {
        return;
      }
      await refreshIdentity(subject, at);
    },
    setRendererOverrides(payload) {
      overrides = parseFeatureFlagOverrides(payload);
      retryIdentityIfNeeded();
      notify(verdictListeners);
    },
    isEligible() {
      retryIdentityIfNeeded();
      return (
        staffSubject !== null &&
        deps.assignment.read().subject === staffSubject &&
        deps.assignment.isEnabled(DEV_MODE_FLAG_KEY)
      );
    },
    overrideFor(key) {
      return Object.hasOwn(overrides, key) ? overrides[key] : undefined;
    },
    recordChecked(key) {
      if (checked.has(key) || checked.size >= MAX_CHECKED_KEYS) {
        return;
      }
      checked.add(key);
      notify(checkedListeners);
    },
    readChecked() {
      return [...checked];
    },
    subscribeChecked(listener) {
      checkedListeners.add(listener);
      return () => {
        checkedListeners.delete(listener);
      };
    },
    subscribeVerdicts(listener) {
      verdictListeners.add(listener);
      return () => {
        verdictListeners.delete(listener);
      };
    },
  };
}

let publishedDevMode: DesktopMainDevMode | null = null;

export function publishDesktopMainDevMode(
  devMode: DesktopMainDevMode | null
): void {
  publishedDevMode = devMode;
}

export function resolveDesktopMainDevModeOverride(
  key: string
): boolean | undefined {
  if (!publishedDevMode?.isEligible()) {
    return undefined;
  }
  publishedDevMode.recordChecked(key);
  return publishedDevMode.overrideFor(key);
}

export function setDesktopMainFeatureFlagOverrides(payload: unknown): void {
  publishedDevMode?.setRendererOverrides(payload);
}

export function readDesktopMainCheckedFeatureFlags(): string[] {
  return publishedDevMode?.isEligible() ? publishedDevMode.readChecked() : [];
}

export function subscribeToDesktopMainDevModeVerdicts(
  listener: () => void
): () => void {
  return publishedDevMode?.subscribeVerdicts(listener) ?? (() => undefined);
}
