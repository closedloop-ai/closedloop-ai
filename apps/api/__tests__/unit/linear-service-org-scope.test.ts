import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { mockWithDbCall } from "../utils/db-helpers";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    DEPLOYMENT: "DEPLOYMENT",
  },
  ArtifactSubtype: {
    PRD: "PRD",
    IMPLEMENTATION_PLAN: "IMPLEMENTATION_PLAN",
    TEMPLATE: "TEMPLATE",
    FEATURE: "FEATURE",
  },
}));

vi.mock("@repo/linear", () => ({
  createLinearClient: vi.fn(),
  createIssues: vi.fn(),
  exchangeCodeForTokens: vi.fn(),
  extractTasksWithLLM: vi.fn(),
  formatTaskForLinear: vi.fn(),
  getTeams: vi.fn(),
  getViewer: vi.fn(),
  refreshAccessToken: vi.fn(),
  revokeToken: vi.fn(),
}));

vi.mock("@/lib/integration-encryption", () => ({
  encryptIntegrationToken: vi.fn(),
  decryptIntegrationToken: vi.fn(),
  resolveEncryptedIntegrationToken: vi.fn(),
  encryptTokenPair: vi.fn(),
}));

vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: {
    getLatest: vi.fn(),
  },
}));

import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType } from "@repo/database";
import {
  createIssues,
  createLinearClient,
  extractTasksWithLLM,
  formatTaskForLinear,
  getTeams,
} from "@repo/linear";
import { documentVersionService } from "@/app/documents/document-version-service";
import { linearService } from "@/app/integrations/linear/service";
import { resolveEncryptedIntegrationToken } from "@/lib/integration-encryption";

const mockCreateIssues = createIssues as Mock;
const mockCreateLinearClient = createLinearClient as Mock;
const mockExtractTasksWithLLM = extractTasksWithLLM as Mock;
const mockFormatTaskForLinear = formatTaskForLinear as Mock;
const mockGetTeams = getTeams as Mock;
const mockResolveEncryptedToken = resolveEncryptedIntegrationToken as Mock;
const mockDocumentVersionServiceGetLatest =
  documentVersionService.getLatest as Mock;

const ORG_ID = "org-test-123";
const DOCUMENT_ID = "doc-test-456";
const TEAM_ID = "team-test-789";
const USER_ID = "user-test-001";

function makeLinearIntegration() {
  return {
    id: "integ-1",
    organizationId: ORG_ID,
    accessTokenEncrypted: "encrypted-access-token",
    refreshTokenEncrypted: null,
    tokenExpiresAt: null,
    linearOrgId: "linear-org-1",
    linearOrgName: "Test Org",
    defaultTeamId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("Linear exportImplementationPlan — artifact org-scoping (FEA-1749)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scopes the artifact lookup on the artifact's own organizationId, never through the Project relation", async () => {
    const mockDb = {
      artifact: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    mockWithDbCall(mockDb);

    const result = await linearService.exportImplementationPlan(
      DOCUMENT_ID,
      TEAM_ID,
      ORG_ID,
      USER_ID
    );

    expect(result).toMatchObject({ success: false, status: 404 });

    const where = mockDb.artifact.findFirst.mock.calls[0][0].where;

    expect(where.organizationId).toBe(ORG_ID);

    expect(where.project).toBeUndefined();

    expect(where).toEqual({
      id: DOCUMENT_ID,
      type: ArtifactType.DOCUMENT,
      organizationId: ORG_ID,
    });
  });

  it("exports an implementation plan whose projectId is null", async () => {
    mockResolveEncryptedToken.mockResolvedValue("decrypted-access-token");
    mockExtractTasksWithLLM.mockResolvedValue([
      { title: "Task 1", description: "Do task 1", isCompleted: false },
    ]);
    mockFormatTaskForLinear.mockReturnValue({
      title: "Task 1",
      description: "Do task 1",
    });
    mockGetTeams.mockResolvedValue([{ id: TEAM_ID, name: "Eng", key: "ENG" }]);
    mockCreateIssues.mockResolvedValue([
      {
        id: "issue-1",
        identifier: "ENG-1",
        url: "https://linear.app/issue/ENG-1",
        title: "Task 1",
      },
    ]);
    mockCreateLinearClient.mockReturnValue({});
    mockDocumentVersionServiceGetLatest.mockResolvedValue({
      content: "# Implementation Plan\n\n## Tasks",
    });

    const unparentedPlan = {
      id: DOCUMENT_ID,
      type: ArtifactType.DOCUMENT,
      subtype: ArtifactSubtype.IMPLEMENTATION_PLAN,
      status: DocumentStatus.Approved,
      organizationId: ORG_ID,
      projectId: null,
    };

    const mockDb = {
      artifact: { findFirst: vi.fn().mockResolvedValue(unparentedPlan) },
      linearIntegration: {
        findUnique: vi.fn().mockResolvedValue(makeLinearIntegration()),
      },
      linearSubtask: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    mockWithDbCall(mockDb);

    const result = await linearService.exportImplementationPlan(
      DOCUMENT_ID,
      TEAM_ID,
      ORG_ID,
      USER_ID
    );

    expect(result).toMatchObject({ success: true, issuesCreated: 1 });
  });
});
