import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import type { SessionsGroupedView } from "@repo/app/agents/lib/sessions-keyset-grouping";
import { SESSIONS_STATUS_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetSessionsPageTestState,
  useAgentSessionsMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => {
  const snapshot = {
    getToken: () => Promise.resolve(null),
    isLoaded: true,
    orgId: "org_test",
    userId: "user_test",
  };
  return {
    useAuthSnapshot: () => snapshot,
    useOptionalAuthSnapshot: () => snapshot,
  };
});

function lastGroupedView(): SessionsGroupedView | undefined {
  return useAgentSessionsMock.mock.calls.at(-1)?.[1]?.groupedView;
}

describe("Sessions page — grouped read wiring (PLN-2230 D11)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("hands the list read the grouping and the collapsed bands the surface renders", async () => {
    const user = userEvent.setup();
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });
    expect(lastGroupedView()?.grouping.primary.fieldId).toBeNull();

    await user.click(
      await screen.findByRole("button", { name: "Status column options" })
    );
    await user.click(await screen.findByRole("menuitem", { name: "Group" }));

    await waitFor(() =>
      expect(lastGroupedView()?.grouping.primary.fieldId).toBe(
        SESSIONS_STATUS_COLUMN_ID
      )
    );

    const list = screen.getByTestId(SESSIONS_HISTORY_LIST_TEST_ID);
    const [band] = within(list).getAllByRole("button", { expanded: true });
    if (!band) {
      throw new Error("the grouped list rendered no open band");
    }
    await user.click(band);

    await waitFor(() =>
      expect(Object.values(lastGroupedView()?.collapsedGroups ?? {})).toEqual([
        [expect.any(String)],
      ])
    );
  });
});
