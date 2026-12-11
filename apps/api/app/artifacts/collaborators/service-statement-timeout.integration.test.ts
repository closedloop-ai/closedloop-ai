import { randomUUID } from "node:crypto";
import { CollaboratorArtifactType } from "@repo/api/src/types/artifact-collaborators";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { getPrismaRawQuerySqlState } from "@/lib/db-utils";
import { COLLABORATOR_READ_TX_TIMEOUT_MS } from "./read-budget";
import { artifactCollaboratorsService } from "./service";

const budget = vi.hoisted(() => ({ ms: 2000 }));
vi.mock("./read-budget", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  COLLABORATOR_READ_TX_TIMEOUT_MS: budget.ms,
}));

const tracker = createCommittedTestOrganizationTracker();
const QUERY_CANCELED_SQLSTATE = "57014";
const RUNAWAY_SECONDS = (2 * COLLABORATOR_READ_TX_TIMEOUT_MS) / 1000;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13297 collaborator read statement_timeout",
  () => {
    afterEach(async () => {
      vi.restoreAllMocks();
      await tracker.cleanup();
    });

    it("cancels a statement that outlives the read's transaction timeout", async () => {
      expect(COLLABORATOR_READ_TX_TIMEOUT_MS).toBe(budget.ms);
      const organizationId = await tracker.create();
      const observed: { statementTimeoutMs?: number } = {};
      const readBatch = vi
        .spyOn(artifactCollaboratorsService, "readBatch")
        .mockImplementation(async () => {
          const [row] = await withDb(
            (db) =>
              db.$queryRaw<{ setting: string }[]>`
                SELECT setting FROM pg_settings WHERE name = 'statement_timeout'
              `
          );
          observed.statementTimeoutMs = Number(row?.setting);
          await withDb(
            (db) =>
              db.$queryRaw`SELECT 1 AS slept FROM pg_sleep(${RUNAWAY_SECONDS}::float8)`
          );
          return { results: [] };
        });

      const outcome = await artifactCollaboratorsService
        .readBoundedBatch(organizationId, {
          artifactType: CollaboratorArtifactType.Branch,
          artifactIds: [randomUUID()],
        })
        .then(
          (result) => ({ result }),
          (error: unknown) => ({ error })
        );

      expect(readBatch).toHaveBeenCalledTimes(1);
      expect(observed.statementTimeoutMs).toBe(COLLABORATOR_READ_TX_TIMEOUT_MS);
      expect("error" in outcome).toBe(true);
      expect(
        "error" in outcome ? getPrismaRawQuerySqlState(outcome.error) : null
      ).toBe(QUERY_CANCELED_SQLSTATE);
    });
  }
);
