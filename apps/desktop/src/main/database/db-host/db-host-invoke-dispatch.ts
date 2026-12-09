import type { Importer } from "../../dashboard/agent-dashboard-db-types.js";
import type { DesktopPrisma } from "../prisma-client.js";
import type { WriteDispatchProbe } from "../write-queue.js";
import { EXCLUSIVE_OPS } from "./db-host-op-lane-registry.js";
import type { DbHostOpLanes } from "./db-host-op-lanes.js";
import { DB_HOST_STORE_OP_PREFIX } from "./db-host-store-op-registry.js";

export type DbHostInvokeDeps = {
  lanes: DbHostOpLanes;
  isOpen: () => boolean;
  runOnStore: (
    op: string,
    args: unknown[],
    cancellationToken?: string
  ) => Promise<unknown>;
  probeUndispatchedWrite: (token: string) => WriteDispatchProbe;
  getInsights: (
    args: unknown[],
    compute: (markReadStart: () => void) => Promise<unknown>
  ) => Promise<unknown>;
  deliver: (value: unknown) => void | Promise<void>;
};

export function callDbHostOp(
  root: object,
  op: string,
  args: unknown[]
): Promise<unknown> {
  const { fn, thisArg } = resolveDbHostOp(root, op);
  if (typeof fn !== "function") {
    throw new Error(`db-host op is not callable: ${op}`);
  }
  const callable = fn as (...callArgs: unknown[]) => unknown;
  return Promise.resolve(callable.apply(thisArg, args));
}

export function resolveDbHostOp(
  root: object,
  op: string
): { fn: unknown; thisArg: unknown } {
  const parts = op.split(".");
  let thisArg: unknown;
  let target: unknown = root;
  for (const part of parts) {
    if (typeof target !== "object" || target === null) {
      throw new Error(`db-host op not found: ${op}`);
    }
    thisArg = target;
    target = Reflect.get(target, part);
  }
  return { fn: target, thisArg };
}

export async function dispatchDbHostInvoke(
  op: string,
  args: unknown[],
  deps: DbHostInvokeDeps,
  options?: {
    background?: boolean;
    cancellationToken?: string;
  }
): Promise<void> {
  const cancellationToken = options?.cancellationToken;
  if (!deps.isOpen()) {
    throw new Error("db-host not initialized");
  }
  if (op === UNDISPATCHED_WRITE_PROBE_OP) {
    await deps.deliver(deps.probeUndispatchedWrite(probeToken(args)));
    return;
  }
  if (op.startsWith(DB_HOST_STORE_OP_PREFIX)) {
    const storeKey = op.slice(DB_HOST_STORE_OP_PREFIX.length);
    await deps.lanes.runStoreOp(storeKey, async () => {
      await deps.deliver(await deps.runOnStore(op, args, cancellationToken));
    });
    return;
  }
  if (EXCLUSIVE_OPS.has(op)) {
    const value = await deps.getInsights(args, (markReadStart) =>
      deps.lanes.runExclusive(() => {
        markReadStart();
        return deps.runOnStore(op, args, cancellationToken);
      })
    );
    await deps.deliver(value);
    return;
  }
  await deps.lanes.runInvokeOp(
    op,
    async () => {
      const value = await deps.runOnStore(op, args, cancellationToken);
      await deps.deliver(value);
    },
    options
  );
}

const UNDISPATCHED_WRITE_PROBE_METHOD =
  "hasUndispatchedWrite" satisfies keyof Importer;
export const UNDISPATCHED_WRITE_PROBE_OP =
  `importer.${UNDISPATCHED_WRITE_PROBE_METHOD}` as const;

function probeToken(args: unknown[]): string {
  const token = args[0];
  return typeof token === "string" ? token : "";
}

const PRISMA_SHRINK_MEMORY_METHOD =
  "shrinkMemory" satisfies keyof DesktopPrisma;
export const PRISMA_SHRINK_MEMORY_OP =
  `prisma.${PRISMA_SHRINK_MEMORY_METHOD}` as const;
