import { describe, expect, it } from "vitest";
import {
  type MonitoredActivityTarget,
  monitoredActivityTargetKey,
  monitoredActivityTargetUrl,
} from "./monitored-activity-target.ts";
import { ArtifactRefTargetKind } from "./session-artifact-link.ts";

describe("monitoredActivityTargetKey", () => {
  it("keys a branch target by kind, repository and branch name", () => {
    const target: MonitoredActivityTarget = {
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      branchName: "feat/iss-9860",
    };
    expect(monitoredActivityTargetKey(target)).toBe(
      "branch:closedloop-ai/closedloop-ai:feat/iss-9860"
    );
  });

  it("keys a pull-request target by kind, repository and number", () => {
    const target: MonitoredActivityTarget = {
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      prNumber: 7113,
    };
    expect(monitoredActivityTargetKey(target)).toBe(
      "pull_request:closedloop-ai/closedloop-ai#7113"
    );
  });

  it("separates a branch and a PR that share a repository and a name-like value", () => {
    const branch = monitoredActivityTargetKey({
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: "acme/repo",
      branchName: "42",
    });
    const pullRequest = monitoredActivityTargetKey({
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: "acme/repo",
      prNumber: 42,
    });
    expect(branch).not.toBe(pullRequest);
  });
});

describe("monitoredActivityTargetUrl", () => {
  it("leaves an ordinary owner/repo target unescaped", () => {
    const pullRequest = monitoredActivityTargetUrl({
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      prNumber: 7113,
    });
    const branch = monitoredActivityTargetUrl({
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      branchName: "feat/iss-9182",
    });

    expect(resolvedUrl(pullRequest).pathname).toBe(
      "/closedloop-ai/closedloop-ai/pull/7113"
    );
    expect(resolvedUrl(branch).pathname).toBe(
      "/closedloop-ai/closedloop-ai/tree/feat%2Fiss-9182"
    );
  });

  it("escapes a repository name that would otherwise end the path", () => {
    expect(
      resolvedUrl(
        monitoredActivityTargetUrl({
          kind: ArtifactRefTargetKind.PullRequest,
          repositoryFullName: "acme/repo?x=1",
          prNumber: 5,
        })
      ).pathname
    ).toBe("/acme/repo%3Fx%3D1/pull/5");
    expect(
      resolvedUrl(
        monitoredActivityTargetUrl({
          kind: ArtifactRefTargetKind.PullRequest,
          repositoryFullName: "acme/repo#frag",
          prNumber: 5,
        })
      ).pathname
    ).toBe("/acme/repo%23frag/pull/5");
  });

  it("denies a dot segment the boundary it would walk another repository with", () => {
    const url = monitoredActivityTargetUrl({
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: "acme/repo/../../attacker/evil",
      prNumber: 5,
    });

    expect(resolvedUrl(url).pathname).toBe(
      "/acme%2Frepo%2F..%2F..%2Fattacker%2Fevil/pull/5"
    );
  });

  it("keeps a dot-segment branch name inside the repository the target named", () => {
    const url = monitoredActivityTargetUrl({
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: "acme/repo",
      branchName: "../../attacker/evil",
    });

    expect(resolvedUrl(url).pathname).toBe(
      "/acme/repo/tree/..%2F..%2Fattacker%2Fevil"
    );
  });

  it("keeps a repository name whose LAST SEGMENT is only dots out of the path structure", () => {
    const url = monitoredActivityTargetUrl({
      kind: ArtifactRefTargetKind.PullRequest,
      repositoryFullName: "acme/..",
      prNumber: 5,
    });

    expect(resolvedUrl(url).pathname).toBe("/acme%2F../pull/5");
  });

  it.each([".", ".."])(
    "gives a repository name that is ENTIRELY the dot segment %j no link at all",
    (repositoryFullName) => {
      expect(
        monitoredActivityTargetUrl({
          kind: ArtifactRefTargetKind.PullRequest,
          repositoryFullName,
          prNumber: 5,
        })
      ).toBeUndefined();
    }
  );

  it("gives a dot-segment repository AND branch no link, rather than github.com itself", () => {
    expect(
      monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: "..",
        branchName: "..",
      })
    ).toBeUndefined();
  });

  it.each(["...", "%2e%2e"])(
    "still links a repository name the parser does NOT erase: %j",
    (repositoryFullName) => {
      const url = monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName,
        prNumber: 5,
      });

      expect(resolvedUrl(url).pathname).toBe(
        `/${encodeURIComponent(repositoryFullName)}/pull/5`
      );
    }
  );

  it("gives an empty repository name no link", () => {
    expect(
      monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: "",
        prNumber: 5,
      })
    ).toBeUndefined();
  });

  it("answers rather than throws for a name UTF-8 cannot encode", () => {
    const pullRequest = () =>
      monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: `acme/re${LONE_SURROGATE}po`,
        prNumber: 5,
      });
    const branch = () =>
      monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: "acme/repo",
        branchName: `feat/${LONE_SURROGATE}broken`,
      });

    expect(pullRequest).not.toThrow();
    expect(branch).not.toThrow();
    expect(pullRequest()).toBeUndefined();
    expect(branch()).toBeUndefined();
  });

  it("keeps the origin on a repository name that looks like a url", () => {
    const resolved = resolvedUrl(
      monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.PullRequest,
        repositoryFullName: "https://evil.example/x",
        prNumber: 5,
      })
    );

    expect(resolved.origin).toBe("https://github.com");
    expect(resolved.pathname).toBe("/https%3A%2F%2Fevil.example%2Fx/pull/5");
  });
});

function resolvedUrl(url: string | undefined): URL {
  if (url === undefined) {
    throw new Error("expected a resolvable link, got none");
  }
  return new URL(url);
}

const LONE_SURROGATE = "\uD800";
