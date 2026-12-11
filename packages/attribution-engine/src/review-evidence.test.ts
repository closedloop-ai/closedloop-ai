import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { localAttribution } from "./local-attribution.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { Basis, Reason, Remainder } from "./recipient.ts";
import { printArtifact } from "./result-row.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("typed GitHub pull request reviews", () => {
  it.each([
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://api.github.com/repos/example/display/pulls/41",
      reason: Reason.ConfirmedEffect,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://api.github.com/repos/example/display/pulls/41",
      state: "PENDING",
      reason: Reason.ExactObject,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://api.github.com/repos/example/display/pulls/41",
      saved: "https://api.github.com/repos/example/other/pulls/41",
      reason: Reason.Conflict,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://api.github.com/repos/example/display/pulls/41",
      githubMcp: true,
      reason: Reason.ConfirmedEffect,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://api.github.com/repos/example/other/pulls/41",
      reason: Reason.Conflict,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://api.github.com/repos/example/display/pulls/40",
      reason: Reason.Conflict,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: "https://other.example/repos/example/display/pulls/41",
      reason: Reason.Conflict,
    },
    {
      number: 41,
      repository: "Example/Display",
      receipt: undefined,
      reason: Reason.ExactObject,
    },
    {
      number: 0,
      repository: "Example/Display",
      receipt: undefined,
      reason: Reason.MissingEvidence,
    },
    {
      number: 41,
      repository: "Example",
      receipt: undefined,
      reason: Reason.MissingEvidence,
    },
  ])(
    "routes review $number in $repository using $receipt",
    async ({
      number,
      repository,
      receipt,
      reason,
      state,
      saved,
      githubMcp,
    }) => {
      const capture = new Transcript("review");
      capture.user("Examine the display changes.");
      capture.call(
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
      capture.call(
        githubMcp
          ? "mcp__github__pull_request_review_write"
          : "mcp__codex_apps__github_add_review_to_pr",
        githubMcp
          ? {
              method: "create",
              event: "COMMENT",
              owner: "Example",
              repo: "Display",
              pullNumber: number,
            }
          : {
              action: "COMMENT",
              pr_number: number,
              repo_full_name: repository,
              review: "The old PRD-20 caption remains historical.",
            },
        JSON.stringify(
          receipt
            ? {
                id: 9001,
                pull_request_url: receipt,
                state: state ?? "COMMENTED",
              }
            : { success: true }
        ),
        1,
        saved ? { pull_request_url: saved } : undefined
      );
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n")),
        Harness.Claude
      );
      const allocation = attribute(graph).rows.at(-1)?.allocations[0];
      const node = graph.nodes.at(-1);
      const proof = node && localAttribution(graph).get(node.index)?.[0];
      expect(proof?.reason).toBe(reason);
      expect(allocation?.units).toEqual({ output: 20 });
      if (reason === Reason.ExactObject || reason === Reason.ConfirmedEffect) {
        expect(proof?.recipient).toEqual({
          kind: ArtifactKind.PullRequest,
          id: "41",
          repo: "example/display",
        });
      }
      expect(allocation?.recipient).toEqual(
        reason === Reason.ConfirmedEffect
          ? { kind: ArtifactKind.Branch, id: "feature/display" }
          : { kind: Remainder.Unknown }
      );
      if (reason === Reason.ConfirmedEffect) {
        expect(allocation?.basis).toBe(Basis.Effect);
      }
    }
  );
});

describe("local branch review packets", () => {
  it.each([
    { packet: true, read: "lanes", result: true, branch: true },
    { packet: true, read: "status", result: true, branch: true },
    {
      packet: true,
      read: "lanes",
      result: true,
      branch: true,
      issueLikeBranch: true,
    },
    { packet: false, read: "lanes", result: true, branch: false },
    { packet: true, read: "other", result: true, branch: false },
    { packet: true, read: "lanes", result: false, branch: false },
    { packet: true, read: "mixed", result: true, branch: false },
    { packet: true, read: "lanes", result: true, branch: false, repin: true },
    {
      packet: true,
      read: "status",
      result: true,
      branch: false,
      mixedLanes: true,
    },
  ])(
    "charges review $read to the branch when packet=$packet and result=$result",
    async ({
      packet,
      read,
      result,
      branch,
      repin,
      mixedLanes,
      issueLikeBranch,
    }) => {
      const capture = new Transcript("local-review", 20, "/synthetic/repo");
      capture.user("Implement ISS-500.");
      const branchRef = issueLikeBranch ? "ISS-500" : "feature/display";
      capture.call(
        "Bash",
        {
          command: `git worktree add -b ${branchRef} /synthetic/work origin/main`,
        },
        "HEAD is now at 1234abcd Display branch"
      );
      const review = "/synthetic/ISS-500/review/gen1";
      if (packet) {
        const digest = "a".repeat(64);
        capture.call(
          "Bash",
          {
            command: `cd /synthetic/work && git diff 1234abc HEAD > ${review}/diff.patch; shasum -a 256 ${review}/diff.patch`,
          },
          `${digest}  ${review}/diff.patch`
        );
      }
      if (repin) {
        capture.call(
          "Bash",
          {
            command: `cd /synthetic/work && git diff 1234abc 9876abc > ${review}/diff.patch`,
          },
          "Exit code 1"
        );
      }
      if (branch) {
        capture.call(
          "Bash",
          { command: `git -C /synthetic/work push origin HEAD:${branchRef}` },
          ` * [new branch] HEAD -> ${branchRef}`
        );
      }
      const command =
        read === "status"
          ? `sleep 10; cat ${review}/status.txt; ls -la ${review}/ | grep result`
          : `cd ${read === "other" ? "/synthetic/ISS-500/review/gen2" : review} && for f in result-*.md; do echo "=== $f"; cat $f; echo; done`;
      const receipt =
        read === "status"
          ? `approach exit=0 secs=72\n-rw------- 1 owner staff 423 result-${mixedLanes ? "other" : "approach"}.md`
          : "=== result-approach.md\nNo findings for the branch diff.";
      capture.call(
        "Bash",
        { command: read === "mixed" ? `${command}; git status` : command },
        result ? receipt : "cat: no matches"
      );
      const tape = new SegmentTape();
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
        Harness.Claude
      );
      graph.segments = tape.finish();
      const allocations = attribute(graph).rows.at(-1)?.allocations;
      expect(allocations).toMatchObject([
        {
          reason: branch ? Reason.CompleteWitness : Reason.MissingEvidence,
          recipient: branch
            ? { kind: ArtifactKind.Branch, id: branchRef }
            : { kind: Remainder.Unknown },
          units: { output: 20 },
        },
      ]);
      expect(
        attribute(graph, { witnessHorizon: EvidenceHorizon.PaidClose }).rows.at(
          -1
        )?.allocations
      ).toMatchObject([
        {
          recipient: branch
            ? { kind: Remainder.Unknown }
            : { kind: Remainder.Unknown },
          units: { output: 20 },
        },
      ]);
    }
  );
});

describe("recorded GitHub CLI pull request identity", () => {
  it("carries an observed creation to its confirmed worktree family until that binding changes", async () => {
    const capture = new Transcript("worktree-pr", 20, "/synthetic/repo");
    capture.user("Check the display changes.");
    capture.call(
      "Bash",
      {
        command:
          "git worktree add -b display /synthetic/work origin/main 2>&1 | tail -2",
      },
      "HEAD is now at 1234abcd Display branch"
    );
    capture.call(
      "Bash",
      {
        command:
          "cd /synthetic/work && gh pr create --head display --title 'Display' 2>&1 | tail -2",
      },
      "https://github.com/example/display/pull/41"
    );
    capture.call(
      "Bash",
      {
        command:
          "git worktree remove /synthetic/irrelevant; RESULT=$(gh pr view 41 --json title)",
      },
      "Display"
    );
    capture.call(
      "Bash",
      {
        command: "git worktree remove /synthetic/work",
      },
      ""
    );
    capture.call(
      "Bash",
      {
        command: "cd /synthetic/work; gh pr view 41 --json title",
      },
      "Other display"
    );
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude
    );
    const effects = localAttribution(graph);
    expect(effects.get(graph.nodes[3]?.index ?? -1)?.[0]?.recipient).toEqual({
      kind: ArtifactKind.PullRequest,
      id: "41",
      repo: "example/display",
    });
    expect(effects.get(graph.nodes[5]?.index ?? -1)?.[0]?.recipient).toEqual({
      kind: ArtifactKind.PullRequest,
      id: "41",
    });
  });

  it("uses a remote listing only for the command's recorded working directory", async () => {
    const capture = new Transcript("shell-pr-workdir", 20, "/synthetic/repo");
    capture.user("Examine the displays.");
    capture.call(
      "Bash",
      { command: "git remote -v" },
      [
        "origin git@github.com:example/display.git (fetch)",
        "origin git@github.com:example/display.git (push)",
      ].join("\n")
    );
    capture.call("Bash", { command: "gh pr view 41 --json title" }, "Display");
    capture.call(
      "Bash",
      { command: "gh pr view 41 --json title", workdir: "/synthetic/other" },
      "Other display"
    );
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude
    );
    const effects = localAttribution(graph);
    expect(effects.get(graph.nodes[2]?.index ?? -1)?.[0]?.recipient).toEqual({
      kind: ArtifactKind.PullRequest,
      id: "41",
      repo: "example/display",
    });
    expect(effects.get(graph.nodes[3]?.index ?? -1)?.[0]?.recipient).toEqual({
      kind: ArtifactKind.PullRequest,
      id: "41",
    });
  });

  it("keeps two exact reads when one compound command returns two PR objects", async () => {
    const capture = new Transcript("shell-pr-batch", 20, "/synthetic/repo");
    capture.user("Examine the displays.");
    capture.call(
      "Bash",
      {
        command:
          "gh pr view 41 --json number,url; gh pr view 42 --json number,url",
      },
      [
        '{"number":41,"url":"https://github.com/example/display/pull/41"}',
        '{"number":42,"url":"https://github.com/example/other/pull/42"}',
      ].join("\n")
    );
    const graph = await buildFlow(
      readLines(capture.jsonl().trim().split("\n")),
      Harness.Claude
    );
    expect(
      localAttribution(graph)
        .get(graph.nodes.at(-1)?.index ?? -1)
        ?.map(({ recipient }) =>
          "id" in recipient ? printArtifact(recipient) : recipient.kind
        )
    ).toEqual(["example/display#41", "example/other#42"]);
  });

  it.each([
    {
      command: "gh pr view 41 --json title",
      expected: ["example/display#41"],
    },
    {
      command: "cd /synthetic/other; gh pr view 41 --json title",
      expected: ["41"],
    },
    {
      command: "gh pr view 41 --json title; echo '--repo example/unrelated'",
      expected: ["example/display#41"],
    },
    {
      command:
        "gh pr view --repo=Example/Other 41; gh pr diff 41 -R Example/Third",
      expected: ["example/other#41", "example/third#41"],
    },
    {
      command:
        "gh pr view 'example/other#41' && gh pr diff https://github.com/example/third/pull/41",
      expected: ["example/other#41", "example/third#41"],
    },
    {
      command: "gh pr view 41 --json url",
      output: '{"url":"https://github.com/example/display/pull/42"}',
      expected: [Remainder.Unknown],
    },
    {
      command: "cd /synthetic/other; gh pr view 41 --json url,title",
      output:
        '{"title":"Display","url":"https://github.com/example/third/pull/41"}',
      expected: ["example/third#41"],
    },
    {
      command: "cd /synthetic/other; gh pr view 41 --json title",
      output: '{"title":"See https://github.com/example/third/pull/41"}',
      expected: ["41"],
    },
  ])(
    "routes $command using only its recorded evidence",
    async ({ command, output, expected }) => {
      const capture = new Transcript("shell-pr", 20, "/synthetic/repo");
      capture.user("Examine the displays.");
      capture.call(
        "Bash",
        { command: "git remote get-url origin" },
        "git@github.com:Example/Display.git"
      );
      capture.call("Bash", { command }, output ?? "Display");
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n")),
        Harness.Claude
      );
      const row = attribute(graph).rows.at(-1);
      expect(
        localAttribution(graph)
          .get(graph.nodes.at(-1)?.index ?? -1)
          ?.map(({ recipient }) =>
            "id" in recipient ? printArtifact(recipient) : recipient.kind
          )
      ).toEqual(expected);
      expect(
        row?.allocations.reduce(
          (sum, item) => sum + (item.units.output ?? 0),
          0
        )
      ).toBe(20);
    }
  );
});
