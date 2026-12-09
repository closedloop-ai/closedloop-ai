import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSyncFixture,
  overLimitValue,
} from "@/__tests__/support/index-key-poison.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { desktopComponentsSyncService } from "@/app/desktop/components/sync/service";
import { desktopAgentComponentsPayloadSchema } from "@/lib/desktop-agent-sessions-schema";
import {
  hasProjectedIndexKeyShape,
  INDEX_KEY_MAX_BYTES,
  INDEX_KEY_PROJECTED_METRIC,
} from "@/lib/index-key-projection";

const emitTelemetryMetric = vi.hoisted(() => vi.fn());

vi.mock("@repo/observability/telemetry/metrics", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/observability/telemetry/metrics")
  >()),
  emitTelemetryMetric,
}));

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const OVER_LIMIT_KIND = `skill-${overLimitValue("iss-8201-kind")}`;

const organizations = createCommittedTestOrganizationTracker();

function parsePayload(componentKind: string) {
  return desktopAgentComponentsPayloadSchema.safeParse({
    schemaVersion: 1,
    batchId: "9f4b6d21-8c0e-4a13-9b77-2e5c81af0d34",
    syncMode: AgentSessionSyncMode.Incremental,
    componentCount: 1,
    components: [
      {
        externalId: "skill::overlong-identity",
        componentKind,
        harness: "claude-code",
        name: "Overlong identity",
        componentKey: "overlong-identity",
        content: "# overlong identity",
        contentHash: "f".repeat(64),
      },
    ],
  });
}

function readDefinitionVersions(organizationId: string) {
  return withDb((db) =>
    db.definitionVersion.findMany({
      where: { organizationId },
      select: { componentKind: true, definitionHash: true },
    })
  );
}

function readComponents(computeTargetId: string) {
  return withDb((db) =>
    db.agentComponent.findMany({
      where: { computeTargetId },
      select: { componentKind: true, externalComponentId: true, name: true },
    })
  );
}

afterEach(async () => {
  emitTelemetryMetric.mockClear();
  await organizations.cleanup();
});

describeIfDb(
  "ISS-8201 — an over-long ASCII component identity reaches the write path",
  () => {
    it("stores it under a projected key and reports the projection", async () => {
      const organizationId = await organizations.create();
      const fixture = await createSyncFixture(
        organizationId,
        "iss-8201-machine"
      );

      const parsed = parsePayload(OVER_LIMIT_KIND);
      expect(parsed.success).toBe(true);
      if (!parsed.success) {
        return;
      }

      const result = await desktopComponentsSyncService.sync({
        clerkUserId: null,
        computeTargetId: fixture.computeTargetId,
        organizationId: fixture.organizationId,
        userId: fixture.userId,
        payload: parsed.data,
      });

      expect(result.ok).toBe(true);

      const rows = await readComponents(fixture.computeTargetId);
      expect(rows).toHaveLength(1);
      const stored = rows[0];

      expect(stored?.componentKind).not.toBe(OVER_LIMIT_KIND);
      expect(hasProjectedIndexKeyShape(stored?.componentKind ?? "")).toBe(true);
      expect(
        Buffer.byteLength(stored?.componentKind ?? "", "utf8")
      ).toBeLessThanOrEqual(INDEX_KEY_MAX_BYTES);
      expect(stored?.name).toBe("Overlong identity");

      const definitionVersions = await readDefinitionVersions(
        fixture.organizationId
      );
      expect(definitionVersions).toHaveLength(1);
      expect(definitionVersions[0]?.componentKind).toBe(stored?.componentKind);
      expect(definitionVersions[0]?.definitionHash).toBe(
        computeDefinitionHash({
          frontmatter: "",
          body: "# overlong identity",
          kind: OVER_LIMIT_KIND as AgentComponentKind,
        }).definitionHash
      );

      expect(
        emitTelemetryMetric.mock.calls
          .map(([argument]) => argument)
          .filter((argument) => argument?.metric === INDEX_KEY_PROJECTED_METRIC)
      ).toEqual([
        {
          metric: INDEX_KEY_PROJECTED_METRIC,
          organizationId: fixture.organizationId,
          computeTargetId: fixture.computeTargetId,
          count: expect.any(Number),
        },
      ]);
    });

    it("stays silent and stores the identity verbatim when it fits", async () => {
      const organizationId = await organizations.create();
      const fixture = await createSyncFixture(
        organizationId,
        "iss-8201-machine-fitting"
      );

      const parsed = parsePayload("skill");
      expect(parsed.success).toBe(true);
      if (!parsed.success) {
        return;
      }

      const result = await desktopComponentsSyncService.sync({
        clerkUserId: null,
        computeTargetId: fixture.computeTargetId,
        organizationId: fixture.organizationId,
        userId: fixture.userId,
        payload: parsed.data,
      });

      expect(result.ok).toBe(true);
      expect(
        (await readComponents(fixture.computeTargetId))[0]?.componentKind
      ).toBe("skill");
      expect(
        emitTelemetryMetric.mock.calls
          .map(([argument]) => argument)
          .filter((argument) => argument?.metric === INDEX_KEY_PROJECTED_METRIC)
      ).toEqual([]);
    });
  }
);
