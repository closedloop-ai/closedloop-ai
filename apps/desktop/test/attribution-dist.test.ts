import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Collection } from "@repo/api/src/types/attribution-v1/constants";
import { expect, test } from "vitest";
import { z } from "zod";

test("built attribution replay loads and its worker derives a transcript", () => {
  const stdout = execFileSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("./support/built-attribution-probe.mjs", import.meta.url)
      ),
      fileURLToPath(new URL("../dist/main/", import.meta.url)),
    ],
    { encoding: "utf8", stdio: "pipe", timeout: 20_000 }
  );
  const output: unknown = JSON.parse(stdout);
  const { bytes } = z.object({ bytes: z.int().positive() }).parse(output);
  expect(output).toMatchObject({
    replayType: "function",
    derivation: {
      result: {
        manifest: {
          extentBytes: bytes,
          sessionId: "built-attribution-session",
        },
        rows: expect.arrayContaining([
          expect.objectContaining({
            collection: Collection.DailyTotals,
            payload: expect.objectContaining({ units: 12 }),
          }),
        ]),
      },
      sourceCoverage: [{ key: "main", consumedBytes: bytes, unreadBytes: 0 }],
    },
  });
}, 25_000);
