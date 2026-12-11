import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import {
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tx: vi.fn(),
  ensureDefinitionVersion: vi.fn(),
  recordDefinitionSourceOccurrence: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  emitTelemetryMetric: vi.fn(),
}));

vi.mock("@repo/database", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => ({
    strings: [...strings],
    values,
  });
  const withDb = Object.assign(vi.fn(), { tx: mocks.tx });
  return {
    Prisma: { sql },
    SourceAccessState: { accessible: "accessible" },
    SourceOccurrenceType: {
      local: "local",
      repository: "repository",
      pack: "pack",
    },
    withDb,
  };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: mocks.logWarn },
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));

vi.mock("@/app/definition-registry/service", () => ({
  ensureDefinitionVersion: mocks.ensureDefinitionVersion,
  recordDefinitionSourceOccurrence: mocks.recordDefinitionSourceOccurrence,
}));

import { SourceOccurrenceType } from "@repo/database";
import {
  buildItem,
  buildPart,
  COMPUTE_TARGET_ID,
  installStatefulDb,
  ORGANIZATION_ID,
  resolutionUpdatesFrom,
} from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import { agentComponentInvocationsService } from "./component-invocations";

const CONTENT = "---\nname: code-review\n---\nReview only real bugs.\n";
const FINGERPRINT = computeDefinitionHash({
  frontmatter: "",
  body: CONTENT,
  kind: AgentComponentInvocationKind.Skill,
});
const MATCHED_DEFINITION = {
  kind: AgentComponentInvocationKind.Skill,
  componentKey: "code-review",
  status: AgentComponentInvocationAttributionStatus.Matched,
  definitionHash: FINGERPRINT.definitionHash,
  normalizerContractVersion: FINGERPRINT.normalizerContractVersion,
  definitionContent: CONTENT,
  definitionFormat: "md",
  sourceModifiedAt: "2026-07-22T10:00:00.000Z",
  capturedAt: "2026-07-22T11:59:30.000Z",
};
const COMMIT = "a".repeat(40);

async function ingest(item: ReturnType<typeof buildItem>) {
  const { db } = installStatefulDb(mocks.tx, {
    components: [
      {
        id: "component-skill-1",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "code-review",
      },
    ],
  });
  const result = await agentComponentInvocationsService.ingestPart({
    organizationId: ORGANIZATION_ID,
    computeTargetId: COMPUTE_TARGET_ID,
    part: buildPart({ allItems: [item] }),
  });
  return {
    result,
    resolutions: resolutionUpdatesFrom(db.agentComponentInvocation.createMany),
  };
}

describe("agentComponentInvocationsService.ingestPart repository-commit evidence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ensureDefinitionVersion.mockResolvedValue("definition-version-1");
    mocks.recordDefinitionSourceOccurrence.mockResolvedValue(
      "source-occurrence-1"
    );
  });

  it("records a repository occurrence from repository, repo path and commit", async () => {
    const { result, resolutions } = await ingest(
      buildItem({
        ...MATCHED_DEFINITION,
        evidenceClass: AgentComponentInvocationEvidenceClass.RepositoryCommit,
        sourcePath: ".claude/skills/code-review/SKILL.md",
        repositoryFullName: "org/agents",
        repositoryCommit: COMMIT,
        branchName: "feat/unrelated",
      })
    );

    expect(result.ok).toBe(true);
    expect(mocks.recordDefinitionSourceOccurrence).toHaveBeenCalledTimes(1);
    expect(mocks.recordDefinitionSourceOccurrence).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        definitionVersionId: "definition-version-1",
        occurrenceType: SourceOccurrenceType.repository,
        computeTargetId: null,
        installPath: null,
        repoFullName: "org/agents",
        repoPath: ".claude/skills/code-review/SKILL.md",
        repoCommit: COMMIT,
      })
    );
    expect(resolutions).toEqual([
      expect.objectContaining({ sourceOccurrenceId: "source-occurrence-1" }),
    ]);
  });

  it("still records the local occurrence for an older Desktop's collector snapshot", async () => {
    const { result, resolutions } = await ingest(
      buildItem({
        ...MATCHED_DEFINITION,
        evidenceClass: AgentComponentInvocationEvidenceClass.CollectorSnapshot,
        sourcePath: "home/.claude/skills/code-review/SKILL.md",
      })
    );

    expect(result.ok).toBe(true);
    expect(mocks.recordDefinitionSourceOccurrence).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        occurrenceType: SourceOccurrenceType.local,
        computeTargetId: COMPUTE_TARGET_ID,
        installPath: "home/.claude/skills/code-review/SKILL.md",
      })
    );
    expect(resolutions).toEqual([
      expect.objectContaining({ sourceOccurrenceId: "source-occurrence-1" }),
    ]);
  });
});
