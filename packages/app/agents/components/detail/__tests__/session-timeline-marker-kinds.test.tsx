import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { buildActivityMarkers } from "../session-activity-markers";

describe("buildActivityMarkers timeline dot kinds (FEA-2192)", () => {
  it("does not tag successful tool or subagent turns as human steering", () => {
    const base = createAgentSessionDetailFixture();
    const session = {
      ...base,
      markers: [],
      turnItems: (base.turnItems ?? []).map((item) => {
        if (item.type === "tools") {
          return {
            ...item,
            hasFail: false,
            failN: 0,
            items: item.items.map((tool) => ({ ...tool, err: false })),
          };
        }
        if (item.type === "subagent") {
          return { ...item, status: "completed" };
        }
        return item;
      }),
    };

    const markers = buildActivityMarkers(session, null);

    expect(markers.filter((m) => m.kind === "prompt").map((m) => m.tl)).toEqual(
      [0]
    );
    expect(markers.some((m) => m.tl === 3)).toBe(false);
    expect(markers.some((m) => m.tl === 5)).toBe(false);
  });

  it("still surfaces failed tool and subagent turns as failures", () => {
    const markers = buildActivityMarkers(
      createAgentSessionDetailFixture(),
      null
    );

    expect(markers.find((m) => m.tl === 3)?.kind).toBe("fail");
    expect(markers.find((m) => m.tl === 5)?.kind).toBe("fail");
    expect(markers.filter((m) => m.kind === "prompt").map((m) => m.tl)).toEqual(
      [0]
    );
  });

  it('marks a subagent turn with cloud status "error" as a failure', () => {
    const base = createAgentSessionDetailFixture();
    const session = {
      ...base,
      markers: [],
      turnItems: (base.turnItems ?? []).map((item) =>
        item.type === "subagent" ? { ...item, status: "error" } : item
      ),
    };

    const markers = buildActivityMarkers(session, null);

    expect(markers.find((m) => m.tl === 5)?.kind).toBe("fail");
  });

  it("coerces a server marker's Date-valued `t` to a formatted string (no [object Date] render)", () => {
    const base = createAgentSessionDetailFixture();
    const session = {
      ...base,
      markers: [
        {
          kind: "commit" as const,
          label: "seed the fixture",
          t: new Date("2026-06-10T12:34:56.000Z") as unknown as string,
          tl: 2,
          x: 40,
        },
      ],
    };

    const markers = buildActivityMarkers(session, null);

    expect(markers).toHaveLength(1);
    expect(markers[0].t).toBeTypeOf("string");
    expect(markers[0].t).not.toBe("[object Date]");
    expect(markers[0].t.length).toBeGreaterThan(0);
  });
});
