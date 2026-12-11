// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { INBOX_COPY } from "../../../lib/inbox-copy";
import { InboxQuickFilter } from "../../../lib/inbox-quick-filters";
import { InboxListStatus } from "../inbox-read-status";
import { InboxV2Surface, type InboxV2SurfaceProps } from "../inbox-v2-surface";

function surface(over: Partial<InboxV2SurfaceProps> = {}): InboxV2SurfaceProps {
  return {
    copy: INBOX_COPY,
    quickFilters: [],
    onQuickFiltersChange: vi.fn(),
    preferencesOpen: false,
    onPreferencesOpenChange: vi.fn(),
    toolbar: <span>toolbar-slot</span>,
    inbox: {
      status: InboxListStatus.Ready,
      rows: [],
      copy: INBOX_COPY,
      filtered: false,
      selectedId: null,
      hasMore: false,
      fetchingMore: false,
      onFetchMore: vi.fn(),
      onClearFilters: vi.fn(),
      onSelect: vi.fn(),
      onArchive: vi.fn(),
      onResolve: vi.fn(),
      onMarkUnread: vi.fn(),
      onBookmark: vi.fn(),
      onDelete: vi.fn(),
    },
    sideView: null,
    detailOpen: false,
    preferences: null,
    markAllAsRead: { disabled: false, onMarkAllAsRead: vi.fn() },
    ...over,
  };
}

const pill = (name: string) => screen.getByRole("button", { name });

describe("InboxV2Surface quick filter row", () => {
  it("puts every quick filter in one row, with the toolbar beside them", () => {
    render(<InboxV2Surface {...surface()} />);

    const names = screen
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual([
      INBOX_COPY.tabs.all,
      INBOX_COPY.filters.directMentions,
      INBOX_COPY.filters.bookmarked,
      INBOX_COPY.filters.archived,
      INBOX_COPY.actions.markAllAsRead,
    ]);
    expect(screen.getByText("toolbar-slot")).toBeTruthy();
  });

  it("sits the toolbar right after the pills in the same row", () => {
    render(<InboxV2Surface {...surface()} />);

    const group = screen.getByRole("group", { name: INBOX_COPY.tabs.inbox });
    expect(group.nextElementSibling?.textContent).toBe("toolbar-slot");
    expect(group.nextElementSibling?.parentElement).toBe(group.parentElement);
  });

  it("shows All pressed while no quick filter is", () => {
    render(<InboxV2Surface {...surface()} />);

    expect(pill(INBOX_COPY.tabs.all).getAttribute("aria-pressed")).toBe("true");
    expect(
      pill(INBOX_COPY.filters.bookmarked).getAttribute("aria-pressed")
    ).toBe("false");
  });

  it("adds a pressed pill to the ones already in force, so they stack", async () => {
    const onQuickFiltersChange = vi.fn();
    render(
      <InboxV2Surface
        {...surface({
          quickFilters: [InboxQuickFilter.Bookmarked],
          onQuickFiltersChange,
        })}
      />
    );

    await userEvent.click(pill(INBOX_COPY.filters.directMentions));

    expect(onQuickFiltersChange).toHaveBeenCalledWith([
      InboxQuickFilter.Bookmarked,
      InboxQuickFilter.DirectMentions,
    ]);
  });

  it("takes the first pill from All without keeping All", async () => {
    const onQuickFiltersChange = vi.fn();
    render(<InboxV2Surface {...surface({ onQuickFiltersChange })} />);

    await userEvent.click(pill(INBOX_COPY.filters.archived));

    expect(onQuickFiltersChange).toHaveBeenCalledWith([
      InboxQuickFilter.Archived,
    ]);
  });

  it("clears every quick filter when All is pressed", async () => {
    const onQuickFiltersChange = vi.fn();
    render(
      <InboxV2Surface
        {...surface({
          quickFilters: [
            InboxQuickFilter.Bookmarked,
            InboxQuickFilter.Archived,
          ],
          onQuickFiltersChange,
        })}
      />
    );

    await userEvent.click(pill(INBOX_COPY.tabs.all));

    expect(onQuickFiltersChange).toHaveBeenCalledWith([]);
  });

  it("returns to All when the last pressed pill is released", async () => {
    const onQuickFiltersChange = vi.fn();
    render(
      <InboxV2Surface
        {...surface({
          quickFilters: [InboxQuickFilter.Bookmarked],
          onQuickFiltersChange,
        })}
      />
    );

    await userEvent.click(pill(INBOX_COPY.filters.bookmarked));

    expect(onQuickFiltersChange).toHaveBeenCalledWith([]);
  });

  it("returns to the list when a pill is pressed while preferences are open", async () => {
    const onPreferencesOpenChange = vi.fn();
    render(
      <InboxV2Surface
        {...surface({
          preferencesOpen: true,
          onPreferencesOpenChange,
          preferences: { label: "Preferences", panel: <p>panel</p> },
        })}
      />
    );

    await userEvent.click(pill(INBOX_COPY.filters.bookmarked));

    expect(onPreferencesOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the quick filters in force when a pill is pressed with preferences open", async () => {
    const onQuickFiltersChange = vi.fn();
    render(
      <InboxV2Surface
        {...surface({
          quickFilters: [InboxQuickFilter.Bookmarked],
          preferencesOpen: true,
          onQuickFiltersChange,
          preferences: { label: "Preferences", panel: <p>panel</p> },
        })}
      />
    );

    await userEvent.click(pill(INBOX_COPY.filters.directMentions));

    expect(onQuickFiltersChange).toHaveBeenCalledWith([
      InboxQuickFilter.Bookmarked,
      InboxQuickFilter.DirectMentions,
    ]);
  });

  it("lists notifications whichever quick filters are in force", () => {
    render(
      <InboxV2Surface
        {...surface({ quickFilters: [InboxQuickFilter.Bookmarked] })}
      />
    );

    expect(screen.getByTestId("inbox-list-scroll")).toBeTruthy();
  });

  it.each([
    [InboxQuickFilter.Bookmarked, "No bookmarked notifications"],
    [InboxQuickFilter.DirectMentions, "No mentions"],
    [InboxQuickFilter.Archived, "No archived notifications"],
  ])("does not claim Inbox zero when %s is empty", (tab, title) => {
    render(<InboxV2Surface {...surface({ quickFilters: [tab] })} />);

    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByText(INBOX_COPY.states.emptyTitle)).toBeNull();
    expect(screen.queryByText(INBOX_COPY.states.emptyDescription)).toBeNull();
  });

  it("keeps the no-matches action when Bookmarked has toolbar filters", async () => {
    const props = surface({ quickFilters: [InboxQuickFilter.Bookmarked] });
    props.inbox.filtered = true;
    render(<InboxV2Surface {...props} />);

    expect(screen.getByText(INBOX_COPY.states.emptyFilterResult)).toBeTruthy();
    expect(screen.queryByText(INBOX_COPY.states.emptyBookmarked)).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.states.clearFilters })
    );
    expect(props.inbox.onClearFilters).toHaveBeenCalledOnce();
    expect(props.onQuickFiltersChange).not.toHaveBeenCalled();
  });

  it("uses the existing no-matches title for stacked quick filters", () => {
    render(
      <InboxV2Surface
        {...surface({
          quickFilters: [
            InboxQuickFilter.Bookmarked,
            InboxQuickFilter.DirectMentions,
          ],
        })}
      />
    );
    expect(screen.getByText(INBOX_COPY.states.emptyFilterResult)).toBeTruthy();
    expect(screen.queryByText(INBOX_COPY.states.emptyTitle)).toBeNull();
    expect(screen.queryByText(INBOX_COPY.states.emptyDescription)).toBeNull();
  });

  it("retains Inbox zero for the unfiltered empty All tab", () => {
    render(<InboxV2Surface {...surface()} />);

    expect(screen.getByText(INBOX_COPY.states.emptyTitle)).toBeTruthy();
    expect(screen.getByText(INBOX_COPY.states.emptyDescription)).toBeTruthy();
  });

  it("has no My Artifacts pill: it is its own navigation entry", () => {
    render(<InboxV2Surface {...surface()} />);

    expect(
      screen.queryByRole("button", { name: INBOX_COPY.tabs.myArtifacts })
    ).toBeNull();
  });
});

describe("InboxV2Surface below the lg width", () => {
  const pane = <section aria-label="detail">detail pane</section>;
  const container = () =>
    screen.getByLabelText("detail").parentElement as HTMLElement;

  it("keeps the pane hidden below lg while no row is selected", () => {
    render(<InboxV2Surface {...surface({ sideView: pane })} />);

    expect(container().className).toContain("hidden lg:flex");
    expect(screen.getByTestId("inbox-list-scroll")).toBeTruthy();
  });

  it("shows the pane in place of the list below lg once a row is selected", () => {
    render(
      <InboxV2Surface {...surface({ sideView: pane, detailOpen: true })} />
    );

    expect(container().className).not.toContain("hidden lg:flex");
    const list = screen.getByTestId("inbox-list-scroll").closest(".border-r");
    expect(list?.className).toContain("hidden lg:flex");
  });
});

describe("InboxV2Surface Mark all as read", () => {
  const control = () =>
    screen.getByRole("button", { name: INBOX_COPY.actions.markAllAsRead });

  it("calls the host's bulk write when pressed", async () => {
    const onMarkAllAsRead = vi.fn();
    render(
      <InboxV2Surface
        {...surface({ markAllAsRead: { disabled: false, onMarkAllAsRead } })}
      />
    );

    await userEvent.click(control());

    expect(onMarkAllAsRead).toHaveBeenCalledOnce();
  });

  it("is disabled while the host says nothing is unread", () => {
    render(
      <InboxV2Surface
        {...surface({
          markAllAsRead: { disabled: true, onMarkAllAsRead: vi.fn() },
        })}
      />
    );

    expect((control() as HTMLButtonElement).disabled).toBe(true);
  });

  it("leaves with the list while preferences replace it", () => {
    render(<InboxV2Surface {...surface({ preferencesOpen: true })} />);

    expect(
      screen.queryByRole("button", { name: INBOX_COPY.actions.markAllAsRead })
    ).toBeNull();
  });
});
