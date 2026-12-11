import { setImmediate, setTimeout } from "node:timers";
import { afterAll } from "vitest";

afterAll(drainDeferredTeardownWork);

export async function drainDeferredTeardownWork(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}
