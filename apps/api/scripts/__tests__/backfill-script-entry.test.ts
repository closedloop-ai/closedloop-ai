import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const API_DIR = fileURLToPath(new URL("../..", import.meta.url));
const SPAWN_TIMEOUT_MS = 60_000;
const ORG_REQUIRED = "--org <organization id> is required";

const packageScripts = z.object({ scripts: z.record(z.string(), z.string()) });

const ENTRIES = [
  {
    script: "attribution:backfill",
    command: "tsx --conditions=react-server scripts/attribution-backfill.ts",
  },
  {
    script: "allocation:backfill",
    command: "tsx --conditions=react-server scripts/allocation-backfill.ts",
  },
] as const;

describe("backfill script entries", () => {
  it.each(ENTRIES)(
    "$script loads under its package script and reaches its organization check",
    async ({ script, command }) => {
      const { scripts } = packageScripts.parse(
        JSON.parse(readFileSync(join(API_DIR, "package.json"), "utf8"))
      );
      expect(scripts[script]).toBe(command);
      const [bin, ...args] = (scripts[script] ?? "").split(" ");
      const result = await run(
        join(API_DIR, "node_modules/.bin", bin ?? ""),
        args
      );

      expect(result.stderr).not.toContain("server-only");
      expect(result.stderr).toContain(ORG_REQUIRED);
      expect(result.code).not.toBe(0);
    },
    SPAWN_TIMEOUT_MS
  );
});

type RunResult = { code: number | null; stderr: string };

function run(bin: string, args: string[]): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    const child = execFile(
      bin,
      args,
      {
        cwd: API_DIR,
        timeout: SPAWN_TIMEOUT_MS,
        env: {
          PATH: process.env.PATH ?? "",
          HOME: process.env.HOME ?? "",
          NODE_ENV: "test",
        },
      },
      (error, _stdout, stderr) => {
        resolvePromise({ code: exitCodeOf(error), stderr: stderr ?? "" });
      }
    );
    child.on("error", reject);
  });
}

function exitCodeOf(error: Error | null): number | null {
  if (!error) {
    return 0;
  }
  const code = z.object({ code: z.number() }).safeParse(error);
  return code.success ? code.data.code : null;
}
