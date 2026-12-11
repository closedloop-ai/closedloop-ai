import { describe, expect, it } from "vitest";
import { DEPLOYMENT_STATE_OPTIONS, DeploymentState } from "./deployment-state";

const GITHUB_DEPLOYMENT_STATUS_STATES = [
  "queued",
  "pending",
  "waiting",
  "in_progress",
  "success",
  "failure",
  "error",
  "inactive",
];

describe("DeploymentState pins the provider vocabulary", () => {
  it("carries exactly the GitHub deployment_status spellings", () => {
    expect([...DEPLOYMENT_STATE_OPTIONS].sort()).toEqual(
      [...GITHUB_DEPLOYMENT_STATUS_STATES].sort()
    );
  });

  it("includes waiting, the member ISS-9434 originally omitted", () => {
    expect(DEPLOYMENT_STATE_OPTIONS).toContain(DeploymentState.Waiting);
  });
});
