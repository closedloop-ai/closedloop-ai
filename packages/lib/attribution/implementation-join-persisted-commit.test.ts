import { OperationClaimSource } from "@repo/api/src/types/operation-claims";
import { describe, expect, it } from "vitest";
import { parseClaudeTranscript } from "../harness/claude/parse-claude";
import { requestKeyFor } from "../harness/request-key";
import { Harness } from "../harness/types";
import { claudeTranscriptEntryUuidScheme } from "../harness/usage-dedup";
import { extractOperationClaims } from "./extract-operation-claims";

const BRANCH = "iss-14678-persisted";
const PERSISTED_STUB =
  "<persisted-output>\nOutput too large (38.2KB). Full output saved to: /tmp/tool-results/toolu_commit.txt\n</persisted-output>";

const SWITCH_LINE = "11111111-1111-4111-8111-111111111111";
const WRITE_A_LINE = "22222222-2222-4222-8222-222222222222";
const WRITE_B_LINE = "33333333-3333-4333-8333-333333333333";
const COMMIT_LINE = "44444444-4444-4444-8444-444444444444";

function call(
  timestamp: () => string,
  uuid: string,
  id: string,
  name: string,
  input: Record<string, unknown>,
  result: string,
  isError = false
): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      uuid,
      timestamp: timestamp(),
      requestId: `req_${id}`,
      message: {
        id: `msg_${id}`,
        role: "assistant",
        model: "claude-opus-4",
        content: [{ type: "tool_use", id, name, input }],
      },
    }),
    JSON.stringify({
      type: "user",
      timestamp: timestamp(),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: id,
            content: result,
            is_error: isError,
          },
        ],
      },
    }),
  ];
}

async function joinClaims(commitIsError: boolean) {
  let second = 0;
  const timestamp = () => {
    second += 1;
    return `2026-11-13T22:35:${String(second).padStart(2, "0")}.000Z`;
  };
  const parsed = await parseClaudeTranscript(
    [
      ...call(
        timestamp,
        SWITCH_LINE,
        "toolu_switch",
        "Bash",
        { command: `git switch -c ${BRANCH}` },
        `Switched to a new branch '${BRANCH}'`
      ),
      ...call(
        timestamp,
        WRITE_A_LINE,
        "toolu_write_a",
        "Write",
        { file_path: "/repo/src/a.ts", content: "a" },
        "File created successfully at: /repo/src/a.ts"
      ),
      ...call(
        timestamp,
        WRITE_B_LINE,
        "toolu_write_b",
        "Edit",
        { file_path: "/repo/src/b.ts", old_string: "x", new_string: "y" },
        "The file /repo/src/b.ts has been updated."
      ),
      ...call(
        timestamp,
        COMMIT_LINE,
        "toolu_commit",
        "Bash",
        { command: "git commit -q -F -" },
        PERSISTED_STUB,
        commitIsError
      ),
    ],
    { sessionId: "iss-14678-persisted-commit" }
  );
  if (!parsed) {
    throw new Error("transcript did not parse");
  }
  const { claims } = await extractOperationClaims(parsed, Harness.Claude);
  return claims.filter(
    (claim) => claim.source === OperationClaimSource.ImplementationJoin
  );
}

const keyOf = (uuid: string) =>
  requestKeyFor(claudeTranscriptEntryUuidScheme, uuid);

describe("the implementation join over a persisted commit (ISS-14678)", () => {
  it("proves both writes and the commit on the tracked branch", async () => {
    const claims = await joinClaims(false);

    expect(claims.map((claim) => [claim.branch, claim.requestKeys])).toEqual([
      [
        BRANCH,
        [keyOf(WRITE_A_LINE), keyOf(WRITE_B_LINE), keyOf(COMMIT_LINE)].sort(),
      ],
    ]);
  });

  it("proves nothing from a persisted commit that failed", async () => {
    expect(await joinClaims(true)).toEqual([]);
  });
});
