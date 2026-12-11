import { z } from "zod";
import type { LocalPriorityWriteResult } from "../../../shared/local-priority-write-contract.js";
import { effectiveDataRevision } from "../../collectors/engine/effective-data-revision.js";
import {
  listSkillInvocations,
  listSkills,
  PackStoreReadOp,
  type PackStoreReadResult,
} from "../../packs/pack-store.js";
import { setEffectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import {
  PARSE_POLICY_SET_STORE_OP,
  readParsePolicy,
} from "../../parse-policy/parse-policy.js";
import {
  branchListSnapshotRequestSchema,
  readBranchListSnapshot,
} from "../branch-list-snapshot-read.js";
import {
  INGEST_BATCH_RESUME_CURSOR_WRITE_OP,
  ingestBatchResumeCursorWriteArgsSchema,
  writeIngestBatchResumeCursor,
} from "../ingest-batch-resume-cursor-store.js";
import {
  LOCAL_BRANCH_PRIORITY_WRITE_STORE_OP,
  LOCAL_SESSION_PRIORITY_WRITE_STORE_OP,
  localBranchPriorityWriteArgsSchema,
  localSessionPriorityWriteArgsSchema,
  writeLocalBranchPriority,
  writeLocalSessionPriority,
} from "../local-priority-store.js";
import {
  recordThreadViewed,
  SESSION_VIEWERSHIP_RECORD_STORE_OP,
  sessionViewershipRecordArgsSchema,
} from "../session-viewership-store.js";
import type { SqliteAgentDatabase } from "../sqlite.js";

export type DbHostStoreOpRegistry = Record<
  string,
  (db: SqliteAgentDatabase, args: unknown[]) => Promise<unknown>
>;

export const DB_HOST_STORE_OP_PREFIX = "store:";

const sideEffectFreeStoreOps: DbHostStoreOpRegistry = {
  "branches.listSnapshot": (db, args) => {
    const request = branchListSnapshotRequestSchema.parse(args[0]);
    return readBranchListSnapshot(db.prisma, request);
  },
};

export function dispatchDbHostStoreOp(
  registry: DbHostStoreOpRegistry,
  db: SqliteAgentDatabase,
  op: string,
  args: unknown[]
): Promise<unknown> {
  if (!op.startsWith(DB_HOST_STORE_OP_PREFIX)) {
    throw new Error(`db-host store op must use ${DB_HOST_STORE_OP_PREFIX}`);
  }
  const storeKey = op.slice(DB_HOST_STORE_OP_PREFIX.length);
  const storeOp =
    childStoreOps[storeKey] ??
    (Object.hasOwn(registry, storeKey) ? registry[storeKey] : undefined);
  if (!storeOp) {
    throw new Error(`db-host store op not found: ${op}`);
  }
  return storeOp(db, args);
}

const packStoreIdArgsSchema = z.tuple([z.string()]);

const packStoreReadOps = {
  [PackStoreReadOp.ListSkills]: (db) => listSkills(db.prisma),
  [PackStoreReadOp.ListSkillInvocations]: (db, args) => {
    const [name] = packStoreIdArgsSchema.parse(args);
    return listSkillInvocations(db.prisma, name);
  },
} satisfies {
  [K in PackStoreReadOp]: (
    db: SqliteAgentDatabase,
    args: unknown[]
  ) => Promise<PackStoreReadResult[K]>;
};

const ingestBatchResumeCursorStoreOps: DbHostStoreOpRegistry = {
  [INGEST_BATCH_RESUME_CURSOR_WRITE_OP]: async (db, args) => {
    const [payload] = ingestBatchResumeCursorWriteArgsSchema.parse(args);
    await writeIngestBatchResumeCursor(db.prisma, payload);
    return null;
  },
} satisfies Record<
  typeof INGEST_BATCH_RESUME_CURSOR_WRITE_OP,
  (db: SqliteAgentDatabase, args: unknown[]) => Promise<null>
>;

const sessionViewershipStoreOps: DbHostStoreOpRegistry = {
  [SESSION_VIEWERSHIP_RECORD_STORE_OP]: (db, args) => {
    const [sessionId, viewedAt] = sessionViewershipRecordArgsSchema.parse(args);
    return recordThreadViewed(db.prisma, sessionId, viewedAt);
  },
} satisfies Record<
  typeof SESSION_VIEWERSHIP_RECORD_STORE_OP,
  (db: SqliteAgentDatabase, args: unknown[]) => Promise<boolean>
>;

const localPriorityStoreOps: DbHostStoreOpRegistry = {
  [LOCAL_SESSION_PRIORITY_WRITE_STORE_OP]: (db, args) => {
    const [request, writtenAt] =
      localSessionPriorityWriteArgsSchema.parse(args);
    return writeLocalSessionPriority(db.prisma, request, writtenAt);
  },
  [LOCAL_BRANCH_PRIORITY_WRITE_STORE_OP]: (db, args) => {
    const [request, writtenAt] = localBranchPriorityWriteArgsSchema.parse(args);
    return writeLocalBranchPriority(db.prisma, request, writtenAt);
  },
} satisfies Record<
  | typeof LOCAL_SESSION_PRIORITY_WRITE_STORE_OP
  | typeof LOCAL_BRANCH_PRIORITY_WRITE_STORE_OP,
  (
    db: SqliteAgentDatabase,
    args: unknown[]
  ) => Promise<LocalPriorityWriteResult>
>;

const parsePolicyStoreOps: DbHostStoreOpRegistry = {
  [PARSE_POLICY_SET_STORE_OP]: (_db, args) => {
    setEffectiveParsePolicy(readParsePolicy(args[0]));
    return Promise.resolve(effectiveDataRevision());
  },
};

const childStoreOps: DbHostStoreOpRegistry = Object.assign(
  Object.create(null),
  sideEffectFreeStoreOps,
  parsePolicyStoreOps,
  packStoreReadOps,
  sessionViewershipStoreOps,
  ingestBatchResumeCursorStoreOps,
  localPriorityStoreOps
);
