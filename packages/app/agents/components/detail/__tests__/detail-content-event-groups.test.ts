import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { formatDate } from "@repo/app/shared/lib/date-utils";
import { describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { buildSessionDetailContent } from "../detail-content";

vi.mock("@repo/app/shared/lib/date-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@repo/app/shared/lib/date-utils")>();
  return { ...actual, formatDate: vi.fn(actual.formatDate) };
});

const NEWEST_DAY_LATER = "2026-06-12T12:05:00.000Z";
const NEWEST_DAY_EARLIER = "2026-06-12T12:00:00.000Z";
const MIDDLE_DAY = "2026-06-11T12:00:00.000Z";
const OLDEST_DAY_LATER = "2026-06-10T12:05:00.000Z";
const OLDEST_DAY_EARLIER = "2026-06-10T12:00:00.000Z";
const UNPARSEABLE = "not-a-timestamp";

const UNKNOWN_GROUP_ID = "unknown";
const UNKNOWN_GROUP_TITLE = "Unknown";

const events: AgentSessionDetail["events"] = [
  {
    externalEventId: "middle-1",
    agentExternalId: "agent-main",
    eventType: "tool_use_middle",
    toolName: "middle-tool",
    createdAt: MIDDLE_DAY,
  },
  {
    externalEventId: "unparseable-1",
    agentExternalId: "agent-main",
    eventType: "tool_use_unparseable",
    toolName: "unparseable-tool",
    createdAt: UNPARSEABLE,
  },
  {
    externalEventId: "oldest-earlier",
    agentExternalId: "agent-main",
    eventType: "session_started",
    createdAt: OLDEST_DAY_EARLIER,
  },
  {
    externalEventId: "newest-later",
    agentExternalId: "agent-main",
    eventType: "tool_use_newest_later",
    toolName: "newest-later-tool",
    createdAt: NEWEST_DAY_LATER,
  },
  {
    externalEventId: "oldest-later",
    agentExternalId: "agent-main",
    eventType: "error_oldest",
    toolName: "oldest-later-tool",
    createdAt: OLDEST_DAY_LATER,
  },
  {
    externalEventId: "newest-earlier",
    agentExternalId: "agent-main",
    eventType: "session_finished",
    createdAt: NEWEST_DAY_EARLIER,
  },
];

const session = createAgentSessionDetailFixture({ events });

function eventData() {
  return buildSessionDetailContent(session).eventData;
}

function flattenedGroupEvents() {
  return eventData().groups.flatMap((group) => group.events);
}

describe("buildEventData timeline grouping (ISS-5073)", () => {
  it("keeps every event exactly once across the groups", () => {
    const flattened = flattenedGroupEvents();

    expect(flattened).toHaveLength(session.events.length);
    expect([...flattened.map((event) => event.id)].sort()).toEqual(
      [...session.events.map((event) => event.externalEventId)].sort()
    );
  });

  it("reconciles the facets with the population the groups actually contain", () => {
    const { facets } = eventData();
    const flattened = flattenedGroupEvents();

    expect([...facets.statuses].sort()).toEqual(
      [...new Set(flattened.map((event) => event.status))].sort()
    );
    expect([...facets.eventTypes].sort()).toEqual(
      [...new Set(flattened.map((event) => event.eventType))].sort()
    );
    expect([...facets.toolNames].sort()).toEqual(
      [
        ...new Set(
          flattened
            .map((event) => event.toolName)
            .filter((toolName): toolName is string => Boolean(toolName))
        ),
      ].sort()
    );
  });

  it("emits one group per calendar day, newest day first", () => {
    const { groups } = eventData();
    const datedGroupIds = groups
      .map((group) => group.id)
      .filter((id) => id !== UNKNOWN_GROUP_ID);

    expect(datedGroupIds).toHaveLength(3);
    expect(datedGroupIds).toEqual([...datedGroupIds].sort().reverse());
    expect(groups[0]?.events.map((event) => event.id)).toEqual([
      "newest-later",
      "newest-earlier",
    ]);
    expect(groups[1]?.events.map((event) => event.id)).toEqual(["middle-1"]);
    expect(groups[2]?.events.map((event) => event.id)).toEqual([
      "oldest-later",
      "oldest-earlier",
    ]);
  });

  it("labels each day group from the same date its group key was derived from", () => {
    const { groups } = eventData();

    expect(groups[0]?.title).toBe(formatDate(new Date(NEWEST_DAY_LATER)));
    expect(groups[1]?.title).toBe(formatDate(new Date(MIDDLE_DAY)));
    expect(groups[2]?.title).toBe(formatDate(new Date(OLDEST_DAY_LATER)));
    for (const group of groups) {
      if (group.id === UNKNOWN_GROUP_ID) {
        continue;
      }
      expect(group.title).toBe(formatDate(new Date(`${group.id}T12:00:00`)));
    }
    expect(new Set(groups.map((group) => group.title)).size).toBe(
      groups.length
    );
  });

  it("formats a day label once per group, not once per event", () => {
    const formatDateMock = vi.mocked(formatDate);
    formatDateMock.mockClear();

    const { groups } = buildSessionDetailContent(session).eventData;
    const datedGroups = groups.filter((group) => group.id !== UNKNOWN_GROUP_ID);

    expect(datedGroups).toHaveLength(3);
    expect(
      session.events.filter((event) => event.createdAt !== UNPARSEABLE)
    ).toHaveLength(5);
    expect(formatDateMock).toHaveBeenCalledTimes(datedGroups.length);
  });

  it("buckets an unparseable createdAt under 'unknown', titled 'Unknown', sorted last", () => {
    const { groups } = eventData();
    const lastGroup = groups.at(-1);

    expect(lastGroup?.id).toBe(UNKNOWN_GROUP_ID);
    expect(lastGroup?.title).toBe(UNKNOWN_GROUP_TITLE);
    expect(lastGroup?.events.map((event) => event.id)).toEqual([
      "unparseable-1",
    ]);
  });

  it("holds input order for events that tie on the sort key", () => {
    const tied = createAgentSessionDetailFixture({
      events: [
        {
          externalEventId: "same-instant-a",
          agentExternalId: "agent-main",
          eventType: "tool_use",
          createdAt: MIDDLE_DAY,
        },
        {
          externalEventId: "same-instant-b",
          agentExternalId: "agent-main",
          eventType: "tool_use",
          createdAt: MIDDLE_DAY,
        },
        {
          externalEventId: "unparseable-a",
          agentExternalId: "agent-main",
          eventType: "tool_use",
          createdAt: UNPARSEABLE,
        },
        {
          externalEventId: "unparseable-b",
          agentExternalId: "agent-main",
          eventType: "tool_use",
          createdAt: UNPARSEABLE,
        },
      ],
    });
    const { groups } = buildSessionDetailContent(tied).eventData;

    expect(groups).toHaveLength(2);
    expect(groups[0]?.events.map((event) => event.id)).toEqual([
      "same-instant-a",
      "same-instant-b",
    ]);
    expect(groups[1]?.id).toBe(UNKNOWN_GROUP_ID);
    expect(groups[1]?.events.map((event) => event.id)).toEqual([
      "unparseable-a",
      "unparseable-b",
    ]);
  });
});
