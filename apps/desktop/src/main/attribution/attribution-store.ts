import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { attributionProducerResultV1 } from "@repo/api/src/types/agent-session-attribution-v1";
import { z } from "zod";
import { attributionRetryState } from "./attribution-retry.js";

const position = z.int().nonnegative();
const publicationSchema = z.object({
  branch: z.string().min(1),
  capture: position,
  line: position,
  repo: z.string().optional(),
  worktree: z.string().optional(),
  time: z.number().optional(),
  publishedObject: z.literal(true).optional(),
});

export const localDerivationSchema = z.object({
  result: attributionProducerResultV1,
  evidence: z.object({
    pushes: z.array(publicationSchema),
    pullHeads: z.array(z.string()),
  }),
  hasCommitEvidence: z.boolean().optional(),
  sourceCoverage: z
    .array(
      z.object({
        key: z.string().min(1),
        consumedBytes: position,
        unreadBytes: position,
      })
    )
    .optional(),
  events: z.array(
    z.object({
      kind: z.string(),
      line: position,
      targets: z.array(z.string()),
      cwd: z.string().optional(),
      branchRepository: z.string().optional(),
    })
  ),
});

const recordSchema = localDerivationSchema.extend({
  sourceSignature: z.string(),
  evidenceSignature: z.string(),
  localOnly: z.literal(true).optional(),
  revisionFloor: z
    .object({ extentBytes: position, inputRevision: position })
    .optional(),
  delivery: z
    .object({
      generation: position,
      attempts: position,
      acknowledged: z.boolean(),
      superseded: z.literal(true).optional(),
      unsupportedProtocol: z.literal(true).optional(),
      nextAttemptAt: position.optional(),
      retry: attributionRetryState.optional(),
    })
    .optional(),
});

export type LocalAttributionRecord = z.infer<typeof recordSchema>;
const derivationFailureSchema = z.object({
  input: z.string(),
  retry: attributionRetryState.optional(),
});
export type DerivationFailure = z.infer<typeof derivationFailureSchema>;

export function attributionHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function createAttributionStore(root: string, owner: readonly string[]) {
  const folder = join(root, "attribution", attributionHash(owner));
  const file = (id: string) => join(folder, `${attributionHash(id)}.json`);
  let retained = new Map<string, CachedRecord>();

  return {
    async records(
      reportStatus: (message: string) => void
    ): Promise<Map<string, LocalAttributionRecord>> {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const records = new Map<string, LocalAttributionRecord>();
      const refreshed = new Map<string, CachedRecord>();
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".json")) {
          const path = join(folder, entry.name);
          try {
            const current = await readRetained(
              path,
              retained.get(path),
              reportStatus
            );
            refreshed.set(path, current);
            if (current.record) {
              records.set(
                current.record.result.manifest.sessionId,
                current.record
              );
            }
          } catch {
            reportStatus("Could not read a retained attribution result");
          }
        }
      }
      retained = refreshed;
      return records;
    },
    async write(id: string, record: LocalAttributionRecord): Promise<void> {
      await writeAtomic(file(id), JSON.stringify(record));
    },
    async failedDerivation(id: string): Promise<DerivationFailure | undefined> {
      try {
        const raw: unknown = JSON.parse(
          await readFile(`${file(id)}.failure`, "utf8")
        );
        return derivationFailureSchema.safeParse(raw).data;
      } catch {
        return undefined;
      }
    },
    async recordFailure(id: string, failure: DerivationFailure): Promise<void> {
      await writeAtomic(`${file(id)}.failure`, JSON.stringify(failure));
    },
    async clearFailure(id: string): Promise<void> {
      await rm(`${file(id)}.failure`, { force: true });
    },
  };
}

type CachedRecord = {
  fingerprint: string;
  record?: LocalAttributionRecord;
};

async function readRetained(
  path: string,
  cached: CachedRecord | undefined,
  reportStatus: (message: string) => void
): Promise<CachedRecord> {
  const { ino, ctimeNs, size } = await stat(path, { bigint: true });
  const fingerprint = `${ino}:${ctimeNs}:${size}`;
  if (cached?.fingerprint === fingerprint) {
    return cached;
  }
  const contents = await readFile(path, "utf8");
  try {
    return {
      fingerprint,
      record: recordSchema.parse(JSON.parse(contents)),
    };
  } catch {
    reportStatus("Could not read a retained attribution result");
    return { fingerprint };
  }
}

async function writeAtomic(target: string, content: string): Promise<void> {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}
