import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import { useEffect, useState } from "react";

export function readDesktopGitHubIntegrationStatus(): Promise<GitHubIntegrationStatus | null> {
  return readOptionalDesktopGitHubIntegrationStatus().catch(() => null);
}

export function useDesktopGitHubIntegrationStatus():
  | GitHubIntegrationStatus
  | null
  | undefined {
  const [status, setStatus] = useState<
    GitHubIntegrationStatus | null | undefined
  >(undefined);
  useEffect(() => {
    let cancelled = false;
    let nextSequence = 0;
    let lastAppliedSequence = 0;
    const read = () => {
      nextSequence += 1;
      const sequence = nextSequence;
      readDesktopGitHubIntegrationStatus()
        .then((next) => {
          if (cancelled || sequence < lastAppliedSequence) {
            return;
          }
          lastAppliedSequence = sequence;
          setStatus(next);
        })
        .catch(() => {});
    };
    read();
    const refreshIfVisible = () => {
      if (document.visibilityState === "hidden") {
        return;
      }
      read();
    };
    globalThis.addEventListener("focus", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      cancelled = true;
      globalThis.removeEventListener("focus", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, []);
  return status;
}

async function readOptionalDesktopGitHubIntegrationStatus(): Promise<GitHubIntegrationStatus | null> {
  return await (window.desktopApi?.getGitHubIntegrationStatus?.() ??
    Promise.resolve(null));
}
