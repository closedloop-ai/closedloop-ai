import { z } from "zod";
import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";
import {
  sameUserIdentity,
  type UserIdentityPair,
} from "../util/user-identity.js";

const accountOwnerSchema = z.object({
  userId: z.string().min(1),
  organizationId: z.string().min(1).nullable(),
});
export type AccountOwner = z.infer<typeof accountOwnerSchema>;

const closedEpochSchema = accountOwnerSchema.extend({
  endedAtMs: z.number().finite().nonnegative(),
});
type ClosedEpoch = z.infer<typeof closedEpochSchema>;

const holdStateSchema = z.object({
  current: accountOwnerSchema.nullable(),
  closedEpochs: z.array(closedEpochSchema),
});
type HoldState = z.infer<typeof holdStateSchema>;

const EMPTY_STATE: HoldState = {
  current: null,
  closedEpochs: [],
};

const MAX_PARSED_HOLDS = 5000;

export type AccountSourceHold = {
  sync(): boolean;
  isHeld(mtimeMs: number | null): boolean;
  ownerForImport(): AccountOwner | null;
  noteParsedHold(source: string, fingerprint: string): void;
  isParsedHold(source: string, fingerprint: string): boolean;
};

export function createAccountSourceHold(options: {
  cwd: string;
  getIdentity: () => UserIdentityPair;
  isSignedOut: () => boolean;
  log: (message: string) => void;
  now?: () => number;
}): AccountSourceHold {
  const now = options.now ?? Date.now;
  const store = openHoldStore(options.cwd);
  let state = readState(store, options.log);
  const parsedHolds = new Map<string, string>();

  const closeCurrent = (next: HoldState): HoldState =>
    closeCurrentEpoch(next, now());

  const write = (next: HoldState): void => {
    state = next;
    writeState(store, next);
  };

  const sync = (): boolean => {
    const identity = toOwner(options.getIdentity());
    if (identity === null) {
      if (state.current !== null && options.isSignedOut()) {
        parsedHolds.clear();
        write({ ...closeCurrent(state), current: null });
      }
      return false;
    }
    if (state.current && sameUserIdentity(state.current, identity)) {
      return false;
    }
    const hadWaiting = state.closedEpochs.length > 0;
    const closed = closeCurrent(state).closedEpochs;
    const onlyOwnEpochs = closed.every((epoch) =>
      sameUserIdentity(epoch, identity)
    );
    parsedHolds.clear();
    write({ current: identity, closedEpochs: onlyOwnEpochs ? [] : closed });
    return hadWaiting;
  };

  return {
    sync,
    isHeld: (mtimeMs) => {
      sync();
      const { current, closedEpochs } = state;
      if (closedEpochs.length === 0) {
        return false;
      }
      if (current === null || mtimeMs === null) {
        return true;
      }
      const owner = closedEpochs.find((epoch) => mtimeMs <= epoch.endedAtMs);
      return owner !== undefined && !sameUserIdentity(owner, current);
    },
    ownerForImport: () => {
      sync();
      return toOwner(options.getIdentity());
    },
    noteParsedHold: (source, fingerprint) => {
      if (parsedHolds.size >= MAX_PARSED_HOLDS) {
        parsedHolds.clear();
      }
      parsedHolds.set(source, fingerprint);
    },
    isParsedHold: (source, fingerprint) => {
      sync();
      return parsedHolds.get(source) === fingerprint;
    },
  };
}

function toOwner(identity: UserIdentityPair): AccountOwner | null {
  return identity?.userId
    ? { userId: identity.userId, organizationId: identity.organizationId }
    : null;
}

function readState(
  store: PersistentStore<HoldState>,
  log: (message: string) => void
): HoldState {
  const stored: unknown = {
    current: store.get("current") ?? null,
    closedEpochs: store.get("closedEpochs") ?? [],
  };
  const parsed = holdStateSchema.safeParse(stored);
  if (parsed.success) {
    return parsed.data;
  }
  log("account source hold: stored state is unreadable; starting empty");
  return EMPTY_STATE;
}

export function closeAccountSourceHold(options: {
  cwd: string;
  log: (message: string) => void;
  now?: () => number;
}): void {
  const store = openHoldStore(options.cwd);
  const state = readState(store, options.log);
  if (state.current === null) {
    return;
  }
  const now = options.now ?? Date.now;
  writeState(store, { ...closeCurrentEpoch(state, now()), current: null });
}

function openHoldStore(cwd: string): PersistentStore<HoldState> {
  return createPersistentStore<HoldState>({ cwd, name: "account-source-hold" });
}

function writeState(store: PersistentStore<HoldState>, next: HoldState): void {
  store.set("current", next.current);
  store.set("closedEpochs", next.closedEpochs);
}

function closeCurrentEpoch(state: HoldState, endedAtMs: number): HoldState {
  if (state.current === null) {
    return state;
  }
  const epochs = state.closedEpochs;
  const last = epochs.at(-1);
  const closed: ClosedEpoch = { ...state.current, endedAtMs };
  return {
    ...state,
    closedEpochs:
      last && sameUserIdentity(last, state.current)
        ? [...epochs.slice(0, -1), closed]
        : [...epochs, closed],
  };
}

export type AccountSourceInstants = {
  lastWrittenAtMs: number | null;
  startedAtMs: number | null;
};

export function isAccountSourceHeld(
  hold: Pick<AccountSourceHold, "isHeld">,
  instants: AccountSourceInstants
): boolean {
  if (hold.isHeld(instants.lastWrittenAtMs)) {
    return true;
  }
  const { startedAtMs } = instants;
  return startedAtMs !== null && startedAtMs > 0 && hold.isHeld(startedAtMs);
}
