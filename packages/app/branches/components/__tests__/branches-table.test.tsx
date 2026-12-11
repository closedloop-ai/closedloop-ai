import { BranchTagAvailability } from "@repo/api/src/types/branch";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { LEADING_COLUMN_DATA_ID } from "@repo/design-system/lib/grid-table-v2-rows";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import {
  BRANCH_PRIORITY_COLUMN_ID,
  branchColumnLabel,
} from "../../lib/branch-column-view-model";
import {
  BRANCH_STATUS_CONFIG,
  type BranchRow,
  BranchRowStatus,
  RENDER_MISSING,
  RENDER_UNATTRIBUTED,
} from "../../lib/branch-row";
import { BRANCH_UNAVAILABLE_LABEL } from "../branch-unavailable-value";
import { BranchesTable } from "../branches-table";

const RE_WIP_LOCAL_NAME = /wip\/local/;
const RE_COLUMN_OPTIONS = /^.+ column options$/;
const RE_RESIZE_HANDLE = /^Resize .+ column, (?:.+, )?use arrow keys$/;
const RE_RESIZE_OWNER = /^Resize Owner column, (?:.+, )?use arrow keys$/;
const RE_LINKED_SESSIONS = /linked session/i;
const OWNER_HEADER = "Owner";
const REPOSITORY_HEADER = "Repository";
const STATUS_HEADER = "Status";
const CHECKS_HEADER = "Checks";
const EDIT_TAGS_FULL_ROW_NAME = "Edit tags for feature/full";

const fullRow: BranchRow = {
  id: "owner%2Fweb::feature",
  branchName: "feature/full",
  baseBranch: "main",
  repo: "owner/web",
  owner: "Alex Rivera",
  status: BranchRowStatus.Open,
  prNumber: 42,
  prTitle: "Add feature",
  prUrl: "https://gh/owner/web/pull/42",
  prState: "OPEN",
  checksPassed: 12,
  checksTotal: 12,
  checksStatus: ChecksStatus.Passing,
  behind: 1,
  ahead: 2,
  additions: 10,
  deletions: 5,
  sessionCount: 3,
  commentCount: null,
  lastActivityLabel: "2h ago",
};

const missingRow: BranchRow = {
  id: "local::wip",
  branchName: "wip/local",
  baseBranch: RENDER_MISSING,
  repo: RENDER_MISSING,
  owner: RENDER_UNATTRIBUTED,
  status: BranchRowStatus.Draft,
  prNumber: null,
  prTitle: null,
  prUrl: null,
  prState: null,
  checksPassed: null,
  checksTotal: null,
  checksStatus: null,
  behind: null,
  ahead: null,
  additions: null,
  deletions: null,
  sessionCount: 0,
  commentCount: null,
  lastActivityLabel: "10m ago",
};

const GRID_TEMPLATE_RE = /grid-template-columns:\s*([^;]+)/;

function countTracks(template: string): number {
  let depth = 0;
  let inToken = false;
  let count = 0;
  for (const ch of template) {
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    }
    if (ch === " " && depth === 0) {
      inToken = false;
    } else if (!inToken) {
      inToken = true;
      count += 1;
    }
  }
  return count;
}

function gridShape(el: Element): { children: number; tracks: number } {
  const match = (el.getAttribute("style") ?? "").match(GRID_TEMPLATE_RE);
  return {
    children: el.children.length,
    tracks: match ? countTracks(match[1]) : 0,
  };
}

describe("BranchesTable grid alignment", () => {
  it("renders the approved fixed column order without Checks or actions", () => {
    render(<BranchesTable approved includePriorityColumn items={[fullRow]} />);

    expect(
      screen
        .getAllByRole("columnheader")
        .map((header) => header.textContent?.trim())
    ).toEqual([
      "Name",
      "Owner",
      "Priority",
      "Collaborators",
      "Linked sessions",
      "Changes",
      "Status",
      "Pull request",
      "Last active",
      "Repository",
      "Tags",
      "Project",
      "Comments",
    ]);
    expect(screen.queryByText(CHECKS_HEADER)).not.toBeInTheDocument();
  });

  it("renders no Priority column unless the host opts in", () => {
    render(<BranchesTable approved items={[fullRow]} />);

    expect(
      screen.queryByText(branchColumnLabel(BRANCH_PRIORITY_COLUMN_ID))
    ).not.toBeInTheDocument();
    expect(screen.getByText(branchColumnLabel("owner"))).toBeInTheDocument();
  });

  it("keeps cached Desktop tags read-only while offline", () => {
    const taggedRow: BranchRow = {
      ...fullRow,
      artifactId: "artifact-1",
      tagAvailability: BranchTagAvailability.Available,
      tagPermissions: { canApply: true, canRemove: true },
      tags: [],
    };
    const view = render(
      <BranchesTable approved items={[taggedRow]} tagsReadOnly />,
      { wrapper: AppCoreStoryProviders }
    );

    expect(
      screen.queryByRole("button", { name: EDIT_TAGS_FULL_ROW_NAME })
    ).not.toBeInTheDocument();

    view.rerender(<BranchesTable approved items={[taggedRow]} />);
    expect(
      screen.getByRole("button", { name: EDIT_TAGS_FULL_ROW_NAME })
    ).toBeInTheDocument();
  });

  it("renders approved unavailable and unattributed states explicitly", () => {
    render(
      <BranchesTable
        approved
        items={[
          {
            ...fullRow,
            additions: null,
            deletions: null,
            owner: "unattributed",
          },
        ]}
      />
    );

    expect(screen.getByText("Unattributed")).toBeInTheDocument();
    expect(screen.getAllByText(BRANCH_UNAVAILABLE_LABEL)).not.toHaveLength(0);
  });

  it("links repository cells and exposes collision-safe full identities", () => {
    const colliding = {
      ...fullRow,
      id: "other%2Fweb::feature",
      branchName: "feature/other",
      repo: "other/web",
    };
    const unique = {
      ...fullRow,
      id: "owner%2Fapi::feature",
      branchName: "feature/api",
      repo: "owner/api",
    };
    render(
      <BranchesTable
        allRows={[fullRow, colliding, unique]}
        approved
        items={[fullRow, colliding, unique]}
        visibleColumns={new Set(["repo"])}
      />
    );

    const ownerRepo = screen.getByRole("link", {
      name: "owner/web repository on GitHub",
    });
    expect(ownerRepo).toHaveAttribute("href", "https://github.com/owner/web");
    expect(ownerRepo).toHaveAttribute("title", "owner/web");
    expect(ownerRepo).toHaveTextContent("owner/web");
    expect(
      screen.getByRole("link", {
        name: "other/web repository on GitHub",
      })
    ).toHaveTextContent("other/web");
    const uniqueRepo = screen.getByRole("link", {
      name: "owner/api repository on GitHub",
    });
    expect(uniqueRepo).toHaveTextContent("api");
    expect(uniqueRepo).toHaveAttribute("title", "owner/api");
  });

  it("names the approved PR chip with the short repo, keeping the org only when it disambiguates", () => {
    const ownerWeb = {
      ...fullRow,
      prNumber: 42,
      prRepo: "owner/web",
      prUrl: "https://github.com/owner/web/pull/42",
    };
    const otherWeb = {
      ...fullRow,
      branchName: "feature/other",
      id: "other%2Fweb::feature",
      prNumber: 43,
      prRepo: "other/web",
      prUrl: "https://github.com/other/web/pull/43",
      repo: "other/web",
    };
    const ownerApi = {
      ...fullRow,
      branchName: "feature/api",
      id: "owner%2Fapi::feature",
      prNumber: 44,
      prRepo: "owner/api",
      prUrl: "https://github.com/owner/api/pull/44",
      repo: "owner/api",
    };
    render(
      <BranchesTable
        allRows={[ownerWeb, otherWeb, ownerApi]}
        approved
        items={[ownerWeb, otherWeb, ownerApi]}
        visibleColumns={new Set(["pr"])}
      />
    );

    expect(screen.getByRole("link", { name: "api#44" })).toBeInTheDocument();
    expect(screen.queryByText("owner/api")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "owner/web#42" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "other/web#43" })
    ).toBeInTheDocument();
  });

  it("renders exactly one grid cell per template track (no phantom trailing cell)", () => {
    render(<BranchesTable items={[fullRow]} />);

    const headerEl = screen.getByText("Branch").closest("div.grid");
    const rowEl = screen.getByText("feature/full").closest("div.grid");
    expect(headerEl).not.toBeNull();
    expect(rowEl).not.toBeNull();

    const header = gridShape(headerEl as Element);
    const row = gridShape(rowEl as Element);
    expect(header.tracks).toBeGreaterThan(0);
    expect(header.children).toBe(header.tracks);
    expect(row.children).toBe(row.tracks);
  });
});

describe("BranchesTable column set + order — prototype reconciliation (FEA-4006, FEA-4066)", () => {
  const EXPECTED_HEADERS_IN_ORDER = [
    "Branch",
    OWNER_HEADER,
    REPOSITORY_HEADER,
    STATUS_HEADER,
    "Last active",
    "Linked sessions",
    "Changes",
    "Pull request",
    CHECKS_HEADER,
  ] as const;

  it("renders exactly the prototype's columns, in order, and none excluded", () => {
    render(
      <BranchesTable
        items={[
          fullRow,
          {
            ...fullRow,
            id: "second",
            branchName: "feature/second",
            owner: "Sam Lee",
            repo: "owner/api",
            status: BranchRowStatus.Merged,
          },
        ]}
      />
    );
    const headerRow = screen.getByText("Branch").closest("div.grid");
    expect(headerRow).not.toBeNull();
    const renderedHeaders = [...(headerRow as HTMLElement).children]
      .map((cell) => cell.textContent?.trim() ?? "")
      .filter((label) => label.length > 0);
    expect(renderedHeaders).toEqual([...EXPECTED_HEADERS_IN_ORDER]);
    expect(screen.getByText(CHECKS_HEADER)).toBeInTheDocument();
    for (const excluded of [
      "Behind / Ahead",
      "Story points",
      "Projects",
      "Tags",
      "Issues",
      "Reviewer",
    ]) {
      expect(screen.queryByText(excluded)).not.toBeInTheDocument();
    }
  });

  it("renders a fully-enriched row's cells", () => {
    render(<BranchesTable items={[fullRow]} />);
    expect(screen.getByText("feature/full")).toBeInTheDocument();
    expect(screen.getAllByText("web")).toHaveLength(2);
    const prNumber = screen.getByText("#42");
    expect(prNumber.closest('[data-slot="chip"]')).toHaveTextContent("web#42");
    expect(screen.getByText("+10")).toBeInTheDocument();
    expect(screen.getByText("−5")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("12/12 passing")).toBeInTheDocument();
  });

  it("degrades github-live cells to the empty-value affordance when absent", () => {
    render(<BranchesTable items={[missingRow]} />);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText(BRANCH_UNAVAILABLE_LABEL)).toBeInTheDocument();
  });

  it("renders the Checks rollup value and degrades to empty when checks are absent (FEA-4066)", () => {
    render(
      <BranchesTable
        items={[
          fullRow,
          {
            ...missingRow,
            id: "no-checks",
            branchName: "feature/no-checks",
          },
        ]}
        visibleColumns={new Set(["checks"])}
      />
    );
    expect(screen.getByText(CHECKS_HEADER)).toBeInTheDocument();
    expect(screen.getByText("12/12 passing")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("degrades to empty when the passed count is absent, never fabricating a zero (FEA-4066)", () => {
    render(
      <BranchesTable
        items={[
          {
            ...fullRow,
            id: "web-bff",
            checksPassed: null,
            checksTotal: 9,
            checksStatus: ChecksStatus.Passing,
          },
          fullRow,
        ]}
        visibleColumns={new Set(["checks"])}
      />
    );
    expect(screen.queryByText("0/9 passing")).not.toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("tones the rollup by checksStatus so a failing build reads destructive (FEA-4066)", () => {
    render(
      <BranchesTable
        items={[
          {
            ...fullRow,
            id: "failing",
            checksPassed: 3,
            checksTotal: 9,
            checksStatus: ChecksStatus.Failing,
          },
          fullRow,
        ]}
        visibleColumns={new Set(["checks"])}
      />
    );
    const failing = screen.getByText("3/9 passing");
    expect(failing.className).toContain("text-destructive");
    const passing = screen.getByText("12/12 passing");
    expect(passing.className).toContain("text-success-foreground");
  });

  it("collapses the Checks column entirely when every row is empty (FEA-4066)", () => {
    render(
      <BranchesTable
        items={[
          { ...missingRow, id: "a", branchName: "wip/a" },
          { ...missingRow, id: "b", branchName: "wip/b" },
        ]}
        visibleColumns={new Set(["checks"])}
      />
    );
    expect(screen.queryByText(CHECKS_HEADER)).not.toBeInTheDocument();
  });
});

describe("BranchesTable Owner column (on by default, hideable)", () => {
  it("renders the Owner header + actor only when visibleColumns includes owner", () => {
    render(
      <BranchesTable
        items={[fullRow]}
        visibleColumns={new Set(["repo", "status", "owner"])}
      />
    );
    expect(screen.getByText(OWNER_HEADER)).toBeInTheDocument();
    expect(screen.getByText("Alex Rivera")).toBeInTheDocument();
  });

  it("renders the shared em-dash empty value for a null actor (FEA-3432)", () => {
    render(
      <BranchesTable items={[missingRow]} visibleColumns={new Set(["owner"])} />
    );
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText(RENDER_UNATTRIBUTED)).not.toBeInTheDocument();
  });

  it("hides Owner when visibleColumns omits it (opt-in)", () => {
    render(
      <BranchesTable items={[fullRow]} visibleColumns={new Set(["repo"])} />
    );
    expect(screen.queryByText(OWNER_HEADER)).not.toBeInTheDocument();
  });
});

describe("BranchesTable row→detail navigation (C2)", () => {
  it("wraps the Name lead in an anchor to the branch href when provided", () => {
    render(
      <BranchesTable
        getBranchHref={(item) => `#/branches/${item.id}`}
        items={[missingRow]}
      />,
      { wrapper: AppCoreStoryProviders }
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "#/branches/local::wip");
    expect(link).toHaveTextContent("wip/local");
  });

  it("renders a plain (non-link) lead when getBranchHref is omitted", () => {
    render(<BranchesTable items={[missingRow]} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("wip/local")).toBeInTheDocument();
  });

  it("delegates lead rendering to the platform-owned render seam", () => {
    render(
      <BranchesTable
        getBranchHref={(item) => `#/branches/${item.id}`}
        items={[missingRow]}
        renderBranchLink={({ children, className, item }) => (
          <span className={className} data-branch-id={item.id}>
            {children}
          </span>
        )}
      />
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(
      screen.getByText("wip/local").closest("[data-branch-id]")
    ).toHaveAttribute("data-branch-id", missingRow.id);
  });

  it("links EVERY row's lead, including the first, not just later rows", () => {
    render(
      <BranchesTable
        getBranchHref={(item) => `#/branches/${item.id}`}
        items={[fullRow, missingRow]}
      />,
      { wrapper: AppCoreStoryProviders }
    );
    const leadHrefs = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"))
      .filter((href) => href?.startsWith("#/branches/"));
    expect(leadHrefs).toContain(`#/branches/${fullRow.id}`);
    expect(leadHrefs).toContain(`#/branches/${missingRow.id}`);
  });

  it("drives the navigation adapter when the Name lead is clicked (not a raw anchor)", () => {
    const nav = createMemoryNavigation({ initialPath: "/branches" });
    render(
      <NavigationProvider adapter={nav.adapter}>
        <BranchesTable
          getBranchHref={(item) => `/branches/${item.id}`}
          items={[missingRow]}
        />
      </NavigationProvider>
    );

    fireEvent.click(screen.getByRole("link", { name: RE_WIP_LOCAL_NAME }));

    expect(nav.getCurrentHref()).toBe(`/branches/${missingRow.id}`);
    expect(nav.getHistory()).toContain(`/branches/${missingRow.id}`);
  });
});

describe("BranchesTable Linked Sessions count → sessions link (FEA-4259)", () => {
  it("renders the count as a link to getSessionsHref with an accessible name", () => {
    render(
      <BranchesTable
        getSessionsHref={(item) =>
          `#/branches/${item.id}?tab=sessions-timeline`
        }
        items={[fullRow]}
      />,
      { wrapper: AppCoreStoryProviders }
    );

    const link = screen.getByRole("link", { name: RE_LINKED_SESSIONS });
    expect(link).toHaveAttribute(
      "href",
      `#/branches/${fullRow.id}?tab=sessions-timeline`
    );
    expect(link).toHaveAccessibleName("3 linked sessions");
    expect(link).toHaveTextContent("3");
  });

  it("uses the singular accessible name for a single-session branch", () => {
    render(
      <BranchesTable
        getSessionsHref={(item) =>
          `#/branches/${item.id}?tab=sessions-timeline`
        }
        items={[{ ...fullRow, sessionCount: 1 }]}
      />,
      { wrapper: AppCoreStoryProviders }
    );
    expect(
      screen.getByRole("link", { name: RE_LINKED_SESSIONS })
    ).toHaveAccessibleName("1 linked session");
  });

  it("does NOT render a dead link for a zero-session branch (honest degrade)", () => {
    render(
      <BranchesTable
        getSessionsHref={(item) =>
          `#/branches/${item.id}?tab=sessions-timeline`
        }
        items={[missingRow]}
      />,
      { wrapper: AppCoreStoryProviders }
    );
    expect(
      screen.queryByRole("link", { name: RE_LINKED_SESSIONS })
    ).not.toBeInTheDocument();
  });

  it("renders a plain (non-link) count when getSessionsHref is omitted", () => {
    render(<BranchesTable items={[fullRow]} />, {
      wrapper: AppCoreStoryProviders,
    });
    expect(
      screen.queryByRole("link", { name: RE_LINKED_SESSIONS })
    ).not.toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("drives the navigation adapter when the count is clicked (not a raw anchor)", () => {
    const nav = createMemoryNavigation({ initialPath: "/branches" });
    const target = `/branches/${fullRow.id}?tab=sessions-timeline`;
    render(
      <NavigationProvider adapter={nav.adapter}>
        <BranchesTable getSessionsHref={() => target} items={[fullRow]} />
      </NavigationProvider>
    );

    fireEvent.click(screen.getByRole("link", { name: RE_LINKED_SESSIONS }));

    expect(nav.getCurrentHref()).toBe(target);
    expect(nav.getHistory()).toContain(target);
  });
});

describe("BranchesTable low-variance status label + collapse — FEA-3968", () => {
  const openA: BranchRow = {
    ...fullRow,
    id: "a",
    branchName: "feature/a",
    prNumber: null,
    prState: null,
  };
  const openB: BranchRow = {
    ...fullRow,
    id: "b",
    branchName: "feature/b",
    owner: "Sam Lee",
    prNumber: null,
    prState: null,
  };
  const mergedB: BranchRow = {
    ...openB,
    status: BranchRowStatus.Merged,
  };

  it("renders Status as a plain colored label, not a filled chip", () => {
    render(<BranchesTable items={[fullRow]} />);
    const label = screen.getByText(
      BRANCH_STATUS_CONFIG[BranchRowStatus.Open].label
    );
    expect(label.className).toContain("truncate");
    expect(label.className).not.toContain("rounded-full");
  });

  it("collapses the Status column when every visible row is the same status", () => {
    render(<BranchesTable items={[openA, openB]} />);
    expect(screen.queryByText(STATUS_HEADER)).not.toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_STATUS_CONFIG[BranchRowStatus.Open].label)
    ).not.toBeInTheDocument();
  });

  it("keeps the Status column (emphasis) when status varies across rows", () => {
    render(<BranchesTable items={[openA, mergedB]} />);
    expect(screen.getByText(STATUS_HEADER)).toBeInTheDocument();
    expect(
      screen.getByText(BRANCH_STATUS_CONFIG[BranchRowStatus.Open].label)
    ).toBeInTheDocument();
    expect(screen.getByText("Merged")).toBeInTheDocument();
  });

  it("collapses Repository by the DISPLAYED short name, not the full path (whitlockk)", () => {
    const acmeWeb: BranchRow = { ...openA, repo: "acme/web" };
    const otherWeb: BranchRow = { ...openB, repo: "other/web" };
    render(
      <BranchesTable
        items={[acmeWeb, otherWeb]}
        visibleColumns={new Set(["repo"])}
      />
    );
    expect(screen.queryByText(REPOSITORY_HEADER)).not.toBeInTheDocument();
    expect(screen.queryByText("web")).not.toBeInTheDocument();
  });

  it("never collapses the active sort column even when it is constant (whitlockk)", () => {
    render(
      <BranchesTable
        items={[openA, openB]}
        onSort={() => {}}
        sortBy="status"
        sortDir="asc"
      />
    );
    expect(screen.getByText(STATUS_HEADER)).toBeInTheDocument();
  });
});

describe("BranchesTable column reorder — FEA-4021", () => {
  const rowB: BranchRow = {
    ...fullRow,
    id: "owner%2Fweb::feature-b",
    branchName: "feature/b",
    owner: "Sam Chen",
    repo: "acme/api",
    sessionCount: 1,
  };

  function renderReorderable(
    onColumnOrderChange: (order: string[]) => void,
    columnOrder?: string[]
  ) {
    return render(
      <BranchesTable
        columnOrder={columnOrder}
        items={[fullRow, rowB]}
        onColumnOrderChange={onColumnOrderChange}
      />
    );
  }

  it("renders a keyboard-operable column control per reorderable data column", () => {
    renderReorderable(() => {});
    expect(
      screen.getByRole("button", { name: "Owner column options" })
    ).toBeInTheDocument();
    const controls = screen.getAllByRole("button", { name: RE_COLUMN_OPTIONS });
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control.getAttribute("aria-label")).not.toBe(" column options");
    }
  });

  it("emits a new column order when a column is moved right via keyboard", async () => {
    const emitted: string[][] = [];
    renderReorderable((order) => {
      emitted.push(order);
    });
    await moveOwnerRight();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].slice(0, 2)).toEqual(["repo", "owner"]);
  });

  it("keeps a hidden column in the emitted order when the visible subset is reordered", async () => {
    const emitted: string[][] = [];
    render(
      <BranchesTable
        items={[fullRow, rowB]}
        onColumnOrderChange={(order) => emitted.push(order)}
        visibleColumns={
          new Set(["owner", "repo", "lastActivity", "sessions", "changes"])
        }
      />
    );
    await moveOwnerRight();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toContain("status");
    expect(emitted[0].indexOf("status")).toBe(2);
    expect(emitted[0].indexOf("repo")).toBeLessThan(
      emitted[0].indexOf("owner")
    );
  });

  it("renders data columns in the persisted order (repo before owner)", () => {
    renderReorderable(() => {}, ["repo", "owner"]);
    const headerEl = screen.getByText("Branch").closest("div.grid");
    expect(headerEl).not.toBeNull();
    const cells = [
      ...(headerEl as Element).querySelectorAll("[data-column-id]"),
    ].map((cell) => cell.getAttribute("data-column-id"));
    expect(cells).toContain("repo");
    expect(cells).toContain("owner");
    expect(cells.indexOf("repo")).toBeLessThan(cells.indexOf("owner"));
  });
});

describe("BranchesTable column resize — FEA-4168", () => {
  const rowB: BranchRow = {
    ...fullRow,
    id: "owner%2Fweb::feature-b",
    branchName: "feature/b",
    owner: "Sam Chen",
    repo: "acme/api",
    sessionCount: 1,
  };

  function splitTracks(template: string): string[] {
    const tracks: string[] = [];
    let depth = 0;
    let token = "";
    for (const ch of template.trim()) {
      if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
      if (ch === " " && depth === 0) {
        if (token) {
          tracks.push(token);
          token = "";
        }
      } else {
        token += ch;
      }
    }
    if (token) {
      tracks.push(token);
    }
    return tracks;
  }

  function trackFor(headerEl: Element, columnId: string): string | null {
    const style = headerEl.getAttribute("style") ?? "";
    const match = style.match(GRID_TEMPLATE_RE);
    if (!match) {
      return null;
    }
    const tracks = splitTracks(match[1]);
    const cells = [...headerEl.querySelectorAll("[data-column-id]")]
      .map((c) => c.getAttribute("data-column-id"))
      .filter((id) => id !== LEADING_COLUMN_DATA_ID);
    const dataIndex = cells.indexOf(columnId);
    return dataIndex === -1 ? null : (tracks[dataIndex + 1] ?? null);
  }

  it("renders a keyboard-operable resize handle per data column", () => {
    render(
      <BranchesTable
        columnWidths={{}}
        items={[fullRow, rowB]}
        onColumnWidthChange={() => {}}
      />
    );
    expect(
      screen.getByRole("button", { name: RE_RESIZE_OWNER })
    ).toBeInTheDocument();
  });

  it("emits no resize handle when onColumnWidthChange is absent", () => {
    render(<BranchesTable items={[fullRow, rowB]} />);
    expect(
      screen.queryByRole("button", { name: RE_RESIZE_HANDLE })
    ).not.toBeInTheDocument();
  });

  it("applies a persisted width to the column's grid track (restore)", () => {
    render(
      <BranchesTable
        columnWidths={{ owner: 240 }}
        items={[fullRow, rowB]}
        onColumnWidthChange={() => {}}
      />
    );
    const headerEl = screen.getByText("Branch").closest("div.grid");
    expect(headerEl).not.toBeNull();
    expect(trackFor(headerEl as Element, "owner")).toBe("240px");
  });

  it("emits a new width for the resized column via keyboard (persist)", () => {
    const emitted: [string, number][] = [];
    render(
      <BranchesTable
        columnWidths={{ owner: 150 }}
        items={[fullRow, rowB]}
        onColumnWidthChange={(id, width) => emitted.push([id, width])}
      />
    );
    const handle = screen.getByRole("button", { name: RE_RESIZE_OWNER });
    const notPrevented = fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(notPrevented).toBe(false);
    expect(emitted).toHaveLength(1);
    expect(emitted[0][0]).toBe("owner");
    expect(emitted[0][1]).toBeGreaterThan(150);
  });
});

async function moveOwnerRight() {
  const user = userEvent.setup();
  act(() =>
    screen.getByRole("button", { name: "Owner column options" }).focus()
  );
  await user.keyboard("{Enter}");
  const moveMenu = await screen.findByRole("menuitem", { name: "Move column" });
  act(() => moveMenu.focus());
  await user.keyboard("{ArrowRight}");
  const move = await screen.findByRole("menuitem", { name: "Move right" });
  act(() => move.focus());
  await user.keyboard("{Enter}");
}
