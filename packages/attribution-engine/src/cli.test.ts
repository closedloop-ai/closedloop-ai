import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { command } from "./cli-commands.ts";
import { Harness } from "./model.ts";
import { Basis, Reason, Remainder } from "./recipient.ts";
import { decode } from "./transcript-fields.ts";

describe("standalone commands", () => {
  it("emits a V1 result from the standalone engine without a Desktop runtime", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cli-v1-"));
    try {
      const session = "standalone-v1";
      const path = join(dir, `${session}.jsonl`);
      await writeFile(
        path,
        line({
          type: "assistant",
          sessionId: session,
          message: {
            id: "msg_v1",
            model: "claude-example",
            usage: { input_tokens: 12, output_tokens: 3 },
          },
        })
      );
      const stdout: string[] = [];
      expect(
        await command(["emit-v1", Harness.Claude, session, path], {
          write: (value) => stdout.push(value),
          error: ignore,
        })
      ).toBe(0);
      expect(stdout).toHaveLength(1);
      expect(decode(stdout[0] ?? "")).toMatchObject({
        manifest: { sessionId: session, inputRevision: 1 },
        rows: expect.arrayContaining([
          expect.objectContaining({
            payload: expect.objectContaining({ units: 12 }),
          }),
          expect.objectContaining({
            payload: expect.objectContaining({ units: 3 }),
          }),
        ]),
      });
    } finally {
      await rm(dir, { recursive: true });
    }
  });
  it("keeps read-only compound Codex PR lookups unallocated through the spool", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cli-pull-"));
    try {
      const worktree = "/synthetic/recorded";
      const input = join(dir, "rollout.jsonl");
      const output = join(dir, "predictions.rows");
      await writeFile(
        input,
        line({
          type: "session_meta",
          payload: {
            id: "historical-codex",
            cwd: worktree,
            git: { repository_url: "git@github.com:example/display.git" },
          },
        }) +
          line({
            type: "token_usage_record",
            payload: {
              response_id: "response-1",
              usage: { output_tokens: 15 },
            },
          }) +
          line({
            type: "event_msg",
            payload: {
              type: "item_completed",
              response_id: "response-1",
              item: {
                type: "CommandExecution",
                id: "exec-1",
                command: [
                  "/bin/zsh",
                  "-lc",
                  "gh pr view 41 --json title; gh pr view 42 -R example/other --json title",
                ],
                cwd: `file://${worktree}`,
                aggregated_output: '{"title":"Display"}',
              },
            },
          })
      );
      expect(
        await command(["run", input, "--out", output], {
          write: ignore,
          error: ignore,
        })
      ).toBe(0);
      expect(
        (await readFile(output, "utf8")).trim().split("\n").map(decode)
      ).toEqual([
        expect.objectContaining({
          predicted_destination: [Remainder.Unknown],
          units: { output: 15 },
        }),
      ]);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("keeps branch readback unpaid until the work lands", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cli-detector-"));
    try {
      const capture = new Transcript("branch-synthetic", 4, "/synthetic/repo");
      capture.user("Prepare the display.");
      capture.call("Bash", { command: "git branch --show-current" }, "canopy");
      capture.call("Edit", { file_path: "display.ts" }, "Saved");
      const input = join(dir, "branch-synthetic.jsonl");
      const output = join(dir, "predictions.rows");
      await writeFile(input, capture.jsonl());
      const stdout: string[] = [];
      const log = {
        write: (message: string) => stdout.push(message),
        error: ignore,
      };
      const run = ["run", input, "--out", output];
      expect(await command(run, log)).toBe(0);
      const initial = (await readFile(output, "utf8"))
        .trim()
        .split("\n")
        .map(decode);
      expect(initial).toHaveLength(2);
      expect(initial).toEqual(
        Array.from({ length: 2 }, () =>
          expect.objectContaining({
            predicted_destination: [Remainder.Unknown],
          })
        )
      );
      await expect(
        command([...run, "--detector", "git-branch-readback"], log)
      ).rejects.toThrow("Unknown option");
      expect(
        (await readFile(output, "utf8")).trim().split("\n").map(decode)
      ).toEqual(initial);
      expect(stdout.join("\n")).not.toContain("canopy output=4");
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("explains the units and evidence for each recipient of a recorded request", async () => {
    const dir = await mkdtemp(
      join(tmpdir(), "attribution-explain-allocation-")
    );
    try {
      const output = join(dir, "predictions.rows");
      const known = {
        session_id: "synthetic",
        root_session_id: "synthetic",
        request_id: "msg_probe",
        carry_reason: "continuous",
        predicted_destination: ["PRD-90", "PRD-10"],
        units: { input: 2, output: 4 },
        parts: { carry: { input: 2 }, overhead: {}, own: { output: 4 } },
        allocations: [
          {
            basis: Basis.Launch,
            reason: Reason.PeerWork,
            units: { input: 2, output: 3 },
          },
          { basis: Basis.Use, reason: Reason.TracedUse, units: { output: 1 } },
        ],
      };
      await writeFile(output, line(known));
      const stdout: string[] = [];
      const console = {
        write: (message: string) => stdout.push(message),
        error: ignore,
      };
      expect(
        await command(["explain", "synthetic", "--from", output], console)
      ).toBe(0);
      expect(stdout[0]).toContain(
        "PRD-90 input=2 output=3 (launch, peer_work)"
      );
      expect(stdout[0]).toContain("PRD-10 output=1 (use, traced_use)");
      expect(stdout[0]).toContain("carry input=2");
      expect(stdout[0]).toContain("own output=4");
      expect(
        await command(
          ["explain", "synthetic", "--from", output, "--json"],
          console
        )
      ).toBe(0);
      expect(stdout.at(-1)).toBe(JSON.stringify(known));
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("reports a gap in measured cache ancestry through run and explain", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cache-prefix-"));
    try {
      const input = join(dir, "synthetic.jsonl");
      const output = join(dir, "predictions.rows");
      await writeFile(
        input,
        line({
          type: "assistant",
          sessionId: "synthetic",
          message: {
            id: "msg_before",
            usage: {
              output_tokens: 12,
              cache_read_input_tokens: 150,
              cache_creation_input_tokens: 10,
            },
          },
        }) +
          line({
            type: "assistant",
            sessionId: "synthetic",
            message: {
              id: "msg_jump",
              usage: { output_tokens: 6, cache_read_input_tokens: 172 },
            },
          })
      );
      const stdout: string[] = [];
      const terminal = {
        write: (message: string) => stdout.push(message),
        error: ignore,
      };
      expect(await command(["run", input, "--out", output], terminal)).toBe(0);
      expect(await readFile(output, "utf8")).toContain(
        '"unledgered_cache_read_tokens":12'
      );
      expect(
        await command(["explain", "synthetic", "--from", output], terminal)
      ).toBe(0);
      expect(stdout.filter((entry) => entry.includes("msg_jump"))).toEqual([
        expect.stringContaining("unledgered_cache_read_tokens=12"),
      ]);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("explains same-turn artifact candidates without changing the run allocation", async () => {
    const dir = await mkdtemp(
      join(tmpdir(), "attribution-explain-candidates-")
    );
    try {
      const input = join(dir, "synthetic.jsonl");
      const output = join(dir, "predictions.rows");
      const capture = new Transcript("synthetic");
      capture.user("Inspect the display.");
      const query = `msg_synthetic:line:${capture.time}`;
      capture.call("Tool", {}, "Finished");
      capture.answer("The notes mention PRD-80 and PRD-12.");
      capture.user("Inspect the ticket counter.");
      capture.answer("PRD-20 is separate.");
      await writeFile(input, capture.jsonl());
      const stdout: string[] = [];
      const terminal = {
        write: (message: string) => stdout.push(message),
        error: ignore,
      };
      expect(await command(["run", input, "--out", output], terminal)).toBe(0);
      const raw = await readFile(output, "utf8");
      const row = raw.split("\n").find((entry) => entry.includes(query));
      expect(row).toContain('"predicted_destination":["Unknown"]');
      expect(row).not.toContain("candidate_evidence");
      expect(await command(["explain", "synthetic", input], terminal)).toBe(0);
      const explanation = stdout.find((entry) => entry.includes(query));
      expect(explanation).toContain("candidate=PRD-80");
      expect(explanation).toContain("candidate=PRD-12");
      expect(explanation).not.toContain("candidate=PRD-20");
      expect(explanation?.indexOf("candidate=PRD-80")).toBeLessThan(
        explanation?.indexOf("candidate=PRD-12") ?? 0
      );
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("emits one benchmark row per distinct charged request and explains it without transcript text", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cli-"));
    try {
      const claude = join(dir, "test-claude.jsonl");
      const codex = join(dir, "renamed-capture.jsonl");
      const target = join(dir, "predictions.rows");
      await writeFile(
        claude,
        line({
          type: "user",
          sessionId: "test-claude",
          message: { content: "Fix ISS-2" },
        }) +
          line({
            type: "assistant",
            sessionId: "test-claude",
            message: {
              id: "msg_example",
              model: "claude-example",
              content: [{ type: "text", text: "invented-private-phrase" }],
              usage: { input_tokens: 8, output_tokens: 5 },
            },
          }) +
          '{"type":"user"'
      );
      const child =
        line({ type: "session_meta", payload: { id: "test-codex" } }) +
        line({
          type: "token_usage_record",
          payload: {
            response_id: "resp_example",
            usage: { input_tokens: 5, cached_input_tokens: 3 },
          },
        });
      await writeFile(codex, child);
      await writeFile(`${codex}.zst`, zstdCompressSync(child));
      const stdout: string[] = [];
      const stderr: string[] = [];
      const console = {
        write: (message: string) => stdout.push(message),
        error: (message: string) => stderr.push(message),
      };
      expect(await command(["run", dir, "--out", target], console)).toBe(0);
      const content = await readFile(target, "utf8");
      expect(content).not.toContain("invented-private-phrase");
      const rows = content.trim().split("\n").map(decode);
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            session_id: "test-claude",
            request_id: "msg_example",
            predicted_destination: [Remainder.Unknown],
            coordinates: expect.objectContaining({
              usage_records_1_based: [2, 2],
            }),
          }),
          expect.objectContaining({
            session_id: "test-codex",
            units: { input: 2, cache_read: 3 },
          }),
        ])
      );
      expect(stderr.at(-1)).toContain("1 duplicates");
      expect(stderr.at(-1)).toContain("1 malformed lines");
      expect(
        await command(["explain", "test-claude", "--from", target], console)
      ).toBe(0);
      expect(stdout).toHaveLength(1);
      expect(stdout[0]).toContain(Reason.UnverifiedEffect);
      expect(stdout[0]).not.toContain("invented-private-phrase");
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("keeps the input untouched if output points at an original transcript", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cli-target-"));
    try {
      const source = join(dir, "original.jsonl");
      const payload = line({
        type: "user",
        sessionId: "session",
        message: { content: "Hello" },
      });
      await writeFile(source, payload);
      await expect(
        command(["run", dir, "--out", source], { write: ignore, error: ignore })
      ).rejects.toThrow("Output path is one of the transcripts");
      expect(await readFile(source, "utf8")).toBe(payload);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("emits the native usage keys and basis used by the reader benchmark", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-cli-keys-"));
    try {
      const files = {
        claude: join(dir, "claude.jsonl"),
        codex: join(dir, "codex.jsonl"),
      };
      const assistant = {
        type: "assistant",
        sessionId: "claude",
        message: { id: "msg_legacy", usage: { output_tokens: 7 } },
      };
      const usage = {
        input_tokens: 8,
        output_tokens: 4,
        cached_input_tokens: 3,
      };
      await Promise.all([
        writeFile(
          files.claude,
          line({ ...assistant, requestId: "req_legacy" }) + line(assistant)
        ),
        writeFile(
          files.codex,
          line({ type: "session_meta", payload: { id: "codex" } }) +
            line({
              type: "event_msg",
              payload: {
                type: "token_count",
                info: { total_token_usage: usage },
              },
            }) +
            line({
              type: "token_usage_record",
              payload: {
                response_id: "resp_native",
                usage: { input_tokens: 10 },
              },
            })
        ),
      ]);
      const output = join(dir, "predictions.rows");
      expect(
        await command(["run", dir, "--out", output], {
          write: ignore,
          error: ignore,
        })
      ).toBe(0);
      const rows = (await readFile(output, "utf8"))
        .trim()
        .split("\n")
        .map(decode);
      expect(rows).toHaveLength(3);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            request_id: "msg_legacy",
            coordinates: expect.objectContaining({
              basis: "claude_message_usage",
              usage_record_key: "msg_legacy|req_legacy",
              usage_records_1_based: [1, 2],
            }),
          }),
          expect.objectContaining({
            request_id: "counter:2",
            coordinates: expect.objectContaining({
              basis: "codex_token_count_delta",
              usage_record_key: "2",
              usage_records_1_based: [2, 2],
            }),
          }),
          expect.objectContaining({
            request_id: "resp_native",
            coordinates: expect.objectContaining({
              basis: "codex_response_usage",
              usage_record_key: "resp_native",
              usage_records_1_based: [3, 3],
            }),
          }),
        ])
      );
    } finally {
      await rm(dir, { recursive: true });
    }
  });
});

function line(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

function ignore() {
  return;
}
