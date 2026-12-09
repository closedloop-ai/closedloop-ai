import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { describe, expect, it, vi } from "vitest";
import { branchesSummaryConnectAsk } from "../branches-summary-connect-ask";

const TARGET: GitHubConnectTarget = {
  action: GitHubConnectAction.Connect,
  onConnect: vi.fn(),
};

describe("branchesSummaryConnectAsk", () => {
  it("offers the host's target for a disconnected reader on the producer's bundle", () => {
    expect(
      branchesSummaryConnectAsk({
        connectAction: GitHubConnectAction.Connect,
        connectTarget: TARGET,
      })
    ).toBe(TARGET);
  });

  it("withholds it when no action resolved — connected, or a status still in flight", () => {
    expect(
      branchesSummaryConnectAsk({
        connectAction: null,
        connectTarget: TARGET,
      })
    ).toBeUndefined();
  });

  it("offers a reconnect the same way, so the second verb is not a second gate", () => {
    expect(
      branchesSummaryConnectAsk({
        connectAction: GitHubConnectAction.Reconnect,
        connectTarget: TARGET,
      })
    ).toBe(TARGET);
  });
});
