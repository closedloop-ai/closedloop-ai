type PendingSearch = {
  base: string;
  epoch: HostEpoch;
  ownPushes: number;
  queue: readonly string[];
};

type HostEpoch = {
  adapter: number | null;
  popstates: number;
};

const pendingByPath = new Map<string, PendingSearch>();
const listenersByPath = new Map<string, Set<() => void>>();
const writersByPath = new Map<string, number>();

export function subscribePendingSearch(
  path: string,
  listener: () => void
): () => void {
  const listeners = listenersByPath.get(path) ?? new Set<() => void>();
  listeners.add(listener);
  listenersByPath.set(path, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      listenersByPath.delete(path);
    }
  };
}

function notifyPendingSearch(path: string) {
  for (const listener of listenersByPath.get(path) ?? []) {
    listener();
  }
}

export function currentSearchForPath(
  path: string,
  snapshot: string,
  adapterEpoch: number | null
): string {
  const pending = pendingByPath.get(path);
  if (!pending) {
    return snapshot;
  }
  return (
    resolvePending(pending, snapshot, adapterEpoch).queue.at(-1) ?? snapshot
  );
}

export function settlePendingSearch(
  path: string,
  snapshot: string,
  adapterEpoch: number | null
): void {
  const pending = pendingByPath.get(path);
  if (!pending) {
    return;
  }
  const settled = resolvePending(pending, snapshot, adapterEpoch);
  if (settled.queue.length === 0) {
    pendingByPath.delete(path);
  } else {
    pendingByPath.set(path, settled);
  }
  notifyPendingSearch(path);
}

export function recordPendingSearch(
  path: string,
  snapshot: string,
  adapterEpoch: number | null,
  search: string
): void {
  const current = currentSearchForPath(path, snapshot, adapterEpoch);
  if (search === current) {
    return;
  }
  settlePendingSearch(path, snapshot, adapterEpoch);
  if (search === pendingByPath.get(path)?.base) {
    pendingByPath.delete(path);
    notifyPendingSearch(path);
    return;
  }
  const pending = pendingByPath.get(path) ?? {
    base: snapshot,
    epoch: hostEpoch(adapterEpoch),
    ownPushes: 0,
    queue: [],
  };
  const repeatedAt = pending.queue.indexOf(search);
  const queue =
    repeatedAt === -1
      ? [...pending.queue, search]
      : pending.queue.slice(0, repeatedAt + 1);
  pendingByPath.set(path, { ...pending, queue });
  notifyPendingSearch(path);
}

export function recordPendingPush(
  path: string,
  snapshot: string,
  adapterEpoch: number | null,
  search: string
): void {
  recordPendingSearch(path, snapshot, adapterEpoch, search);
  const pending = pendingByPath.get(path);
  if (pending) {
    pendingByPath.set(path, { ...pending, ownPushes: pending.ownPushes + 1 });
  }
}

export function retainPendingSearchWrites(path: string): () => void {
  writersByPath.set(path, (writersByPath.get(path) ?? 0) + 1);
  retainPopstateCounter();
  return () => {
    releasePopstateCounter();
    writersByPath.set(path, (writersByPath.get(path) ?? 1) - 1);
    queueMicrotask(() => {
      if ((writersByPath.get(path) ?? 0) > 0) {
        return;
      }
      writersByPath.delete(path);
      pendingByPath.delete(path);
      notifyPendingSearch(path);
    });
  };
}

function resolvePending(
  pending: PendingSearch,
  snapshot: string,
  adapterEpoch: number | null
): PendingSearch {
  const epoch = hostEpoch(adapterEpoch);
  if (snapshot === pending.base) {
    if (sameEpoch(pending.epoch, epoch)) {
      return pending;
    }
    const ownPushesLeft = ownPushesNotYetCounted(pending, epoch);
    return ownPushesLeft === null
      ? { ...pending, queue: [] }
      : { ...pending, epoch, ownPushes: ownPushesLeft };
  }
  const landedAt = pending.queue.lastIndexOf(snapshot);
  if (landedAt === -1) {
    return { ...pending, queue: [] };
  }
  return {
    base: snapshot,
    epoch,
    ownPushes: ownPushesNotYetCounted(pending, epoch) ?? 0,
    queue: pending.queue.slice(landedAt + 1),
  };
}

function ownPushesNotYetCounted(
  pending: PendingSearch,
  epoch: HostEpoch
): number | null {
  if (
    epoch.popstates !== pending.epoch.popstates ||
    epoch.adapter === null ||
    pending.epoch.adapter === null
  ) {
    return sameEpoch(pending.epoch, epoch) ? pending.ownPushes : null;
  }
  const moved = epoch.adapter - pending.epoch.adapter;
  return moved >= 0 && moved <= pending.ownPushes
    ? pending.ownPushes - moved
    : null;
}

function hostEpoch(adapterEpoch: number | null): HostEpoch {
  return {
    adapter: adapterEpoch,
    popstates: adapterEpoch === null ? popstateCount : 0,
  };
}

function sameEpoch(left: HostEpoch, right: HostEpoch): boolean {
  return left.adapter === right.adapter && left.popstates === right.popstates;
}

let popstateCount = 0;
let popstateListeners = 0;

function countPopstate() {
  popstateCount += 1;
}

function retainPopstateCounter() {
  popstateListeners += 1;
  if (popstateListeners === 1) {
    globalThis.window?.addEventListener("popstate", countPopstate);
  }
}

function releasePopstateCounter() {
  popstateListeners -= 1;
  if (popstateListeners === 0) {
    globalThis.window?.removeEventListener("popstate", countPopstate);
  }
}
