import assert from "node:assert/strict";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { NormalizedSession } from "@repo/lib/harness/types";
import { describe, test } from "vitest";
import { storedCommandCandidates } from "../src/main/database/component-invocation-stored-candidates.js";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-22T17:00:00.000Z";
const TS = "2026-07-22T17:00:01.000Z";

function commandKeys(
  sessionId: string,
  overrides: Partial<NormalizedSession>
): string[] {
  return deriveAgentComponentInvocationCandidates(
    makeSession({ sessionId, ...overrides }),
    "main-agent",
    NOW
  )
    .filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Command
    )
    .map((candidate) => candidate.componentKey);
}

describe("ISS-4795 command component-key identity", () => {
  test("a doubled leading slash collapses onto the single-slash key", () => {
    assert.deepEqual(
      commandKeys("doubled", {
        slashCommands: [{ name: "//clear", timestamp: TS }],
      }),
      ["/clear"]
    );
  });

  test("both spellings of one command produce the same key", () => {
    const [doubled] = commandKeys("a", {
      slashCommands: [{ name: "//code-review:deep", timestamp: TS }],
    });
    const [single] = commandKeys("b", {
      slashCommands: [{ name: "/code-review:deep", timestamp: TS }],
    });
    const [bare] = commandKeys("c", {
      slashCommands: [{ name: "code-review:deep", timestamp: TS }],
    });

    assert.equal(doubled, "/code-review:deep");
    assert.equal(single, doubled);
    assert.equal(bare, doubled);
  });
});

describe("ISS-4796 placeholder command admission", () => {
  for (const placeholder of ["/...", "/…", "/", "/.."]) {
    test(`rejects the placeholder ${JSON.stringify(placeholder)}`, () => {
      assert.deepEqual(
        commandKeys(`placeholder-${placeholder}`, {
          slashCommands: [{ name: placeholder, timestamp: TS }],
        }),
        []
      );
    });
  }

  test("keeps real commands invoked alongside a placeholder", () => {
    assert.deepEqual(
      commandKeys("mixed", {
        slashCommands: [
          { name: "/...", timestamp: TS },
          { name: "/compact", timestamp: TS },
          { name: "/…", timestamp: TS },
        ],
      }),
      ["/compact"]
    );
  });
});

describe("ISS-4796 stored-row rebuild admission", () => {
  function emptyInventoryTx() {
    return {
      $queryRawUnsafe<T>(): Promise<T> {
        return Promise.resolve([] as T);
      },
    };
  }

  function storedCommandKeys(
    slashCommands: Array<{ name: string; timestamp: string }>
  ): Promise<string[]> {
    return storedCommandCandidates({
      tx: emptyInventoryTx(),
      sessionId: "stored-session",
      metadata: JSON.stringify({ slashCommands }),
      gitBranch: null,
      repositoryFullName: null,
      now: NOW,
      skillOccurrences: [],
      priorResolvedCommandKeys: new Set<string>(),
    }).then((candidates) =>
      candidates.map((candidate) => candidate.componentKey)
    );
  }

  test("rejects placeholders rebuilt from persisted session metadata", async () => {
    assert.deepEqual(
      await storedCommandKeys([
        { name: "/...", timestamp: TS },
        { name: "/…", timestamp: TS },
      ]),
      []
    );
  });

  test("keeps a real command and collapses its doubled slash on rebuild", async () => {
    assert.deepEqual(
      await storedCommandKeys([
        { name: "/...", timestamp: TS },
        { name: "//compact", timestamp: TS },
      ]),
      ["/compact"]
    );
  });
});
