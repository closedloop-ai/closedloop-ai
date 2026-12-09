import {
  type ActivityFeedActor,
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import { ThreadSource, ThreadStatus } from "@repo/api/src/types/comment";
import type { User } from "@repo/api/src/types/user";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactActivityPanel } from "../artifact-activity-panel";

const useOrganizationUsersMock = vi.fn();
const SETTLED_EMPTY_QUERY = {
  data: [],
  isPending: false,
  isError: false,
  fetchStatus: "idle",
};

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => useOrganizationUsersMock(),
}));
vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjects: () => SETTLED_EMPTY_QUERY,
}));
vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: () => SETTLED_EMPTY_QUERY,
}));
vi.mock("@repo/app/shared/components/user-link", () => ({
  UserLink: ({ children, userId }: { children: ReactNode; userId: string }) => (
    <a href={`/users/${userId}`}>{children}</a>
  ),
}));
vi.mock("@repo/navigation/link", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const UNKNOWN_USER = "Unknown user";
const SHADOW_USER_ID = "shadow-user";
const DANA = {
  id: "user_b",
  firstName: "Dana",
  lastName: "Reed",
  email: "dana@example.com",
} as User;

function usersQuery(data: User[] | undefined, isError = false) {
  return { data, isPending: false, isError, fetchStatus: "idle" };
}

function renderCommentRow(actor: ActivityFeedActor) {
  const event: ArtifactActivityFeedItem = {
    id: "comment:thread-1",
    source: ActivityFeedItemSource.Comment,
    action: null,
    actor,
    before: null,
    after: null,
    payload: {
      threadId: "thread-1",
      status: ThreadStatus.Open,
      source: ThreadSource.Github,
    },
    createdAt: new Date("2026-10-16T19:45:00.000Z"),
  };
  return render(
    <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
      <ArtifactActivityPanel
        artifactKind={ActivityArtifactKind.Branch}
        buildCommentHref={({ threadId }) => `#${threadId}`}
        feed={{
          data: [event],
          fetchNextPage: () => Promise.resolve(),
          hasNextPage: false,
          isError: false,
          isFetchNextPageError: false,
          isFetchingNextPage: false,
          isPending: false,
          isRefetchError: false,
          refetch: () => Promise.resolve(),
          supported: true,
        }}
      />
    </FeatureFlagAdapterProvider>
  );
}

function avatarGlyph(container: HTMLElement, name: "bot" | "user") {
  return container.querySelector(`[data-slot="avatar"] svg.lucide-${name}`);
}

beforeEach(() => {
  useOrganizationUsersMock.mockReturnValue(usersQuery([DANA]));
});

describe("Activity comment rows by external author", () => {
  it("names a mapped local user from the directory, as a link to them", () => {
    renderCommentRow({
      kind: ActivityFeedActorKind.Human,
      id: DANA.id,
      externalName: "dana-github",
    });

    expect(screen.getByRole("link", { name: "Dana Reed" })).toHaveAttribute(
      "href",
      `/users/${DANA.id}`
    );
    expect(screen.queryByText("dana-github")).toBeNull();
  });

  it("names an unmapped external human without linking anyone", () => {
    const { container } = renderCommentRow({
      kind: ActivityFeedActorKind.Human,
      id: SHADOW_USER_ID,
      externalName: "octo-dev",
    });

    expect(screen.getByText("octo-dev").closest("a")).toBeNull();
    expect(screen.queryByText(UNKNOWN_USER)).toBeNull();
    expect(avatarGlyph(container, "user")).not.toBeNull();
  });

  it("names an external bot and keeps it a bot", () => {
    const { container } = renderCommentRow({
      kind: ActivityFeedActorKind.Agent,
      id: SHADOW_USER_ID,
      externalName: "vercel[bot]",
    });

    expect(screen.getByText("vercel[bot]").closest("a")).toBeNull();
    expect(screen.queryByText(UNKNOWN_USER)).toBeNull();
    expect(avatarGlyph(container, "bot")).not.toBeNull();
    expect(avatarGlyph(container, "user")).toBeNull();
  });

  it("names an author the server could not classify, with no user id", () => {
    renderCommentRow({
      kind: ActivityFeedActorKind.Human,
      id: null,
      externalName: "chatgpt-codex-connector[bot]",
    });

    expect(
      screen.getByText("chatgpt-codex-connector[bot]")
    ).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_USER)).toBeNull();
  });

  it("names an id-less author while the directory is still loading", () => {
    useOrganizationUsersMock.mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false,
      fetchStatus: "fetching",
    });

    renderCommentRow({
      kind: ActivityFeedActorKind.Human,
      id: null,
      externalName: "octo-dev",
    });

    expect(screen.getByText("octo-dev")).toBeInTheDocument();
  });

  it("keeps Unknown user for an author with no stored identity", () => {
    renderCommentRow({ kind: ActivityFeedActorKind.Human, id: null });

    expect(screen.getByText(UNKNOWN_USER)).toBeInTheDocument();
    expect(screen.getByText("commented")).toBeInTheDocument();
  });

  it("keeps today's row for an older server that sends no externalName", () => {
    renderCommentRow({ kind: ActivityFeedActorKind.Human, id: SHADOW_USER_ID });

    expect(screen.getByText(UNKNOWN_USER)).toBeInTheDocument();
    expect(screen.queryByText(SHADOW_USER_ID)).toBeNull();
  });

  it("shows an older server's unnamed bot as an agent, not Unknown user", () => {
    const { container } = renderCommentRow({
      kind: ActivityFeedActorKind.Agent,
      id: SHADOW_USER_ID,
    });

    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_USER)).toBeNull();
    expect(screen.queryByText(SHADOW_USER_ID)).toBeNull();
    expect(avatarGlyph(container, "bot")).not.toBeNull();
    expect(avatarGlyph(container, "user")).toBeNull();
  });

  it("still names the author when the directory read failed", () => {
    useOrganizationUsersMock.mockReturnValue(usersQuery(undefined, true));

    renderCommentRow({
      kind: ActivityFeedActorKind.Agent,
      id: SHADOW_USER_ID,
      externalName: "vercel[bot]",
    });

    expect(screen.getByText("vercel[bot]")).toBeInTheDocument();
  });
});
