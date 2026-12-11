import assert from "node:assert/strict";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import { EXTRACTOR_VERSION } from "../src/main/collectors/parsing/artifact-ref-extractor-version.js";
import { parseStorybookStoryUrl } from "../src/main/collectors/parsing/artifact-ref-storybook-refs.js";
import type { NormalizedToolUse } from "../src/main/collectors/types.js";
import { makeSession, NOW } from "./artifact-ref-session-fixture.js";

// Hosts this repo does not own the shape of are written as literals.
const SECOND_PUBLIC_BASE = "https://storybook.preview.stage.example";
const BRANCH_PREVIEW_BASE =
  "https://prototypes-git-vibe-badge.preview.stage.example/storybook";
const STORY_ID = "primitives-v1-0-data-display-badge--default";
// ISS-14805 ruling (Marisol Ashgrove, 2026-11-30): "story links do roll up" to
// the component, keyed as ISS-14843 keys a component link.
const COMPONENT_ID = "primitives-v1-0-data-display-badge";
const BADGE_STORIES = `import type { Meta, StoryObj } from "@storybook/react";
const meta = {
  title: "Primitives v1.0/Data Display/Badge",
  component: Badge,
} satisfies Meta<typeof Badge>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const ErrorVariant: Story = {};
`;

function storyRefs(refs: ReturnType<typeof extractArtifactRefs>) {
  return refs.filter(
    (ref) => ref.targetKind === ArtifactRefTargetKind.StorybookStory
  );
}

function write(input: unknown, overrides: Partial<NormalizedToolUse> = {}) {
  return {
    name: "Write",
    timestamp: "2024-01-01T06:00:00.000Z",
    input,
    // The CWD checkout's branch, which story-file refs must never take.
    gitBranch: "main",
    ...overrides,
  } satisfies NormalizedToolUse;
}

function push(branch: string, overrides: Partial<NormalizedToolUse> = {}) {
  return {
    name: "Bash",
    timestamp: "2024-01-01T06:05:00.000Z",
    input: { command: `git push -u origin ${branch}` },
    ...overrides,
  } satisfies NormalizedToolUse;
}

describe("ISS-14805: Storybook story URL refs", () => {
  test.each([
    [
      `${PRODUCTION_STORYBOOK_BASE_URL}/?path=/story/${STORY_ID}`,
      PRODUCTION_STORYBOOK_BASE_URL,
    ],
    [
      `${PRODUCTION_STORYBOOK_BASE_URL}/?path=%2Fstory%2F${STORY_ID}&args=x`,
      PRODUCTION_STORYBOOK_BASE_URL,
    ],
    [
      `${SECOND_PUBLIC_BASE}/iframe.html?viewMode=story&id=${STORY_ID}`,
      SECOND_PUBLIC_BASE,
    ],
    [`${BRANCH_PREVIEW_BASE}/?path=/story/${STORY_ID}.`, BRANCH_PREVIEW_BASE],
  ])("parses %s", (url, deploymentUrl) => {
    assert.deepEqual(parseStorybookStoryUrl(url), {
      storyId: STORY_ID,
      deploymentUrl,
    });
  });

  test.each([
    `https://evil.example/storybook/?path=/story/${STORY_ID}`,
    `${PRODUCTION_STORYBOOK_BASE_URL}/?path=/docs/${STORY_ID}`,
    `${PRODUCTION_STORYBOOK_BASE_URL}/?path=/story/Not_A_Story`,
    `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?viewMode=story`,
    `http://prototypes.preview.stage.example/storybook/?path=/story/${STORY_ID}`,
  ])("rejects %s", (url) => {
    assert.equal(parseStorybookStoryUrl(url), null);
  });

  test("message text and tool input are input, tool output is output", () => {
    const url = `${PRODUCTION_STORYBOOK_BASE_URL}/?path=/story/${STORY_ID}`;
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          messages: [{ role: "human", timestamp: null, text: `see ${url}` }],
          toolUses: [
            {
              name: "Bash",
              timestamp: null,
              input: { command: "echo ok" },
              output: `opened ${url}`,
            },
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(refs.map((ref) => [ref.relation, ref.method]).sort(), [
      [ArtifactRefRelation.Input, ArtifactRefMethod.UrlInMessage],
      [ArtifactRefRelation.Output, ArtifactRefMethod.UrlInMessage],
    ]);
    for (const ref of refs) {
      assert.equal(ref.storyId, COMPONENT_ID);
      assert.equal(ref.deploymentUrl, PRODUCTION_STORYBOOK_BASE_URL);
      assert.equal(ref.branchName, undefined);
      assert.equal(ref.extractorVersion, EXTRACTOR_VERSION);
    }
  });
});

test("story URLs of one component roll up to one ref per relation", () => {
  const urls = [STORY_ID, "primitives-v1-0-data-display-badge--error-variant"]
    .map((id) => `${PRODUCTION_STORYBOOK_BASE_URL}/?path=/story/${id}`)
    .join(" ");
  const refs = storyRefs(
    extractArtifactRefs(
      makeSession({
        messages: [{ role: "human", timestamp: null, text: `see ${urls}` }],
      }),
      NOW
    )
  );
  assert.deepEqual(
    refs.map((ref) => [ref.storyId, ref.relation]),
    [[COMPONENT_ID, ArtifactRefRelation.Input]]
  );
});

describe("ISS-14805: story-file write refs", () => {
  test("a Write with a literal meta title mints one created ref for its component on the branch the session pushed", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            write({
              file_path: "apps/storybook/stories/badge.stories.tsx",
              content: BADGE_STORIES,
            }),
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(
      refs.map((ref) => ref.storyId),
      [COMPONENT_ID]
    );
    for (const ref of refs) {
      assert.equal(ref.relation, ArtifactRefRelation.Created);
      assert.equal(ref.method, ArtifactRefMethod.StoryFileWrite);
      assert.equal(ref.branchName, "vibe/badge");
      assert.equal(ref.deploymentUrl, undefined);
      assert.equal(ref.observedAt, "2024-01-01T06:00:00.000Z");
    }
  });

  test.each([
    ["the hosted-Storybook repository", "closedloop-ai/closedloop-ai", 1],
    ["an unknown repository", null, 1],
    ["a bare CWD basename", "iss-14805-refs", 1],
    ["another repository", "acme/widgets", 0],
  ])(
    "a story-file write on a branch of %s (%s) mints %i refs",
    (_name, repo, count) => {
      const base = makeSession();
      const refs = storyRefs(
        extractArtifactRefs(
          makeSession({
            artifacts: { ...base.artifacts, repo },
            toolUses: [
              write({
                file_path: "apps/storybook/stories/badge.stories.tsx",
                content: BADGE_STORIES,
              }),
              push("vibe/badge"),
            ],
          }),
          NOW
        )
      );
      assert.equal(refs.length, count);
    }
  );

  test("an apply_patch Add File mints refs; an Update hunk does not", () => {
    const added = BADGE_STORIES.split("\n")
      .map((line) => `+${line}`)
      .join("\n");
    const patch = `*** Begin Patch
*** Add File: apps/storybook/stories/badge.stories.tsx
${added}
*** Update File: apps/storybook/stories/card.stories.tsx
@@
+const meta = { title: "Card" };
+export default meta;
+export const Default = {};
*** End Patch`;
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            { ...write(patch), name: "apply_patch" },
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(
      refs.map((ref) => ref.storyId),
      [COMPONENT_ID]
    );
  });

  test.each([
    [
      "a non-story file",
      write({ file_path: "badge.tsx", content: BADGE_STORIES }),
    ],
    [
      "a failed write",
      write(
        { file_path: "badge.stories.tsx", content: BADGE_STORIES },
        { isError: true }
      ),
    ],
    [
      "an Edit whose fragment carries no meta",
      {
        ...write({
          file_path: "badge.stories.tsx",
          old_string: "a",
          new_string: "export const Other: Story = {};",
        }),
        name: "Edit",
      },
    ],
    [
      "an auto-titled story file",
      write({
        file_path: "badge.stories.tsx",
        content:
          "export default { component: Badge };\nexport const Default = {};",
      }),
    ],
  ])(
    "mints nothing for %s, even with a following branch push",
    (_name, toolUse) => {
      assert.deepEqual(
        storyRefs(
          extractArtifactRefs(
            makeSession({ toolUses: [toolUse, push("vibe/badge")] }),
            NOW
          )
        ),
        []
      );
    }
  );

  test("mints nothing for a write whose only branch is the CWD checkout's gitBranch", () => {
    assert.deepEqual(
      storyRefs(
        extractArtifactRefs(
          makeSession({
            toolUses: [
              write({ file_path: "badge.stories.tsx", content: BADGE_STORIES }),
            ],
          }),
          NOW
        )
      ),
      []
    );
  });

  test("an MCP edit tool that replaces a whole story file mints refs (mcp__lc__edit)", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            {
              name: "mcp__lc__edit",
              timestamp: "2024-01-01T06:00:00.000Z",
              input: {
                edits: [
                  { path: "src/badge.tsx", old: "a", new: "b" },
                  {
                    path: "/repo/apps/storybook/stories/badge.stories.tsx",
                    replace: true,
                    new: BADGE_STORIES,
                  },
                ],
              },
              output: "ok",
            },
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(
      refs.map((ref) => ref.storyId),
      [COMPONENT_ID]
    );
    for (const ref of refs) {
      assert.equal(ref.relation, ArtifactRefRelation.Created);
      assert.equal(ref.method, ArtifactRefMethod.StoryFileWrite);
      assert.equal(ref.branchName, "vibe/badge");
    }
  });

  test("a filesystem-server write_file of a story file mints refs", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            {
              name: "mcp__filesystem__write_file",
              timestamp: "2024-01-01T06:00:00.000Z",
              input: { path: "badge.stories.tsx", content: BADGE_STORIES },
            },
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.equal(refs.length, 1);
  });

  test.each([
    [
      "an edit the tool reports as failed",
      {
        failed: [
          { edit_file: "apps/storybook/stories/badge.stories.tsx", error: "x" },
        ],
      },
    ],
    [
      "an edit the tool rolled back",
      {
        failed: [
          {
            error: "Edit rolled back",
            paths: ["/repo/apps/storybook/stories/badge.stories.tsx"],
          },
        ],
      },
    ],
    ["a failure that names no path", { failed: [{ error: "boom" }] }],
    [
      "a call the tool rolled back after another file's edit failed",
      {
        failed: [
          { edit_file: "apps/desktop/test/feature-flags.test.ts", error: "x" },
        ],
        rolled_back: true,
      },
    ],
  ])("an MCP story edit mints nothing for %s", (_name, output) => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            {
              name: "mcp__lc__edit",
              timestamp: "2024-01-01T06:00:00.000Z",
              input: {
                edits: [
                  {
                    path: "apps/storybook/stories/badge.stories.tsx",
                    replace: true,
                    new: BADGE_STORIES,
                  },
                ],
              },
              output: JSON.stringify({ applied: [], ...output }),
            },
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(refs, []);
  });

  test("an MCP tool that is not a file edit mints nothing", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            {
              name: "mcp__lc__bash",
              timestamp: "2024-01-01T06:00:00.000Z",
              input: { path: "badge.stories.tsx", content: BADGE_STORIES },
            },
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(refs, []);
  });

  test("a story write in a worktree takes the pushed branch, not the CWD branch, preferring the push that follows it", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            push("feat/earlier"),
            write({
              file_path: ".claude/worktrees/x/badge.stories.tsx",
              content: BADGE_STORIES,
            }),
            push("feat/story-branch"),
          ],
        }),
        NOW
      )
    );
    assert.ok(refs.length > 0);
    for (const ref of refs) {
      assert.equal(ref.branchName, "feat/story-branch");
    }
  });

  test("falls back to the nearest earlier branch write, and never borrows another sub-agent's", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            push("feat/earlier"),
            write({ file_path: "badge.stories.tsx", content: BADGE_STORIES }),
            push("feat/other-agent", { subagentId: "agent-b" }),
          ],
        }),
        NOW
      )
    );
    assert.ok(refs.length > 0);
    for (const ref of refs) {
      assert.equal(ref.branchName, "feat/earlier");
    }
  });
});

describe("ISS-14805 review: patch line endings, sub-agent writes, sidecar URLs", () => {
  test("a CRLF apply_patch Add File mints the component ref", () => {
    const added = BADGE_STORIES.split("\n")
      .map((line) => `+${line}`)
      .join("\r\n");
    const patch = `*** Begin Patch\r\n*** Add File: apps/storybook/stories/badge.stories.tsx\r\n${added}\r\n*** End Patch`;
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            { ...write(patch), name: "apply_patch" },
            push("vibe/badge"),
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(
      refs.map((ref) => ref.storyId),
      [COMPONENT_ID]
    );
  });

  test("a sub-agent's story write takes the branch the parent pushes after it", () => {
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          toolUses: [
            push("feat/before", { timestamp: "2024-01-01T05:00:00.000Z" }),
            push("vibe/badge", { timestamp: "2024-01-01T07:00:00.000Z" }),
          ],
          subagents: [
            {
              id: "agent-writer",
              name: "impl",
              toolUses: [
                write(
                  { file_path: "badge.stories.tsx", content: BADGE_STORIES },
                  { id: "toolu_sub_write", subagentId: "agent-writer" }
                ),
              ],
            },
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(
      refs.map((ref) => [ref.storyId, ref.branchName]),
      [[COMPONENT_ID, "vibe/badge"]]
    );
  });

  test("a story URL only a sidecar sub-agent's tool output carries mints a ref", () => {
    const url = `${PRODUCTION_STORYBOOK_BASE_URL}/?path=/story/${STORY_ID}`;
    const refs = storyRefs(
      extractArtifactRefs(
        makeSession({
          subagents: [
            {
              id: "agent-browser",
              name: "browse",
              toolUses: [
                {
                  id: "toolu_sub_browse",
                  name: "mcp__browser__navigate",
                  timestamp: "2024-01-01T06:00:00.000Z",
                  input: { note: "open the story" },
                  output: `opened ${url}`,
                  subagentId: "agent-browser",
                },
              ],
            },
          ],
        }),
        NOW
      )
    );
    assert.deepEqual(
      refs.map((ref) => [ref.storyId, ref.relation]),
      [[COMPONENT_ID, ArtifactRefRelation.Output]]
    );
  });
});
