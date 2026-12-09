import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { at, Transcript } from "../test-fixtures/claude-launch.ts";
import { runCorpus } from "./corpus.ts";
import { Reason, Remainder } from "./recipient.ts";

describe("production mix across resumed processes", () => {
  it.each([
    { mode: "recorded output", expected: "feature/display" },
    { mode: "different output", expected: Remainder.Unknown },
    { mode: "overwritten output", expected: Remainder.Unknown },
    { mode: "different task ID", expected: Remainder.Unknown },
    { mode: "second repository", expected: Remainder.Unknown },
    { mode: "failed read", expected: Remainder.Unknown },
    { mode: "resumed process", expected: Remainder.Unknown },
  ])(
    "routes $mode by the child command that produced it",
    async ({ mode, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-child-output-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000041";
        const parent = new Transcript("parent");
        parent.user("Watch the display check.");
        parent.call(
          "Agent",
          { prompt: "Watch the display check." },
          childResult(childId),
          18
        );
        parent.call(
          "mcp__closedloop__update-document",
          { slug: "PRD-20" },
          "{}"
        );
        const child = new Transcript(childId);
        child.time = 3;
        child.user("Watch the display check.");
        child.call(
          "Bash",
          {
            command:
              "gh pr view https://github.com/example/display/pull/41 --json number,url,headRefName",
          },
          JSON.stringify({
            number: 41,
            url: "https://github.com/example/display/pull/41",
            headRefName: "feature/display",
          })
        );
        child.call(
          "mcp__github__pull_request_review_write",
          {
            method: "create",
            event: "COMMENT",
            owner: "example",
            repo: "display",
            pullNumber: 41,
          },
          JSON.stringify({
            id: 9001,
            state: "COMMENTED",
            pull_request_url:
              "https://api.github.com/repos/example/display/pulls/41",
          })
        );
        const output = "/synthetic/tasks/check41.output";
        const command =
          mode === "second repository"
            ? "gh pr view 41 -R example/display --json state; gh pr view 41 -R example/other --json state"
            : "gh pr view 41 -R example/display --json state";
        child.call(
          "Bash",
          { command, run_in_background: true },
          `Command running in background with ID: check41. Output is being written to: ${output}. You will be notified when it completes.`,
          1,
          {
            backgroundTaskId:
              mode === "different task ID" ? "other41" : "check41",
          }
        );
        if (mode === "overwritten output") {
          child.call(
            "Bash",
            { command: `printf 'new content' > ${output}` },
            ""
          );
        }
        const beforeRead = child.jsonl();
        const readTime = child.time;
        child.call(
          "Bash",
          {
            command: `sleep 5; cat ${mode === "different output" ? "/other/check41.output" : output} | tail -3`,
          },
          mode === "failed read"
            ? `cat: ${output}: No such file or directory`
            : '{"state":"MERGED"}'
        );
        const childJsonl = child.jsonl();
        const start = JSON.stringify({
          type: "session_start",
          sessionId: childId,
          timestamp: at(readTime),
        });
        const input =
          mode === "resumed process"
            ? `${beforeRead}${start}\n${childJsonl.slice(beforeRead.length)}`
            : childJsonl;
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${childId}.jsonl`), input),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: childId })
        );
        expect(rows.at(-1)?.predicted_destination).toEqual([expected]);
        expect(rows.at(-1)?.units).toEqual({ output: 20 });
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it.each([{ anchor: 10 }, { anchor: 20 }])(
    "keeps both external dispatches unresolved for inherited stamp $anchor",
    async ({ anchor }) => {
      const root = await mkdtemp(
        join(tmpdir(), "attribution-stamped-process-")
      );
      try {
        const parent = new Transcript("parent");
        parent.user("Prepare the canopy display.");
        const first = parent.begin("Bash", {
          command: "claude -p 'Build the canopy display'",
        });
        parent.user("Prepare the separate root display.");
        const second = parent.begin("Bash", {
          command: "claude -p 'Build the root display'",
        });
        parent.time = 12;
        parent.result(first, "Canopy work complete.");
        parent.result(second, "Root work complete.");

        const child = new Transcript("child");
        child.time = 5;
        child.user("Draw the display.");
        child.create("PRD-30", "A display drawing.");
        const starts = join(root, "starts");
        await mkdir(starts);
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, "child.jsonl"), child.jsonl()),
          writeFile(join(starts, "initial.json"), hook("parent", 10, 0)),
          writeFile(
            join(starts, "resume.json"),
            hook("parent", 20, 3, "resume")
          ),
          writeFile(
            join(starts, "child.json"),
            JSON.stringify({
              harness: "claude",
              t: at(5),
              payload: { source: "startup", session_id: "child" },
              harness_process: { pid: 30, start: 30 },
              chain: [{ pid: 30, start: 30, tty: "??" }],
              env: {
                CLAUDE_CODE_SESSION_ID: "parent",
                CLAUDE_PID: String(anchor),
                CLOSEDLOOP_ATTR_PARENT: `claude:parent:${anchor}:${anchor}`,
                CLOSEDLOOP_ATTR_CMD: `31:${Date.parse(at(4)) / 1000}`,
              },
            })
          ),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: "parent", startDirectory: starts })
        );
        expect(rows.map((row) => row.predicted_destination)).toEqual([
          [Remainder.Unknown],
          [Remainder.Unknown],
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it.each([{ ancestor: 10 }, { ancestor: 99 }])(
    "keeps an external child out of the launch payment for process $ancestor",
    async ({ ancestor }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-parent-process-"));
      try {
        const parent = new Transcript("parent");
        parent.user("Prepare the exhibition.");
        const launchTime = parent.time;
        parent.call(
          "Bash",
          { command: "claude -p 'Build the main display'" },
          "Display work complete.",
          16
        );
        parent.user("Handle a separate showcase request.");
        const child = new Transcript("child");
        child.time = 6;
        child.user("Build the main display.");
        child.create("PRD-30", "Main display drawing.");
        child.answer("Display work complete.");

        const starts = join(root, "starts");
        await mkdir(starts);
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, "child.jsonl"), child.jsonl()),
          writeFile(join(starts, "initial.json"), hook("parent", 10, 0)),
          writeFile(
            join(starts, "resume.json"),
            hook("parent", 20, 4, "resume")
          ),
          writeFile(
            join(starts, "child.json"),
            hook("child", 30, 6, "startup", ancestor)
          ),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: "parent", startDirectory: starts })
        );
        const launch = rows.find(
          (row) => row.request_id === `msg_parent:line:${launchTime}`
        );
        expect(launch?.predicted_destination).toEqual([Remainder.Unknown]);
        expect(launch?.allocations[0]?.units).toEqual({ output: 20 });
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it.each([
    { timing: "same process", expected: ["PRD-30", "PRD-10"] },
    { timing: "later resume", expected: ["PRD-30"] },
  ])(
    "routes a grandchild launched in the $timing",
    async ({ timing, expected }) => {
      const root = await mkdtemp(
        join(tmpdir(), "attribution-process-routing-")
      );
      try {
        const midId = "aaaaaaaa-0000-4000-8000-000000000030";
        const grandchildId = "aaaaaaaa-0000-4000-8000-000000000010";
        const parent = new Transcript("parent");
        parent.user("Prepare the exhibition.");
        parent.call(
          "Agent",
          { prompt: "Build the main display." },
          childResult(midId),
          18
        );

        const mid = new Transcript(midId);
        mid.time = 3;
        mid.user("Build the main display.");
        mid.create("PRD-30", "Main display drawing.");
        mid.answer("Main display complete.");
        if (timing === "later resume") {
          mid.time = 1800;
          mid.user("Handle the new showcase request.");
        }
        const grandchildStart = mid.time + 1;
        mid.call(
          "Agent",
          { prompt: "Design the case." },
          childResult(grandchildId),
          5
        );

        const grandchild = new Transcript(grandchildId);
        grandchild.time = grandchildStart;
        grandchild.user("Draw the showcase.");
        grandchild.create("PRD-10", "Showcase drawing.");
        const starts = join(root, "starts");
        await mkdir(starts);
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${midId}.jsonl`), mid.jsonl()),
          writeFile(join(root, `${grandchildId}.jsonl`), grandchild.jsonl()),
          ...(timing === "later resume" ? [resume(starts, midId)] : []),
        ]);

        const rows = await Array.fromAsync(
          runCorpus([root], { session: "parent", startDirectory: starts })
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]?.predicted_destination).toEqual(expected);
        const share = 20 / expected.length;
        expect(rows[0]?.allocations.map(({ units }) => units.output)).toEqual(
          expected.map(() => share)
        );
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it.each([
    { timing: "same process", expected: Reason.Conflict },
    { timing: "later resume", expected: Reason.MissingEvidence },
  ])(
    "scopes an unverified parent write in the $timing",
    async ({ timing, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-process-write-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000030";
        const parent = new Transcript("parent");
        parent.user("Prepare the exhibition.");
        parent.call(
          "Agent",
          { prompt: "Build the main display." },
          childResult(childId),
          18
        );
        if (timing === "later resume") {
          parent.time = 1800;
          parent.user("Handle the new showcase request.");
        }
        parent.call(
          "mcp__closedloop__create-document",
          { content: "A display document." },
          "{}"
        );

        const child = new Transcript(childId);
        child.time = 3;
        child.user("Build the main display.");
        child.create("PRD-30", "Main display drawing.");
        child.answer("Main display complete.");
        const starts = join(root, "starts");
        await mkdir(starts);
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${childId}.jsonl`), child.jsonl()),
          ...(timing === "later resume" ? [resume(starts, "parent")] : []),
        ]);

        const rows = await Array.fromAsync(
          runCorpus([root], { session: childId, startDirectory: starts })
        );
        expect(rows).toHaveLength(2);
        expect(rows[1]?.allocations).toMatchObject([
          { reason: expected, units: { output: 20 } },
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );
});

function childResult(id: string): string {
  return JSON.stringify({ agent_id: id });
}

function resume(starts: string, id: string): Promise<void> {
  return writeFile(
    join(starts, "resume.json"),
    JSON.stringify({
      harness: "claude",
      t: at(1800),
      payload: { source: "resume", session_id: id },
    })
  );
}

function hook(
  id: string,
  pid: number,
  second: number,
  source: "startup" | "resume" = "startup",
  ancestor?: number
): string {
  return JSON.stringify({
    harness: "claude",
    t: at(second),
    payload: { source, session_id: id },
    harness_process: { pid, start: pid },
    chain: ancestor ? [{ pid: ancestor, start: ancestor }] : [],
  });
}
