import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import { describe, expect, it } from "vitest";
import { buildSessionsRenderModel } from "../sessions-render-model";

const listResponse = (total: number): AgentSessionListResponse => ({
  items: [],
  total,
  viewerScope: AgentSessionViewerScope.Organization,
});

describe("buildSessionsRenderModel total", () => {
  it("does not promote a starting source fallback zero to a known total", () => {
    const model = buildSessionsRenderModel({
      displayState: "starting",
      sessionsData: undefined,
      facetUsage: undefined,
      repositoryBreakdown: undefined,
    });

    expect(model).toMatchObject({
      readState: SessionsListReadState.Syncing,
      total: 0,
      totalRowsKnown: false,
    });
    expect(model.knownTotal).toBeUndefined();
  });

  it("does not state a cached placeholder total as settled", () => {
    const model = buildSessionsRenderModel({
      displayState: "ready",
      isPlaceholderData: true,
      sessionsData: listResponse(431),
      facetUsage: undefined,
      repositoryBreakdown: undefined,
    });

    expect(model).toMatchObject({
      readState: SessionsListReadState.Placeholder,
      total: 0,
      totalRowsKnown: false,
    });
    expect(model.knownTotal).toBeUndefined();
  });

  it("AC-007 DT-SP-10 keeps a known local fallback total reachable while marking rows partial", () => {
    const model = buildSessionsRenderModel({
      displayState: "ready",
      isPopulationComplete: false,
      sessionsData: {
        ...listResponse(431),
        items: [
          createAgentSessionListItemFixture({
            externalSessionId: "fallback-session",
            id: "fallback-session",
          }),
        ],
      },
      facetUsage: undefined,
      repositoryBreakdown: undefined,
    });

    expect(model).toMatchObject({
      hasRenderableData: true,
      readState: SessionsListReadState.Partial,
      total: 431,
      totalRowsKnown: true,
    });
    expect(model.knownTotal).toBe(431);
  });

  it("keeps the pre-feature zero default when a partial total is genuinely unknown", () => {
    const model = buildSessionsRenderModel({
      displayState: "ready",
      isPaginationTotalKnown: false,
      isPopulationComplete: false,
      sessionsData: {
        ...listResponse(431),
        items: [createAgentSessionListItemFixture()],
      },
      facetUsage: undefined,
      repositoryBreakdown: undefined,
    });

    expect(model).toMatchObject({
      readState: SessionsListReadState.Partial,
      total: 0,
      totalRowsKnown: false,
    });
    expect(model.knownTotal).toBeUndefined();
  });

  it("keeps a known cached or mixed total pageable while marking it partial", () => {
    const model = buildSessionsRenderModel({
      displayState: "ready",
      isPaginationTotalKnown: true,
      isPopulationComplete: false,
      sessionsData: {
        ...listResponse(51),
        items: [createAgentSessionListItemFixture({ id: "session-26" })],
      },
      facetUsage: undefined,
      repositoryBreakdown: undefined,
    });

    expect(model).toMatchObject({
      knownTotal: 51,
      readState: SessionsListReadState.Partial,
      total: 51,
      totalRowsKnown: true,
    });
  });
});
