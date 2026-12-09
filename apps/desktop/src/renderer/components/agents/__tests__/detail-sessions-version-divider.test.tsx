import type {
  AgentComponent,
  AgentComponentDetail,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { DetailSessionsTab } from "@repo/app/agents/components/workspace/detail-sessions-tab";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDesktopNavigation,
  type DesktopHashHost,
  type DesktopNavigation,
} from "../../../navigation/desktop-adapter";
import { desktopSessionDetailHref } from "../../../shared-agent-sessions/session-hrefs";

const CURRENT_HASH = "hash-cur";
const OLDER_HASH = "hash-old";
const RE_SESSION_NAME = /^divider-session-\d+$/;
const CURRENT_VERSION_LABEL = "Current";
const OLDER_VERSION_LABEL = "Rev 1";
const UNATTRIBUTED_VERSION_CELL = "—";
const VERSION_COLUMN_LABEL = "Version";
const VERSION_COLUMN_SELECTOR = '[data-column-id="extra"]';

const stubComponent: AgentComponent = {
  id: "component-1",
  slug: "subagent::version-divider",
  name: "Version Divider Agent",
  kind: AgentComponentKind.Subagent,
} as AgentComponent;

function makeSessions(count: number) {
  return Array.from({ length: count }, (_, i) =>
    createAgentSessionListItemFixture({
      id: `session-${i}`,
      name: `divider-session-${i}`,
    })
  );
}

function makeVersions(): ComponentVersion[] {
  return [
    {
      hash: CURRENT_HASH,
      source: "pack",
      format: "md",
      createdAt: "2026-02-01T00:00:00.000Z",
      isCurrent: true,
      content: "current body",
    },
    {
      hash: OLDER_HASH,
      source: "pack",
      format: "md",
      createdAt: "2026-01-01T00:00:00.000Z",
      isCurrent: false,
      content: "older body",
    },
  ];
}

function makeUsageSessions(
  count: number
): AgentComponentDetail["usageSessions"] {
  return Array.from({ length: count }, (_, i) => ({
    sessionId: `session-${i}`,
    invocationCount: 1,
    versionHash: i % 2 === 0 ? CURRENT_HASH : OLDER_HASH,
  }));
}

function createFakeHashHost(initialHash = ""): DesktopHashHost {
  let hash = initialHash;
  const listeners = new Set<() => void>();
  return {
    getHash: () => hash,
    setHash: (href) => {
      if (hash.slice(1) === href) {
        return;
      }
      hash = `#${href}`;
      for (const listener of listeners) {
        listener();
      }
    },
    onHashChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function renderOnDesktop(node: ReactNode, navigation: DesktopNavigation) {
  return render(
    <NavigationProvider adapter={navigation.adapter}>{node}</NavigationProvider>
  );
}

afterEach(() => {
  cleanup();
});

describe("agent-detail Sessions tab version impact — desktop renderer (FEA-4261)", () => {
  it("renders the Version column across revisions and navigates the desktop seam on a session-name click", () => {
    const navigation = createDesktopNavigation(
      createFakeHashHost("#/dashboard")
    );
    renderOnDesktop(
      <DetailSessionsTab
        component={stubComponent}
        getSessionHref={desktopSessionDetailHref}
        sessions={makeSessions(4)}
        usageSessions={makeUsageSessions(4)}
        versions={makeVersions()}
      />,
      navigation
    );

    expect(screen.getByText(VERSION_COLUMN_LABEL)).toBeTruthy();
    expect(screen.getAllByText(CURRENT_VERSION_LABEL).length).toBeGreaterThan(
      0
    );
    expect(screen.getAllByText(OLDER_VERSION_LABEL).length).toBeGreaterThan(0);
    expect(screen.getAllByText(RE_SESSION_NAME)).toHaveLength(4);

    const firstRow = screen.getByText("divider-session-0");
    expect(firstRow.getAttribute("href")).toBe("#/sessions/session-0");
    fireEvent.click(firstRow);
    expect(navigation.getHref()).toBe("/sessions/session-0");
  });

  it("renders an em-dash Version cell for an unattributed session (version unknown)", () => {
    const navigation = createDesktopNavigation(
      createFakeHashHost("#/dashboard")
    );
    const usageSessions: AgentComponentDetail["usageSessions"] = [
      { sessionId: "session-0", invocationCount: 1, versionHash: CURRENT_HASH },
    ];
    const { container } = renderOnDesktop(
      <DetailSessionsTab
        component={stubComponent}
        getSessionHref={desktopSessionDetailHref}
        sessions={makeSessions(2)}
        usageSessions={usageSessions}
        versions={makeVersions()}
      />,
      navigation
    );

    expect(screen.getByText(VERSION_COLUMN_LABEL)).toBeTruthy();
    expect(screen.getAllByText(RE_SESSION_NAME)).toHaveLength(2);
    const versionCells = [
      ...container.querySelectorAll(VERSION_COLUMN_SELECTOR),
    ].map((cell) => cell.textContent);
    expect(
      versionCells.some((text) => text?.startsWith(CURRENT_VERSION_LABEL))
    ).toBe(true);
    expect(versionCells).toContain(UNATTRIBUTED_VERSION_CELL);
  });

  it("omits the Version column entirely when no usage attribution exists", () => {
    const navigation = createDesktopNavigation(
      createFakeHashHost("#/dashboard")
    );
    renderOnDesktop(
      <DetailSessionsTab
        component={stubComponent}
        getSessionHref={desktopSessionDetailHref}
        sessions={makeSessions(3)}
        usageSessions={[]}
        versions={makeVersions()}
      />,
      navigation
    );

    expect(screen.queryByText(VERSION_COLUMN_LABEL)).toBeNull();
    expect(screen.getAllByText(RE_SESSION_NAME)).toHaveLength(3);
  });
});
