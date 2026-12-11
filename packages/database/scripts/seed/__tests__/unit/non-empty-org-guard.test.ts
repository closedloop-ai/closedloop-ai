import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deterministicUuid } from "../../helpers";
import {
  detectOrgConflicts,
  SeedOrgPreflightStatus,
} from "../../non-empty-org-guard";
import { BASELINE_ORG_ID } from "../fixtures/baseline-org";
import {
  buildEmptyOrgMock,
  buildFullyConflictedOrgMock,
  buildSeedOwnedOrgMock,
} from "../fixtures/org-guard-mocks";
import {
  artifactRow,
  gitHubInstallationRow,
  linearIntegrationRow,
  projectRow,
  slackIntegrationRow,
} from "../fixtures/org-guard-rows";

describe("detectOrgConflicts — clean org (no existing data)", () => {
  it("returns an empty conflicts array when no integrations or entities exist", async () => {
    const prisma = buildEmptyOrgMock();
    const result = await detectOrgConflicts(prisma, BASELINE_ORG_ID);
    expect(result.conflicts).toHaveLength(0);
    expect(result.seedOwnedRows).toHaveLength(0);
    expect(result.status).toBe(SeedOrgPreflightStatus.Clean);
  });

  it("passes organizationId to all 6 model queries", async () => {
    const prisma = buildEmptyOrgMock();

    await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(prisma.gitHubInstallation.findUnique).toHaveBeenCalledWith({
      where: { organizationId: BASELINE_ORG_ID },
      select: { id: true },
    });
    expect(prisma.linearIntegration.findUnique).toHaveBeenCalledWith({
      where: { organizationId: BASELINE_ORG_ID },
      select: { id: true },
    });
    expect(prisma.slackIntegration.findUnique).toHaveBeenCalledWith({
      where: { organizationId: BASELINE_ORG_ID },
      select: { id: true },
    });
    expect(prisma.project.count).toHaveBeenCalledWith({
      where: { organizationId: BASELINE_ORG_ID },
    });
    expect(prisma.team.count).toHaveBeenCalledWith({
      where: { organizationId: BASELINE_ORG_ID },
    });
    expect(prisma.comment.findMany).toHaveBeenCalledWith({
      where: { thread: { organizationId: BASELINE_ORG_ID } },
      select: { id: true, plainText: true },
      take: 500,
    });
  });
});

describe("detectOrgConflicts — seed-owned idempotent org", () => {
  it("classifies deterministic seed rows as idempotent instead of conflicts", async () => {
    const prisma = buildSeedOwnedOrgMock();
    const result = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(result.conflicts).toHaveLength(0);
    expect(result.seedOwnedRows).toEqual([
      "GitHubInstallation (seed-owned)",
      "SlackIntegration (seed-owned)",
      "Project (2 rows)",
      "Team (1 row)",
      "Artifact (5 rows)",
      "Comment (5 rows)",
      "CustomField (1 row)",
    ]);
    expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
  });

  it("fails closed when seed-owned rows are mixed with a foreign row", async () => {
    const prisma = buildSeedOwnedOrgMock();
    prisma.project.findMany.mockResolvedValue([
      projectRow({
        id: deterministicUuid(`project:${BASELINE_ORG_ID}:platform-foundation`),
        slug: "platform-foundation",
      }),
      projectRow({ id: "foreign-project-id", slug: "customer-project" }),
    ]);

    const result = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(result.conflicts).toContain("Project (2 rows)");
    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("fails closed when a foreign artifact is mixed into a seed-owned org", async () => {
    const prisma = buildSeedOwnedOrgMock();
    prisma.artifact.count.mockResolvedValue(2);
    prisma.artifact.findMany.mockResolvedValue([
      artifactRow({
        id: deterministicUuid(`artifact:document:${BASELINE_ORG_ID}:prd`),
        slug: "seed-doc-prd-001",
      }),
      artifactRow({ id: "foreign-artifact-id", slug: "customer-artifact" }),
    ]);

    const result = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(result.conflicts).toContain("Artifact (2 rows)");
    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("fails closed when bounded seed-owned sampling cannot prove every artifact row", async () => {
    const prisma = buildSeedOwnedOrgMock();
    prisma.artifact.count.mockResolvedValue(501);
    prisma.artifact.findMany.mockResolvedValue([
      artifactRow({
        id: deterministicUuid(`artifact:document:${BASELINE_ORG_ID}:prd`),
        slug: "seed-doc-prd-001",
      }),
    ]);

    const result = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(prisma.artifact.findMany).toHaveBeenCalledWith({
      where: { organizationId: BASELINE_ORG_ID },
      select: { id: true, slug: true },
      take: 500,
    });
    expect(result.conflicts).toContain("Artifact (501 rows)");
    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });
});

describe("detectOrgConflicts — non-empty org without SEED_FORCE_OVERWRITE", () => {
  beforeEach(() => {
    delete process.env.SEED_FORCE_OVERWRITE;
  });

  it("returns a non-empty conflicts array when all 6 models have data", async () => {
    const prisma = buildFullyConflictedOrgMock();
    const result = await detectOrgConflicts(prisma, BASELINE_ORG_ID);
    expect(result.conflicts.length).toBeGreaterThan(0);
  });

  it("includes all 6 conflict descriptions when all models are populated", async () => {
    const prisma = buildFullyConflictedOrgMock();
    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toContain("GitHubInstallation (one per org)");
    expect(conflicts).toContain("LinearIntegration (one per org)");
    expect(conflicts).toContain("SlackIntegration (one per org)");
    expect(conflicts.some((c) => c.startsWith("Project ("))).toBe(true);
    expect(conflicts.some((c) => c.startsWith("Team ("))).toBe(true);
  });
});

describe("detectOrgConflicts — non-empty org WITH SEED_FORCE_OVERWRITE=1", () => {
  beforeEach(() => {
    process.env.SEED_FORCE_OVERWRITE = "1";
  });

  afterEach(() => {
    delete process.env.SEED_FORCE_OVERWRITE;
  });

  it("still returns the non-empty conflicts array (env-var handling is in caller)", async () => {
    const prisma = buildFullyConflictedOrgMock();
    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);
    expect(conflicts.length).toBeGreaterThan(0);
  });
});

describe("detectOrgConflicts — individual model conflict detection", () => {
  it("detects only GitHubInstallation when it is the sole conflict", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.gitHubInstallation.findUnique.mockResolvedValue(
      gitHubInstallationRow({ id: "gh-install-1" })
    );

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toEqual(["GitHubInstallation (one per org)"]);
  });

  it("detects only LinearIntegration when it is the sole conflict", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.linearIntegration.findUnique.mockResolvedValue(
      linearIntegrationRow({ id: "linear-1" })
    );

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toEqual(["LinearIntegration (one per org)"]);
  });

  it("detects only SlackIntegration when it is the sole conflict", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.slackIntegration.findUnique.mockResolvedValue(
      slackIntegrationRow({ id: "slack-1" })
    );

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toEqual(["SlackIntegration (one per org)"]);
  });

  it("detects only Project rows when they are the sole conflict", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.project.count.mockResolvedValue(2);

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toEqual(["Project (2 rows)"]);
  });

  it("detects only Team rows when they are the sole conflict", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.team.count.mockResolvedValue(1);

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toEqual(["Team (1 row)"]);
  });

  it("conflict descriptions include the actual row count for Project", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.project.count.mockResolvedValue(7);

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toContain("Project (7 rows)");
  });

  it("conflict descriptions include the actual row count for Team", async () => {
    const prisma = buildEmptyOrgMock();
    prisma.team.count.mockResolvedValue(3);

    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts).toContain("Team (3 rows)");
  });
});

describe("detectOrgConflicts — conflict list ordering", () => {
  it("lists conflicts in the canonical order: GitHub, Linear, Slack, Project, Team", async () => {
    const prisma = buildFullyConflictedOrgMock();
    const { conflicts } = await detectOrgConflicts(prisma, BASELINE_ORG_ID);

    expect(conflicts[0]).toBe("GitHubInstallation (one per org)");
    expect(conflicts[1]).toBe("LinearIntegration (one per org)");
    expect(conflicts[2]).toBe("SlackIntegration (one per org)");
    expect(conflicts[3]?.startsWith("Project (")).toBe(true);
    expect(conflicts[4]?.startsWith("Team (")).toBe(true);
  });
});
