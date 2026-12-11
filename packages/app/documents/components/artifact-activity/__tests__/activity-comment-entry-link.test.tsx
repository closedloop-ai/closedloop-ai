import { COPY_COMMENT_LINK_LABEL } from "@repo/app/shared/components/comments/comment-control-labels";
import { CommentLinkPathProvider } from "@repo/app/shared/components/comments/comment-link-path";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  ARTIFACT_COMMENT_PARAM,
  DEFAULT_TAB_PARAM,
} from "@repo/app/shared/lib/detail-route-params";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ActivityCommentEntry } from "../activity-comment-entry";

const ORG = "acme";
const INBOX_HREF = `/${ORG}/inbox?filter=unread&${DEFAULT_TAB_PARAM}=${ArtifactDetailTab.Sessions}&${ARTIFACT_COMMENT_PARAM}=thread-1`;

afterEach(cleanup);

describe("an Activity comment shown inside the Inbox (ISS-15115)", () => {
  it("views the comment in place, and copies a link to the document's own route", async () => {
    const user = userEvent.setup();
    renderInInbox(
      <ActivityCommentEntry
        actor="Pat"
        avatar={null}
        body="Looks good"
        createdAt={new Date("2026-11-11T00:00:00.000Z")}
        href={INBOX_HREF}
      />
    );

    expect(
      screen.getByRole("link", { name: "View comment" }).getAttribute("href")
    ).toBe(INBOX_HREF);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      screen.getByRole("menuitem", { name: COPY_COMMENT_LINK_LABEL })
    );
    const copied = new URL(await navigator.clipboard.readText());

    expect(copied.pathname).toBe(`/${ORG}/documents/PRD-7`);
    expect([...copied.searchParams.keys()].sort()).toEqual(
      [ARTIFACT_COMMENT_PARAM, DEFAULT_TAB_PARAM].sort()
    );
    expect(copied.searchParams.get(ARTIFACT_COMMENT_PARAM)).toBe("thread-1");
    expect(copied.searchParams.get(DEFAULT_TAB_PARAM)).toBe(
      ArtifactDetailTab.Sessions
    );
  });
});

function renderInInbox(ui: ReactNode) {
  const navigation = createMemoryNavigation({
    initialPath: `/${ORG}/inbox?filter=unread`,
    orgSlug: ORG,
  });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <CommentLinkPathProvider path={`/${ORG}/documents/PRD-7`}>
        {ui}
      </CommentLinkPathProvider>
    </NavigationProvider>
  );
}
