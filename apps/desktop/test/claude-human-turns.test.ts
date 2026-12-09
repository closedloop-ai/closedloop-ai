import assert from "node:assert/strict";
import { afterEach, describe, test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import {
  cleanupTempDirs,
  makeTempDir,
  writeJsonl,
} from "./normalized-session-test-utils.js";

afterEach(cleanupTempDirs);

describe("Claude parser human-turn classification", () => {
  test("Claude parser excludes tool-result-only user turns from human messages (FEA-2192)", async () => {
    const dir = makeTempDir("claude-toolresult-");
    const filePath = writeJsonl(dir, "claude-toolresult.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Read the config file." },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_read_1",
              name: "Read",
              input: { file_path: "config.ts" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_read_1",
              content: "export const config = {};",
            },
          ],
        },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:03.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [{ type: "text", text: "Done." }],
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Read the config file.");
    assert.equal(parsed.toolUses.length, 1);
    assert.equal(parsed.toolUses[0]?.output, "export const config = {};");
  });

  test("Claude parser keeps user turns mixing text and tool_result as human messages (FEA-2192)", async () => {
    const dir = makeTempDir("claude-mixed-");
    const filePath = writeJsonl(dir, "claude-mixed.jsonl", [
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:00.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_read_1",
              name: "Read",
              input: { file_path: "config.ts" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_read_1",
              content: "export const config = {};",
            },
            { type: "text", text: "Now refactor it." },
          ],
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Now refactor it.");
    assert.equal(parsed.toolUses[0]?.output, "export const config = {};");
  });

  test("Claude parser excludes synthetic user turns (meta, compaction, task-notification) from human messages (FEA-2192)", async () => {
    const dir = makeTempDir("claude-synthetic-");
    const filePath = writeJsonl(dir, "claude-synthetic.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        message: { role: "user", content: "Run the review." },
      },
      {
        type: "user",
        isMeta: true,
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          role: "user",
          content: [{ type: "text", text: "# Comprehensive Review\nRun..." }],
        },
      },
      {
        type: "user",
        isCompactSummary: true,
        timestamp: "2024-03-09T16:00:02.000Z",
        message: {
          role: "user",
          content:
            "This session is being continued from a previous conversation.",
        },
      },
      {
        type: "user",
        origin: { kind: "task-notification" },
        timestamp: "2024-03-09T16:00:03.000Z",
        message: {
          role: "user",
          content:
            "<task-notification>\n<task-id>abc</task-id>\n<result>DONE</result>\n</task-notification>",
        },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:04.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [{ type: "text", text: "On it." }],
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Run the review.");
  });

  test("Claude parser still captures tool_result on a synthetic user turn (FEA-2192)", async () => {
    const dir = makeTempDir("claude-synthetic-toolresult-");
    const filePath = writeJsonl(dir, "claude-synthetic-toolresult.jsonl", [
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:00.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_read_1",
              name: "Read",
              input: { file_path: "config.ts" },
            },
          ],
        },
      },
      {
        type: "user",
        isMeta: true,
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "toolu_read_1",
              content: "export const config = {};",
            },
          ],
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 0);
    assert.equal(parsed.messages.filter((m) => m.role === "human").length, 0);
    assert.equal(parsed.toolUses.length, 1);
    assert.equal(parsed.toolUses[0]?.output, "export const config = {};");
  });

  test("Claude parser excludes ScheduleWakeup XML re-injection from human messages (FEA-2641)", async () => {
    const dir = makeTempDir("claude-wakeup-xml-");
    const filePath = writeJsonl(dir, "claude-wakeup-xml.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Run the suite." },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_1",
              name: "ScheduleWakeup",
              input: { prompt: "/babysit-pr 2257 --no-merge" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: {
          role: "user",
          content:
            "<command-message>babysit-pr</command-message>\n<command-name>/babysit-pr</command-name>\n<command-args>2257 --no-merge</command-args>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Run the suite.");
    const wakeupTool = parsed.toolUses.find(
      (tu) => tu.name === "ScheduleWakeup"
    );
    assert.ok(wakeupTool, "ScheduleWakeup tool_use must be captured");
  });

  test("Claude parser excludes ScheduleWakeup plain-text re-injection from human messages (FEA-2641)", async () => {
    const dir = makeTempDir("claude-wakeup-plain-");
    const filePath = writeJsonl(dir, "claude-wakeup-plain.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Start the task." },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_2",
              name: "ScheduleWakeup",
              input: { prompt: "check the deploy status" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: { role: "user", content: "check the deploy status" },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Start the task.");
  });

  test("Claude parser consumes a scheduled prompt per firing — a later genuine identical prompt still counts (FEA-2641)", async () => {
    const dir = makeTempDir("claude-wakeup-consume-");
    const filePath = writeJsonl(dir, "claude-wakeup-consume.jsonl", [
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_consume",
              name: "ScheduleWakeup",
              input: { prompt: "check status" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: { role: "user", content: "check status" },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: { role: "user", content: "check status" },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "check status");
    assert.equal(humanMessages[0]?.timestamp, "2024-03-09T16:00:02.000Z");
  });

  test("Claude parser excludes slash-normalized ScheduleWakeup XML re-injection from human messages (FEA-2641)", async () => {
    const dir = makeTempDir("claude-wakeup-slashnorm-");
    const filePath = writeJsonl(dir, "claude-wakeup-slashnorm.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Go ahead." },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_3",
              name: "ScheduleWakeup",
              input: { prompt: "babysit-pr 2257 --no-merge" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: {
          role: "user",
          content:
            "<command-name>/babysit-pr</command-name>\n<command-args>2257 --no-merge</command-args>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Go ahead.");
  });

  test("Claude parser excludes <local-command-stdout> user entries from human messages (FEA-2641)", async () => {
    const dir = makeTempDir("claude-local-stdout-");
    const filePath = writeJsonl(dir, "claude-local-stdout.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Build it." },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          role: "user",
          content: "<local-command-stdout>Bye!</local-command-stdout>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Build it.");
    const systemMessages = parsed.messages.filter((m) => m.role === "system");
    assert.equal(systemMessages.length, 1);
    assert.equal(
      systemMessages[0]?.text,
      "<local-command-stdout>Bye!</local-command-stdout>"
    );
  });

  test("Claude parser excludes teammate-injected user entries from human messages (FEA-2641)", async () => {
    const dir = makeTempDir("claude-teammate-msg-");
    const filePath = writeJsonl(dir, "claude-teammate-msg.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Keep going." },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          role: "user",
          content: "Another Claude session sent a message: check the PR status",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Keep going.");
  });

  test("Claude parser counts genuine typed slash command with no matching ScheduleWakeup as a human message (FEA-2641)", async () => {
    const dir = makeTempDir("claude-genuine-slash-");
    const filePath = writeJsonl(dir, "claude-genuine-slash.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: {
          role: "user",
          content:
            "<command-name>/model</command-name>\n<command-args></command-args>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    assert.equal(parsed.messages.filter((m) => m.role === "human").length, 1);
  });

  test("Claude parser counts typed /exit as a human turn and keeps the slash-command record (FEA-3124)", async () => {
    const dir = makeTempDir("claude-exit-cmd-");
    const filePath = writeJsonl(dir, "claude-exit-cmd.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Build it." },
      },
      {
        type: "user",
        timestamp: "2024-03-09T18:00:00.000Z",
        message: {
          role: "user",
          content:
            "<command-name>/exit</command-name>\n<command-message>exit</command-message>\n<command-args></command-args>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 2);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 2);
    assert.equal(humanMessages[0]?.text, "Build it.");
    assert.ok(
      humanMessages[1]?.text?.includes("<command-name>/exit</command-name>"),
      "typed /exit must be recorded as a role:human message"
    );
    assert.ok(
      parsed.slashCommands.some((c) => c.name === "/exit"),
      "typed /exit must still be recorded as a slash command"
    );
  });

  test("Claude parser counts typed /quit as a human turn and keeps the slash-command record (FEA-3124)", async () => {
    const dir = makeTempDir("claude-quit-cmd-");
    const filePath = writeJsonl(dir, "claude-quit-cmd.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Build it." },
      },
      {
        type: "user",
        timestamp: "2024-03-09T18:00:00.000Z",
        message: {
          role: "user",
          content:
            "<command-name>/quit</command-name>\n<command-message>quit</command-message>\n<command-args></command-args>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 2);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 2);
    assert.ok(
      humanMessages[1]?.text?.includes("<command-name>/quit</command-name>"),
      "typed /quit must be recorded as a role:human message"
    );
    assert.ok(
      parsed.slashCommands.some((c) => c.name === "/quit"),
      "typed /quit must still be recorded as a slash command"
    );
  });

  test("Claude parser counts user entries with origin.kind='human' as genuine messages (FEA-2641)", async () => {
    const dir = makeTempDir("claude-origin-human-");
    const filePath = writeJsonl(dir, "claude-origin-human.jsonl", [
      {
        type: "user",
        origin: { kind: "human" },
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Deploy to staging." },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Deploy to staging.");
  });

  test("Claude parser excludes system-reminder-only user entries from human messages (FEA-2927)", async () => {
    const dir = makeTempDir("claude-sysreminder-");
    const filePath = writeJsonl(dir, "claude-sysreminder.jsonl", [
      {
        type: "user",
        timestamp: "2024-03-09T16:00:00.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Build it." },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          role: "user",
          content:
            "<system-reminder>\nThe task tools haven't been used recently. Consider using TaskCreate.\n</system-reminder>",
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: {
          role: "user",
          content:
            "<system-reminder>\nMCP server instructions block 1.\n</system-reminder>\n\n<system-reminder>\nDeferred tool listing block 2.\n</system-reminder>",
        },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Build it.");
  });

  test("Claude parser handles invalid ScheduleWakeup inputs without crashing and still counts subsequent genuine prompts (FEA-2641)", async () => {
    const dir = makeTempDir("claude-wakeup-edge-");
    const filePath = writeJsonl(dir, "claude-wakeup-edge.jsonl", [
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:00.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_null",
              name: "ScheduleWakeup",
              input: { prompt: null },
            },
          ],
        },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:01.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_empty",
              name: "ScheduleWakeup",
              input: { prompt: "" },
            },
          ],
        },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:02.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_num",
              name: "ScheduleWakeup",
              input: { prompt: 42 },
            },
          ],
        },
      },
      {
        type: "assistant",
        timestamp: "2024-03-09T16:00:03.000Z",
        message: {
          model: "claude-opus-4-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_wakeup_nofield",
              name: "ScheduleWakeup",
              input: {},
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: "2024-03-09T16:00:04.000Z",
        cwd: "/Users/dev/proj",
        message: { role: "user", content: "Proceed normally." },
      },
    ]);

    const parsed = await parseClaudeFile(filePath);
    assert.ok(parsed, "expected a parsed Claude transcript");
    assert.equal(parsed.userMessages, 1);
    const humanMessages = parsed.messages.filter((m) => m.role === "human");
    assert.equal(humanMessages.length, 1);
    assert.equal(humanMessages[0]?.text, "Proceed normally.");
    assert.equal(
      parsed.toolUses.filter((tu) => tu.name === "ScheduleWakeup").length,
      4
    );
  });
});
