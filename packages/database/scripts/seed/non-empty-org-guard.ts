import type { PrismaClient } from "../../generated/client";
import { deterministicUuid } from "./helpers";
import { pullRequestCommentProofArtifactId } from "./pull-request-comment-proof-identity";
import { seedStorybookStoryArtifactId } from "./storybook-story-identity";

const SCALED_SEED_PROJECT_SLUG_PATTERN = /^scaled-seed-project-(\d+)$/;
const SEED_OWNED_SAMPLE_LIMIT = 500;
const SCALED_SEED_DOCUMENT_SLUG_PATTERN = /^scaled-seed-document-(\d+)$/;
const SEED_DOCUMENT_SLUG_PATTERN = /^seed-doc-(.+)$/;
const SEED_FEATURE_SLUG_PATTERN = /^seed-feature-(.+)$/;
const SEED_TEMPLATE_SLUG_PATTERN = /^seed-template-(.+)$/;
const SLUG_TOKEN_SEPARATOR_PATTERN = /-/g;
const ORG_SLUG_PREFIX_LENGTH = 8;
const SEED_COMMENT_TEXT_PATTERN =
  /^(Seed |Scaled seed comment |Initial feedback on this document\.|Follow-up: looks good after review\.|Liveblocks collaborative comment\.|Resolved the concern mentioned above\.|GitHub PR review comment )/;
const SEED_CUSTOM_FIELD_NAMES = new Set([
  "Notes",
  "Story Points",
  "Team",
  "Labels",
  "Target Date",
  "Reviewers",
  "Parent Issue",
  "Related Work",
]);

export const SeedOrgPreflightStatus = {
  Clean: "clean",
  SeedOwned: "seed-owned",
  Conflicted: "conflicted",
} as const;
export type SeedOrgPreflightStatus =
  (typeof SeedOrgPreflightStatus)[keyof typeof SeedOrgPreflightStatus];

export type OrgConflictResult = {
  conflicts: string[];
  seedOwnedRows: string[];
  status: SeedOrgPreflightStatus;
};

type SeedOwnedRow = {
  id: string;
  slug?: string | null;
};

type SeedOwnedNamedRow = {
  id: string;
  name?: string | null;
};

type SeedOwnedTextRow = {
  id: string;
  plainText?: string | null;
};

function formatRowCount(label: string, count: number): string {
  return `${label} (${count} ${count === 1 ? "row" : "rows"})`;
}

export async function detectOrgConflicts(
  prisma: PrismaClient,
  organizationId: string
): Promise<OrgConflictResult> {
  const [
    existingGitHubInstallation,
    existingLinearIntegration,
    existingSlackIntegration,
    projectCount,
    teamCount,
    projects,
    teams,
    artifactCount,
    artifacts,
    commentCount,
    comments,
    customFieldCount,
    customFields,
  ] = await Promise.all([
    prisma.gitHubInstallation.findUnique({
      where: { organizationId },
      select: { id: true },
    }),
    prisma.linearIntegration.findUnique({
      where: { organizationId },
      select: { id: true },
    }),
    prisma.slackIntegration.findUnique({
      where: { organizationId },
      select: { id: true },
    }),
    prisma.project.count({ where: { organizationId } }),
    prisma.team.count({ where: { organizationId } }),
    prisma.project.findMany({
      where: { organizationId },
      select: { id: true, slug: true },
    }),
    prisma.team.findMany({
      where: { organizationId },
      select: { id: true, slug: true },
    }),
    prisma.artifact.count({ where: { organizationId } }),
    prisma.artifact.findMany({
      where: { organizationId },
      select: { id: true, slug: true },
      take: SEED_OWNED_SAMPLE_LIMIT,
    }),
    prisma.comment.count({
      where: { thread: { organizationId } },
    }),
    prisma.comment.findMany({
      where: { thread: { organizationId } },
      select: { id: true, plainText: true },
      take: SEED_OWNED_SAMPLE_LIMIT,
    }),
    prisma.customField.count({ where: { organizationId } }),
    prisma.customField.findMany({
      where: { organizationId },
      select: { id: true, name: true },
    }),
  ]);

  const conflicts: string[] = [];
  const seedOwnedRows: string[] = [];

  recordOnePerOrgRow({
    existing: existingGitHubInstallation,
    expectedId: deterministicUuid(`github-installation:${organizationId}:seed`),
    seedOwnedRows,
    conflicts,
    seedOwnedLabel: "GitHubInstallation (seed-owned)",
    conflictLabel: "GitHubInstallation (one per org)",
  });
  recordOnePerOrgRow({
    existing: existingLinearIntegration,
    expectedId: deterministicUuid(`linear-integration:${organizationId}:seed`),
    seedOwnedRows,
    conflicts,
    seedOwnedLabel: "LinearIntegration (seed-owned)",
    conflictLabel: "LinearIntegration (one per org)",
  });
  recordOnePerOrgRow({
    existing: existingSlackIntegration,
    expectedId: deterministicUuid(`slack-integration:${organizationId}:seed`),
    seedOwnedRows,
    conflicts,
    seedOwnedLabel: "SlackIntegration (seed-owned)",
    conflictLabel: "SlackIntegration (one per org)",
  });
  recordCountedRows({
    label: "Project",
    count: projectCount,
    isSeedOwned: areSeedOwnedProjects(projects, projectCount, organizationId),
    seedOwnedRows,
    conflicts,
  });
  recordCountedRows({
    label: "Team",
    count: teamCount,
    isSeedOwned: areSeedOwnedTeams(teams, teamCount, organizationId),
    seedOwnedRows,
    conflicts,
  });
  recordCountedRows({
    label: "Artifact",
    count: artifactCount,
    isSeedOwned: areSeedOwnedArtifacts(
      artifacts,
      artifactCount,
      organizationId
    ),
    seedOwnedRows,
    conflicts,
  });
  recordCountedRows({
    label: "Comment",
    count: commentCount,
    isSeedOwned: areSeedOwnedComments(comments, commentCount),
    seedOwnedRows,
    conflicts,
  });
  recordCountedRows({
    label: "CustomField",
    count: customFieldCount,
    isSeedOwned: areSeedOwnedCustomFields(customFields, customFieldCount),
    seedOwnedRows,
    conflicts,
  });

  let status: SeedOrgPreflightStatus = SeedOrgPreflightStatus.Clean;
  if (conflicts.length > 0) {
    status = SeedOrgPreflightStatus.Conflicted;
  } else if (seedOwnedRows.length > 0) {
    status = SeedOrgPreflightStatus.SeedOwned;
  }

  return { conflicts, seedOwnedRows, status };
}

function recordOnePerOrgRow({
  existing,
  expectedId,
  seedOwnedRows,
  conflicts,
  seedOwnedLabel,
  conflictLabel,
}: {
  existing: { id: string } | null;
  expectedId: string;
  seedOwnedRows: string[];
  conflicts: string[];
  seedOwnedLabel: string;
  conflictLabel: string;
}) {
  if (!existing) {
    return;
  }
  if (existing.id === expectedId) {
    seedOwnedRows.push(seedOwnedLabel);
    return;
  }
  conflicts.push(conflictLabel);
}

function recordCountedRows({
  label,
  count,
  isSeedOwned,
  seedOwnedRows,
  conflicts,
}: {
  label: string;
  count: number;
  isSeedOwned: boolean;
  seedOwnedRows: string[];
  conflicts: string[];
}) {
  if (count === 0) {
    return;
  }
  const description = formatRowCount(label, count);
  if (isSeedOwned) {
    seedOwnedRows.push(description);
    return;
  }
  conflicts.push(description);
}

function areSeedOwnedTeams(
  rows: readonly SeedOwnedRow[],
  count: number,
  organizationId: string
): boolean {
  return (
    rows.length === count &&
    rows.length === 1 &&
    rows[0]?.id === deterministicUuid(`team:${organizationId}:default`) &&
    rows[0]?.slug === "default"
  );
}

function areSeedOwnedProjects(
  rows: readonly SeedOwnedRow[],
  count: number,
  organizationId: string
): boolean {
  return (
    rows.length === count &&
    rows.every((row) => {
      if (!row.slug) {
        return false;
      }
      return row.id === expectedProjectId(row.slug, organizationId);
    })
  );
}

function expectedProjectId(slug: string, organizationId: string): string {
  if (slug === "platform-foundation") {
    return deterministicUuid(`project:${organizationId}:platform-foundation`);
  }
  if (slug === "developer-experience") {
    return deterministicUuid(`project:${organizationId}:developer-experience`);
  }
  const scaledMatch = SCALED_SEED_PROJECT_SLUG_PATTERN.exec(slug);
  if (scaledMatch) {
    return deterministicUuid(
      `project:${organizationId}:scaled-${scaledMatch[1]}`
    );
  }
  return "";
}

function areSeedOwnedArtifacts(
  rows: readonly SeedOwnedRow[],
  count: number,
  organizationId: string
): boolean {
  return (
    rows.length === count &&
    rows.every((row) => {
      if (!row.slug) {
        return row.id === seedStorybookStoryArtifactId(organizationId);
      }
      return row.id === expectedArtifactId(row.slug, organizationId);
    })
  );
}

function expectedArtifactId(slug: string, organizationId: string): string {
  const documentMatch = SEED_DOCUMENT_SLUG_PATTERN.exec(slug);
  if (documentMatch) {
    return deterministicUuid(
      `artifact:document:${organizationId}:status-${toKeyToken(documentMatch[1])}`
    );
  }
  const featureMatch = SEED_FEATURE_SLUG_PATTERN.exec(slug);
  if (featureMatch) {
    return deterministicUuid(
      `artifact:feature:${organizationId}:status-${toKeyToken(featureMatch[1])}`
    );
  }
  const templateMatch = SEED_TEMPLATE_SLUG_PATTERN.exec(slug);
  if (templateMatch) {
    return deterministicUuid(
      `artifact:template:${organizationId}:${toKeyToken(templateMatch[1])}`
    );
  }
  const scaledMatch = SCALED_SEED_DOCUMENT_SLUG_PATTERN.exec(slug);
  if (scaledMatch) {
    return deterministicUuid(
      `artifact:document:${organizationId}:scaled-${scaledMatch[1]}`
    );
  }
  return expectedSingletonArtifactId(slug, organizationId);
}

function expectedSingletonArtifactId(
  slug: string,
  organizationId: string
): string {
  const orgPrefix = organizationId.slice(0, ORG_SLUG_PREFIX_LENGTH);
  if (slug === `seed-collaborator-branch-${orgPrefix}`) {
    return deterministicUuid(
      `artifact:branch:${organizationId}:collaborator-fixture`
    );
  }
  if (slug === `seed-collaborator-session-${orgPrefix}`) {
    return deterministicUuid(
      `artifact:session:${organizationId}:collaborator-fixture`
    );
  }
  if (slug === `seed-pr-state-open-${orgPrefix}`) {
    return deterministicUuid(`artifact:branch:${organizationId}:pr-state-open`);
  }
  if (slug === `seed-pr-state-session-${orgPrefix}`) {
    return deterministicUuid(
      `artifact:session:${organizationId}:pr-state-fixture`
    );
  }
  if (slug === `seed-branch-${orgPrefix}`) {
    return deterministicUuid(
      `artifact:branch:${organizationId}:seed-feature-branch`
    );
  }
  if (slug === `seed-deployment-${orgPrefix}`) {
    return deterministicUuid(
      `artifact:deployment:${organizationId}:seed-preview`
    );
  }
  if (slug === `seed-session-${orgPrefix}`) {
    return deterministicUuid(`artifact:session:${organizationId}:seed-session`);
  }
  return pullRequestCommentProofArtifactId(slug, organizationId) ?? "";
}

function toKeyToken(slugToken: string | undefined): string {
  return (slugToken ?? "").replace(SLUG_TOKEN_SEPARATOR_PATTERN, "_");
}

function areSeedOwnedComments(
  rows: readonly SeedOwnedTextRow[],
  count: number
): boolean {
  return (
    rows.length === count &&
    rows.every((row) => SEED_COMMENT_TEXT_PATTERN.test(row.plainText ?? ""))
  );
}

function areSeedOwnedCustomFields(
  rows: readonly SeedOwnedNamedRow[],
  count: number
): boolean {
  return (
    rows.length === count &&
    rows.every((row) => SEED_CUSTOM_FIELD_NAMES.has(row.name ?? ""))
  );
}
