import type { DbHostUserIdentity } from "./db-host-protocol.js";

export type SessionOwnerClaimTrackerDeps = {
  claim: (
    identity: DbHostUserIdentity
  ) => Promise<{ claimed: number }> | undefined;
  log: (message: string) => void;
};

export type SessionOwnerClaimTracker = {
  onIdentity: (identity: DbHostUserIdentity) => void;
};

export function createSessionOwnerClaimTracker(
  deps: SessionOwnerClaimTrackerDeps
): SessionOwnerClaimTracker {
  let settledUserId: string | null = null;
  return {
    onIdentity(identity: DbHostUserIdentity): void {
      const userId = identity?.userId ?? null;
      if (!userId || userId === settledUserId) {
        return;
      }
      deps
        .claim(identity)
        ?.then(({ claimed }) => {
          settledUserId = userId;
          if (claimed > 0) {
            deps.log(
              `identity: attributed ${claimed} previously unowned session(s)`
            );
          }
        })
        .catch((error: unknown) => {
          deps.log(
            `identity: unowned-session claim failed, will retry on the next identity post: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        });
    },
  };
}
