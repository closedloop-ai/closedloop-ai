import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { DocumentType } from "@repo/api/src/types/document";
import {
  SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID,
  sessionLinkedChipsTrackTestId,
} from "@repo/app/agents/lib/session-linked-entity-chips";
import {
  DS_CHIP_FIT_GEOMETRY,
  estimateChipPlusOverflowWidthPx,
} from "@repo/app/agents/lib/session-qualifier-fit";
import {
  SESSIONS_ISSUES_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_LABEL,
  SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX,
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_LABEL,
} from "@repo/app/agents/lib/sessions-table-columns";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import type { GridTableMode } from "@repo/design-system/components/ui/grid-table";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";
import { SyncedSessionsTable } from "../synced-sessions-table";
import { renderWithFlags } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const SESSION_NAME = "Linked entity row";
const ORG_SLUG = "acme";
const GRID_CONTAINER_WIDTH_PX = 1200;
const OVERFLOWING_ISSUE_COUNT = 20;
const GRID_CELL_PADDING_PX = 24;
const OVERFLOW_NAME_REGEX = /^\d+ more issues: FEA-/;

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function issue(
  id: string,
  slug: string,
  overrides: Partial<SessionLinkedArtifact> = {}
): SessionLinkedArtifact {
  return {
    id,
    slug,
    name: null,
    documentType: DocumentType.Feature,
    role: "referenced",
    ...overrides,
  };
}

function buildIssueHref(artifact: SessionLinkedArtifact): string | null {
  return artifact.slug ? `/${ORG_SLUG}/issues/${artifact.slug}` : null;
}

function renderTable(
  options: Readonly<{
    linkedArtifacts?: SessionLinkedArtifact[];
    project?: { id: string; name: string; slug: string | null } | null;
    optIn?: boolean;
    mode?: GridTableMode;
  }> = {}
) {
  const { linkedArtifacts = [], project = null, optIn = true, mode } = options;
  return renderWithFlags(
    <SyncedSessionsTable
      getIssueHref={buildIssueHref}
      getSessionHref={(item) => `/sessions/${item.id}`}
      items={[
        createAgentSessionListItemFixture({
          linkedArtifacts,
          name: SESSION_NAME,
          project,
        }),
      ]}
      mode={mode}
      showLinkedEntityColumns={optIn}
    />,
    []
  );
}

function cellFor(columnId: string): HTMLElement {
  const row = screen.getByText(SESSION_NAME).closest(".group.grid");
  if (!(row instanceof HTMLElement)) {
    throw new Error(`Could not find the sessions row for ${SESSION_NAME}`);
  }
  const cell = row.querySelector(`[data-column-id="${columnId}"]`);
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`Row has no cell for column "${columnId}"`);
  }
  return cell;
}

function queryCell(columnId: string): Element | null {
  return document.querySelector(`[data-column-id="${columnId}"]`);
}

describe("Sessions table — linked-entity columns (FEA-4209 / FEA-4210)", () => {
  it("renders the session's owning project in the Projects column", () => {
    renderTable({
      project: { id: "project-1", name: "Platform Core", slug: "platform" },
    });

    expect(
      screen.getByText(SESSIONS_PROJECTS_COLUMN_LABEL)
    ).toBeInTheDocument();
    expect(cellFor(SESSIONS_PROJECTS_COLUMN_ID)).toHaveTextContent(
      "Platform Core"
    );
  });

  it("discloses a project name in full even though the track truncates it", () => {
    const longName = "Platform Core Infrastructure and Developer Tooling";
    renderTable({ project: { id: "project-1", name: longName, slug: null } });

    const cell = cellFor(SESSIONS_PROJECTS_COLUMN_ID);
    const trigger = cell.querySelector("button");
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute("aria-label")).toContain(longName);
    const disclosure = cell.querySelector('[data-testid="tooltip-content"]');
    expect(disclosure).not.toBeNull();
    expect(disclosure).toHaveTextContent(longName);
  });

  it("keeps the sentinel on an UNFILED session AND makes it a control", () => {
    renderTable({ project: null });

    const cell = cellFor(SESSIONS_PROJECTS_COLUMN_ID);
    const trigger = cell.querySelector("button");
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent?.trim()).toBe("—");
  });

  it("renders each linked issue as a chip that links to that issue", () => {
    renderTable({ linkedArtifacts: [issue("artifact-1", "FEA-654")] });

    expect(screen.getByText(SESSIONS_ISSUES_COLUMN_LABEL)).toBeInTheDocument();
    const cell = cellFor(SESSIONS_ISSUES_COLUMN_ID);
    expect(cell).toHaveTextContent("FEA-654");
    const link = cell.querySelector("a");
    expect(link).not.toBeNull();
    expect(link).toHaveAttribute("href", `/${ORG_SLUG}/issues/FEA-654`);
  });

  it("keeps non-issue linked artifacts out of the Linked issues column", () => {
    renderTable({
      linkedArtifacts: [
        issue("artifact-1", "FEA-654"),
        issue("artifact-2", "PRD-557", { documentType: DocumentType.Prd }),
        issue("artifact-3", "PLN-1034", {
          documentType: DocumentType.ImplementationPlan,
        }),
      ],
    });

    const cell = cellFor(SESSIONS_ISSUES_COLUMN_ID);
    expect(cell).toHaveTextContent("FEA-654");
    expect(cell).not.toHaveTextContent("PRD-557");
    expect(cell).not.toHaveTextContent("PLN-1034");
  });

  it("renders an inert chip, not a dead link, when no route resolves for an issue", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[
          createAgentSessionListItemFixture({
            linkedArtifacts: [issue("artifact-1", "FEA-654")],
            name: SESSION_NAME,
          }),
        ]}
        showLinkedEntityColumns
      />,
      []
    );

    const cell = cellFor(SESSIONS_ISSUES_COLUMN_ID);
    expect(cell).toHaveTextContent("FEA-654");
    expect(cell.querySelector("a")).toBeNull();
  });

  it("names every hidden issue on the overflow control rather than announcing a bare count", () => {
    restoreContainerWidth = stubContainerWidthPx(GRID_CONTAINER_WIDTH_PX);
    const slugs = Array.from(
      { length: OVERFLOWING_ISSUE_COUNT },
      (_unused, index) => `FEA-${9900 + index}`
    );
    renderTable({
      linkedArtifacts: slugs.map((slug, index) =>
        issue(`artifact-${index}`, slug)
      ),
    });

    const overflow = screen.getByTestId(SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID);
    expect(overflow.tagName).toBe("BUTTON");
    const accessibleName = overflow.getAttribute("aria-label") ?? "";
    expect(accessibleName).toMatch(OVERFLOW_NAME_REGEX);
    const lastSlug = slugs.at(-1) ?? "";
    expect(accessibleName).toContain(lastSlug);
    expect(
      cellFor(SESSIONS_ISSUES_COLUMN_ID).querySelector("a")
    ).toHaveAttribute("href", `/${ORG_SLUG}/issues/${slugs[0]}`);
    expect(screen.queryByText(lastSlug)).not.toBeInTheDocument();
  });

  it("floors both tracks wide enough to hold a chip AND its overflow counter", () => {
    const contentBoxPx =
      SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX - GRID_CELL_PADDING_PX;
    expect(contentBoxPx).toBeGreaterThanOrEqual(
      estimateChipPlusOverflowWidthPx("FEA-4209", DS_CHIP_FIT_GEOMETRY)
    );
  });

  it("clips the capped grid track but WRAPS the uncapped card track", () => {
    const slugs = Array.from(
      { length: OVERFLOWING_ISSUE_COUNT },
      (_unused, index) => `FEA-${9900 + index}`
    );
    const linkedArtifacts = slugs.map((slug, index) =>
      issue(`artifact-${index}`, slug)
    );
    const trackTestId = sessionLinkedChipsTrackTestId(
      SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID
    );

    const grid = renderTable({ linkedArtifacts, mode: "expanded" });
    const gridTrack = screen.getByTestId(trackTestId);
    expect(gridTrack.className).toContain("overflow-hidden");
    expect(gridTrack.className).not.toContain("flex-wrap");
    grid.unmount();

    renderTable({ linkedArtifacts, mode: "compact" });
    const cardTrack = screen.getByTestId(trackTestId);
    expect(cardTrack.className).toContain("flex-wrap");
    expect(cardTrack.className).not.toContain("overflow-hidden");
    expect(
      screen.queryByTestId(SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID)
    ).toBeNull();
    expect(
      cardTrack.querySelectorAll(`a[href^="/${ORG_SLUG}/issues/"]`)
    ).toHaveLength(slugs.length);
  });

  it("bounds the overflow popover to the room Radix measured, so its tail is reachable", () => {
    restoreContainerWidth = stubContainerWidthPx(GRID_CONTAINER_WIDTH_PX);
    renderTable({
      linkedArtifacts: Array.from(
        { length: OVERFLOWING_ISSUE_COUNT },
        (_unused, index) => issue(`artifact-${index}`, `FEA-${9900 + index}`)
      ),
    });

    const trigger = screen.getByTestId(SESSION_LINKED_ISSUES_OVERFLOW_TEST_ID);
    fireEvent.click(trigger);

    const panel = screen.getByRole("dialog");
    expect(panel.className).toContain(
      "max-h-(--radix-popover-content-available-height)"
    );
    expect(panel.className).toContain("overflow-y-auto");
  });

  it("renders neither column for a host that did not opt in, even with the flag on", () => {
    renderTable({
      linkedArtifacts: [issue("artifact-1", "FEA-654")],
      optIn: false,
      project: { id: "project-1", name: "Platform Core", slug: "platform" },
    });

    expect(queryCell(SESSIONS_PROJECTS_COLUMN_ID)).toBeNull();
    expect(queryCell(SESSIONS_ISSUES_COLUMN_ID)).toBeNull();
  });
});
