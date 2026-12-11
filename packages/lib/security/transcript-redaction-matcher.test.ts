import { expect, it } from "vitest";
import { SECRET_PATTERNS } from "./redact-secrets";
import {
  compileTranscriptRules,
  matchTranscriptPattern,
  type TranscriptMatch,
} from "./transcript-redaction-matcher";
import { createTranscriptWorkingMemory } from "./transcript-redaction-stream";

it("compiles every canonical transcript redaction rule", () => {
  const { rules } = compileTranscriptRules();
  expect(rules).toHaveLength(SECRET_PATTERNS.length);
  for (const [index, { rule, program }] of rules.entries()) {
    expect(rule).toBe(SECRET_PATTERNS[index]);
    expect(program.states[program.entry]).toBeDefined();
  }
});

it("reuses a steady suffix for repeated non-ASCII units without changing captures", async () => {
  const { rules } = compileTranscriptRules();
  const bearer = rules.find(({ rule }) => rule.label === "bearerToken");
  if (!bearer) {
    throw new Error("Missing the canonical Bearer rule");
  }
  let nonAsciiChecks = 0;
  const { program } = bearer;
  const states = program.states.map((state) =>
    state.kind === "char"
      ? {
          ...state,
          matches: (code: number) => {
            if (code >= 128) {
              nonAsciiChecks++;
            }
            return state.matches(code);
          },
        }
      : state
  );
  const prefix = `${"界".repeat(70_000)} `;
  const header = "Bearer ";
  const text = `${prefix}${header}ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
  const checkpoints: Uint8Array[] = [];
  const matches: TranscriptMatch[] = [];
  for await (const match of matchTranscriptPattern(
    { ...program, states },
    {
      length: text.length,
      readText: async (left, right) => text.slice(left, right),
    },
    {
      append: (bytes) => {
        checkpoints.push(bytes.slice());
        return Promise.resolve();
      },
      read: async (offset, length) => checkpoints[offset / length],
    },
    createTranscriptWorkingMemory()
  )) {
    matches.push(match);
  }
  const tokenStart = prefix.length + header.length;
  expect(matches).toEqual([
    {
      start: prefix.length,
      end: text.length,
      captures: [prefix.length, tokenStart, tokenStart, text.length],
    },
  ]);
  expect(nonAsciiChecks).toBeLessThan(1000);
});
