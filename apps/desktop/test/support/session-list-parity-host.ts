import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression.js";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link.js";
import type { SessionListParityWrite } from "@repo/lib/sessions/__tests__/session-list-parity-concurrency.js";
import {
  bindParityOwners,
  SESSION_LIST_PARITY_HEADLESS_AUTONOMY,
  SESSION_LIST_PARITY_OWNER_NAMES,
  type SessionListParityCase,
  SessionListParityOwner,
  SessionListParityPullRequest,
  type SessionListParityRead,
  type SessionListParityRow,
} from "@repo/lib/sessions/__tests__/session-list-parity-model.js";
import { z } from "zod";
import { coerceSharedAgentSessionsListRequest } from "../../src/main/dashboard/agent-dashboard-ipc-coercion.js";
import { createDbIpcHandlerWrappers } from "../../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../../src/main/dashboard/agent-dashboard-runtime-options.js";
import { SessionListQueryRefusedError } from "../../src/main/session/session-list-query-compiler.js";
import { getSharedAgentSessions } from "../../src/main/session/shared-agent-sessions-api.js";
import {
  SHARED_AGENT_SESSIONS_IPC_CHANNELS,
  type SharedAgentSessionsListRequest,
} from "../../src/shared/shared-agent-sessions-contract.js";
import { openTestDb } from "../agent-db-test-utils.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "../helpers/electron-module-mock.js";
import {
  type IpcMainInvokeHandler,
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "../helpers/electron-module-stub.js";
import {
  insertSqliteEvent,
  insertSqlitePrArtifact,
} from "../sqlite-session-fixtures.js";

export type ParityTestDb = Awaited<ReturnType<typeof openTestDb>>;

export const PARITY_OWNER_IDS = {
  [SessionListParityOwner.A]: "parity-owner-a",
  [SessionListParityOwner.B]: "parity-owner-b",
} as const;

export const PARITY_API_ORIGIN = "https://api.parity.test";
export const PARITY_API_KEY = "sk_live_parity";

const ABSENT_CWD = "/iss-9584/absent-worktree";
const HEADLESS_ENTRYPOINT = "sdk-cli";
const PR_NUMBER = 9584;
const TRUSTED_EVENT = { sender: {} };

const PAGE_DATA_RUNTIME_OPTIONS: AgentDashboardDesignSystemRuntimeOptions = {
  getWindow: () => null,
  isTrustedSender: () => true,
  onTerminalFailure: () => undefined,
  setAgentMonitorRuntimeStatus: () => undefined,
  getApiOrigin: () => PARITY_API_ORIGIN,
  getApiKey: () => PARITY_API_KEY,
};

const pageDataListSchema = z.object({
  list: z.object({
    items: z.array(z.object({ id: z.string() })),
    total: z.number(),
  }),
});

type PageDataChannel = {
  mock: ElectronModuleMock;
  handler: IpcMainInvokeHandler;
};

const openStores: { db: ParityTestDb; dir: string }[] = [];
let pageDataChannel: Promise<PageDataChannel> | undefined;
let pageDataStore: ParityTestDb | undefined;

export async function openParityStore(
  rows: readonly SessionListParityRow[]
): Promise<ParityTestDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-9584-parity-"));
  const db = await openTestDb(dir);
  openStores.push({ db, dir });
  for (const row of rows) {
    await seedParityRow(db, row);
  }
  return db;
}

export async function closeParityHost(): Promise<void> {
  const channel = await pageDataChannel;
  pageDataChannel = undefined;
  pageDataStore = undefined;
  if (channel) {
    resetElectronModuleStub();
    channel.mock.deregister();
  }
  for (const { db, dir } of openStores.splice(0)) {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function readParityList(
  db: ParityTestDb,
  request: SharedAgentSessionsListRequest
): Promise<SessionListParityRead> {
  const response = await getSharedAgentSessions(db.syncSource, request);
  return { keys: response.items.map((item) => item.id), total: response.total };
}

export async function readParityPageData(
  db: ParityTestDb,
  payload: unknown
): Promise<SessionListParityRead> {
  return pageDataReadOf(await readParityPageDataResponse(db, payload));
}

export async function applyParityWrite(
  db: ParityTestDb,
  write: SessionListParityWrite
): Promise<void> {
  if (write.lastActivityAt !== undefined) {
    await insertSqliteEvent(db, write.key, write.lastActivityAt);
  }
  if (write.status !== undefined) {
    await db.run(
      "UPDATE sessions SET status = $1 WHERE id = $2",
      write.status,
      write.key
    );
  }
  if (write.endedAt !== undefined) {
    await db.run(
      "UPDATE sessions SET ended_at = $1 WHERE id = $2",
      write.endedAt,
      write.key
    );
  }
  await db.run(
    "UPDATE sessions SET updated_at = $1 WHERE id = $2",
    write.updatedAt,
    write.key
  );
}

export function parityOrgDirectoryResponse(): Promise<Response> {
  const users = Object.values(SessionListParityOwner).map((owner) => ({
    id: PARITY_OWNER_IDS[owner],
    email: `${owner}@parity.test`,
    ...SESSION_LIST_PARITY_OWNER_NAMES[owner],
    avatarUrl: null,
  }));
  return Promise.resolve(
    new Response(JSON.stringify({ success: true, data: users }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  );
}

async function seedParityRow(
  db: ParityTestDb,
  row: SessionListParityRow
): Promise<void> {
  await db.run(
    `INSERT INTO sessions
       (id, name, status, harness, model, cwd, repo_full_name, user_id,
        priority, billing_mode, cost_usd_estimated, metadata, started_at,
        updated_at, ended_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'api', $10, $11, $12, $13, $14)`,
    row.key,
    `Parity ${row.key}`,
    row.status,
    row.harness,
    row.model,
    ABSENT_CWD,
    row.repositoryFullName,
    PARITY_OWNER_IDS[row.owner],
    row.priority,
    row.sessionTotalCostUsd ?? null,
    JSON.stringify(sessionMetadata(row)),
    row.startedAt,
    row.updatedAt,
    row.endedAt
  );
  if (row.costUsd !== null) {
    await db.run(
      `INSERT INTO token_usage
         (session_id, model, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, cost_usd_estimated)
       VALUES ($1, $2, 0, 0, 0, 0, $3)`,
      row.key,
      row.model ?? "unknown",
      row.costUsd
    );
  }
  if (row.pullRequest !== SessionListParityPullRequest.None) {
    await insertSqlitePrArtifact(db, row.key, {
      repoFullName: row.repositoryFullName,
      prNumber: PR_NUMBER,
      relation:
        row.pullRequest === SessionListParityPullRequest.Linked
          ? ArtifactRefRelation.Workspace
          : ArtifactRefRelation.Created,
    });
  }
  await insertSqliteEvent(db, row.key, row.lastActivityAt);
}

function sessionMetadata(row: SessionListParityRow): Record<string, unknown> {
  return {
    ...(row.turns > 0 ? { userMessages: row.turns } : {}),
    ...(row.linesAdded > 0
      ? { diffStats: { linesAdded: row.linesAdded } }
      : {}),
    ...(row.autonomy === SESSION_LIST_PARITY_HEADLESS_AUTONOMY
      ? { entrypoint: HEADLESS_ENTRYPOINT }
      : {}),
  };
}

export async function readParityEntries(
  db: ParityTestDb,
  payload: unknown
): Promise<{ list: SessionListParityRead; pageData: SessionListParityRead }> {
  return {
    list: await readParityList(
      db,
      coerceSharedAgentSessionsListRequest(payload)
    ),
    pageData: await readParityPageData(db, payload),
  };
}

export async function readParityPageDataResponse(
  db: ParityTestDb,
  payload: unknown
): Promise<unknown> {
  pageDataChannel ??= openPageDataChannel();
  const { handler } = await pageDataChannel;
  pageDataStore = db;
  return await handler(TRUSTED_EVENT, payload);
}

async function openPageDataChannel(): Promise<PageDataChannel> {
  const mock = registerElectronModuleMock();
  const { registerSharedSessionAndBranchIpcHandlers } = await import(
    "../../src/main/dashboard/agent-dashboard-shared-read-ipc.js"
  );
  const { withDb } = createDbIpcHandlerWrappers({
    getAgentDatabase: () => {
      if (!pageDataStore) {
        return Promise.reject(new Error("no parity store is being read"));
      }
      return Promise.resolve(pageDataStore);
    },
    options: PAGE_DATA_RUNTIME_OPTIONS,
  });
  registerSharedSessionAndBranchIpcHandlers({
    withDb,
    options: PAGE_DATA_RUNTIME_OPTIONS,
    invokeStoreOp: () =>
      Promise.reject(new Error("the Sessions reads invoke no store op")),
    cancelDbHostRead: () => undefined,
  });
  return {
    mock,
    handler: registeredInvokeHandler(
      SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData
    ),
  };
}

export function pageDataReadOf(response: unknown): SessionListParityRead {
  const { list } = pageDataListSchema.parse(response);
  return { keys: list.items.map((item) => item.id), total: list.total };
}

export function parityPayloadOf(
  parityCase: Pick<SessionListParityCase, "expression" | "page">
): Record<string, unknown> {
  return {
    [LIST_QUERY_EXPRESSION_PARAM]: bindParityOwners(
      parityCase.expression,
      PARITY_OWNER_IDS
    ),
    ...parityCase.page,
  };
}

export function parityRefusalOf(payload: unknown): ListQueryRefusal | null {
  try {
    coerceSharedAgentSessionsListRequest(payload);
    return null;
  } catch (error) {
    if (error instanceof SessionListQueryRefusedError) {
      return error.refused.code;
    }
    throw error;
  }
}
