import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import {
  type ActivityFeedActor,
  ActivityFeedItemSource,
} from "@repo/api/src/types/artifact-activity-feed";
import type { User } from "@repo/api/src/types/user";
import { avatarImageMockModule } from "@repo/app/test/mocks/avatar-image";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const useOrganizationUsersMock = vi.fn();

vi.mock("@repo/app/shared/components/user-link", () => ({
  UserLink: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock("@repo/design-system/components/ui/avatar", (importOriginal) =>
  avatarImageMockModule(importOriginal)
);

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => useOrganizationUsersMock(),
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjects: () => settledQuery([]),
}));

vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: () => settledQuery([]),
}));

import { FeedItemKind } from "../../feed-item";
import { ActivityCard } from "../../sources/activity-card";
import { ACTIVITY_SOURCE_ID } from "../../sources/activity-types";
import {
  AGENT_ACTOR,
  DANA,
  DANA_AVATAR_URL,
  DANA_NAME,
  DANA_WITH_PHOTO,
  HUMAN_ACTOR,
} from "./activity-actor-fixtures";

function settledQuery<T>(data: T[]) {
  return { data, isPending: false, isError: false, fetchStatus: "idle" };
}

function renderRow(actor: ActivityFeedActor, user: User) {
  useOrganizationUsersMock.mockReturnValue(settledQuery([user]));
  const createdAt = new Date("2026-01-01T00:00:00Z");
  return render(
    <ActivityCard
      item={{
        id: "event:1",
        kind: FeedItemKind.Activity,
        sourceId: ACTIVITY_SOURCE_ID,
        createdAt,
        event: {
          id: "event:1",
          source: ActivityFeedItemSource.Event,
          action: ArtifactActivityAction.Creation,
          actor,
          before: null,
          after: null,
          payload: null,
          createdAt,
        },
      }}
    />
  );
}

describe("Activity tab actor name announcement (ISS-5955)", () => {
  it("renders the photo but gives it no accessible name", () => {
    const { container } = renderRow(HUMAN_ACTOR, DANA_WITH_PHOTO);

    const photo = container.querySelector("img");
    expect(photo).not.toBeNull();
    expect(photo).toHaveAttribute("src", DANA_AVATAR_URL);

    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.queryByRole("img", { name: DANA_NAME })).toBeNull();
  });

  it("still announces the name exactly once beside the photo", () => {
    renderRow(HUMAN_ACTOR, DANA_WITH_PHOTO);

    expect(screen.getAllByText(DANA_NAME, { exact: true })).toHaveLength(1);
  });

  it("names a photo-less human row from the text, with no image involved", () => {
    const { container } = renderRow(HUMAN_ACTOR, DANA);

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText(DANA_NAME, { exact: true })).toHaveLength(1);
  });

  it("leaves a non-human row, which never has a photo, unchanged", () => {
    const { container } = renderRow(AGENT_ACTOR, DANA_WITH_PHOTO);

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText("Agent", { exact: true })).toHaveLength(1);
  });
});
