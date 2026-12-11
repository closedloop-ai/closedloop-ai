import { DocumentType } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionListRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

describe("agentSessionsService linked-artifacts projection (ISS-4449)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("carries the full resolved link set and the true total on the wire", async () => {
    const total = 27;
    const sourceLinks = Array.from({ length: total }, (_unused, index) => ({
      metadata: { role: "input", method: "mcp_tool_call", isPrimary: false },
      target: {
        id: `doc-artifact-${index}`,
        name: `Doc ${index}`,
        slug: `DOC-${index}`,
        type: "DOCUMENT",
        subtype: DocumentType.Doc,
        branch: null,
      },
    }));

    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "Many-links session",
              status: "completed",
              slug: "SES-MANY",
              project: null,
              sourceLinks,
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.linkedArtifacts).toHaveLength(total);
    expect(result.items[0]?.linkedArtifactsTotal).toBe(total);
  });

  it("reports linkedArtifactsTotal equal to the served count when under budget", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "Under-budget session",
              status: "completed",
              slug: "SES-UNDER",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    role: "input",
                    method: "mcp_tool_call",
                    isPrimary: false,
                  },
                  target: {
                    id: "doc-artifact-1",
                    name: "Runbook",
                    slug: "DOC-1",
                    type: "DOCUMENT",
                    subtype: DocumentType.Doc,
                    branch: null,
                  },
                },
              ],
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.linkedArtifacts).toHaveLength(1);
    expect(result.items[0]?.linkedArtifactsTotal).toBe(1);
  });
});
