import { useEffect, useState } from "react";
import type { DesktopAuthStatus, DesktopIdentity } from "../types/desktop-api";

export type DesktopIdentityResolution = Readonly<{
  identity: DesktopIdentity | null;
  isResolved: boolean;
}>;

type DesktopIdentityReadOutcome =
  | Readonly<{ answered: true; identity: DesktopIdentity | null }>
  | Readonly<{ answered: false }>;

const settledIdentities = new Map<string, DesktopIdentity | null>();

const inFlightIdentities = new Map<
  string,
  Promise<DesktopIdentityReadOutcome>
>();

function fetchIdentityOnce(
  authedUserId: string
): Promise<DesktopIdentityReadOutcome> {
  const existing = inFlightIdentities.get(authedUserId);
  if (existing) {
    return existing;
  }
  const fetchIdentity = window.desktopApi?.getDesktopIdentity;
  if (!fetchIdentity) {
    settledIdentities.set(authedUserId, null);
    return Promise.resolve({ answered: true, identity: null });
  }
  const pending = fetchIdentity()
    .then<DesktopIdentityReadOutcome>((result) => {
      settledIdentities.set(authedUserId, result);
      return { answered: true, identity: result };
    })
    .catch<DesktopIdentityReadOutcome>(() => {
      return { answered: false };
    })
    .finally(() => {
      inFlightIdentities.delete(authedUserId);
    });
  inFlightIdentities.set(authedUserId, pending);
  return pending;
}

export function resetDesktopIdentityCacheForTests(): void {
  settledIdentities.clear();
  inFlightIdentities.clear();
}

export function useDesktopIdentity(
  status: DesktopAuthStatus,
  userId: string | null
): DesktopIdentityResolution {
  const authedUserId = status === "authenticated" ? userId : null;
  const [resolution, setResolution] = useState<DesktopIdentityResolution>(() =>
    initialIdentityResolution(authedUserId)
  );

  useEffect(() => {
    if (!authedUserId) {
      setResolution({ identity: null, isResolved: true });
      return;
    }
    let cancelled = false;
    setResolution(initialIdentityResolution(authedUserId));
    fetchIdentityOnce(authedUserId)
      .then((outcome) => {
        if (!cancelled) {
          setResolution({
            identity: outcome.answered ? outcome.identity : null,
            isResolved: true,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolution({ identity: null, isResolved: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authedUserId]);

  return resolution;
}

function initialIdentityResolution(
  authedUserId: string | null
): DesktopIdentityResolution {
  if (!authedUserId) {
    return { identity: null, isResolved: true };
  }
  if (settledIdentities.has(authedUserId)) {
    return {
      identity: settledIdentities.get(authedUserId) ?? null,
      isResolved: true,
    };
  }
  return { identity: null, isResolved: false };
}
