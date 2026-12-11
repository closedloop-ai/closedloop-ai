import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installDb } from "@/__tests__/support/agent-sessions/service.test-harness";
import { buildProjectFacetOptions } from "./project-facet-options";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const ORG_ID = "org_1";
const PROJECT_A = "019f8008-1969-74f9-b056-99c13cca9a07";
const PROJECT_B = "019f8008-1969-74f9-b056-99c13cca9a08";
const POPULATION_HARNESS = "codex";
const POPULATION = Prisma.sql`SELECT sd.artifact_id FROM session_detail sd WHERE sd.harness = ${POPULATION_HARNESS}`;

type CountRow = {
  projectId: string;
  projectName: string;
  sessionCount: number;
};

function installProjectDb(options: { counts: CountRow[] }) {
  const queryRaw = vi.fn().mockResolvedValue(options.counts);
  installDb({ $queryRaw: queryRaw });
  return { queryRaw };
}

describe("buildProjectFacetOptions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hands the aggregate exactly the facet's population and the org", async () => {
    const { queryRaw } = installProjectDb({ counts: [] });

    await buildProjectFacetOptions(ORG_ID, POPULATION);

    const [statement] = queryRaw.mock.calls[0] ?? [];
    expect(statement.sql).toContain(POPULATION.sql);
    expect(statement.values).toContain(POPULATION_HARNESS);
    expect(statement.values).toContain(ORG_ID);
  });

  it("issues one aggregate regardless of how many projects are in play", async () => {
    const counts = Array.from({ length: 12 }, (_, index) => ({
      projectId: `019f8008-1969-74f9-b056-99c13cca9a${(index + 10).toString(16).padStart(2, "0")}`,
      projectName: `Project ${index}`,
      sessionCount: 1,
    }));
    const { queryRaw } = installProjectDb({ counts });

    const options = await buildProjectFacetOptions(ORG_ID, POPULATION);

    expect(options).toHaveLength(12);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it("orders by session count descending", async () => {
    installProjectDb({
      counts: [
        {
          projectId: PROJECT_A,
          projectName: "ClosedLoop AI",
          sessionCount: 2,
        },
        { projectId: PROJECT_B, projectName: "Relay Host", sessionCount: 3 },
      ],
    });

    const options = await buildProjectFacetOptions(ORG_ID, POPULATION);

    expect(options.map((option) => option.projectId)).toEqual([
      PROJECT_B,
      PROJECT_A,
    ]);
  });

  it("orders an equal-count tie by project name", async () => {
    installProjectDb({
      counts: [
        { projectId: PROJECT_B, projectName: "Relay Host", sessionCount: 1 },
        {
          projectId: PROJECT_A,
          projectName: "Alpha Symphony",
          sessionCount: 1,
        },
      ],
    });

    const options = await buildProjectFacetOptions(ORG_ID, POPULATION);

    expect(options.map((option) => option.projectName)).toEqual([
      "Alpha Symphony",
      "Relay Host",
    ]);
  });

  it("falls through to projectId when two tied projects share a name", async () => {
    installProjectDb({
      counts: [
        {
          projectId: PROJECT_B,
          projectName: "Duplicate Name",
          sessionCount: 1,
        },
        {
          projectId: PROJECT_A,
          projectName: "Duplicate Name",
          sessionCount: 1,
        },
      ],
    });

    const options = await buildProjectFacetOptions(ORG_ID, POPULATION);

    expect(options.map((option) => option.projectId)).toEqual([
      PROJECT_A,
      PROJECT_B,
    ]);
  });
});
