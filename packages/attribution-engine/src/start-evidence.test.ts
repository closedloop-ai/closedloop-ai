import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CrossSessionIndex, LaunchProof } from "./cross-session.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness, RecordKind } from "./model.ts";
import { readLines } from "./reader.ts";
import { insertStarts, loadStarts } from "./start-evidence.ts";

describe("captured process starts", () => {
  it("records separate resume parts and relates them using exact process identity", async () => {
    const folder = await mkdtemp(join(tmpdir(), "attribution-process-test-"));
    const index = new CrossSessionIndex();
    try {
      await writeFile(
        join(folder, "parent.json"),
        JSON.stringify({
          ...hook("parent", "startup", 0, 10, []),
          harness_process: { pid: 10, start: 100 },
        })
      );
      await writeFile(
        join(folder, "child.json"),
        JSON.stringify(hook("child", "startup", 1, 20, []))
      );
      await writeFile(
        join(folder, "resume.json"),
        JSON.stringify(
          hook("child", "resume", 4, 21, [{ pid: 10, start: "100" }])
        )
      );
      const starts = await loadStarts(folder);
      const parentGraph = await buildFlow(
        readLines([
          JSON.stringify({
            type: "user",
            sessionId: "parent",
            timestamp: at(0),
            message: { content: "parent" },
          }),
          JSON.stringify({
            type: "user",
            sessionId: "parent",
            timestamp: at(6),
            message: { content: "The capture continued." },
          }),
        ]),
        Harness.Claude
      );
      const childGraph = await buildFlow(
        insertStarts(
          readLines([
            JSON.stringify({
              type: "user",
              sessionId: "child",
              timestamp: at(1),
              message: { content: "child" },
            }),
            assistant(2),
            assistant(5),
          ]),
          starts.get("claude:child") ?? []
        ),
        Harness.Claude
      );
      const parent = index.add("parent", parentGraph);
      const child = index.add("child", childGraph);
      index.seal();
      expect(childGraph.ledger.requests.map(({ process }) => process)).toEqual([
        0, 1,
      ]);
      expect(index.launches(child)).toEqual([
        {
          parentCapture: parent,
          parentNode: -1,
          parentProcess: 0,
          parentCall: "absent",
          proof: LaunchProof.ProcessChain,
          childCapture: child,
          childProcess: 1,
        },
      ]);
    } finally {
      index.close();
      await rm(folder, { recursive: true });
    }
  });

  it("accepts an identified native chain head when the hook omits harness_process", async () => {
    const folder = await mkdtemp(join(tmpdir(), "attribution-chain-head-"));
    try {
      const parentProcess = { pid: 10, start: "pid-10", comm: "claude" };
      const childProcess = { pid: 20, start: "pid-20", comm: "/bin/codex" };
      const child = {
        ...hook("child", "startup", 1, 20, [childProcess, parentProcess]),
        harness: Harness.Codex,
        harness_process: null,
      };
      await Promise.all([
        writeFile(
          join(folder, "parent.json"),
          JSON.stringify(hook("parent", "startup", 0, 10, []))
        ),
        writeFile(join(folder, "child.json"), JSON.stringify(child)),
        writeFile(
          join(folder, "unknown.json"),
          JSON.stringify({
            ...child,
            payload: { session_id: "unknown", source: "startup" },
            chain: [{ ...childProcess, comm: "/bin/bash" }, parentProcess],
          })
        ),
      ]);
      const starts = await loadStarts(folder);
      expect(starts.get("codex:child")?.[0]?.parentThread).toBe("parent");
      expect(starts.get("codex:unknown")?.[0]?.parentThread).toBeUndefined();
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it("keeps a process-confirmed background launch distinct from an absent call", async () => {
    const index = new CrossSessionIndex();
    try {
      const parent = index.add(
        "parent",
        await buildFlow(
          [
            {
              kind: RecordKind.Thread,
              id: "parent",
              sessionId: "parent",
              line: 1,
              time: at(0),
            },
            {
              kind: RecordKind.Call,
              id: "launch",
              args: { command: 'claude -p "reply" &' },
              name: "Bash",
              line: 2,
              time: at(1),
            },
            {
              kind: RecordKind.Result,
              id: "launch",
              data: {},
              text: "queued",
              line: 3,
              time: at(2),
            },
          ],
          Harness.Claude
        )
      );
      const child = index.add(
        "child",
        await buildFlow(
          [
            {
              kind: RecordKind.Thread,
              id: "child",
              sessionId: "child",
              line: 1,
              time: at(9),
              launchParentId: "parent",
            },
          ],
          Harness.Claude
        )
      );
      index.seal();
      expect(index.launches(child)).toEqual([
        {
          parentCapture: parent,
          parentNode: -2,
          parentProcess: 0,
          parentCall: "ambiguous",
          childCapture: child,
          childProcess: 0,
          proof: LaunchProof.ProcessChain,
        },
      ]);
    } finally {
      index.close();
    }
  });
});

function assistant(second: number): string {
  return JSON.stringify({
    type: "assistant",
    sessionId: "child",
    timestamp: at(second),
    message: { id: `request-${second}`, usage: { output_tokens: 17 } },
  });
}

function hook(
  session: string,
  source: string,
  second: number,
  pid: number,
  chain: { pid: number; start: string }[]
) {
  return {
    t: at(second),
    harness: Harness.Claude,
    payload: { session_id: session, source },
    harness_process: { pid, start: `pid-${pid}` },
    chain,
  };
}

function at(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}
