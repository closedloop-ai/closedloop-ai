import { sessionsCustomFieldColumnId } from "@repo/app/agents/components/sessions/sessions-list-custom-fields";
import { useSessionsViewState } from "@repo/app/agents/hooks/use-sessions-view-state";
import { SessionSortDir } from "@repo/app/agents/lib/session-sort-group";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

const DESKTOP_PERSIST_KEY = "sessions:desktop";
const PER_USER_KEY = `sessions:saved-view:${DESKTOP_PERSIST_KEY}:u:user-1`;
const RESIZED_COLUMN_ID = "cost";
const RESIZED_WIDTH_PX = 277;
const CUSTOM_FIELD_COLUMN_ID = sessionsCustomFieldColumnId(
  "0197f3c2-0000-7000-8000-000000000001"
);
const CUSTOM_FIELD_WIDTH_PX = 287;

afterEach(() => {
  localStorage.clear();
});

function mountDesktopViewState() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AuthAdapterProvider
      adapter={createStaticAuthAdapter({ isLoaded: true, userId: "user-1" })}
    >
      {children}
    </AuthAdapterProvider>
  );
  return renderHook(() => useSessionsViewState(DESKTOP_PERSIST_KEY), {
    wrapper,
  });
}

describe("Sessions column widths on the desktop shell (ISS-9567)", () => {
  it("writes a resize into the desktop's own per-user saved view", () => {
    const { result } = mountDesktopViewState();

    act(() => {
      result.current.setColumnWidth(RESIZED_COLUMN_ID, RESIZED_WIDTH_PX);
    });

    const stored = JSON.parse(localStorage.getItem(PER_USER_KEY) ?? "{}");
    expect(stored.columnWidths).toEqual({
      [RESIZED_COLUMN_ID]: RESIZED_WIDTH_PX,
    });
    expect(
      localStorage.getItem("sessions:saved-view:sessions:web:u:user-1")
    ).toBeNull();
  });

  it("round-trips a custom-field width through the desktop's own record (ISS-10356)", () => {
    const first = mountDesktopViewState();
    act(() => {
      first.result.current.setColumnWidth(
        CUSTOM_FIELD_COLUMN_ID,
        CUSTOM_FIELD_WIDTH_PX
      );
    });
    first.unmount();

    const { result } = mountDesktopViewState();

    expect(result.current.columnWidths).toEqual({
      [CUSTOM_FIELD_COLUMN_ID]: CUSTOM_FIELD_WIDTH_PX,
    });
  });

  it("restores a desktop record written before custom-field widths existed unchanged", () => {
    localStorage.setItem(
      PER_USER_KEY,
      JSON.stringify({
        columnWidths: { [RESIZED_COLUMN_ID]: RESIZED_WIDTH_PX },
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );

    const { result } = mountDesktopViewState();

    expect(result.current.columnWidths).toEqual({
      [RESIZED_COLUMN_ID]: RESIZED_WIDTH_PX,
    });
  });
});
