import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { isHeadlessSession } from "@repo/lib/session-trace/headless";
import { describe, expect, it } from "vitest";
import { insightsService } from "@/app/insights/service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const NOW = new Date("2026-06-15T12:00:00.000Z");
const SESSION_STARTED_AT = new Date("2026-06-10T09:00:00.000Z");
const SESSION_UPDATED_AT = new Date("2026-06-10T13:00:00.000Z");
const DAY = "2026-06-10";

const TRANSACTION_OPTIONS = { maxWait: 5000, timeout: 20_000 };

type ParityCase = {
  id: string;
  hour: number;
  entrypoint: string | null;
  permissionMode: string | null;
  headless: boolean;
  why: string;
};

const CASES: readonly ParityCase[] = [
  {
    id: "sdk-cli-bypass",
    hour: 1,
    entrypoint: "sdk-cli",
    permissionMode: "bypassPermissions",
    headless: true,
    why: "the produce-loop shape: both legs fire",
  },
  {
    id: "sdk-ts-plain",
    hour: 2,
    entrypoint: "sdk-ts",
    permissionMode: null,
    headless: true,
    why: "the `sdk-` PREFIX leg alone, with no permission mode to carry it",
  },
  {
    id: "codex-exec",
    hour: 3,
    entrypoint: "codex_exec",
    permissionMode: null,
    headless: true,
    why: "the `exec` TOKEN leg alone",
  },
  {
    id: "cli-bypass",
    hour: 4,
    entrypoint: "cli",
    permissionMode: "bypassPermissions",
    headless: true,
    why: "the PERMISSION leg alone — the disjunct whose deletion left apps/api green",
  },
  {
    id: "codex-sdk-ts",
    hour: 5,
    entrypoint: "codex_sdk_ts",
    permissionMode: null,
    headless: false,
    why: "the IDE transport carries `sdk` but is a person typing (golden f04610b7)",
  },
  {
    id: "sdk-no-hyphen",
    hour: 6,
    entrypoint: "sdkcli",
    permissionMode: null,
    headless: false,
    why: "`sdk-` is a hyphenated prefix rule, NOT the `LIKE 'sdk%'` it once drifted to",
  },
  {
    id: "sdk-not-at-the-start",
    hour: 7,
    entrypoint: "codex-sdk-ts",
    permissionMode: null,
    headless: false,
    why: "contains `sdk-` without STARTING with it — the desktop rule is startsWith, so an unanchored cloud LIKE diverges on exactly this shape",
  },
  {
    id: "cli-default",
    hour: 8,
    entrypoint: "cli",
    permissionMode: "default",
    headless: false,
    why: "the plain interactive session, stating a non-automation permission mode",
  },
  {
    id: "opencode-plain",
    hour: 9,
    entrypoint: "opencode",
    permissionMode: null,
    headless: false,
    why: "the largest single population in the live corpus, interactive",
  },
  {
    id: "no-signals",
    hour: 10,
    entrypoint: null,
    permissionMode: null,
    headless: false,
    why: "absent signals are positive-evidence-only: a NULL predicate is never headless",
  },
  {
    id: "sdk-uppercase",
    hour: 11,
    entrypoint: "SDK-TS",
    permissionMode: null,
    headless: true,
    why: "the entrypoint rule is case-INSENSITIVE — cloud spells that `lower()`, desktop `toLowerCase()`, and the corpus really does stamp capitals (`Codex Desktop`)",
  },
  {
    id: "exec-not-at-the-end",
    hour: 12,
    entrypoint: "codex_exec_worker",
    permissionMode: null,
    headless: true,
    why: "the token rule is an unanchored `includes`, so a cloud LIKE pinned to either end diverges on a value carrying content AFTER the token",
  },
  {
    id: "bypass-wrong-case",
    hour: 13,
    entrypoint: "cli",
    permissionMode: "BypassPermissions",
    headless: false,
    why: "the PERMISSION leg is exact-match on BOTH sides (SQL `=`, JS `includes`) — unlike the entrypoint leg it does NOT fold case",
  },
];

async function createComputeTarget(organizationId: string, userId: string) {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: "headless-parity-machine",
        organizationId,
        platform: "darwin",
        userId,
      },
      select: { id: true },
    })
  );
  return target.id;
}

async function seedCase(
  scope: {
    organizationId: string;
    projectId: string;
    userId: string;
    computeTargetId: string;
  },
  entry: ParityCase
) {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        createdById: scope.userId,
        name: `Headless parity — ${entry.id}`,
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        status: SESSION_STATUS.INACTIVE,
        type: ArtifactType.SESSION,
      },
      select: { id: true },
    })
  );
  const metadata: Record<string, unknown> = {
    messages: [
      {
        role: "human",
        timestamp: `${DAY}T${String(entry.hour).padStart(2, "0")}:00:00.000Z`,
      },
    ],
  };
  if (entry.entrypoint !== null) {
    metadata.entrypoint = entry.entrypoint;
  }
  if (entry.permissionMode !== null) {
    metadata.permissionMode = entry.permissionMode;
  }
  await withDb((db) =>
    db.sessionDetail.create({
      data: {
        organizationId: scope.organizationId,
        artifactId: artifact.id,
        computeTargetId: scope.computeTargetId,
        externalSessionId: `session-${entry.id}-${artifact.id}`,
        harness: "claude",
        model: "claude-opus-4",
        sessionStartedAt: SESSION_STARTED_AT,
        lastActivityAt: SESSION_STARTED_AT,
        sessionUpdatedAt: SESSION_UPDATED_AT,
        metadata: metadata as Prisma.InputJsonValue,
      },
    })
  );
}

async function seedScope() {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const computeTargetId = await createComputeTarget(organizationId, user.id);
  return { organizationId, projectId, userId: user.id, computeTargetId };
}

async function seedAllAndReadCells() {
  const scope = await seedScope();
  for (const entry of CASES) {
    await seedCase(scope, entry);
  }
  const result = await insightsService.getUtilization(
    {
      organizationId: scope.organizationId,
      userId: scope.userId,
      scope: InsightsScope.Org,
      timeZone: "UTC",
    },
    InsightsPeriod.Month,
    NOW
  );
  const cells = (result.charts.activityHeatmap?.cells ?? []).filter(
    (cell) => cell.day === DAY
  );
  return new Map(cells.map((cell) => [cell.hour, cell]));
}

function cloudAnswers(
  cellsByHour: Map<number, { human: number; agent: number }>
): { id: string; counted: number; headless: boolean }[] {
  return CASES.map((entry) => {
    const cell = cellsByHour.get(entry.hour);
    const human = cell?.human ?? 0;
    const agent = cell?.agent ?? 0;
    return { id: entry.id, counted: human + agent, headless: agent === 1 };
  });
}

describe.skipIf(!hasDatabase)(
  "cloud headlessSessionSql mirrors the desktop isHeadlessSession SSOT (ISS-7803)",
  () => {
    it("classifies every seeded session exactly as the expectation table says", async () => {
      await autoRollbackTransaction(async () => {
        const cellsByHour = await seedAllAndReadCells();

        for (const entry of CASES) {
          const cell = cellsByHour.get(entry.hour);
          expect(cell?.human, `${entry.id}: ${entry.why}`).toBe(
            entry.headless ? 0 : 1
          );
          expect(cell?.agent, `${entry.id}: ${entry.why}`).toBe(
            entry.headless ? 1 : 0
          );
        }
      }, TRANSACTION_OPTIONS);
    });

    it("agrees with the desktop predicate row for row on the same input set", async () => {
      await autoRollbackTransaction(async () => {
        const cellsByHour = await seedAllAndReadCells();

        const cloud = cloudAnswers(cellsByHour);
        const desktop = CASES.map((entry) => ({
          id: entry.id,
          counted: 1,
          headless: isHeadlessSession({
            entrypoint: entry.entrypoint,
            permissionMode: entry.permissionMode,
          }),
        }));

        expect(cloud).toEqual(desktop);
      }, TRANSACTION_OPTIONS);
    });

    it("covers every leg of the predicate the cloud query implements", () => {
      const entrypointOnly = CASES.filter(
        (entry) => entry.headless && entry.permissionMode === null
      ).map((entry) => entry.entrypoint);
      expect(entrypointOnly).toContain("sdk-ts");
      expect(entrypointOnly).toContain("codex_exec");
      expect(entrypointOnly).toContain("SDK-TS");
      expect(entrypointOnly).toContain("codex_exec_worker");

      const permissionOnly = CASES.filter(
        (entry) => entry.headless && entry.entrypoint === "cli"
      );
      expect(permissionOnly).toHaveLength(1);
      expect(permissionOnly[0]?.permissionMode).toBe("bypassPermissions");

      const permissionWrongCase = CASES.filter(
        (entry) => entry.permissionMode === "BypassPermissions"
      );
      expect(permissionWrongCase).toHaveLength(1);
      expect(permissionWrongCase[0]?.headless).toBe(false);

      const interactive = CASES.filter((entry) => !entry.headless).map(
        (entry) => entry.entrypoint
      );
      expect(interactive).toContain("codex_sdk_ts");
      expect(interactive).toContain("sdkcli");
      expect(interactive).toContain("codex-sdk-ts");

      expect(new Set(CASES.map((entry) => entry.hour)).size).toBe(CASES.length);
    });
  }
);
