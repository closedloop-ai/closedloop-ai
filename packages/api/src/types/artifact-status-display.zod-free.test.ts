import { expect, it, vi } from "vitest";

const zodProbe = vi.hoisted(() => ({ evaluated: false }));

vi.mock("zod", async (importOriginal) => {
  zodProbe.evaluated = true;
  return await importOriginal();
});

it("keeps zod out of its graph, where the mapping sibling pulls it in", async () => {
  await import("./artifact-status-display.ts");

  expect(zodProbe.evaluated).toBe(false);

  await import("./artifact-status-mapping.ts");

  expect(zodProbe.evaluated).toBe(true);
});
