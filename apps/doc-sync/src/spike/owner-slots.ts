import { log } from "@repo/observability/log";
import type { OwnersResponse } from "@repo/realtime-contract/doc-sync-internal";
import type pg from "pg";
import { z } from "zod";

export type OwnerSlots = {
  claim(): Promise<number | undefined>;
  owners(): Promise<OwnersResponse>;
  drain(): Promise<void>;
  leave(): Promise<void>;
  release(): void;
};

export type OwnerTargets = {
  join(slot: number): Promise<void>;
  leave(slot: number): Promise<void>;
};

export type OwnerSlotsDeps = {
  pool: Pick<pg.Pool, "connect" | "query">;
  slotCount: number;
  targets: OwnerTargets;
};

export function createOwnerSlots(deps: OwnerSlotsDeps): OwnerSlots {
  let held: { client: pg.PoolClient; slot: number } | undefined;

  const tryLock = async (
    client: Pick<pg.PoolClient, "query">,
    lockClass: number,
    slot: number
  ): Promise<boolean> => {
    const { rows } = await client.query(TRY_LOCK_SQL, [lockClass, slot]);
    return lockedRowsSchema.parse(rows)[0]?.locked === true;
  };

  return {
    async claim() {
      const client = await deps.pool.connect();
      try {
        for (let slot = 0; slot < deps.slotCount; slot += 1) {
          if (await tryLock(client, OWNER_LOCK_CLASS, slot)) {
            held = { client, slot };
            client.on("error", () => {
              log.error("Doc sync owner slot connection lost", {
                event: OWNER_SLOT_LOST_EVENT,
                slot,
              });
            });
            await deps.targets.join(slot);
            if (!(await tryLock(client, SERVING_LOCK_CLASS, slot))) {
              throw new Error(`Owner slot ${slot} is already serving`);
            }
            return slot;
          }
        }
      } catch (error) {
        client.release(true);
        held = undefined;
        throw error;
      }
      client.release();
      return;
    },
    async owners() {
      const { rows } = await deps.pool.query(HELD_LOCKS_SQL, [
        OWNER_LOCK_CLASS,
        SERVING_LOCK_CLASS,
      ]);
      return ownersFromLocks(heldLocksSchema.parse(rows));
    },
    release() {
      held?.client.release(true);
      held = undefined;
    },
    async drain() {
      if (held === undefined) {
        return;
      }
      await held.client.query(UNLOCK_SQL, [SERVING_LOCK_CLASS, held.slot]);
    },
    async leave() {
      if (held === undefined) {
        return;
      }
      await deps.targets.leave(held.slot);
    },
  };
}

const lockedRowsSchema = z.array(z.object({ locked: z.boolean() }));
const heldLocksSchema = z.array(
  z.object({
    classid: z.coerce.number().int(),
    objid: z.coerce.number().int(),
  })
);

function ownersFromLocks(
  locks: z.infer<typeof heldLocksSchema>
): OwnersResponse {
  const serving = new Set(
    locks
      .filter((lock) => lock.classid === SERVING_LOCK_CLASS)
      .map((lock) => lock.objid)
  );
  return {
    owners: locks
      .filter((lock) => lock.classid === OWNER_LOCK_CLASS)
      .map((lock) => ({
        slot: lock.objid,
        draining: !serving.has(lock.objid),
      }))
      .sort((left, right) => left.slot - right.slot),
  };
}

export const OWNER_LOCK_CLASS = 136_420;
export const SERVING_LOCK_CLASS = 136_421;
export const OWNER_SLOT_LOST_EVENT = "doc_sync.owner_slot_lost";

const TRY_LOCK_SQL = "SELECT pg_try_advisory_lock($1::int, $2::int) AS locked";
const UNLOCK_SQL = "SELECT pg_advisory_unlock($1::int, $2::int)";
const HELD_LOCKS_SQL = `SELECT classid, objid FROM pg_locks
  WHERE locktype = 'advisory' AND granted AND objsubid = 2
    AND classid IN ($1::oid, $2::oid)
    AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
