import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { createAgentSessionUsageSummaryFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { SESSION_COUNT_SITE_DECLARING_MODULES } from "@repo/app/shared/counts/session-count-render-site";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import {
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  listWith,
  renderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
} from "./fixtures/sessions-view-render-fixture";

vi.mock(
  "@repo/app/agents/components/sessions/use-sessions-registered-bulk-actions",
  () => ({
    useSessionsRegisteredBulkActions: () => ({
      actions: [],
      confirmationDialog: "TEST ONLY: Desktop confirmation slot",
    }),
  })
);

const HOST_MODULE =
  "apps/desktop/src/renderer/components/sessions/sessions-v2-view.tsx";
const STORE_TOTAL = 240;
const WIDE_CONTAINER_PX = 1440;
const ROWS = [{ id: "ses-1" }, { id: "ses-2" }];

let restoreContainerWidth: (() => void) | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  applyDefaultSessionsViewHooks();
  sessionsViewHookMocks().useFeatureFlagEnabled.mockImplementation(() => false);
  installDesktopApiStub({
    getLocalSessionSourceStatus: vi.fn().mockResolvedValue({
      localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
    }),
    onDbChanged: () => () => undefined,
  });
});

afterEach(() => {
  cleanup();
  restoreDesktopApi();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("ISS-10660: the desktop Sessions host draws the this-device list count", () => {
  it("is the module the registry names for the this-device footer", () => {
    expect(
      SESSION_COUNT_SITE_DECLARING_MODULES[
        SESSION_COUNT_SITE.SessionsListFooterThisDevice
      ]
    ).toContain(HOST_MODULE);
  });

  it("renders the store total it is handed, not the rows loaded", async () => {
    restoreContainerWidth = stubContainerWidthPx(WIDE_CONTAINER_PX);
    sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
      data: {
        list: { ...listWith(ROWS), total: STORE_TOTAL },
        usage: createAgentSessionUsageSummaryFixture(
          AgentSessionViewerScope.Self,
          { totalSessions: STORE_TOTAL }
        ),
      },
      isError: false,
      isFetching: false,
      isLoading: false,
      isPlaceholderData: false,
      refetch: vi.fn(),
    });

    await renderSessionsView();

    expect(screen.getByText(formatNumber(STORE_TOTAL))).toBeTruthy();
    expect(
      screen.getByText("TEST ONLY: Desktop confirmation slot")
    ).toBeTruthy();
  });
});
