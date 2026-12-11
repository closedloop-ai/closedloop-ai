import { IssueStatus } from "@repo/api/src/types/document";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { ArtifactType, LoopStatus } from "../../generated/enums";
import {
  deleteOrganization,
  migrationWithCeiling,
  readProjectedStatus,
  readProjection,
  seedArtifact,
  seedLoop,
  seedOrganization,
  seedProjectionRow,
  shippedMigrationSql,
  TEST_CEILING,
} from "./search-document-migration-fixtures";

const DATABASE_URL = process.env.DATABASE_URL;

const DOCUMENT_MIGRATION =
  "20260921151607_iss9938_search_document_document_status_repair";
const LOOP_MIGRATION =
  "20260921151657_iss9938_search_document_loop_status_repair";

type Corpus = {
  label: string;
  migration: string;
  entityType: SearchEntityType;
  ceilingRaise: RegExp;
  seedSource: (
    client: Client,
    organizationId: string,
    status: string
  ) => Promise<string>;
  sourceStatus: string;
  driftedStatus: string;
  aheadStatus: string;
};

const DOCUMENT_CORPUS: Corpus = {
  label: "document repair",
  migration: DOCUMENT_MIGRATION,
  entityType: SearchEntityType.Document,
  ceilingRaise: /ISS-9938: more than 2 search_document document rows/,
  seedSource: (client, organizationId, status) =>
    seedArtifact(client, organizationId, {
      type: ArtifactType.DOCUMENT,
      status,
    }),
  sourceStatus: IssueStatus.Done,
  driftedStatus: IssueStatus.InProgress,
  aheadStatus: IssueStatus.Blocked,
};

const LOOP_CORPUS: Corpus = {
  label: "loop repair",
  migration: LOOP_MIGRATION,
  entityType: SearchEntityType.Loop,
  ceilingRaise: /ISS-9938: more than 2 search_document loop rows/,
  seedSource: (client, organizationId, status) =>
    seedLoop(client, organizationId, { status }),
  sourceStatus: LoopStatus.COMPLETED,
  driftedStatus: LoopStatus.RUNNING,
  aheadStatus: LoopStatus.FAILED,
};

const CORPUS_PAIRS: readonly { corpus: Corpus; other: Corpus }[] = [
  { corpus: DOCUMENT_CORPUS, other: LOOP_CORPUS },
  { corpus: LOOP_CORPUS, other: DOCUMENT_CORPUS },
];

const BLOCKED_POLL_ATTEMPTS = 300;
const BLOCKED_POLL_INTERVAL_MS = 20;

describe.skipIf(!DATABASE_URL)("ISS-9938 search_document status repair", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  beforeEach(async () => {
    await client.query("BEGIN");
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  for (const { corpus, other } of CORPUS_PAIRS) {
    describe(corpus.label, () => {
      it("re-syncs the drifted rows and leaves every other row alone", async () => {
        const organizationId = await seedOrganization(client);
        const otherOrganizationId = await seedOrganization(client);

        const drifted = await seedProjected(client, corpus, organizationId, {
          sourceStatus: corpus.sourceStatus,
          projectedStatus: corpus.driftedStatus,
        });
        const neverProjected = await seedProjected(
          client,
          corpus,
          organizationId,
          { sourceStatus: corpus.sourceStatus, projectedStatus: null }
        );
        const inStep = await seedProjected(client, corpus, organizationId, {
          sourceStatus: corpus.sourceStatus,
          projectedStatus: corpus.sourceStatus,
        });
        const crossOrg = await seedProjectionRow(client, otherOrganizationId, {
          entityType: corpus.entityType,
          entityId: drifted.sourceId,
          status: corpus.driftedStatus,
        });
        const otherCorpusRow = await seedProjected(
          client,
          other,
          organizationId,
          {
            sourceStatus: other.sourceStatus,
            projectedStatus: other.driftedStatus,
          }
        );
        const inStepBefore = await readProjection(client, inStep.rowId);

        await client.query(shippedMigrationSql(corpus.migration));

        expect(await readProjectedStatus(client, drifted.rowId)).toBe(
          corpus.sourceStatus
        );
        expect(await readProjectedStatus(client, neverProjected.rowId)).toBe(
          corpus.sourceStatus
        );
        expect((await readProjection(client, inStep.rowId)).ctid).toBe(
          inStepBefore.ctid
        );
        expect(await readProjectedStatus(client, crossOrg)).toBe(
          corpus.driftedStatus
        );
        expect(await readProjectedStatus(client, otherCorpusRow.rowId)).toBe(
          other.driftedStatus
        );
      });

      it("leaves updated_at alone", async () => {
        const organizationId = await seedOrganization(client);
        const drifted = await seedProjected(client, corpus, organizationId, {
          sourceStatus: corpus.sourceStatus,
          projectedStatus: corpus.driftedStatus,
        });
        const before = await readProjection(client, drifted.rowId);

        await client.query(shippedMigrationSql(corpus.migration));

        const after = await readProjection(client, drifted.rowId);
        expect(after.status).toBe(corpus.sourceStatus);
        expect(after.updatedAt).toEqual(before.updatedAt);
      });

      it("is idempotent — a second run rewrites nothing", async () => {
        const organizationId = await seedOrganization(client);
        const drifted = await seedProjected(client, corpus, organizationId, {
          sourceStatus: corpus.sourceStatus,
          projectedStatus: corpus.driftedStatus,
        });

        await client.query(shippedMigrationSql(corpus.migration));
        const afterFirst = await readProjection(client, drifted.rowId);
        await client.query(shippedMigrationSql(corpus.migration));
        const afterSecond = await readProjection(client, drifted.rowId);

        expect(afterFirst.status).toBe(corpus.sourceStatus);
        expect(afterSecond.ctid).toBe(afterFirst.ctid);
      });

      it("aborts above the ceiling and commits nothing", async () => {
        const organizationId = await seedOrganization(client);
        const rows: string[] = [];
        for (let seeded = 0; seeded <= TEST_CEILING; seeded += 1) {
          const drifted = await seedProjected(client, corpus, organizationId, {
            sourceStatus: corpus.sourceStatus,
            projectedStatus: corpus.driftedStatus,
          });
          rows.push(drifted.rowId);
        }

        await client.query("SAVEPOINT before_ceiling");
        await expect(
          client.query(migrationWithCeiling(corpus.migration, TEST_CEILING))
        ).rejects.toThrow(corpus.ceilingRaise);
        await client.query("ROLLBACK TO SAVEPOINT before_ceiling");

        for (const row of rows) {
          expect(await readProjectedStatus(client, row)).toBe(
            corpus.driftedStatus
          );
        }
      });

      it("repairs a population sitting exactly ON the ceiling", async () => {
        const organizationId = await seedOrganization(client);
        await client.query(shippedMigrationSql(corpus.migration));

        const rows: string[] = [];
        for (let seeded = 0; seeded < TEST_CEILING; seeded += 1) {
          const drifted = await seedProjected(client, corpus, organizationId, {
            sourceStatus: corpus.sourceStatus,
            projectedStatus: corpus.driftedStatus,
          });
          rows.push(drifted.rowId);
        }

        await client.query(
          migrationWithCeiling(corpus.migration, TEST_CEILING)
        );

        for (const row of rows) {
          expect(await readProjectedStatus(client, row)).toBe(
            corpus.sourceStatus
          );
        }
      });
    });
  }

  it("leaves a session's projection row alone, though its entity_id is an artifact id", async () => {
    const organizationId = await seedOrganization(client);
    const sessionId = await seedArtifact(client, organizationId, {
      type: ArtifactType.SESSION,
      status: SESSION_STATUS.ACTIVE,
    });
    const sessionRow = await seedProjectionRow(client, organizationId, {
      entityType: SearchEntityType.AgentSession,
      entityId: sessionId,
      status: null,
    });

    await client.query(shippedMigrationSql(DOCUMENT_MIGRATION));

    expect(await readProjectedStatus(client, sessionRow)).toBeNull();
  });
});

describe.skipIf(!DATABASE_URL)(
  "ISS-9938 status repair beside a concurrent trigger write",
  () => {
    for (const { corpus } of CORPUS_PAIRS) {
      describe(corpus.label, () => {
        let fixture: Client;
        let blocker: Client;
        let runner: Client;
        let organizationId: string;

        beforeEach(async () => {
          fixture = new Client({ connectionString: DATABASE_URL });
          blocker = new Client({ connectionString: DATABASE_URL });
          runner = new Client({ connectionString: DATABASE_URL });
          await fixture.connect();
          await blocker.connect();
          await runner.connect();
          await runner.query("BEGIN");
          organizationId = await seedOrganization(fixture);
        });

        afterEach(async () => {
          await blocker.end();
          await runner.end();
          await deleteOrganization(fixture, organizationId);
          await fixture.end();
        });

        it("skips a row whose status changed since the snapshot", async () => {
          const drifted = await seedProjected(fixture, corpus, organizationId, {
            sourceStatus: corpus.sourceStatus,
            projectedStatus: corpus.driftedStatus,
          });

          await blocker.query("BEGIN");
          await blocker.query(
            'UPDATE "search_document" SET "status" = $2 WHERE "id" = $1',
            [drifted.rowId, corpus.aheadStatus]
          );

          const runnerPid = await backendPid(runner);
          const running = runner.query(shippedMigrationSql(corpus.migration));
          await waitUntilBlocked(fixture, runnerPid);
          await blocker.query("COMMIT");
          await running;

          expect(await readProjectedStatus(runner, drifted.rowId)).toBe(
            corpus.aheadStatus
          );
        });
      });
    }
  }
);

async function seedProjected(
  client: Client,
  corpus: Corpus,
  organizationId: string,
  values: { sourceStatus: string; projectedStatus: string | null }
): Promise<{ sourceId: string; rowId: string }> {
  const sourceId = await corpus.seedSource(
    client,
    organizationId,
    values.sourceStatus
  );
  const rowId = await seedProjectionRow(client, organizationId, {
    entityType: corpus.entityType,
    entityId: sourceId,
    status: values.projectedStatus,
  });
  return { sourceId, rowId };
}

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ pid: number }>(
    "SELECT pg_backend_pid() AS pid"
  );
  return result.rows[0].pid;
}

async function waitUntilBlocked(observer: Client, pid: number): Promise<void> {
  for (let attempt = 0; attempt < BLOCKED_POLL_ATTEMPTS; attempt += 1) {
    const blocked = await observer.query(
      "SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted",
      [pid]
    );
    if ((blocked.rowCount ?? 0) > 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, BLOCKED_POLL_INTERVAL_MS);
    });
  }
  throw new Error(
    `backend ${pid} never blocked on the fixture row's lock after ${BLOCKED_POLL_ATTEMPTS} attempts`
  );
}
