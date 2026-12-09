import { AsyncLocalStorage } from "node:async_hooks";
import { log } from "@repo/observability/log";

export type SessionAllocationInvalidation = {
  organizationId: string;
  sessionIds: readonly string[];
  implementationPendingSessionIds?: readonly string[];
};

export type HeldAllocationInvalidation = {
  sessionIds: Set<string>;
  implementationPendingSessionIds: Set<string>;
};

export type AllocationInvalidationWork = Map<
  string,
  HeldAllocationInvalidation
>;

export type AllocationInvalidationEnqueuer = (
  input: SessionAllocationInvalidation
) => Promise<void>;

export const SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT =
  "session_allocation_invalidation_unscoped" as const;

export const SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT =
  "session_allocation_invalidation_failed" as const;

export async function recordSessionAllocationInvalidation(
  input: SessionAllocationInvalidation
): Promise<void> {
  if (input.sessionIds.length === 0) {
    return;
  }
  const scope = allocationInvalidationStorage().getStore();
  if (scope) {
    recordAllocationInvalidation(scope, input);
  } else {
    log.warn(SESSION_ALLOCATION_INVALIDATION_UNSCOPED_EVENT, {
      level: "warn",
      status: "warn",
      organizationId: input.organizationId,
      sessionCount: input.sessionIds.length,
    });
  }
  const pending = pendingAllocationEnqueueStorage().getStore();
  if (pending) {
    recordAllocationInvalidation(pending, input);
    return;
  }
  await enqueueNamedSessions(input);
}

export async function enqueueAllocationInvalidationsOnce<T>(
  run: () => Promise<T>
): Promise<T> {
  const storage = pendingAllocationEnqueueStorage();
  if (storage.getStore()) {
    return await run();
  }
  const pending: AllocationInvalidationWork = new Map();
  const result = await storage.run(pending, run);
  const organizationIds = [...pending.keys()].sort();
  for (const organizationId of organizationIds) {
    const held = pending.get(organizationId);
    await enqueueNamedSessions({
      organizationId,
      sessionIds: [...(held?.sessionIds ?? [])],
      implementationPendingSessionIds: [
        ...(held?.implementationPendingSessionIds ?? []),
      ],
    });
  }
  return result;
}

export const SESSION_ALLOCATION_ENQUEUER_UNREGISTERED_EVENT =
  "session_allocation_enqueuer_unregistered" as const;

export function setAllocationInvalidationEnqueuer(
  enqueue: AllocationInvalidationEnqueuer
): void {
  enqueuerSlot().enqueue = enqueue;
}

export function recordAllocationInvalidation(
  work: AllocationInvalidationWork,
  input: SessionAllocationInvalidation
): void {
  const held = work.get(input.organizationId) ?? {
    sessionIds: new Set<string>(),
    implementationPendingSessionIds: new Set<string>(),
  };
  for (const sessionId of input.sessionIds) {
    held.sessionIds.add(sessionId);
  }
  for (const sessionId of input.implementationPendingSessionIds ?? []) {
    held.implementationPendingSessionIds.add(sessionId);
  }
  work.set(input.organizationId, held);
}

export async function withSessionAllocationInvalidation<T>(
  run: () => Promise<T>
): Promise<T> {
  const storage = allocationInvalidationStorage();
  if (storage.getStore()) {
    return await run();
  }
  return await storage.run(new Map(), run);
}

export async function keepAllocationInvalidationsIfCommitted<T>(
  run: () => Promise<T>
): Promise<T> {
  const storage = allocationInvalidationStorage();
  const parent = storage.getStore();
  if (!parent) {
    return await run();
  }
  const held: AllocationInvalidationWork = new Map();
  const result = await storage.run(held, run);
  for (const [organizationId, work] of held) {
    recordAllocationInvalidation(parent, {
      organizationId,
      sessionIds: [...work.sessionIds],
      implementationPendingSessionIds: [
        ...work.implementationPendingSessionIds,
      ],
    });
  }
  return result;
}

export function takeRecordedAllocationInvalidations(): AllocationInvalidationWork {
  const taken: AllocationInvalidationWork = new Map();
  const scope = allocationInvalidationStorage().getStore();
  if (!scope) {
    return taken;
  }
  for (const [organizationId, held] of scope) {
    taken.set(organizationId, held);
  }
  scope.clear();
  return taken;
}

const SESSION_ALLOCATION_INVALIDATION_STORAGE = Symbol.for(
  "closedloop.api.sessionAllocationInvalidationStorage"
);

type ScopeGlobal = typeof globalThis & {
  [SESSION_ALLOCATION_INVALIDATION_STORAGE]?: AsyncLocalStorage<AllocationInvalidationWork>;
};

export function allocationInvalidationStorage(): AsyncLocalStorage<AllocationInvalidationWork> {
  const slot = globalThis as ScopeGlobal;
  slot[SESSION_ALLOCATION_INVALIDATION_STORAGE] ??= new AsyncLocalStorage();
  return slot[SESSION_ALLOCATION_INVALIDATION_STORAGE];
}

const SESSION_ALLOCATION_ENQUEUER_SLOT = Symbol.for(
  "closedloop.api.sessionAllocationInvalidationEnqueuer"
);

type EnqueuerGlobal = typeof globalThis & {
  [SESSION_ALLOCATION_ENQUEUER_SLOT]?: {
    enqueue?: AllocationInvalidationEnqueuer;
  };
};

async function enqueueNamedSessions(
  input: SessionAllocationInvalidation
): Promise<void> {
  const { enqueue } = enqueuerSlot();
  if (!enqueue) {
    log.warn(SESSION_ALLOCATION_ENQUEUER_UNREGISTERED_EVENT, {
      level: "warn",
      status: "warn",
      organizationId: input.organizationId,
      sessionCount: input.sessionIds.length,
    });
    return;
  }
  const heldPending = allocationInvalidationStorage()
    .getStore()
    ?.get(input.organizationId)?.implementationPendingSessionIds;
  const named = new Set(input.sessionIds);
  const stillPending = [...(heldPending ?? [])].filter((sessionId) =>
    named.has(sessionId)
  );
  if (stillPending.length === 0) {
    await enqueue(input);
    return;
  }
  await enqueue({
    ...input,
    implementationPendingSessionIds: [
      ...new Set([
        ...(input.implementationPendingSessionIds ?? []),
        ...stillPending,
      ]),
    ],
  });
}

const SESSION_ALLOCATION_PENDING_ENQUEUE_STORAGE = Symbol.for(
  "closedloop.api.sessionAllocationPendingEnqueueStorage"
);

type PendingEnqueueGlobal = typeof globalThis & {
  [SESSION_ALLOCATION_PENDING_ENQUEUE_STORAGE]?: AsyncLocalStorage<AllocationInvalidationWork>;
};

function pendingAllocationEnqueueStorage(): AsyncLocalStorage<AllocationInvalidationWork> {
  const slot = globalThis as PendingEnqueueGlobal;
  slot[SESSION_ALLOCATION_PENDING_ENQUEUE_STORAGE] ??= new AsyncLocalStorage();
  return slot[SESSION_ALLOCATION_PENDING_ENQUEUE_STORAGE];
}

function enqueuerSlot(): {
  enqueue?: AllocationInvalidationEnqueuer;
} {
  const slot = globalThis as EnqueuerGlobal;
  slot[SESSION_ALLOCATION_ENQUEUER_SLOT] ??= {};
  return slot[SESSION_ALLOCATION_ENQUEUER_SLOT];
}
