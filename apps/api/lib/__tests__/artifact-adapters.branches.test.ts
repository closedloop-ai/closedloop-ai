import { describe, expect, it } from "vitest";
import { deploymentArtifactToInfo } from "@/lib/artifact-adapters";

describe("deploymentArtifactToInfo", () => {
  function makeDeploymentArtifact(
    deployment: {
      environment: string | null;
      ref: string | null;
      sha: string | null;
      githubStatusUrl: string | null;
      githubDeploymentUrl: string | null;
      transient: boolean | null;
      production: boolean | null;
      branchArtifactId: string | null;
    } | null
  ) {
    return {
      id: "art-2",
      organizationId: "org-1",
      projectId: "proj-1" as string | null,
      name: "prod deploy",
      slug: "prod-deploy" as string | null,
      status: "OPEN",
      priority: null,
      assigneeId: null,
      dueDate: null,
      externalUrl: null,
      sortOrder: null,
      createdAt: new Date("2024-01-01T00:00:00Z"),
      createdById: null,
      updatedAt: new Date("2024-01-01T00:00:00Z"),
      deployment,
    };
  }

  it("returns null when the artifact has no deployment detail", () => {
    expect(deploymentArtifactToInfo(makeDeploymentArtifact(null))).toBeNull();
  });

  it("maps the deployment detail onto the wire shape when present", () => {
    const result = deploymentArtifactToInfo(
      makeDeploymentArtifact({
        environment: "production",
        ref: "refs/heads/main",
        sha: "abc123",
        githubStatusUrl: "https://github.com/status",
        githubDeploymentUrl: "https://github.com/deployment",
        transient: false,
        production: true,
        branchArtifactId: "branch-1",
      })
    );

    expect(result).not.toBeNull();
    expect(result?.id).toBe("art-2");
    expect(result?.deployment).toEqual({
      environment: "production",
      ref: "refs/heads/main",
      sha: "abc123",
      githubStatusUrl: "https://github.com/status",
      githubDeploymentUrl: "https://github.com/deployment",
      transient: false,
      production: true,
      branchArtifactId: "branch-1",
    });
  });
});
