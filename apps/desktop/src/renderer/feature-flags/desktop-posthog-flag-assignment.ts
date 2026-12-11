import { ANONYMOUS_DESKTOP_FEATURE_FLAG_KEYS } from "@repo/api/src/types/desktop-feature-flags";
import { readFeatureAssignment } from "@repo/api/src/types/feature-assignment-boundary";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createDesktopAuthStore } from "../shared-agent-sessions/desktop-auth-provider";
import { useOnlineStatus } from "../shared-agent-sessions/use-online-status";

export type DesktopPostHogFlagAssignment = {
  flags: Readonly<Record<string, boolean>>;
  resolved: boolean;
  delivery: FeatureAssignmentDelivery;
  subject: string | null;
};

const PENDING: DesktopPostHogFlagAssignment = {
  flags: {},
  resolved: false,
  delivery: FeatureAssignmentDelivery.Pending,
  subject: null,
};

function closedWith(
  delivery: FeatureAssignmentDelivery,
  subject: string | null
): DesktopPostHogFlagAssignment {
  return { flags: {}, resolved: true, delivery, subject };
}

export function useDesktopPostHogFlagAssignment(): DesktopPostHogFlagAssignment {
  const { isAuthLoading, authedUserId } = useAuthSubject();
  const isOnline = useOnlineStatus();
  const harnessSeed = useE2eHarnessSeed();
  const [assignment, setAssignment] =
    useState<DesktopPostHogFlagAssignment>(PENDING);

  useEffect(() => {
    setAssignment({ ...PENDING, subject: authedUserId });

    if (!harnessSeed.settled) {
      return;
    }
    if (harnessSeed.payload !== null) {
      const { delivery, flags } = readFeatureAssignment(
        harnessSeed.payload,
        null
      );
      setAssignment({ flags, resolved: true, delivery, subject: authedUserId });
      return;
    }

    if (isAuthLoading) {
      return;
    }

    const close = (delivery: FeatureAssignmentDelivery) =>
      setAssignment(closedWith(delivery, authedUserId));
    if (!authedUserId) {
      if (!isOnline) {
        close(FeatureAssignmentDelivery.Unavailable);
        return;
      }
      return adoptAnonymousAssignment(close, setAssignment);
    }
    if (!isOnline) {
      close(FeatureAssignmentDelivery.Offline);
      return;
    }
    const fetchAssignment = window.desktopApi?.getDesktopFeatureFlags;
    if (!fetchAssignment) {
      close(FeatureAssignmentDelivery.MissingBridge);
      return;
    }

    let cancelled = false;
    fetchAssignment()
      .then((payload) => {
        if (cancelled) {
          return;
        }
        setAssignment(readAssignmentFor(authedUserId, payload));
      })
      .catch(() => {
        if (!cancelled) {
          close(FeatureAssignmentDelivery.EvaluationFailed);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authedUserId, harnessSeed, isAuthLoading, isOnline]);

  return assignment.subject === authedUserId ? assignment : PENDING;
}

function useAuthSubject(): {
  isAuthLoading: boolean;
  authedUserId: string | null;
} {
  const storeRef = useRef<ReturnType<typeof createDesktopAuthStore> | null>(
    null
  );
  if (storeRef.current === null) {
    storeRef.current = createDesktopAuthStore();
  }
  const store = storeRef.current;
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return {
    isAuthLoading: state.status === "loading",
    authedUserId: state.status === "authenticated" ? state.userId : null,
  };
}

function readAssignmentFor(
  authedUserId: string,
  payload: unknown
): DesktopPostHogFlagAssignment {
  const { delivery, flags } = readFeatureAssignment(payload, authedUserId);
  return { flags, resolved: true, delivery, subject: authedUserId };
}

function useE2eHarnessSeed(): E2eHarnessSeed {
  const [seed, setSeed] = useState<E2eHarnessSeed>(SEED_UNASKED);

  useEffect(() => {
    const readSeed = window.desktopApi?.getE2eSeededFeatureFlags;
    if (!readSeed) {
      setSeed(SEED_ABSENT);
      return;
    }
    let cancelled = false;
    readSeed()
      .then((payload) => {
        if (!cancelled) {
          setSeed(payload ? { settled: true, payload } : SEED_ABSENT);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSeed(SEED_ABSENT);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return seed;
}

type E2eHarnessSeed = {
  settled: boolean;
  payload: unknown;
};

const SEED_UNASKED: E2eHarnessSeed = { settled: false, payload: null };
const SEED_ABSENT: E2eHarnessSeed = { settled: true, payload: null };

function adoptAnonymousAssignment(
  close: (delivery: FeatureAssignmentDelivery) => void,
  setAssignment: (next: DesktopPostHogFlagAssignment) => void
): (() => void) | undefined {
  const fetchAssignment = window.desktopApi?.getDesktopFeatureFlags;
  if (!fetchAssignment) {
    close(FeatureAssignmentDelivery.Unavailable);
    return;
  }
  close(FeatureAssignmentDelivery.Pending);
  let cancelled = false;
  fetchAssignment()
    .then((payload) => {
      if (cancelled) {
        return;
      }
      const { delivery, flags } = readFeatureAssignment(payload, null);
      if (delivery !== FeatureAssignmentDelivery.Assigned) {
        close(FeatureAssignmentDelivery.Unavailable);
        return;
      }
      setAssignment({
        flags: Object.fromEntries(
          ANONYMOUS_DESKTOP_FEATURE_FLAG_KEYS.filter((key) =>
            Object.hasOwn(flags, key)
          ).map((key) => [key, flags[key] === true])
        ),
        resolved: true,
        delivery,
        subject: null,
      });
    })
    .catch(() => {
      if (!cancelled) {
        close(FeatureAssignmentDelivery.Unavailable);
      }
    });
  return () => {
    cancelled = true;
  };
}
