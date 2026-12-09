import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  DocumentStatus,
  DocumentType,
  DocumentTypeAlias,
  IssueStatus,
} from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeploymentState } from "@/app/deployments/deployment-state";

const { mockWithDb } = vi.hoisted(() => ({ mockWithDb: vi.fn() }));

vi.mock("@repo/database", async (importOriginal) => {
  const original = await importOriginal<typeof import("@repo/database")>();
  return { ...original, withDb: mockWithDb };
});

import {
  checkOffVocabularyArtifactStatuses,
  isOffVocabularyArtifactStatus,
} from "./artifact-status-conformance";

type Group = {
  type: string;
  subtype: string | null;
  status: string;
  artifact_count: bigint;
};

function group(
  type: string,
  subtype: string | null,
  status: string,
  artifactCount = 1
): Group {
  return {
    type,
    subtype,
    status,
    artifact_count: BigInt(artifactCount),
  };
}

function runCheckOver(rows: Group[]) {
  const db = { $queryRaw: vi.fn().mockResolvedValue(rows) };
  mockWithDb.mockImplementation((fn: (db: unknown) => unknown) => fn(db));
  return checkOffVocabularyArtifactStatuses();
}

describe("isOffVocabularyArtifactStatus", () => {
  it("accepts each type's own vocabulary", () => {
    const conforming = [
      {
        type: ArtifactType.Document,
        subtype: DocumentType.Prd,
        status: DocumentStatus.Draft,
      },
      {
        type: ArtifactType.Document,
        subtype: DocumentType.Feature,
        status: IssueStatus.Done,
      },
      {
        type: ArtifactType.Document,
        subtype: DocumentTypeAlias.Issue,
        status: IssueStatus.InProgress,
      },
      { type: ArtifactType.Branch, subtype: null, status: GitHubPRState.Open },
      {
        type: ArtifactType.Deployment,
        subtype: null,
        status: DeploymentState.Success,
      },
      {
        type: ArtifactType.Session,
        subtype: null,
        status: SESSION_STATUS.ACTIVE,
      },
    ];

    for (const row of conforming) {
      expect(isOffVocabularyArtifactStatus(row)).toBe(false);
    }
  });

  it("reports FEA-1837's exact shape: a FEATURE carrying a DocumentStatus member", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: ArtifactType.Document,
        subtype: DocumentType.Feature,
        status: DocumentStatus.Obsolete,
      })
    ).toBe(true);
  });

  it("reports an IssueStatus member on a Document subtype", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: ArtifactType.Document,
        subtype: DocumentType.ImplementationPlan,
        status: IssueStatus.Backlog,
      })
    ).toBe(true);
  });

  it("reports the lowercase branch spelling the dev seed writes", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: ArtifactType.Branch,
        subtype: null,
        status: GitHubPRState.Open.toLowerCase(),
      })
    ).toBe(true);
  });

  it("reports the live legacy `waiting` session population rather than blessing it", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: ArtifactType.Session,
        subtype: null,
        status: "waiting",
      })
    ).toBe(true);
  });

  it("accepts a non-success provider deployment state, not just success", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: ArtifactType.Deployment,
        subtype: null,
        status: DeploymentState.Failure,
      })
    ).toBe(false);
  });

  it("reports an artifact type outside the enum instead of skipping it", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: "WORKSTREAM",
        subtype: null,
        status: DocumentStatus.Draft,
      })
    ).toBe(true);
  });

  it("reports an empty status", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: ArtifactType.Session,
        subtype: null,
        status: "",
      })
    ).toBe(true);
  });

  it("cannot be satisfied by an inherited Object.prototype key", () => {
    expect(
      isOffVocabularyArtifactStatus({
        type: "constructor",
        subtype: null,
        status: DocumentStatus.Draft,
      })
    ).toBe(true);
  });
});

describe("checkOffVocabularyArtifactStatuses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts only the off-vocabulary groups", async () => {
    const result = await runCheckOver([
      group(ArtifactType.Document, DocumentType.Prd, DocumentStatus.Draft, 500),
      group(ArtifactType.Session, null, SESSION_STATUS.ACTIVE, 4000),
      group(
        ArtifactType.Document,
        DocumentType.Feature,
        DocumentStatus.Obsolete,
        1
      ),
      group(ArtifactType.Branch, null, "open", 7),
    ]);

    expect(result.count).toBe(8);
    expect(result.byStatus).toEqual([
      {
        type: ArtifactType.Document,
        subtype: DocumentType.Feature,
        status: DocumentStatus.Obsolete,
        artifactCount: 1,
      },
      {
        type: ArtifactType.Branch,
        subtype: null,
        status: "open",
        artifactCount: 7,
      },
    ]);
  });

  it("reports zero for a wholly conforming table", async () => {
    const result = await runCheckOver([
      group(
        ArtifactType.Document,
        DocumentType.Prd,
        DocumentStatus.Approved,
        9
      ),
      group(ArtifactType.Deployment, null, DeploymentState.Success, 3),
    ]);

    expect(result).toEqual({ count: 0, byStatus: [] });
  });

  it("sums EVERY off-vocabulary group even though the label breakdown is bounded", async () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      group(ArtifactType.Session, null, `legacy-${index}`, 1)
    );

    const result = await runCheckOver(rows);

    expect(result.count).toBe(12);
    expect(result.byStatus).toHaveLength(10);
  });

  it("keeps a singleton in the breakdown when a tolerated population competes for the slots", async () => {
    const rows = [
      group(ArtifactType.Session, null, "waiting", 50_000),
      ...Array.from({ length: 10 }, (_, index) =>
        group(ArtifactType.Session, null, `bulk-${index}`, 500 + index)
      ),
      group(
        ArtifactType.Document,
        DocumentType.Feature,
        DocumentStatus.Obsolete,
        1
      ),
    ];

    const result = await runCheckOver(rows);

    expect(result.byStatus).toHaveLength(10);
    expect(result.byStatus[0]).toEqual({
      type: ArtifactType.Document,
      subtype: DocumentType.Feature,
      status: DocumentStatus.Obsolete,
      artifactCount: 1,
    });
    expect(result.byStatus.some((entry) => entry.status === "waiting")).toBe(
      false
    );
  });
});
