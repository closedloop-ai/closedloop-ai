import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  type AgentComponentInvocationReadRow,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { createAgentSessionListItemFixture } from "../../sessions/session-list-fixtures";
import { makeDetail } from "../agent-component-fixtures";
import { AgentDetail } from "../agent-detail";

const RECENT_SESSION = "session-recent";
const OLDER_SESSION = "session-older";
const FOREIGN_SESSION = "session-foreign";

const RE_EVIDENCE_TAB = /evidence/i;
function linksTo(hrefs: readonly string[], sessionId: string): boolean {
  return hrefs.some((href) => href.startsWith(`/acme/sessions/${sessionId}`));
}

function invocationRow(
  id: string,
  sessionId: string
): AgentComponentInvocationReadRow {
  return {
    id,
    externalInvocationId: `toolu_${id}`,
    sessionId,
    externalSessionId: `external-${sessionId}`,
    sourceSessionId: `external-${sessionId}`,
    kind: AgentComponentInvocationKind.Skill,
    componentKey: "review",
    normalizedName: "review",
    relationship: AgentComponentInvocationRelationship.Associated,
    invokedAt: "2026-07-22T12:00:00.000Z",
    sequence: 1,
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: `event-${id}`,
    },
    status: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
  };
}

function detailFixture(
  overrides: Partial<AgentComponentDetail> = {}
): AgentComponentDetail {
  return makeDetail({
    id: "uuid-evidence-links",
    slug: "skill::review",
    name: "Review",
    sessions: 2,
    sessionsTab: [
      createAgentSessionListItemFixture({
        id: RECENT_SESSION,
        externalSessionId: `external-${RECENT_SESSION}`,
        name: "Recent session",
      }),
    ],
    usageSessions: [
      { sessionId: RECENT_SESSION, invocationCount: 1 },
      { sessionId: OLDER_SESSION, invocationCount: 1 },
    ],
    invocationRows: {
      items: [
        invocationRow("inv-recent", RECENT_SESSION),
        invocationRow("inv-older", OLDER_SESSION),
        invocationRow("inv-foreign", FOREIGN_SESSION),
      ],
      total: 3,
      hasMore: false,
      unmatchedCount: 0,
      ambiguousCount: 0,
    },
    ...overrides,
  });
}

function detailSource(detail: AgentComponentDetail): AgentComponentsDataSource {
  return {
    scope: "test-evidence-session-links",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in these tests")),
    detail: () => Promise.resolve(detail),
  };
}

async function renderEvidenceTab(
  overrides: Partial<AgentComponentDetail> = {}
): Promise<void> {
  const detail = detailFixture(overrides);
  const navigation = createMemoryNavigation({
    initialPath: `/agents/${detail.id}?tab=evidence`,
    orgSlug: "org-test",
  });
  render(
    <AppCoreStoryProviders>
      <NavigationProvider adapter={navigation.adapter}>
        <AgentComponentsDataSourceProvider dataSource={detailSource(detail)}>
          <AgentDetail
            backHref="/acme/agents"
            getSessionHref={(session) => `/acme/sessions/${session.id}`}
            slug={detail.id}
          />
        </AgentComponentsDataSourceProvider>
      </NavigationProvider>
    </AppCoreStoryProviders>
  );
  await screen.findByRole("tab", { name: RE_EVIDENCE_TAB, selected: true });
}

function hrefsOnScreen(): string[] {
  return Array.from(document.querySelectorAll("a[href]")).map(
    (a) => a.getAttribute("href") ?? ""
  );
}

describe("AgentDetail Evidence tab — session links survive the payload bound (ISS-5464)", () => {
  it("links an invocation whose session is OUTSIDE the bounded sessionsTab", async () => {
    await renderEvidenceTab();

    expect(linksTo(hrefsOnScreen(), OLDER_SESSION)).toBe(true);
  });

  it("still links an invocation whose session IS in the bounded payload", async () => {
    await renderEvidenceTab();

    expect(linksTo(hrefsOnScreen(), RECENT_SESSION)).toBe(true);
  });

  it("links every Evidence row on the desktop shape, where sessionsTab is empty", async () => {
    await renderEvidenceTab({ sessionsTab: [] });

    const hrefs = hrefsOnScreen();
    expect(linksTo(hrefs, RECENT_SESSION)).toBe(true);
    expect(linksTo(hrefs, OLDER_SESSION)).toBe(true);
    expect(linksTo(hrefs, FOREIGN_SESSION)).toBe(false);
  });

  it("does NOT link a session this component never ran in", async () => {
    await renderEvidenceTab();

    expect(linksTo(hrefsOnScreen(), FOREIGN_SESSION)).toBe(false);
  });
});
