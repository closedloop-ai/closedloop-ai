import { expect, type Locator, type Page, test } from "@playwright/test";
import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact.ts";
import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display.ts";
import { IssueStatus } from "@repo/api/src/types/document.ts";
import type { ProjectArtifactBoardPageResponse } from "@repo/api/src/types/project-artifact-board-page.ts";

import { shouldVirtualizeArtifactBoardCards } from "../../shared/components/generic-artifact-surface/artifact-board/artifact-board-virtualization.ts";

const laneStatuses = [
  IssueStatus.Todo,
  IssueStatus.InProgress,
  IssueStatus.InReview,
];
const displayedStatuses = [
  DISPLAYED_ARTIFACT_STATUS.Todo,
  DISPLAYED_ARTIFACT_STATUS.InProgress,
  DISPLAYED_ARTIFACT_STATUS.InReview,
];
const pageEnds = [12, 24, 48];
const timestamp = new Date("2026-11-03T16:20:00Z");

export function projectBoardScrollPage(
  projectId: string,
  cursor: string | null
): ProjectArtifactBoardPageResponse {
  const pageIndex = cursor ? Number(cursor) : 0;
  const start = pageEnds[pageIndex - 1] ?? 0;
  const end = pageEnds[pageIndex]!;
  const lanes = laneStatuses.map((status, laneIndex) => ({
    id: status,
    label: status,
    complete: pageIndex === pageEnds.length - 1,
    count: pageEnds.at(-1)!,
    representedCount: laneRepresentedCounts[laneIndex]!,
    cards: Array.from({ length: end - start }, (_, offset) => {
      const index = start + offset;
      return {
        artifact: {
          assignee: null,
          assigneeId: null,
          createdAt: timestamp,
          createdById: null,
          dueDate: null,
          externalUrl: null,
          id: boardScrollCardId(laneIndex, index),
          name: `Board scroll ${laneIndex + 1} card ${index + 1}`,
          organizationId: "00000000-0000-4000-8000-000000000001",
          priority: null,
          projectId,
          slug: `ISS-${laneIndex * 100 + index + 1}`,
          sortOrder: index,
          status,
          subtype: ArtifactSubtype.Feature,
          type: ArtifactType.Document,
          updatedAt: timestamp,
        },
        descendantCount: 0,
      };
    }),
  }));
  return {
    lanes,
    ...(pageIndex < pageEnds.length - 1
      ? { nextCursor: String(pageIndex + 1) }
      : {}),
    populationRevision: "a".repeat(64),
    rootIds: lanes.flatMap((lane) =>
      lane.cards.map((card) => card.artifact.id)
    ),
  };
}

export function boardScrollCardId(laneIndex: number, index: number): string {
  return `00000000-0000-4000-8000-${String(laneIndex * 100 + index + 1).padStart(12, "0")}`;
}

export async function expectProjectBoardScroll(page: Page): Promise<void> {
  const board = page.locator("[data-artifact-board]");
  await expect(board).toBeVisible({ timeout: 45_000 });
  for (const [pageIndex, end] of pageEnds.entries()) {
    if (shouldVirtualizeArtifactBoardCards(end)) {
      await expect(
        board.locator("[data-artifact-board-card-window]")
      ).toHaveCount(laneStatuses.length);
    } else {
      await expect(
        board.locator(
          `[data-artifact-board-card="${boardScrollCardId(0, end - 1)}"]`
        )
      ).toHaveCount(1);
    }
    await expect(board.locator("[data-artifact-board-card]")).not.toHaveCount(
      0
    );
    await expectNoPhantomScroll(board);
    await expectRepresentedLaneHeaders(board);
    for (const [laneIndex, status] of displayedStatuses.entries()) {
      await expectLaneEdges(page, board, laneIndex, status, end);
    }
    const loadMore = page.getByRole("button", {
      name: "Load more",
      exact: true,
    });
    if (end < pageEnds.at(-1)!) {
      await expect(loadMore).toBeInViewport();
      await loadMore.click();
      await expect(
        board.locator("[data-artifact-board-card-window]")
      ).toHaveCount(
        shouldVirtualizeArtifactBoardCards(pageEnds[pageIndex + 1]!)
          ? laneStatuses.length
          : 0
      );
    }
  }
  await expect(
    page.getByRole("button", { name: "Load more", exact: true })
  ).toHaveCount(0);
  await expectUnboundedBoardHost(board);
  const boardUrl = page.url();
  const lastLane = board.locator(
    `[data-artifact-board-lane="${displayedStatuses[2]}"]`
  );
  const scroller = lastLane.locator('[data-slot="kanban-column-body"]');
  await scroller.hover();
  const lastTitle = lastLane.getByRole("button", {
    name: "Board scroll 3 card 48",
    exact: true,
  });
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 100_000);
      return lastTitle.isVisible();
    })
    .toBe(true);
  await test.info().attach("board-after-pagination", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await lastTitle.click();
  await expect(page).toHaveURL(lastDocumentUrl, { timeout: 45_000 });
  await expect(board).toHaveCount(0, { timeout: 45_000 });
  await page.goto(boardUrl);
  const firstTitle = page.getByRole("button", {
    name: "Board scroll 1 card 1",
    exact: true,
  });
  await firstTitle.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(firstDocumentUrl, { timeout: 45_000 });
  await expect(board).toHaveCount(0, { timeout: 45_000 });
  await page.goto(boardUrl);
  await expect(board).toBeVisible({ timeout: 45_000 });
  await expectDragAutoScroll(page, board);
}

async function expectLaneEdges(
  page: Page,
  board: Locator,
  laneIndex: number,
  status: string,
  end: number
): Promise<void> {
  const lane = board.locator(`[data-artifact-board-lane="${status}"]`);
  const scroller = lane.locator('[data-slot="kanban-column-body"]');
  await scroller.scrollIntoViewIfNeeded();
  await scroller.hover();
  const last = lane.locator(
    `[data-artifact-board-card="${boardScrollCardId(laneIndex, end - 1)}"]`
  );
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 100_000);
      return last.isVisible();
    })
    .toBe(true);
  await expectContainedCard(last, scroller, board);
  await last
    .getByRole("button", {
      name: `Board scroll ${laneIndex + 1} card ${end}`,
      exact: true,
    })
    .click({ trial: true });
  if (shouldVirtualizeArtifactBoardCards(end)) {
    await expect(lane.locator("[data-artifact-board-card]")).not.toHaveCount(
      end
    );
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
  }
  const first = lane.locator(
    `[data-artifact-board-card="${boardScrollCardId(laneIndex, 0)}"]`
  );
  await first.focus();
  await expect(first).toBeFocused();
  await expect(first).toHaveAccessibleName(
    new RegExp(`Board scroll ${laneIndex + 1} card 1`)
  );
  await expectContainedCard(first, scroller, board);
  await first
    .getByRole("button", {
      name: `Board scroll ${laneIndex + 1} card 1`,
      exact: true,
    })
    .click({ trial: true });
  await expectNoPhantomScroll(board);
}

async function expectDragAutoScroll(page: Page, board: Locator): Promise<void> {
  const lane = board.locator(
    `[data-artifact-board-lane="${displayedStatuses[0]}"]`
  );
  const scroller = lane.locator('[data-slot="kanban-column-body"]');
  await scroller.scrollIntoViewIfNeeded();
  const card = lane.locator("[data-artifact-board-card]").first();
  const cardBox = await card.boundingBox();
  const scrollBox = await scroller.boundingBox();
  if (!(cardBox && scrollBox)) {
    throw new Error("Expected mounted card and lane");
  }
  await page.mouse.move(
    cardBox.x + cardBox.width - 4,
    cardBox.y + cardBox.height - 4
  );
  await page.mouse.down();
  try {
    await page.mouse.move(
      scrollBox.x + scrollBox.width / 2,
      scrollBox.y + scrollBox.height - 4,
      { steps: 10 }
    );
    await expect
      .poll(() => scroller.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await expectNoPhantomScroll(board);
  } finally {
    await page.keyboard.press("Escape");
    await page.mouse.up();
  }
}

async function expectNoPhantomScroll(board: Locator): Promise<void> {
  await expect
    .poll(() =>
      board.evaluate((element) => {
        let overflow = 0;
        for (
          let parent = element.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          const style = getComputedStyle(parent);
          if (["auto", "scroll"].includes(style.overflowY)) {
            overflow = Math.max(
              overflow,
              parent.scrollHeight - parent.clientHeight
            );
          }
        }
        return overflow;
      })
    )
    .toBeLessThanOrEqual(1);
}

async function expectContainedCard(
  card: Locator,
  scroller: Locator,
  board: Locator
): Promise<void> {
  await expect
    .poll(async () => {
      const [cardBox, scrollBox, boardBox] = await Promise.all([
        card.boundingBox(),
        scroller.boundingBox(),
        board.boundingBox(),
      ]);
      if (!(cardBox && scrollBox && boardBox)) {
        return false;
      }
      return (
        cardBox.y >= Math.max(scrollBox.y, boardBox.y) - 1 &&
        cardBox.y + cardBox.height <=
          Math.min(
            scrollBox.y + scrollBox.height,
            boardBox.y + boardBox.height
          ) +
            1
      );
    })
    .toBe(true);
}

const lastDocumentUrl = /\/documents\/ISS-248(?:[?#]|$)/;
const firstDocumentUrl = /\/documents\/ISS-1(?:[?#]|$)/;

async function expectUnboundedBoardHost(board: Locator): Promise<void> {
  const originalStyle = await board.evaluate((element) => {
    const parent = element.parentElement!;
    const style = parent.getAttribute("style");
    parent.style.display = "block";
    parent.style.height = "auto";
    return style;
  });
  try {
    const lane = board.locator("[data-artifact-board-lane]").first();
    const scroller = lane.locator('[data-slot="kanban-column-body"]');
    await expect
      .poll(() =>
        scroller.evaluate(
          (element) =>
            element.scrollHeight > element.clientHeight &&
            element.clientHeight > 0
        )
      )
      .toBe(true);
    await expect
      .poll(() => lane.locator("[data-artifact-board-card]").count())
      .toBeLessThan(pageEnds.at(-1)!);
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect(
      lane.locator(
        `[data-artifact-board-card="${boardScrollCardId(0, pageEnds.at(-1)! - 1)}"]`
      )
    ).toBeVisible();
  } finally {
    await board.evaluate((element, style) => {
      const parent = element.parentElement!;
      if (style === null) {
        parent.removeAttribute("style");
      } else {
        parent.setAttribute("style", style);
      }
    }, originalStyle);
  }
}

async function expectRepresentedLaneHeaders(board: Locator): Promise<void> {
  for (const [laneIndex, status] of displayedStatuses.entries()) {
    const lane = board.locator(`[data-artifact-board-lane="${status}"]`);
    await expect(lane).toHaveAccessibleName(
      ARTIFACT_STATUS_DISPLAY_LABELS[status]
    );
    const header = lane
      .locator('[data-slot="kanban-column-body"]')
      .locator("xpath=preceding-sibling::*[1]");
    await expect(
      header.getByText(String(laneRepresentedCounts[laneIndex]), {
        exact: true,
      })
    ).toBeVisible();
    await expect(
      header.getByText(String(pageEnds.at(-1)), { exact: true })
    ).toHaveCount(0);
  }
}

const laneRepresentedCounts = [517, 523, 529];
