import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import {
  type ActivityFeedActor,
  ActivityFeedItemSource,
} from "@repo/api/src/types/artifact-activity-feed";
import { hoverAvatar } from "@repo/design-system/__tests__/support/avatar-hover";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/app/shared/components/user-link", () => ({
  UserLink: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => READY_USERS_QUERY,
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useProjects: () => EMPTY_QUERY,
}));

vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: () => EMPTY_QUERY,
}));

import { FeedItemKind } from "../../feed-item";
import { ActivityCard } from "../../sources/activity-card";
import { ACTIVITY_SOURCE_ID } from "../../sources/activity-types";
import {
  AGENT_ACTOR,
  DANA,
  DANA_NAME,
  EXTERNAL_HUMAN_ACTOR,
  EXTERNAL_HUMAN_NAME,
  HUMAN_ACTOR,
  RESOLVED_AGENT_ACTOR,
  SYSTEM_ACTOR,
} from "./activity-actor-fixtures";

const READY_USERS_QUERY = {
  data: [DANA],
  isPending: false,
  isError: false,
  fetchStatus: "idle",
};
const EMPTY_QUERY = {
  data: [],
  isPending: false,
  isError: false,
  fetchStatus: "idle",
};

function renderRow(actor: ActivityFeedActor) {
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

function countKindStatements(kind: string): number {
  return screen.queryAllByText(kind, { exact: true }).length;
}

const BADGE_SELECTOR = '[data-slot="badge"]';

function avatarGlyphsOf(container: HTMLElement): NodeListOf<SVGElement> {
  return container.querySelectorAll("[data-slot='avatar'] svg");
}

const WHITESPACE = /\s+/;
const API_ONLY = /^API$/;

function glyphShape(glyph: SVGElement): string {
  return Array.from(glyph.querySelectorAll("path,circle,rect,line,polyline"))
    .map((node) => node.outerHTML)
    .join("");
}

function glyphStyling(glyph: SVGElement): string {
  return Array.from(glyph.attributes)
    .map((attribute) =>
      attribute.name === "class"
        ? `class=${attribute.value
            .split(WHITESPACE)
            .filter((token) => !token.startsWith("lucide-"))
            .sort()
            .join(" ")}`
        : `${attribute.name}=${attribute.value}`
    )
    .sort()
    .join("|");
}

describe("Activity tab actor kind indicators (ISS-5767 / ISS-5972)", () => {
  it.each([
    ["Agent", AGENT_ACTOR],
    ["System", SYSTEM_ACTOR],
  ])("states a %s row's kind exactly once, on the name", (label, actor) => {
    renderRow(actor);

    expect(countKindStatements(label)).toBe(1);
    expect(
      screen.getByText(label, { exact: true }).closest(BADGE_SELECTOR)
    ).toBeNull();
  });

  it.each([
    ["a System row", SYSTEM_ACTOR],
    ["an Agent row whose key owner cannot be resolved", AGENT_ACTOR],
  ])("renders no badge at all on %s", (_case, actor) => {
    const { container } = renderRow(actor);

    expect(container.querySelectorAll(BADGE_SELECTOR)).toHaveLength(0);
  });

  it("renders exactly one badge on a resolved Agent row, and it names the channel", () => {
    const { container } = renderRow(RESOLVED_AGENT_ACTOR);

    const badges = container.querySelectorAll(BADGE_SELECTOR);
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent(API_ONLY);
    expect(countKindStatements(DANA_NAME)).toBe(1);
    expect(screen.queryByText("Agent", { exact: true })).toBeNull();
  });

  it.each([
    ["Agent", AGENT_ACTOR],
    ["System", SYSTEM_ACTOR],
  ])("keeps the %s kind in the accessibility tree", (label, actor) => {
    renderRow(actor);

    const name = screen.getByText(label, { exact: true });
    expect(name.closest("[aria-hidden='true']")).toBeNull();
  });

  it("keeps agent and system distinguishable by glyph SHAPE, not by styling", () => {
    const agent = renderRow(AGENT_ACTOR);
    const agentGlyphs = avatarGlyphsOf(agent.container);
    expect(agentGlyphs).toHaveLength(1);
    const agentShape = glyphShape(agentGlyphs[0]);
    const agentStyling = glyphStyling(agentGlyphs[0]);
    agent.unmount();

    const system = renderRow(SYSTEM_ACTOR);
    const systemGlyphs = avatarGlyphsOf(system.container);
    expect(systemGlyphs).toHaveLength(1);
    const systemIcon = systemGlyphs[0];

    expect(glyphStyling(systemIcon)).toBe(agentStyling);
    expect(glyphShape(systemIcon)).not.toBe(agentShape);
    expect(agentShape).not.toBe("");
  });

  it("leaves a resolved human row untouched", () => {
    renderRow(HUMAN_ACTOR);

    expect(countKindStatements(DANA_NAME)).toBe(1);
    expect(screen.queryByText("Human", { exact: true })).toBeNull();
  });
});

describe("Activity tab actor avatar hover (ISS-14627)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names a person when their avatar is hovered", () => {
    vi.useFakeTimers();
    const { container } = renderRow(HUMAN_ACTOR);

    hoverAvatar(activityAvatar(container));

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(DANA_NAME);
  });

  it("names a human the directory cannot resolve by their provider name", () => {
    vi.useFakeTimers();
    const { container } = renderRow(EXTERNAL_HUMAN_ACTOR);

    hoverAvatar(activityAvatar(container));

    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(EXTERNAL_HUMAN_NAME);
  });

  it.each([
    ["System", SYSTEM_ACTOR],
    ["an Agent whose key owner resolves", RESOLVED_AGENT_ACTOR],
  ])("opens no name tooltip on the %s glyph", (_label, actor) => {
    vi.useFakeTimers();
    const { container } = renderRow(actor);

    hoverAvatar(activityAvatar(container));

    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

function activityAvatar(container: HTMLElement): Element {
  const avatar = container.querySelector("[data-slot='avatar']");
  if (!avatar) {
    throw new Error("no actor avatar rendered");
  }
  return avatar;
}
