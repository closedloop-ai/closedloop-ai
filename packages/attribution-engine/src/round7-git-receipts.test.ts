import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";

const before = "a".repeat(40);
const after = "b".repeat(40);
const remote = "To github.com:org/repo.git";
const branch = "feature/display";
const cwd = "/test/work";

async function graphWrites(lines: Iterable<string>, harness: Harness) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { harness, segmentTape: tape }),
    harness
  );
  graph.segments = tape.finish();
  return { graph, writes: new TaskWrites(graph) };
}

function nativeWrapper(
  id: string,
  source: string,
  result: Record<string, unknown>
) {
  return [
    { type: "custom_tool_call", call_id: id, name: "exec", input: source },
    {
      type: "custom_tool_call_output",
      call_id: id,
      output: [
        { type: "input_text", text: "Script completed" },
        { type: "input_text", text: JSON.stringify(result) },
      ],
    },
  ].map((payload) => JSON.stringify({ type: "response_item", payload }));
}

describe("round 7 Git receipts", () => {
  it.each([true, false])(
    "keeps one qualified branch write when a push has a second material receipt (%s)",
    async (matching) => {
      const transcript = new Transcript("mirrored-push", 20, cwd);
      transcript.user("Publish the review branch.");
      transcript.call(
        "Bash",
        { command: `git push -u origin ${branch} 2>&1 | tail -5` },
        `${remote}\n * [new branch] ${branch} -> ${matching ? branch : "feature/unrelated"}`
      );
      const { graph, writes } = await graphWrites(
        transcript.jsonl().trimEnd().split("\n"),
        Harness.Claude
      );
      const owner = graph.nodes.find(({ tool }) => tool === "Bash")!;
      expect(
        writes
          .forCall(owner, Number.POSITIVE_INFINITY)
          .map(({ artifact }) => artifact)
      ).toEqual(
        matching
          ? [{ kind: ArtifactKind.Branch, id: branch, repo: "org/repo" }]
          : []
      );
    }
  );

  it.each(["literal", "file", "other-ref", "other-sha", "unqualified"])(
    "requires a qualified ref transition for a SHA source (%s)",
    async (mode) => {
      const transcript = new Transcript("push", 20, cwd);
      transcript.user("Publish a proof branch.");
      const target = `proof/${after.slice(0, 12)}-17`;
      const command =
        mode === "file" || mode === "other-ref"
          ? `SHA=$(cat /tmp/proofsha); FLAG=1 git push origin "\${SHA}:refs/heads/proof/\${SHA:0:12}-17" 2>&1 | tail -3`
          : `P=${after}; REF=${target}; FLAG=1 git push origin "\${P}:refs/heads/\${REF}" 2>&1 | tail -3; git ls-remote origin refs/heads/$REF`;
      const actual = mode === "other-ref" ? "proof/another-17" : target;
      transcript.call(
        "Bash",
        { command },
        [
          mode === "unqualified" ? "Checking remote" : remote,
          ` * [new branch] ${mode === "other-sha" ? before : after} -> ${actual}`,
        ].join("\n")
      );
      const { writes } = await graphWrites(
        transcript.jsonl().trimEnd().split("\n"),
        Harness.Claude
      );
      expect([...writes.processWrites().values()].flat()).toEqual(
        mode === "literal" || mode === "file"
          ? [{ kind: ArtifactKind.Branch, id: target, repo: "org/repo" }]
          : []
      );
    }
  );

  it.each([83_849, 12_345])(
    "settles deferred Codex pushes from the same shell session (%d)",
    async (session) => {
      const cmd = `git status --short && git rev-parse HEAD && git push origin HEAD:refs/heads/${branch} > /tmp/push.log 2>&1; rc=$?; tail -34 /tmp/push.log; exit $rc`;
      const { graph, writes } = await graphWrites(
        [
          ...nativeWrapper(
            "push",
            `const r=await tools.exec_command({cmd:${JSON.stringify(cmd)},workdir:${JSON.stringify(cwd)}});text(r);`,
            { session_id: 83_849, output: "" }
          ),
          ...nativeWrapper(
            "poll",
            `const r=await tools.write_stdin({session_id:${session},chars:""});text(r);`,
            {
              exit_code: 0,
              output: `${remote}\n ${before.slice(0, 10)}..${after.slice(0, 10)} HEAD -> ${branch}`,
            }
          ),
        ],
        Harness.Codex
      );
      const owner = graph.nodes.find(({ stepId }) => stepId === "push")!;
      expect(writes.forCall(owner, 3)).toEqual([]);
      expect(writes.forCall(owner, 4).map(({ artifact }) => artifact)).toEqual(
        session === 83_849
          ? [{ kind: ArtifactKind.Branch, id: branch, repo: "org/repo" }]
          : []
      );
    }
  );

  it.each(["changed", "unchanged", "other-directory", "detached"])(
    "observes a quiet compound commit only with an attached changed HEAD (%s)",
    async (mode) => {
      const transcript = new Transcript("quiet", 20, cwd);
      transcript.user("Implement and commit.");
      if (mode !== "detached") {
        transcript.call(
          "Bash",
          { command: `git switch ${branch}` },
          `Switched to branch '${branch}'`
        );
      }
      transcript.call("Bash", { command: "git rev-parse HEAD" }, before);
      transcript.call(
        "Bash",
        {
          command:
            "git add file.ts && git commit -qm fix && git rev-parse HEAD",
          ...(mode === "other-directory" ? { workdir: "/test/unrelated" } : {}),
        },
        mode === "unchanged" ? before : after
      );
      const { graph, writes } = await graphWrites(
        transcript.jsonl().trimEnd().split("\n"),
        Harness.Claude
      );
      expect(
        graph.nodes.flatMap(({ commitEvidence }) => commitEvidence ?? [])
      ).toEqual(
        mode === "changed" ? [{ kind: ArtifactKind.Commit, id: after }] : []
      );
      expect([...writes.processWrites().values()].flat()).toEqual([]);
    }
  );

  it.each(["branch", "worktree", "wrong-ref"])(
    "distinguishes ref deletion from directory removal (%s)",
    async (mode) => {
      const transcript = new Transcript("delete", 20, cwd);
      transcript.user("Clean up the branch.");
      transcript.call(
        "Bash",
        {
          command:
            mode === "worktree"
              ? "git worktree remove /test/feature/display"
              : `git branch -D ${branch}`,
        },
        `Deleted branch ${mode === "wrong-ref" ? "feature/decoy" : branch} (was aaaaaaa).`
      );
      const { writes } = await graphWrites(
        transcript.jsonl().trimEnd().split("\n"),
        Harness.Claude
      );
      expect([...writes.processWrites().values()].flat()).toEqual(
        mode === "branch" ? [{ kind: ArtifactKind.Branch, id: branch }] : []
      );
    }
  );
});
