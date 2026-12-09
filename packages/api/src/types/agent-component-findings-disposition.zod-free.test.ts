import { expect, it, vi } from "vitest";

const ZOD_FREE_PROBE_TIMEOUT_MS = 30_000;

const zodProbe = vi.hoisted(() => ({ evaluated: false }));

vi.mock("zod", async (importOriginal) => {
  zodProbe.evaluated = true;
  return await importOriginal();
});

it(
  "keeps zod out of its graph, where the funnel sibling pulls it in",
  async () => {
    await import("./agent-component-findings-disposition.ts");

    expect(zodProbe.evaluated).toBe(false);

    await import("./agent-component-findings-funnel.ts");

    expect(zodProbe.evaluated).toBe(true);
  },
  ZOD_FREE_PROBE_TIMEOUT_MS
);
