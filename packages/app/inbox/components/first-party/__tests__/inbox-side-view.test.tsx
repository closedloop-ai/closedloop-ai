// @vitest-environment jsdom
import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactSubscriptionLevel } from "@repo/api/src/types/notification";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useArtifactDetailContentOnly } from "../../../../shared/components/artifact-detail-shell/artifact-detail-content-only";
import { INBOX_COPY } from "../../../lib/inbox-copy";
import { InboxSideView, type InboxSideViewProps } from "../inbox-side-view";

vi.mock("../inbox-artifact-link", () => ({
  InboxArtifactLink: ({
    id,
    children,
  }: {
    id: string;
    children: React.ReactNode;
  }) => <a href={`/branches/${id}`}>{children}</a>,
}));

const OPEN_BUTTON_PATTERN = /^Open /;
const LINK_NAME_PATTERN = /agent\/seed/;

function ContentOnlyProbe() {
  return <p>{useArtifactDetailContentOnly() ? "content only" : "full"}</p>;
}

function props(over: Partial<InboxSideViewProps> = {}): InboxSideViewProps {
  return {
    artifactId: "a1",
    artifactType: ArtifactType.Branch,
    title: "agent/seed",
    slug: "BR-1284",
    copy: INBOX_COPY,
    subscriptionLevel: ArtifactSubscriptionLevel.Subscribed,
    onSetSubscription: vi.fn(),
    notification: { bookmarked: false, archived: false },
    onBookmark: vi.fn(),
    onArchive: vi.fn(),
    referrer: null,
    children: <ContentOnlyProbe />,
    ...over,
  };
}

describe("InboxSideView", () => {
  it("names the artifact, links to it, and mounts its screen content-only", () => {
    render(<InboxSideView {...props()} />);

    expect(screen.getByText("BR-1284 ·")).toBeTruthy();
    expect(screen.queryByText(OPEN_BUTTON_PATTERN)).toBeNull();
    expect(screen.getByText("content only")).toBeTruthy();
  });

  it("makes the slug and title the link to the artifact", () => {
    render(<InboxSideView {...props()} />);

    const link = screen.getByRole("link", { name: LINK_NAME_PATTERN });
    expect(link.getAttribute("href")).toContain("/branches/");
  });

  it("links the title alone for an artifact with no identifier", () => {
    render(<InboxSideView {...props({ slug: null })} />);

    expect(screen.getByRole("link", { name: LINK_NAME_PATTERN })).toBeTruthy();
  });

  it("bookmarks and archives the previewed notification", async () => {
    const onBookmark = vi.fn();
    const onArchive = vi.fn();
    render(<InboxSideView {...props({ onBookmark, onArchive })} />);

    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.bookmark })
    );
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.actions.archive })
    );

    expect(onBookmark).toHaveBeenCalledTimes(1);
    expect(onArchive).toHaveBeenCalledTimes(1);
  });

  it("offers no bookmark or archive for an artifact with no notification", () => {
    render(<InboxSideView {...props({ notification: null })} />);

    expect(
      screen.queryByRole("button", { name: INBOX_COPY.actions.bookmark })
    ).toBeNull();
  });

  it("opts out from the subscription button's menu", async () => {
    const onSetSubscription = vi.fn();
    render(<InboxSideView {...props({ onSetSubscription })} />);

    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.subscriptions.subscribed })
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: INBOX_COPY.subscriptions.optOut })
    );

    expect(onSetSubscription).toHaveBeenCalledWith(
      ArtifactSubscriptionLevel.MentionsOnly
    );
  });

  it("shows Mentions only and opts back in when only mentions notify", async () => {
    const onSetSubscription = vi.fn();
    render(
      <InboxSideView
        {...props({
          onSetSubscription,
          subscriptionLevel: ArtifactSubscriptionLevel.MentionsOnly,
        })}
      />
    );

    await userEvent.click(
      screen.getByRole("button", {
        name: INBOX_COPY.subscriptions.mentionsOnly,
      })
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: INBOX_COPY.subscriptions.optBackIn })
    );

    expect(onSetSubscription).toHaveBeenCalledWith(
      ArtifactSubscriptionLevel.Subscribed
    );
  });

  it("offers a way back to the list only when it replaces the list", async () => {
    const onBack = vi.fn();
    const { rerender } = render(<InboxSideView {...props()} />);
    expect(
      screen.queryByRole("button", { name: INBOX_COPY.tabs.inbox })
    ).toBeNull();

    rerender(
      <InboxSideView {...props({ onBack, backLabel: INBOX_COPY.tabs.inbox })} />
    );
    await userEvent.click(
      screen.getByRole("button", { name: INBOX_COPY.tabs.inbox })
    );

    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
