import { sameUserIdentity } from "../../util/user-identity.js";
import type { DbHostUserIdentity } from "./db-host-protocol.js";

export type DbHostIdentityPublisher = {
  seedFromChildOpen: (identity: DbHostUserIdentity) => void;
  sync: () => void;
  stop: () => void;
};

const UNPUBLISHED = Symbol("db-host-identity-unpublished");

export type DbHostIdentityPublisherOptions = {
  getIdentity: () => DbHostUserIdentity;
  setIdentity: (identity: DbHostUserIdentity) => void;
};

export function createDbHostIdentityPublisher(
  options: DbHostIdentityPublisherOptions
): DbHostIdentityPublisher {
  let published: DbHostUserIdentity | typeof UNPUBLISHED = UNPUBLISHED;
  let stopped = false;
  let syncing = false;

  const sync = (): void => {
    if (stopped || syncing) {
      return;
    }
    syncing = true;
    try {
      const identity = options.getIdentity();
      if (published !== UNPUBLISHED && sameUserIdentity(published, identity)) {
        return;
      }
      options.setIdentity(identity);
      published = identity;
    } catch {
    } finally {
      syncing = false;
    }
  };

  return {
    seedFromChildOpen(identity: DbHostUserIdentity): void {
      if (stopped) {
        return;
      }
      published = identity;
    },
    sync,
    stop(): void {
      stopped = true;
      published = UNPUBLISHED;
    },
  };
}
