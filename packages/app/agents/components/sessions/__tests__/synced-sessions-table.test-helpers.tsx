import { SESSION_STATUS_SYNC_BADGE_TEST_ID } from "@repo/app/agents/lib/session-sync-presentation";
import { A11yTheme } from "@repo/app/test/a11y/contrast";
import { type RenderResult, render, screen } from "@testing-library/react";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { useAgentSessions } from "../../../hooks/use-agent-sessions";
import { SyncedSessionsTable } from "../synced-sessions-table";

export const REPOSITORY_HEADER_NAME_REGEX = /Repository/i;
export const OWNER_HEADER_NAME_REGEX = /Owner/i;
export const GRID_EMPTY_VALUE_TEXT_REGEX = /^—$/;
export const REPOSITORY_MALFORMED_TEXT_REGEX = /^Unknown/;
export const MULTI_OPEN_PR_TOOLTIP_REGEX = /#19 open · Wire PR list/;
export const MULTI_MERGED_PR_TOOLTIP_REGEX =
  /#20 merged · Merge trusted lifecycle/;
export const LONG_SESSION_NAME_REGEX = /A very long session name/;
export const LONG_BRANCH_NAME =
  "kaitoc/feature/some-very-long-descriptive-branch-name";
export const A11Y_THEMES = [A11yTheme.Light, A11yTheme.Dark] as const;
export const SYNCING_STATUS_LABEL_REGEX = /^Syncing$/;
export const LOCAL_ONLY_LABEL_REGEX = /^Local only$/;
export const SYNCING_ARIA_LABEL_LEADS_RE = /^Active,/;
export const PULSE_RING_CLASS_RE =
  /motion-safe:\[&_\[data-slot=badge\]\]:animate-status-pulse-ring/;
export const STATUS_BADGE_TEST_ID = SESSION_STATUS_SYNC_BADGE_TEST_ID;
export const TONE_BADGE_SELECTOR = '[class~="h-6"][class~="rounded-full"]';

export function renderWithNav(node: React.ReactNode): RenderResult {
  return render(node, { wrapper: AppCoreStoryProviders });
}

export function renderWithFlags(
  node: React.ReactNode,
  enabledFlags: readonly string[] = [],
  container?: HTMLElement
): RenderResult {
  return render(node, {
    container,
    wrapper: ({ children }) => (
      <AppCoreStoryProviders enabledFlags={enabledFlags}>
        {children}
      </AppCoreStoryProviders>
    ),
  });
}

export function HookBackedListProbe() {
  const query = useAgentSessions({ limit: 25, offset: 0 });

  return (
    <SyncedSessionsTable
      getSessionHref={(item) => `/sessions/${item.id}`}
      items={query.data?.items ?? []}
    />
  );
}

export function getBranchCellForSessionName(sessionName: string): HTMLElement {
  return getGridCellForSessionName(sessionName, "Linked branches");
}

export function getRepoCellForSessionName(sessionName: string): HTMLElement {
  return getGridCellForSessionName(sessionName, "Repository");
}

export function getPrCellForSessionName(sessionName: string): HTMLElement {
  return getGridCellForSessionName(sessionName, "PR");
}

export function getOwnerCellForSessionName(sessionName: string): HTMLElement {
  return getGridCellForSessionName(sessionName, "Owner");
}

export function getMergeCellForSessionName(sessionName: string): HTMLElement {
  return getGridCellForSessionName(sessionName, "Merge");
}

function columnChildIndexByHeader(headerLabel: string): number {
  const headerRow = screen.getByText("Session").closest(".grid");
  if (!(headerRow instanceof HTMLElement)) {
    throw new Error("Could not find the sessions table header row");
  }
  const index = [...headerRow.children].findIndex(
    (cell) => cell.textContent?.trim() === headerLabel
  );
  if (index === -1) {
    throw new Error(`Could not find the "${headerLabel}" column header`);
  }
  return index;
}

export function getGridCellForSessionName(
  sessionName: string,
  headerLabel: string
): HTMLElement {
  const childIndex = columnChildIndexByHeader(headerLabel);
  const row = screen.getByText(sessionName).closest(".group.grid");
  if (!(row instanceof HTMLElement)) {
    throw new Error(`Could not find sessions table row for ${sessionName}`);
  }
  const cell = row.children[childIndex];
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`Could not find cell ${childIndex} for ${sessionName}`);
  }
  return cell;
}
