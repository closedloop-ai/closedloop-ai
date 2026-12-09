import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { TABLE_GROUP_PARAM } from "@repo/app/shared/lib/table-group-view-params";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { GRID_TABLE_SCROLL_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import { expect, fireEvent, waitFor, within } from "storybook/test";
import { z } from "zod";
import { sessionListResponse } from "./live-app-fixtures";
import { sessionsListFixtureBody } from "./sessions-keyset-fixtures";
import { sessionsListRowsFixture } from "./sessions-list-fixtures";

/**
 * ISS-13708 AC-3: the Sessions list grouped for the visit, with one grouped
 * cell's next page held in flight, and the play checks that its loading rows
 * render under that cell only (ISS-13697 ruling).
 */

/** The route grouped for the visit by these columns' levels. */
export function groupedPath(
  basePath: string,
  columnIds: readonly string[]
): string {
  const params = new URLSearchParams();
  for (const columnId of columnIds) {
    params.append(TABLE_GROUP_PARAM, columnId);
  }
  return `${basePath}?${params.toString()}`;
}

/**
 * The list read, with one grouped cell paged: its first page holds its first
 * row and promises more, and its next page never answers, so the cell stays
 * loading. Every other read answers as the Sessions list fixture does.
 */
export function heldNextPageList(
  groupKey: string,
  secondaryGroupKey?: string
): FixtureRoute {
  const envelope = {
    ...sessionListResponse(sessionsListRowsFixture),
    viewerScope: AgentSessionViewerScope.Organization,
  };
  return {
    method: "GET",
    path: "/agent-sessions",
    respond: ({ searchParams }) => {
      const body = sessionsListFixtureBody(searchParams, envelope);
      if (
        !(
          searchParams.get("pageMode") === ListPageMode.Keyset &&
          searchParams.get("view") !== ListPageView.Groups &&
          searchParams.get("groupKey") === groupKey &&
          searchParams.get("secondaryGroupKey") === (secondaryGroupKey ?? null)
        )
      ) {
        return body;
      }
      if (searchParams.has("cursor")) {
        return new Promise(() => undefined);
      }
      const page = KEYSET_CELL_PAGE_SCHEMA.parse(body);
      return {
        ...page,
        items: page.items.slice(0, 1),
        hasMore: true,
        nextCursor: HELD_CURSOR,
      };
    },
  };
}

/**
 * The held cell shows its six loading rows, the sibling cell shows none, and
 * no loading row renders anywhere else in the list.
 */
export async function expectLoadingOnlyUnder(
  canvasElement: HTMLElement,
  cellId: string,
  siblingCellId: string
): Promise<void> {
  const cell = await expectHeldCellLoading(canvasElement, cellId);
  await expect(
    cellGroup(canvasElement, siblingCellId).querySelector(LOADING_ROW_SELECTOR)
  ).toBeNull();
  await expect(
    canvasElement.querySelectorAll(LOADING_ROW_SELECTOR)
  ).toHaveLength(cell.querySelectorAll(LOADING_ROW_SELECTOR).length);
}

/**
 * Waits for the held cell's first row, nudges the list's near-end check (a
 * browser's observer does it on its own), and returns the cell once its six
 * loading rows render inside it.
 */
async function expectHeldCellLoading(
  canvasElement: HTMLElement,
  cellId: string
): Promise<HTMLElement> {
  const cell = await waitFor(() => cellGroup(canvasElement, cellId), {
    timeout: 5000,
  });
  await waitFor(
    () =>
      expect(
        cell.querySelectorAll("[data-grid-row-id]").length
      ).toBeGreaterThan(0),
    { timeout: 5000 }
  );
  fireEvent.scroll(
    within(canvasElement).getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
  );
  await waitFor(() =>
    expect(cell.querySelectorAll(LOADING_ROW_SELECTOR)).toHaveLength(6)
  );
  return cell;
}

function cellGroup(canvasElement: HTMLElement, cellId: string): HTMLElement {
  const cell = canvasElement.querySelector<HTMLElement>(
    `[data-grid-cell-id='${cellId}']`
  );
  if (!cell) {
    throw new Error(`Expected the grouped cell ${cellId}`);
  }
  return cell;
}

const LOADING_ROW_SELECTOR = "[data-paged-list-loading-row]";
const HELD_CURSOR = "held-next-page";
const KEYSET_CELL_PAGE_SCHEMA = z
  .object({ items: z.array(z.unknown()) })
  .passthrough();
