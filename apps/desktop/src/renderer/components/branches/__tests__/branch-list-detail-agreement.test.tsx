import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import { BranchShellView } from "@repo/app/branches/components/branch-shell-view";
import { BranchesTable } from "@repo/app/branches/components/branches-table";
import { RENDER_MISSING } from "@repo/app/branches/lib/branch-row";
import { adaptBranchRows } from "@repo/app/branches/lib/branch-row-adapter";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeSource,
  openPullRequestRow,
  phaseProjectionRows,
} from "../../../../../test/shared-branches-test-helpers.js";
import {
  getSharedBranchDetail,
  getSharedBranches,
} from "../../../../main/branch/shared-branches-api.js";

const FIXED_NOW = new Date("2026-06-12T09:00:00.000Z");

const LAST_ACTIVE_COLUMN = "lastActivity";
const PULL_REQUEST_COLUMN = "pr";

const RENDERED_CURRENCY_PATTERN = /\$\d/;

const FIXTURE_PR_NUMBER = openPullRequestRow().pr_number;

type DesktopBranchDetail = NonNullable<
  Awaited<ReturnType<typeof getSharedBranchDetail>>
>;

function renderListColumn(
  items: ReturnType<typeof adaptBranchRows>,
  columnId: string
) {
  return render(
    <AppCoreStoryProviders>
      <BranchesTable
        allRows={items}
        approved
        columnOrder={[]}
        columnWidths={{}}
        items={items}
        onColumnOrderChange={() => undefined}
        onColumnWidthChange={() => undefined}
        onSort={() => undefined}
        sortBy="updated"
        sortDir="desc"
        visibleColumns={new Set([columnId])}
      />
    </AppCoreStoryProviders>
  );
}

function renderDetail(detail: DesktopBranchDetail) {
  return render(
    <AppCoreStoryProviders>
      <BranchShellView
        backHref="/branches"
        branchId={detail.id}
        detail={detail}
        isError={false}
        isLoading={false}
      />
    </AppCoreStoryProviders>
  );
}

function cellText(container: HTMLElement, columnId: string): string {
  const rows = Array.from(container.querySelectorAll('[role="row"]'));
  const dataRow = rows.at(-1);
  if (!dataRow || rows.length < 2) {
    throw new Error("branches table rendered no data row");
  }
  const cell = dataRow.querySelector(`[data-column-id="${columnId}"]`);
  if (!cell) {
    throw new Error(`branches table rendered no ${columnId} cell`);
  }
  return normalize(cell.textContent ?? "");
}

function prLinkNames(container: HTMLElement, prUrl: string): string[] {
  return Array.from(
    container.querySelectorAll<HTMLAnchorElement>(`a[href="${prUrl}"]`)
  )
    .map((anchor) =>
      normalize(anchor.getAttribute("aria-label") ?? anchor.textContent ?? "")
    )
    .filter((name) => name.length > 0);
}

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

async function readListAndDetail() {
  const rows = phaseProjectionRows();
  const list = await getSharedBranches(makeSource(rows), {});
  const listRow = list.items[0];
  if (!listRow) {
    throw new Error("desktop list produced no row for the stored branch");
  }
  const detail = await getSharedBranchDetail(makeSource(rows), listRow.id);
  if (!detail) {
    throw new Error("desktop detail produced no record for the stored branch");
  }
  return { detail, listRow };
}

describe("Branches list and detail agree on one branch (ISS-6725)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders Last active and PR identity on the list row", async () => {
    const { listRow } = await readListAndDetail();
    const items = adaptBranchRows([listRow]);

    const lastActiveRender = renderListColumn(items, LAST_ACTIVE_COLUMN);
    const lastActive = cellText(lastActiveRender.container, LAST_ACTIVE_COLUMN);
    lastActiveRender.unmount();

    const pullRequestRender = renderListColumn(items, PULL_REQUEST_COLUMN);
    const pullRequest = cellText(
      pullRequestRender.container,
      PULL_REQUEST_COLUMN
    );
    pullRequestRender.unmount();

    expect(lastActive).toBe(items[0]?.lastActivityLabel);
    expect(lastActive).not.toBe(RENDER_MISSING);
    expect(lastActive).not.toBe(pullRequest);
    expect(pullRequest).toContain(String(FIXTURE_PR_NUMBER));
  });

  it("renders the cost and PR identity on the detail page", async () => {
    const { detail, listRow } = await readListAndDetail();

    const detailRender = renderDetail(detail);
    const detailText = normalize(detailRender.container.textContent ?? "");

    expect(detailText).toMatch(RENDERED_CURRENCY_PATTERN);
    expect(
      prLinkNames(detailRender.container, listRow.prUrl ?? "").length
    ).toBeGreaterThan(0);

    detailRender.unmount();
  });

  it("renders an unobserved pull request as Unconfirmed on the desktop list", async () => {
    const { listRow } = await readListAndDetail();
    const items = adaptBranchRows([
      { ...listRow, prState: null, prTitle: null },
    ]);

    const render = renderListColumn(items, PULL_REQUEST_COLUMN);
    const cell = cellText(render.container, PULL_REQUEST_COLUMN);
    render.unmount();

    expect(cell).toContain(`#${FIXTURE_PR_NUMBER}`);
    expect(cell).toContain("Unconfirmed");
    expect(cell).not.toContain("Open");
  });

  it("agrees between the list row and the detail page", async () => {
    const { detail, listRow } = await readListAndDetail();

    const listCost = resolveAttributedBranchCost(listRow);
    expect(listRow.lastActivityAt).not.toBe("");
    expect(Number.isFinite(listCost)).toBe(true);

    expect(detail.lastActivityAt).toStrictEqual(listRow.lastActivityAt);
    expect(resolveAttributedBranchCost(detail)).toBe(listCost);

    const listRender = renderListColumn(
      adaptBranchRows([listRow]),
      PULL_REQUEST_COLUMN
    );
    const detailRender = renderDetail(detail);

    const listCell = cellText(listRender.container, PULL_REQUEST_COLUMN);
    const detailPrNames = prLinkNames(
      detailRender.container,
      listRow.prUrl ?? ""
    );

    expect(detailPrNames.length).toBeGreaterThan(0);
    expect(listCell).toContain(String(detail.prNumber));
    for (const name of detailPrNames) {
      expect(name).toContain(String(listRow.prNumber));
    }
    expect(detail.prTitle).toBe(listRow.prTitle);
    expect(detail.prUrl).toBe(listRow.prUrl);

    listRender.unmount();
    detailRender.unmount();
  });
});
