import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const ENTRYPOINT = path.resolve(
  import.meta.dirname,
  "..",
  "..",
  "docker-entrypoint.sh"
);

const MIB = 1024 * 1024;

let fixtureRoots: string[] = [];

afterEach(() => {
  for (const root of fixtureRoots) {
    rmSync(root, { recursive: true, force: true });
  }
  fixtureRoots = [];
});

function cgroupTree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "mcp-entrypoint-"));
  fixtureRoots.push(root);
  for (const [relativePath, contents] of Object.entries(files)) {
    const filePath = path.join(root, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, contents);
  }
  return root;
}

function nodeOptionsAfterEntrypoint(env: NodeJS.ProcessEnv): {
  status: number | null;
  nodeOptions: string;
} {
  const result = spawnSync(
    "sh",
    [ENTRYPOINT, "sh", "-c", 'printf "%s" "$NODE_OPTIONS"'],
    { encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env } }
  );
  if (result.error) {
    throw result.error;
  }
  const lastLine = result.stdout.split("\n").at(-1) ?? "";
  return { status: result.status, nodeOptions: lastLine.trim() };
}

describe("the MCP container entrypoint derives the heap ceiling", () => {
  it("reads the cgroup v2 limit and reserves non-heap RSS", () => {
    const root = cgroupTree({ "memory.max": `${2048 * MIB}\n` });

    const { status, nodeOptions } = nodeOptionsAfterEntrypoint({
      CGROUP_ROOT: root,
    });

    expect(status).toBe(0);
    expect(nodeOptions).toBe("--max-old-space-size=1536");
  });

  it("falls back to the cgroup v1 limit file", () => {
    const root = cgroupTree({
      "memory/memory.limit_in_bytes": `${1024 * MIB}\n`,
    });

    const { nodeOptions } = nodeOptionsAfterEntrypoint({ CGROUP_ROOT: root });

    expect(nodeOptions).toBe("--max-old-space-size=512");
  });

  it("prefers the v2 file when both are present", () => {
    const root = cgroupTree({
      "memory.max": `${2048 * MIB}\n`,
      "memory/memory.limit_in_bytes": `${1024 * MIB}\n`,
    });

    const { nodeOptions } = nodeOptionsAfterEntrypoint({ CGROUP_ROOT: root });

    expect(nodeOptions).toBe("--max-old-space-size=1536");
  });

  it("leaves an operator's explicit NODE_OPTIONS untouched", () => {
    const root = cgroupTree({ "memory.max": `${2048 * MIB}\n` });

    const { nodeOptions } = nodeOptionsAfterEntrypoint({
      CGROUP_ROOT: root,
      NODE_OPTIONS: "--max-old-space-size=256",
    });

    expect(nodeOptions).toBe("--max-old-space-size=256");
  });

  it("leaves V8's default in place when the limit is unbounded", () => {
    const root = cgroupTree({ "memory.max": "max\n" });

    const { nodeOptions } = nodeOptionsAfterEntrypoint({ CGROUP_ROOT: root });

    expect(nodeOptions).toBe("");
  });

  it("leaves V8's default in place when v1 reports its unbounded sentinel", () => {
    const root = cgroupTree({
      "memory/memory.limit_in_bytes": "9223372036854771712\n",
    });

    const { nodeOptions } = nodeOptionsAfterEntrypoint({ CGROUP_ROOT: root });

    expect(nodeOptions).toBe("");
  });

  it("leaves V8's default in place when the limit cannot fund a usable heap", () => {
    const root = cgroupTree({ "memory.max": `${640 * MIB}\n` });

    const { nodeOptions } = nodeOptionsAfterEntrypoint({ CGROUP_ROOT: root });

    expect(nodeOptions).toBe("");
  });

  it("leaves V8's default in place when no cgroup files exist", () => {
    const root = cgroupTree({});

    const { status, nodeOptions } = nodeOptionsAfterEntrypoint({
      CGROUP_ROOT: root,
    });

    expect(status).toBe(0);
    expect(nodeOptions).toBe("");
  });
});
