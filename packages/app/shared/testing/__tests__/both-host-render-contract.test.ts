import {
  type BothHostRenderContract,
  caseOutcomeProblem,
  contractShapeProblems,
  DESKTOP_HOST,
  foundOrAbsent,
  WEB_HOST,
} from "@repo/app/shared/testing/both-host-render-contract";
import { describe, expect, it, vi } from "vitest";

type Fixture = { readonly rows: number };

const FIXTURE: Fixture = { rows: 2 };
const SURFACE = "Widgets list";
const ABSENT = "Unable to find an element with the text: Widget A";

function contractOf(
  ...cases: BothHostRenderContract<Fixture>["cases"]
): BothHostRenderContract<Fixture> {
  return { cases, surface: SURFACE };
}

const RENDERED = {
  fixture: FIXTURE,
  name: "lists every widget",
  renderProblem: () => Promise.resolve(undefined),
} as const;

const MISSING = {
  fixture: FIXTURE,
  name: "lists every widget",
  renderProblem: () => Promise.resolve(ABSENT),
} as const;

const FOUND = "Unable to find an element with the text: Widget A";
const AMBIGUOUS = "Found multiple elements with the role region";

const noopMount = () => {};

describe("caseOutcomeProblem", () => {
  it("passes a host that renders the shared state", async () => {
    expect(
      await caseOutcomeProblem({
        contract: contractOf(RENDERED),
        host: WEB_HOST,
        mount: noopMount,
        testCase: RENDERED,
      })
    ).toBeUndefined();
  });

  it("names the host, the surface and the failure when a shell does not render it", async () => {
    expect(
      await caseOutcomeProblem({
        contract: contractOf(MISSING),
        host: DESKTOP_HOST,
        mount: noopMount,
        testCase: MISSING,
      })
    ).toBe(
      'Widgets list: desktop does not render "lists every widget" from the shared fixture, and no divergence entry says it cannot — Unable to find an element with the text: Widget A'
    );
  });

  it("accepts a divergence the mounted DOM actually shows", async () => {
    expect(
      await caseOutcomeProblem({
        contract: contractOf(MISSING),
        host: DESKTOP_HOST,
        mount: noopMount,
        testCase: {
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
        },
      })
    ).toBeUndefined();
  });

  it("rejects a divergence claim the host has stopped needing", async () => {
    expect(
      await caseOutcomeProblem({
        contract: contractOf(RENDERED),
        host: DESKTOP_HOST,
        mount: noopMount,
        testCase: {
          ...RENDERED,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
        },
      })
    ).toBe(
      'Widgets list: case "lists every widget" claims desktop diverges ("no org in this shell\'s path"), but desktop renders it. Drop the divergence entry — a claim nothing checks is how two shells drift apart behind a green suite.'
    );
  });

  it("reads a divergence entry per host, not per case", async () => {
    expect(
      await caseOutcomeProblem({
        contract: contractOf(MISSING),
        host: WEB_HOST,
        mount: noopMount,
        testCase: {
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
        },
      })
    ).toBe(
      'Widgets list: web does not render "lists every widget" from the shared fixture, and no divergence entry says it cannot — Unable to find an element with the text: Widget A'
    );
  });

  it("lets a broken mount throw instead of satisfying a divergence claim", async () => {
    await expect(
      caseOutcomeProblem({
        contract: contractOf(MISSING),
        host: DESKTOP_HOST,
        mount: () => {
          throw new Error("no QueryClient set");
        },
        testCase: {
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
        },
      })
    ).rejects.toThrow("no QueryClient set");
  });

  it("lets a thrown reader escape instead of satisfying a divergence claim", async () => {
    await expect(
      caseOutcomeProblem({
        contract: contractOf(MISSING),
        host: DESKTOP_HOST,
        mount: noopMount,
        testCase: {
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
          renderProblem: () => Promise.reject(new Error("jsdom torn down")),
        },
      })
    ).rejects.toThrow("jsdom torn down");
  });

  it("mounts the fixture before reading the host's DOM", async () => {
    const mount = vi.fn();
    const renderProblem = vi.fn(() => Promise.resolve(undefined));
    await caseOutcomeProblem({
      contract: contractOf({ ...RENDERED, renderProblem }),
      host: WEB_HOST,
      mount,
      testCase: { ...RENDERED, renderProblem },
    });
    expect(mount).toHaveBeenCalledWith(FIXTURE);
    expect(mount.mock.invocationCallOrder[0]).toBeLessThan(
      renderProblem.mock.invocationCallOrder[0]
    );
  });

  it("hands the reader the fixture that was mounted", async () => {
    const renderProblem = vi.fn(() => Promise.resolve(undefined));
    const other: Fixture = { rows: 9 };
    await caseOutcomeProblem({
      contract: contractOf(RENDERED),
      host: WEB_HOST,
      mount: noopMount,
      testCase: { ...RENDERED, fixture: other, renderProblem },
    });
    expect(renderProblem).toHaveBeenCalledWith(other);
  });
});

describe("foundOrAbsent", () => {
  it("reports a genuinely absent element as absent", async () => {
    expect(
      await foundOrAbsent(() => Promise.reject(new Error(FOUND)))
    ).toBeUndefined();
  });

  it("rethrows an ambiguous match instead of calling it absent", async () => {
    await expect(
      foundOrAbsent(() => Promise.reject(new Error(AMBIGUOUS)))
    ).rejects.toThrow(AMBIGUOUS);
  });

  it("returns what the query found", async () => {
    expect(
      await foundOrAbsent(() => Promise.resolve(["a", "b"]))
    ).toStrictEqual(["a", "b"]);
  });
});

describe("contractShapeProblems", () => {
  it("accepts a contract with a state both shells owe the reader", () => {
    expect(
      contractShapeProblems({ contract: contractOf(RENDERED), host: WEB_HOST })
    ).toStrictEqual([]);
  });

  it("refuses a contract with no case", () => {
    expect(
      contractShapeProblems({ contract: contractOf(), host: WEB_HOST })
    ).toStrictEqual([
      "Widgets list: the both-host contract carries no case, so mounting web asserts nothing about it.",
    ]);
  });

  it("refuses a host every case excuses", () => {
    expect(
      contractShapeProblems({
        contract: contractOf({
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
        }),
        host: DESKTOP_HOST,
      })
    ).toStrictEqual([
      "Widgets list: every case names desktop as diverging, so this host is only ever asserted to FAIL and nothing pins what it does render. Keep at least one state both shells owe the reader.",
    ]);
  });

  it("keeps the other host green when only its sibling is excused", () => {
    expect(
      contractShapeProblems({
        contract: contractOf({
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "no org in this shell's path" },
        }),
        host: WEB_HOST,
      })
    ).toStrictEqual([]);
  });

  it("refuses a divergence entry with no reason", () => {
    expect(
      contractShapeProblems({
        contract: contractOf(RENDERED, {
          ...MISSING,
          divergence: { [DESKTOP_HOST]: "   " },
          name: "shows the org-scoped detail link",
        }),
        host: DESKTOP_HOST,
      })
    ).toStrictEqual([
      'Widgets list: case "shows the org-scoped detail link" names desktop as diverging with no reason. State what this shell lacks.',
    ]);
  });
});
