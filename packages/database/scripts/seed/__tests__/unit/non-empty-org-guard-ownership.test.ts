import { describe, expect, it } from "vitest";
import {
  type Artifact,
  ArtifactSubtype,
  type Comment,
  type CustomField,
  DocumentStatus,
  FeatureStatus,
  type PrismaClient,
  type Project,
} from "../../../../generated/client";
import { deterministicUuid } from "../../helpers";
import {
  detectOrgConflicts,
  SeedOrgPreflightStatus,
} from "../../non-empty-org-guard";
import { BASELINE_ORG_ID } from "../fixtures/baseline-org";
import {
  buildSeedOwnedOrgMock,
  type OrgGuardPrismaMock,
  seedBranchArtifactRow,
  seedDeploymentArtifactRow,
  seedDocumentArtifactRow,
  seedFeatureArtifactRow,
  seedScaledDocumentArtifactRow,
  seedSessionArtifactRow,
  seedStorybookStoryArtifactRow,
  seedTemplateArtifactRow,
} from "../fixtures/org-guard-mocks";
import {
  artifactRow,
  commentRow,
  customFieldRow,
  projectRow,
} from "../fixtures/org-guard-rows";

async function detect(prisma: PrismaClient) {
  return await detectOrgConflicts(prisma, BASELINE_ORG_ID);
}

async function withRows<M extends keyof SampledRows>(
  model: M,
  rows: SampledRows[M][],
  count?: number
) {
  const prisma = buildSeedOwnedOrgMock();
  SAMPLE_STUBS[model](prisma, rows, count ?? rows.length);
  return await detect(prisma);
}

describe("seed ownership — projects", () => {
  it("recognises a scaled seed project by its numbered slug", async () => {
    const result = await withRows("project", [
      {
        id: deterministicUuid(`project:${BASELINE_ORG_ID}:scaled-7`),
        slug: "scaled-seed-project-7",
      },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
  });

  it("REFUSES a project row with no slug", async () => {
    const result = await withRows("project", [
      { id: deterministicUuid("whatever"), slug: null },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a seed-looking slug whose id is not the derived one", async () => {
    const result = await withRows("project", [
      {
        id: deterministicUuid("some-other-derivation"),
        slug: "platform-foundation",
      },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a slug that resembles the scaled pattern but does not match it", async () => {
    const result = await withRows("project", [
      {
        id: deterministicUuid(`project:${BASELINE_ORG_ID}:scaled-x`),
        slug: "scaled-seed-project-x",
      },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });
});

describe("seed ownership — artifacts", () => {
  it.each([
    ["document", seedDocumentArtifactRow(DocumentStatus.DRAFT)],
    [
      "document with an underscore status",
      seedDocumentArtifactRow(DocumentStatus.IN_REVIEW),
    ],
    ["feature", seedFeatureArtifactRow(FeatureStatus.IN_PROGRESS)],
    ["template", seedTemplateArtifactRow(ArtifactSubtype.PRD)],
    ["scaled document", seedScaledDocumentArtifactRow(4)],
    ["branch", seedBranchArtifactRow()],
    ["deployment", seedDeploymentArtifactRow()],
    ["session", seedSessionArtifactRow()],
    ["slug-less storybook story", seedStorybookStoryArtifactRow()],
  ])("recognises the seed's own %s artifact", async (_label, row) => {
    const result = await withRows("artifact", [row]);

    expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
  });

  it("REFUSES a slug-less artifact whose id is not the seed story's", async () => {
    const result = await withRows("artifact", [
      { id: deterministicUuid("a"), slug: null },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES an artifact whose slug carries no seed prefix", async () => {
    const result = await withRows("artifact", [
      { id: deterministicUuid("a"), slug: "customer-authored-doc" },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a seed-shaped slug whose id is not the derived one", async () => {
    const result = await withRows("artifact", [
      {
        ...seedDocumentArtifactRow(DocumentStatus.DRAFT),
        id: deterministicUuid("customer-authored-artifact"),
      },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a customer artifact named seed-doc-anything", async () => {
    const result = await withRows("artifact", [
      { id: deterministicUuid("customer-doc"), slug: "seed-doc-anything" },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a singleton slug carrying another org's id prefix", async () => {
    const result = await withRows("artifact", [
      { ...seedBranchArtifactRow(), slug: "seed-branch-deadbeef" },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });
});

describe("seed ownership — artifact id derivation covers every enum member", () => {
  it.each(Object.values(DocumentStatus))(
    "recognises the seed document artifact for DocumentStatus.%s",
    async (status) => {
      const result = await withRows("artifact", [
        seedDocumentArtifactRow(status),
      ]);

      expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
    }
  );

  it.each(Object.values(FeatureStatus))(
    "recognises the seed feature artifact for FeatureStatus.%s",
    async (status) => {
      const result = await withRows("artifact", [
        seedFeatureArtifactRow(status),
      ]);

      expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
    }
  );

  it.each(
    Object.values(ArtifactSubtype).filter(
      (subtype) =>
        subtype !== ArtifactSubtype.TEMPLATE &&
        subtype !== ArtifactSubtype.ISSUE
    )
  )(
    "recognises the seed template artifact for ArtifactSubtype.%s",
    async (subtype) => {
      const result = await withRows("artifact", [
        seedTemplateArtifactRow(subtype),
      ]);

      expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
    }
  );
});

describe("seed ownership — comments", () => {
  it.each([
    "Seed baseline comment",
    "Scaled seed comment 3",
    "Initial feedback on this document.",
    "Follow-up: looks good after review.",
    "Liveblocks collaborative comment.",
    "Resolved the concern mentioned above.",
    "GitHub PR review comment — naming",
  ])("recognises the seed comment text %#", async (plainText) => {
    const result = await withRows("comment", [
      { id: deterministicUuid("c"), plainText },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
  });

  it("REFUSES a comment with null text", async () => {
    const result = await withRows("comment", [
      { id: deterministicUuid("c"), plainText: null },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a genuine user comment", async () => {
    const result = await withRows("comment", [
      { id: deterministicUuid("c"), plainText: "Can we ship this Friday?" },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });
});

describe("seed ownership — custom fields", () => {
  it.each([
    "Notes",
    "Story Points",
    "Team",
    "Labels",
    "Target Date",
    "Reviewers",
    "Parent Issue",
    "Related Work",
  ])("recognises the seed custom field %s", async (name) => {
    const result = await withRows("customField", [
      { id: deterministicUuid("f"), name },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.SeedOwned);
  });

  it("REFUSES a custom field the seed never creates", async () => {
    const result = await withRows("customField", [
      { id: deterministicUuid("f"), name: "Customer Tier" },
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES a custom field with no name", async () => {
    const field: SampledRows["customField"] = {
      id: deterministicUuid("f"),
      name: "",
    };
    const result = await withRows("customField", [
      Object.assign(field, { name: null }),
    ]);

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });
});

describe("seed ownership — row-count agreement", () => {
  it("REFUSES when the sample is shorter than the counted rows", async () => {
    const result = await withRows(
      "customField",
      [{ id: deterministicUuid("f"), name: "Notes" }],
      2
    );

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });

  it("REFUSES when the artifact sample is shorter than the counted rows", async () => {
    const result = await withRows(
      "artifact",
      [seedDocumentArtifactRow(DocumentStatus.DRAFT)],
      2
    );

    expect(result.status).toBe(SeedOrgPreflightStatus.Conflicted);
  });
});

type SampledRows = {
  project: Pick<Project, "id" | "slug">;
  artifact: Pick<Artifact, "id" | "slug">;
  comment: Pick<Comment, "id" | "plainText">;
  customField: Pick<CustomField, "id" | "name">;
};

const SAMPLE_STUBS: {
  [M in keyof SampledRows]: (
    prisma: OrgGuardPrismaMock,
    rows: SampledRows[M][],
    count: number
  ) => void;
} = {
  project: (prisma, rows, count) => {
    prisma.project.findMany.mockResolvedValue(rows.map(projectRow));
    prisma.project.count.mockResolvedValue(count);
  },
  artifact: (prisma, rows, count) => {
    prisma.artifact.findMany.mockResolvedValue(rows.map(artifactRow));
    prisma.artifact.count.mockResolvedValue(count);
  },
  comment: (prisma, rows, count) => {
    prisma.comment.findMany.mockResolvedValue(rows.map(commentRow));
    prisma.comment.count.mockResolvedValue(count);
  },
  customField: (prisma, rows, count) => {
    prisma.customField.findMany.mockResolvedValue(rows.map(customFieldRow));
    prisma.customField.count.mockResolvedValue(count);
  },
};
