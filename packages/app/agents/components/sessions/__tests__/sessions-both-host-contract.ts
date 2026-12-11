import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import type { BothHostRenderContract } from "@repo/app/shared/testing/both-host-render-contract";
import {
  DESKTOP_HOST,
  foundOrAbsent,
} from "@repo/app/shared/testing/both-host-render-contract";
import { screen } from "@testing-library/react";

export type SessionsBothHostFixture = {
  readonly items: readonly AgentSessionListItem[];
  readonly statusFilter?: typeof SESSION_STATUS.ACTIVE;
  readonly total?: number;
};

const RECENT = new Date(Date.now() - 60 * 60 * 1000);

export const CONTRACT_SESSIONS: readonly AgentSessionListItem[] = [
  createAgentSessionListItemFixture({
    endedAt: RECENT,
    id: "ses-both-host-1",
    lastActivityAt: RECENT,
    name: "agent/both-host-one",
    startedAt: RECENT,
    updatedAt: RECENT,
  }),
  createAgentSessionListItemFixture({
    endedAt: RECENT,
    id: "ses-both-host-2",
    lastActivityAt: RECENT,
    name: "agent/both-host-two",
    startedAt: RECENT,
    updatedAt: RECENT,
  }),
];

function favoriteControlName(item: AgentSessionListItem): string {
  return `Add ${item.name} to favorites`;
}

async function everySessionNamed({
  items,
}: SessionsBothHostFixture): Promise<string | undefined> {
  for (const item of items) {
    const named = await foundOrAbsent(() =>
      screen.findAllByText(item.name ?? "")
    );
    if (named === undefined) {
      return `no element names the session "${item.name}"`;
    }
  }
  return undefined;
}

async function sharedChampionComposition({
  items,
}: SessionsBothHostFixture): Promise<string | undefined> {
  const list = await foundOrAbsent(() =>
    screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
  );
  if (!list) {
    return "the shared SessionsListSurfaceV2 list region is absent";
  }
  if (!list.querySelector('[data-testid="sessions-live-update-status"]')) {
    return "the shared live-update region is absent from the list";
  }
  for (const item of items) {
    const row = list.querySelector(`[data-grid-row-id="${item.id}"]`);
    if (!row?.textContent?.includes(item.name ?? "")) {
      return `the shared grid row for ${item.id} is absent`;
    }
  }
  return undefined;
}

async function favoriteControls({
  items,
}: SessionsBothHostFixture): Promise<string | undefined> {
  for (const item of items) {
    const name = favoriteControlName(item);
    const star = await foundOrAbsent(() =>
      screen.findByRole("button", { name })
    );
    if (star === undefined) {
      return `no control named "${name}" is on screen`;
    }
    if (star.closest(TABLE_ROW_SELECTOR) === null) {
      return `the control named "${name}" is not inside a table row`;
    }
  }
  return undefined;
}

async function filteredRowsAndCount({
  items,
  statusFilter,
  total,
}: SessionsBothHostFixture): Promise<string | undefined> {
  if (!(statusFilter && total)) {
    return "the filtered population fixture is incomplete";
  }
  const chip = await foundOrAbsent(() =>
    screen.findByLabelText(
      `Remove Status: ${artifactStatusLabel(
        sessionStatusView("status-filter", statusFilter)
      )} filter`
    )
  );
  if (!chip) {
    return "the selected status filter has no visible chip";
  }
  for (const item of items) {
    const row = await foundOrAbsent(() => screen.findByText(item.name ?? ""));
    if (!row) {
      return `the filtered row "${item.name}" is absent`;
    }
  }
  if (screen.queryByText(CONTRACT_SESSIONS[1]!.name ?? "")) {
    return "the host displayed a row excluded by the filtered read";
  }
  return undefined;
}

const TABLE_ROW_SELECTOR = '[role="row"]';

const NOT_AN_ARTIFACT_ID =
  "Favourites are keyed on an artifact id written through /artifacts/favorites, and a local-mode session id is not one, so this shell has nothing for the star to read or persist against.";

export const SESSIONS_BOTH_HOST_CONTRACT: BothHostRenderContract<SessionsBothHostFixture> =
  {
    surface: "Sessions list surface v2",
    cases: [
      {
        renderProblem: sharedChampionComposition,
        fixture: { items: CONTRACT_SESSIONS },
        name: "mounts the shared SessionsListSurfaceV2 champion",
      },
      {
        renderProblem: everySessionNamed,
        fixture: { items: CONTRACT_SESSIONS },
        name: "names every session in the fixture",
      },
      {
        renderProblem: filteredRowsAndCount,
        fixture: {
          items: [CONTRACT_SESSIONS[0]!],
          statusFilter: SESSION_STATUS.ACTIVE,
          total: 31,
        },
        name: "shows the same filtered rows",
      },
      {
        divergence: { [DESKTOP_HOST]: NOT_AN_ARTIFACT_ID },
        renderProblem: favoriteControls,
        fixture: { items: CONTRACT_SESSIONS },
        name: "offers a favorite control on the rows",
      },
    ],
  };
