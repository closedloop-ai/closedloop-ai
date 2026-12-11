import { useClerk, useSignIn } from "@repo/auth/client";
import { composeStory } from "@storybook/react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BranchCellExamples } from "../stories/composites-v2/v2-branches-list-cells";
import {
  withClerkState,
  withFastForward,
} from "../stories/surfaces-v2/auth-page";
import {
  buildStorySortOrder,
  storybookBaselineRoot,
  storybookLevelGroupOrder,
} from "../story-group-order";

const EMPTY_LEVEL = "Tail Branch Empty Level";
const NO_SUCH_COLUMN = /the Branches list has no "no-such-column" column/;

const originalSetTimeout = Object.getOwnPropertyDescriptor(
  globalThis,
  "setTimeout"
);

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(storybookLevelGroupOrder, EMPTY_LEVEL);
  if (originalSetTimeout) {
    Object.defineProperty(globalThis, "setTimeout", originalSetTimeout);
  }
});

function readState() {
  const seen: { clerk: unknown; signIn: unknown } = {
    clerk: null,
    signIn: null,
  };
  function Probe() {
    seen.clerk = useClerk();
    seen.signIn = useSignIn().signIn;
    return null;
  }
  return { Probe, seen };
}

function mountWithDecorators(
  decorators: ReturnType<typeof withClerkState>[],
  Probe: () => null
) {
  const Composed = composeStory(
    { render: () => <Probe />, decorators },
    { title: "Tail/Auth probe" }
  );
  return render(<Composed />);
}

describe("withClerkState", () => {
  it("signs the user out and fakes a failed load, then puts every field back on unmount", () => {
    const { Probe, seen } = readState();
    const baseline = render(<Probe />);
    const originalUser = Reflect.get(seen.clerk as object, "user");
    expect(Reflect.get(seen.clerk as object, "loaded")).toBe(true);
    expect(Object.hasOwn(seen.clerk as object, "status")).toBe(false);
    baseline.unmount();

    const view = mountWithDecorators(
      [withClerkState({ loaded: false, signedOut: true, status: "error" })],
      Probe
    );
    expect(Reflect.get(seen.clerk as object, "loaded")).toBe(false);
    expect(Reflect.get(seen.clerk as object, "status")).toBe("error");
    expect(Reflect.get(seen.clerk as object, "user")).toBeNull();

    view.unmount();
    expect(Reflect.get(seen.clerk as object, "loaded")).toBe(true);
    expect(Object.hasOwn(seen.clerk as object, "status")).toBe(false);
    expect(Reflect.get(seen.clerk as object, "user")).toBe(originalUser);
  });

  it("merges user fields over the signed-in user and swaps the sso answer, both restored on unmount", async () => {
    const { Probe, seen } = readState();
    const originalSso = (() => {
      const baseline = render(<Probe />);
      const sso = Reflect.get(seen.signIn as object, "sso");
      baseline.unmount();
      return sso;
    })();
    const sso = vi.fn(() => Promise.resolve("redirecting"));

    const view = mountWithDecorators(
      [withClerkState({ sso, user: { lastName: "Tail" } })],
      Probe
    );
    const user = Reflect.get(seen.clerk as object, "user") as {
      firstName: string;
      lastName: string;
    };
    expect(user.lastName).toBe("Tail");
    expect(user.firstName).toBe("Dana");
    const swapped = Reflect.get(seen.signIn as object, "sso") as () => unknown;
    expect(await swapped()).toBe("redirecting");

    view.unmount();
    const restored = render(<Probe />);
    expect(Reflect.get(seen.signIn as object, "sso")).toBe(originalSso);
    expect(
      (Reflect.get(seen.clerk as object, "user") as { lastName: string })
        .lastName
    ).toBe("Reyes");
    restored.unmount();
  });
});

describe("withFastForward", () => {
  function timeoutDelays(spy: ReturnType<typeof vi.spyOn>) {
    return spy.mock.calls.map((call: unknown[]) => call[1]);
  }

  it("fires only the listed delays at once and restores the previous setTimeout on unmount", () => {
    const spy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation((() => 0) as unknown as typeof setTimeout);
    const before = globalThis.setTimeout;
    const view = mountWithDecorators([withFastForward([5000])], () => null);
    expect(globalThis.setTimeout).not.toBe(before);

    globalThis.setTimeout(() => undefined, 5000);
    globalThis.setTimeout(() => undefined, 123);
    const listed = timeoutDelays(spy).slice(-2);
    expect(listed).toEqual([0, 123]);

    view.unmount();
    expect(globalThis.setTimeout).toBe(before);
  });

  it("leaves a setTimeout that someone else installed after it alone on unmount", () => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation(
      (() => 0) as unknown as typeof setTimeout
    );
    const view = mountWithDecorators([withFastForward([5000])], () => null);
    const replacement = (() => 0) as unknown as typeof setTimeout;
    globalThis.setTimeout = replacement;

    view.unmount();
    expect(globalThis.setTimeout).toBe(replacement);
  });
});

describe("BranchCellExamples", () => {
  it("throws naming the column when the Branches list has no such column", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() =>
      render(<BranchCellExamples columnId="no-such-column" examples={[]} />)
    ).toThrow(NO_SUCH_COLUMN);
  });
});

describe("buildStorySortOrder with a level that lists no groups", () => {
  it.each([
    ["an empty group list", []],
    ["no group list at all", undefined],
  ] as const)(
    "appends the level's v1.0 root bare for %s, with no children array behind it",
    (_label, groups) => {
      const baseline = buildStorySortOrder();
      Object.defineProperty(storybookLevelGroupOrder, EMPTY_LEVEL, {
        configurable: true,
        enumerable: true,
        value: groups,
      });

      const order = buildStorySortOrder();
      expect(order).toHaveLength(baseline.length + 1);
      expect(order.at(-1)).toBe(storybookBaselineRoot(EMPTY_LEVEL));
      expect(Array.isArray(order.at(-2))).toBe(true);
    }
  );
});
