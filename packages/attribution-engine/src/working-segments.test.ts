import { describe, expect, it } from "vitest";
import {
  PromptTrait,
  type SegmentEvent,
  SegmentKind,
} from "./segment-events.ts";
import { segmentTargets } from "./working-segments.ts";

describe("working artifact segments", () => {
  it("continues the artifact across a follow-up and ends it at a different directive", () => {
    expect(
      targets(
        [
          event(1, SegmentKind.Directive, "ISS-501"),
          event(4, SegmentKind.Follow),
          event(7, SegmentKind.Directive, "ISS-502"),
        ],
        [3, 6, 8]
      )
    ).toEqual(["ISS-501", "ISS-501", "ISS-502"]);
  });

  it("opens a published PR and ignores late receipts after a new directive", () => {
    expect(
      targets(
        [
          event(1, SegmentKind.Directive, "ISS-501"),
          { ...event(4, SegmentKind.PullCreate, "org/repo#4"), call: 2 },
          event(6, SegmentKind.Directive, "ISS-502"),
          { ...event(8, SegmentKind.PullCreate, "org/repo#5"), call: 3 },
        ],
        [3, 5, 9]
      )
    ).toEqual(["ISS-501", "org/repo#4", "ISS-502"]);
  });

  it("opens a settled switch and clears stale scope at checkout intent", () => {
    expect(
      targets(
        [
          event(1, SegmentKind.Directive, "ISS-501"),
          event(4, SegmentKind.CheckoutIntent),
          { ...event(6, SegmentKind.BranchSwitch, "fix/new"), call: 4 },
        ],
        [3, 5, 7]
      )
    ).toEqual(["ISS-501", undefined, "fix/new"]);
  });

  it("resolves a bare PR number only within the prompt scope and when unique", () => {
    const promise = event(1, SegmentKind.Number, "4");
    const first = {
      ...event(4, SegmentKind.PullRead, "one/repo#4"),
      call: 3,
      callTurn: 1,
    };
    const rival = {
      ...event(5, SegmentKind.PullRead, "two/repo#4"),
      call: 4,
      callTurn: 1,
    };
    expect(targets([promise, first], [2])).toEqual(["one/repo#4"]);
    expect(targets([promise, first, rival], [2, 6])).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("rejects a previous directive’s late PR result for the same bare number", () => {
    const wrong = {
      ...event(6, SegmentKind.PullRead, "old/repo#4"),
      call: 3,
      callTurn: 1,
    };
    const current = {
      ...event(8, SegmentKind.PullRead, "new/repo#4"),
      call: 7,
      callTurn: 4,
    };
    const initial = [
      event(1, SegmentKind.Directive, "ISS-500"),
      event(4, SegmentKind.Number, "4"),
    ];
    expect(targets([...initial, wrong], [5, 7])).toEqual([
      undefined,
      undefined,
    ]);
    expect(targets([...initial, wrong, current], [5, 9])).toEqual([
      "new/repo#4",
      "new/repo#4",
    ]);
  });

  it("waits for current evidence even for a previously published bare PR number", () => {
    const create = {
      ...event(2, SegmentKind.PullCreate, "old/repo#4"),
      call: 1,
    };
    const prompt = { ...event(4, SegmentKind.Number, "4"), hints: ["#4"] };
    expect(targets([create, prompt], [5])).toEqual([undefined]);
  });

  it("vetoes a declared issue when either kind of PR hint is present", () => {
    const branch = {
      ...event(1, SegmentKind.Checkout, "fix/active"),
      cwd: "/project",
    };
    const prompt = {
      ...event(3, SegmentKind.Follow),
      declared: ["ISS-501", "fix/active"],
    };
    expect(targets([branch, prompt], [4])).toEqual(["ISS-501"]);
    for (const hint of ["#14", "org/repo#14"]) {
      expect(targets([branch, { ...prompt, hints: [hint] }], [4])).toEqual([
        "fix/active",
      ]);
    }
  });

  it("expires an unsteered scope at the elapsed follow-up boundary", () => {
    const start = { ...event(1, SegmentKind.Directive, "ISS-501"), time: 1 };
    const follow = { ...event(4, SegmentKind.Follow), time: 28_800_000 };
    expect(targets([start, follow], [4])).toEqual(["ISS-501"]);
    expect(targets([start, { ...follow, time: 28_800_001 }], [4])).toEqual([
      undefined,
    ]);
  });

  it("resolves one previously authored plan only when its output stem is named", () => {
    const saved = event(2, SegmentKind.DocumentCreate, "PLN-8");
    const directive = {
      ...event(5, SegmentKind.Ambiguous, "ISS-501", "PLN-8"),
      hints: ["PLN-8", "PLN-8-draft.md"],
    };
    expect(targets([saved, directive], [6])).toEqual(["PLN-8"]);
    expect(
      targets([saved, { ...directive, hints: ["PLN-8", "other.md"] }], [6])
    ).toEqual([undefined]);
  });

  it("resolves a bare reference from an observed prior publication only in one repository", () => {
    const create = event(2, SegmentKind.PullCreate, "org/repo#4");
    const follow = {
      ...event(5, SegmentKind.Mention, "ISS-501"),
      hints: ["#4"],
    };
    expect(targets([create, follow], [6])).toEqual(["org/repo#4"]);
    expect(
      targets(
        [create, event(3, SegmentKind.PullRead, "other/repo#4"), follow],
        [6]
      )
    ).toEqual(["ISS-501"]);
  });

  it("continues an established publication only for a steering request for the same issue", () => {
    const start = event(1, SegmentKind.Directive, "ISS-501");
    const create = event(3, SegmentKind.PullCreate, "org/repo#4");
    const prompt = {
      ...event(5, SegmentKind.Directive, "ISS-501"),
      traits: [PromptTrait.PullAction],
    };
    expect(targets([start, create, prompt], [6])).toEqual(["org/repo#4"]);
    expect(
      targets([start, create, { ...prompt, targets: ["ISS-502"] }], [6])
    ).toEqual(["ISS-502"]);
  });

  it("picks a unique implementation issue when its other subject is the already authored plan", () => {
    const saved = event(2, SegmentKind.DocumentCreate, "PLN-8");
    const prompt = {
      ...event(5, SegmentKind.Ambiguous, "ISS-501", "PLN-8"),
      traits: [PromptTrait.Implementation],
    };
    expect(targets([saved, prompt], [6])).toEqual(["ISS-501"]);
    expect(targets([prompt], [6])).toEqual([undefined]);
  });

  it("ties earlier work to a uniquely named output written in that directive", () => {
    const prompt = {
      ...event(1, SegmentKind.Directive, "ISS-501"),
      hints: ["result.md", "check.md"],
    };
    const delivery = {
      ...event(6, SegmentKind.FileWrite, "result.md"),
      call: 4,
      callTurn: 1,
    };
    expect(targets([prompt, delivery], [2])).toEqual(["result.md"]);
    expect(
      targets(
        [prompt, delivery, { ...delivery, line: 8, targets: ["check.md"] }],
        [2]
      )
    ).toEqual(["ISS-501"]);
    expect(
      targets([prompt, event(5, SegmentKind.Follow), delivery], [2])
    ).toEqual(["ISS-501"]);
  });

  it("credits scoped drafting from the template read through plan creation", () => {
    expect(
      targets(
        [
          event(1, SegmentKind.Directive, "ISS-501"),
          { ...event(3, SegmentKind.Goal, "ISS-501"), callTurn: 1 },
          { ...event(5, SegmentKind.DraftStart), callTurn: 1 },
          { ...event(9, SegmentKind.DocumentCreate, "PLN-8"), callTurn: 1 },
        ],
        [2, 4, 7, 10]
      )
    ).toEqual(["ISS-501", "ISS-501", "PLN-8", "PLN-8"]);
  });

  it("abstains when concurrent local writes establish different recipients", () => {
    expect(
      targets(
        [
          event(1, SegmentKind.Directive, "ISS-501"),
          {
            ...event(5, SegmentKind.DocumentWriteIntent, "ISS-502"),
            callTurn: 1,
          },
          {
            ...event(6, SegmentKind.DocumentWriteIntent, "ISS-503"),
            callTurn: 1,
          },
        ],
        [6],
        undefined,
        5
      )
    ).toEqual([undefined]);
  });

  it("ends carried scope at a capture gap and waits for a fresh directive", () => {
    const seed = event(0, SegmentKind.LaunchSeed, "ISS-502");
    expect(
      targets(
        [
          event(2, SegmentKind.Follow),
          event(4, SegmentKind.Gap),
          event(6, SegmentKind.Follow),
          event(8, SegmentKind.Directive, "ISS-505"),
        ],
        [3, 7, 9],
        seed
      )
    ).toEqual(["ISS-502", undefined, "ISS-505"]);
  });

  it("uses a unique launch seed after inherited history ends", () => {
    const seed = event(0, SegmentKind.LaunchSeed, "ISS-502");
    expect(
      targets(
        [
          event(1, SegmentKind.Directive, "ISS-501"),
          event(4, SegmentKind.NativeStart),
        ],
        [3, 6],
        seed
      )
    ).toEqual(["ISS-501", "ISS-502"]);
  });
});

function event(
  line: number,
  kind: SegmentKind,
  ...targets: string[]
): SegmentEvent {
  return { line, kind, targets };
}

function targets(
  events: SegmentEvent[],
  closes: number[],
  seed?: SegmentEvent,
  first?: number
) {
  const paid = closes.map((close) => ({
    id: String(close),
    first: first ?? close,
    close,
  }));
  const picks = segmentTargets(events, paid, seed);
  return paid.map(({ id }) => picks.get(id));
}
