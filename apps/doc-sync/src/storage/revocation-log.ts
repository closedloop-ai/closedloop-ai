import type { FatalExitDeps } from "@repo/observability/boot-env";
import { log } from "@repo/observability/log";
import { flushLogsWithDeadline } from "@repo/observability/shutdown";
import {
  REVOCATION_RETENTION_MS,
  type Revocation,
  revocationSchema,
} from "@repo/realtime-contract/revocations";
import type pg from "pg";
import { errorCode } from "./error-code";

export const DOC_SYNC_REVOCATIONS_LOADED_EVENT = "doc_sync.revocations_loaded";
export const DOC_SYNC_REVOCATIONS_LOAD_FAILED_EVENT =
  "doc_sync.revocations_load_failed";
export const DOC_SYNC_REVOCATION_DROPPED_EVENT = "doc_sync.revocation_dropped";

export type RevocationLog = {
  append(revocation: Revocation): Promise<void>;
  read(now: number): Promise<Revocation[]>;
};

export function pgRevocationLog(pool: Pick<pg.Pool, "query">): RevocationLog {
  return {
    async append({ target, at }) {
      await pool.query(
        `INSERT INTO revocation (target, at_ms) VALUES ($1::jsonb, $2)
         ON CONFLICT (target) DO UPDATE
           SET at_ms = GREATEST(revocation.at_ms, EXCLUDED.at_ms)`,
        [JSON.stringify(target), at]
      );
      await pool
        .query("DELETE FROM revocation WHERE at_ms <= $1", [
          at - REVOCATION_RETENTION_MS,
        ])
        .catch(() => undefined);
    },
    async read(now) {
      const { rows } = await pool.query<{ entry: unknown }>(
        `SELECT jsonb_build_object('target', target, 'at', at_ms) AS entry
         FROM revocation WHERE at_ms >= $1`,
        [now - REVOCATION_RETENTION_MS]
      );
      const revocations: Revocation[] = [];
      for (const { entry } of rows) {
        const parsed = revocationSchema.safeParse(entry);
        if (parsed.success) {
          revocations.push(parsed.data);
        } else {
          log.warn("Doc sync revocation log row dropped", {
            event: DOC_SYNC_REVOCATION_DROPPED_EVENT,
            bytes: Buffer.byteLength(JSON.stringify(entry), "utf8"),
          });
        }
      }
      return revocations;
    },
  };
}

export async function loadRevocationsOrExit(
  revocationLog: Pick<RevocationLog, "read">,
  deps: FatalExitDeps & { now?: () => number } = {
    exit: (code) => process.exit(code),
    flushLogs: flushLogsWithDeadline,
  }
): Promise<Revocation[] | undefined> {
  try {
    const revocations = await revocationLog.read((deps.now ?? Date.now)());
    log.info("Doc sync revocations loaded", {
      event: DOC_SYNC_REVOCATIONS_LOADED_EVENT,
      count: revocations.length,
    });
    return revocations;
  } catch (error) {
    log.error("Doc sync refused to boot: revocation log read failed", {
      event: DOC_SYNC_REVOCATIONS_LOAD_FAILED_EVENT,
      fatal: true,
      code: errorCode(error),
    });
    await deps.flushLogs();
    deps.exit(1);
    return undefined;
  }
}
