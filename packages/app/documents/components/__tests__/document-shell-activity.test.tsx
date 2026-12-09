import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import { CommentSurface } from "@repo/api/src/types/comment";
import type { DocumentDetail } from "@repo/api/src/types/document";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { artifactActivityFeedKeys } from "../../hooks/use-artifact-activity-feed";
import { DocumentShellActivity } from "../document-shell-activity";

const document: DocumentDetail = {
  ...createMockDocument(),
  latestVersionContent: "Saved content",
  version: {
    id: "version-1",
    documentId: "artifact-123",
    version: 1,
    content: "Saved content",
    createdById: "user-1",
    createdAt: new Date("2024-01-15T10:00:00Z"),
  },
};

const DOCUMENT_PATH = "/org-test/documents/PRD-1";

function event(id: string, version: number): ArtifactActivityFeedItem {
  return {
    id,
    source: ActivityFeedItemSource.VersionCreated,
    action: null,
    actor: { kind: ActivityFeedActorKind.System, id: null },
    before: null,
    after: null,
    payload: { version },
    createdAt: new Date("2026-10-08T10:00:00Z"),
  };
}

function commentEntry(
  threadId: string,
  surface: CommentSurface
): ArtifactActivityFeedItem {
  return {
    id: `comment:${threadId}`,
    source: ActivityFeedItemSource.Comment,
    action: null,
    actor: { kind: ActivityFeedActorKind.Human, id: "user-1" },
    before: null,
    after: null,
    payload: { threadId, surface },
    createdAt: new Date("2026-10-08T09:00:00Z"),
  };
}

function activityRoute(
  respond: FixtureRoute["respond"]
): FixtureRoute & { status?: number } {
  return {
    method: "GET",
    path: `/documents/${document.id}/activity`,
    respond,
  };
}

function CaptureQueryClient({
  onClient,
}: Readonly<{ onClient: (client: QueryClient) => void }>) {
  onClient(useQueryClient());
  return null;
}

function renderActivity(route: FixtureRoute) {
  const navigation = createMemoryNavigation({
    initialPath: `${DOCUMENT_PATH}?tab=activity`,
    orgSlug: "org-test",
  });
  let queryClient: QueryClient | null = null;
  render(
    <AppCoreStoryProviders
      apiRoutes={[route]}
      navigationAdapter={navigation.adapter}
    >
      <CaptureQueryClient
        onClient={(client) => {
          queryClient = client;
        }}
      />
      <DocumentShellActivity document={document} />
    </AppCoreStoryProviders>
  );
  return {
    refetch: () =>
      queryClient?.refetchQueries({
        queryKey: artifactActivityFeedKeys.detail(document.id),
      }),
  };
}

describe("DocumentShellActivity", () => {
  test("links a document thread to the Artifact rail and a timeline thread to the Sessions rail", async () => {
    renderActivity(
      activityRoute(() => ({
        items: [
          commentEntry("thread-a", CommentSurface.DocumentDetail),
          commentEntry("thread-t", CommentSurface.DocumentTimeline),
        ],
        nextCursor: null,
      }))
    );
    const links = await screen.findAllByRole("link", { name: "View comment" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `${DOCUMENT_PATH}?tab=artifact&comment=thread-a`,
      `${DOCUMENT_PATH}?tab=sessions&comment=thread-t`,
    ]);
  });

  test("reads this document's feed and appends older rows using its opaque cursor", async () => {
    const user = userEvent.setup();
    const respond = vi.fn(
      ({ searchParams }: { searchParams: URLSearchParams }) =>
        searchParams.get("cursor") === "older-page"
          ? { items: [event("version:older", 1)], nextCursor: null }
          : { items: [event("version:newer", 2)], nextCursor: "older-page" }
    );
    renderActivity(activityRoute(respond));
    expect(
      await screen.findByRole("list", { name: "Activity" })
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("v1");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(respond.mock.calls[1][0].searchParams.get("cursor")).toBe(
      "older-page"
    );
    expect(
      screen.queryByRole("button", { name: "Load more" })
    ).not.toBeInTheDocument();
  });

  test("a failed first read renders the error state, and Retry reads again", async () => {
    const user = userEvent.setup();
    const route = activityRoute(() => ({
      items: [event("version:newer", 2)],
      nextCursor: null,
    }));
    route.status = 500;
    renderActivity(route);
    expect(
      await screen.findByText("Couldn't load activity")
    ).toBeInTheDocument();
    expect(screen.queryByText("No activity yet")).not.toBeInTheDocument();

    route.status = undefined;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("list", { name: "Activity" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load activity")).toBeNull();
  });

  test("a failed background refresh keeps the rows under a retry banner", async () => {
    const user = userEvent.setup();
    const route = activityRoute(() => ({
      items: [event("version:newer", 2)],
      nextCursor: null,
    }));
    const { refetch } = renderActivity(route);
    await screen.findByRole("list", { name: "Activity" });

    route.status = 500;
    await act(async () => {
      await refetch()?.catch(() => undefined);
    });
    expect(
      await screen.findByText("Couldn't load activity")
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Activity" })).toBeInTheDocument();

    route.status = undefined;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() =>
      expect(screen.queryByText("Couldn't load activity")).toBeNull()
    );
  });

  test("renders no collapsible Activity section under the timeline", async () => {
    renderActivity(activityRoute(() => ({ items: [], nextCursor: null })));
    await screen.findByText("No activity yet");
    expect(
      screen.queryByRole("button", { name: "Activity" })
    ).not.toBeInTheDocument();
  });
});
