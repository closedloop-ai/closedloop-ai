import { expect, it, vi } from "vitest";

const zodProbe = vi.hoisted(() => ({ evaluated: false }));

vi.mock("zod", async (importOriginal) => {
  zodProbe.evaluated = true;
  return await importOriginal();
});

it("keeps zod out of its graph, where the schema sibling pulls it in", async () => {
  await import("./agent-component-invocation-lines.ts");

  expect(zodProbe.evaluated).toBe(false);

  await import("./agent-component-invocation-schema.ts");

  expect(zodProbe.evaluated).toBe(true);
}, 30_000);
