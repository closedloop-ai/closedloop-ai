import { findWebMasterBranch } from "@repo/app/branches/components/prototype-preview/branch-route-resolution";
import { branchToGenericArtifact } from "@repo/app/branches/components/prototype-preview/generic-adapter";
import type { ProjectSummaryRow } from "@repo/app/projects/lib/project-summary-row";
import {
  ArtifactKind,
  type GenericArtifact,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { describe, expect, it } from "vitest";
import {
  artifactsForProject,
  buildProjectSummaryMetrics,
  findProjectArtifact,
  projectArtifactHref,
  projectArtifactRouteKey,
  projectArtifactRouteSegment,
  projectSummaryMetricDefinitions,
  setProjectArtifactTitle,
} from "../project-artifacts";
import { webMasterProjects } from "../project-model";

const LINEAGE_SLUGS = [
  "DOC-595",
  "ISS-6560",
  "ISS-6572",
  "BR-1284",
  "DOC-602",
  "ISS-6594",
  "BR-1281",
];

function firstProject(): ProjectSummaryRow {
  const project = webMasterProjects[0];
  if (!project) {
    throw new Error("fixture has no projects");
  }
  return project;
}

function withCount(count: number | null): ProjectSummaryRow {
  return { ...firstProject(), childTaskCount: count };
}

function nonSessionCandidates(): GenericArtifact[] {
  return genericArtifacts.filter(
    (artifact) => artifact.kind !== ArtifactKind.Session
  );
}

function artifactOfKind(kind: ArtifactKind): GenericArtifact {
  const artifact = genericArtifacts.find((item) => item.kind === kind);
  return artifact ?? { ...firstGeneric(), kind };
}

function firstGeneric(): GenericArtifact {
  const artifact = genericArtifacts[0];
  if (!artifact) {
    throw new Error("no generic artifacts");
  }
  return artifact;
}

describe("artifactsForProject", () => {
  it.each([null, 0])(
    "returns no artifacts when childTaskCount is %s",
    (count) => {
      expect(artifactsForProject(withCount(count))).toEqual([]);
    }
  );

  it("floors the artifact count at 3 for a small project", () => {
    expect(artifactsForProject(withCount(1))).toHaveLength(3);
  });

  it("caps the artifact count at the non-session candidate pool", () => {
    const pool = nonSessionCandidates().length;
    expect(artifactsForProject(withCount(pool + 50))).toHaveLength(pool);
  });

  it("replaces the rows with project-scoped lineage identities and parents", () => {
    const project = withCount(100);
    const artifacts = artifactsForProject(project);
    const slugs = artifacts.slice(0, LINEAGE_SLUGS.length).map((a) => a.slug);
    expect(slugs).toEqual(LINEAGE_SLUGS.slice(0, slugs.length));
    expect(artifacts[0]?.id).toBe(`${project.id}-DOC-595`);
    expect(artifacts[0]?.parentArtifactId).toBeNull();
    expect(artifacts[1]?.parentArtifactId).toBe(`${project.id}-DOC-595`);
    expect(artifacts[1]?.kind).toBe(ArtifactKind.Issue);
    for (const artifact of artifacts) {
      expect(artifact.project).toBe(project.name);
    }
  });

  it("takes a lineage branch's record from the Branches fixture row", () => {
    const artifacts = artifactsForProject(withCount(100));
    const branch = artifacts[3];
    const row = findWebMasterBranch("agent/synthetic-seed-generator");
    expect(branch?.kind).toBe(ArtifactKind.Branch);
    if (!row) {
      throw new Error("fixture branch agent/synthetic-seed-generator missing");
    }
    expect(branch?.status).toBe(branchToGenericArtifact(row).status);
  });

  it("rotates the source rows by the project's index", () => {
    const second = webMasterProjects[1];
    if (!second) {
      throw new Error("need two projects");
    }
    const project = { ...second, childTaskCount: 100 };
    const pool = nonSessionCandidates();
    const artifacts = artifactsForProject(project);
    expect(artifacts[0]?.aiSpend).toBe(pool[1 % pool.length]?.aiSpend);
    expect(artifacts[0]?.aiSpend).not.toBe(pool[0]?.aiSpend);
  });

  it("uses index 0 for a project not in the fixture", () => {
    const project = { ...firstProject(), childTaskCount: 100, id: "unknown" };
    const pool = nonSessionCandidates();
    expect(artifactsForProject(project)[0]?.aiSpend).toBe(pool[0]?.aiSpend);
  });
});

describe("setProjectArtifactTitle", () => {
  it("records a rename for a project lineage id and ignores other ids", () => {
    const project = withCount(5);
    const [doc] = artifactsForProject(project);
    if (!doc) {
      throw new Error("missing doc");
    }
    setProjectArtifactTitle({ ...firstGeneric(), id: "not-a-project-id" }, "x");
    setProjectArtifactTitle(doc, "Renamed doc");
    expect(artifactsForProject(project)[0]?.title).toBe("Renamed doc");
    expect(artifactsForProject(project).some((a) => a.title === "x")).toBe(
      false
    );
  });
});

describe("projectArtifactHref / route key / segment", () => {
  it("routes a session to the details tab", () => {
    const project = firstProject();
    const session = artifactOfKind(ArtifactKind.Session);
    const href = new URL(
      projectArtifactHref(project, session),
      "http://x.local"
    );
    expect(href.pathname).toBe(
      `/p/web-master/sessions/${encodeURIComponent(session.slug)}`
    );
    expect(href.searchParams.get("tab")).toBe("details");
    expect(href.searchParams.get("project")).toBe(project.id);
    expect(href.searchParams.get("source")).toBe("projects");
  });

  it("routes a non-session to the artifact tab", () => {
    const doc = artifactOfKind(ArtifactKind.Document);
    const href = new URL(
      projectArtifactHref(firstProject(), doc),
      "http://x.local"
    );
    expect(href.pathname.startsWith("/p/web-master/documents/")).toBe(true);
    expect(href.searchParams.get("tab")).toBe("artifact");
  });

  it.each([
    [ArtifactKind.Agent, "agents"],
    [ArtifactKind.Branch, "branches"],
    [ArtifactKind.Deployment, "deployments"],
    [ArtifactKind.Issue, "issues"],
    [ArtifactKind.Prototype, "prototypes"],
  ])("maps %s to the %s segment", (kind, segment) => {
    expect(projectArtifactRouteSegment({ ...firstGeneric(), kind })).toBe(
      segment
    );
  });

  it("maps a known branch name to its row id, else falls back to the slug", () => {
    const row = findWebMasterBranch("agent/synthetic-seed-generator");
    if (!row) {
      throw new Error("fixture branch agent/synthetic-seed-generator missing");
    }
    expect(row.id).not.toBe("BR-9");
    const base = { ...firstGeneric(), kind: ArtifactKind.Branch, slug: "BR-9" };
    expect(
      projectArtifactRouteKey({
        ...base,
        title: "agent/synthetic-seed-generator",
      })
    ).toBe(row.id);
    expect(projectArtifactRouteKey({ ...base, title: "no/such-branch" })).toBe(
      "BR-9"
    );
    expect(projectArtifactRouteKey({ ...base, kind: ArtifactKind.Issue })).toBe(
      "BR-9"
    );
  });
});

describe("findProjectArtifact", () => {
  it.each([
    [null, "DOC-595"],
    ["sprint", null],
    [undefined, undefined],
  ])("returns undefined when an input is missing (%s, %s)", (p, k) => {
    expect(findProjectArtifact(p, k)).toBeUndefined();
  });

  it("returns undefined for an unknown project", () => {
    expect(findProjectArtifact("no-such-project", "DOC-595")).toBeUndefined();
  });

  it("finds a project artifact by slug or by id", () => {
    const project = webMasterProjects.find((p) => p.childTaskCount);
    if (!project) {
      throw new Error("need a populated project");
    }
    expect(findProjectArtifact(project.id, "ISS-6560")?.id).toBe(
      `${project.id}-ISS-6560`
    );
    expect(findProjectArtifact(project.id, `${project.id}-DOC-595`)?.slug).toBe(
      "DOC-595"
    );
  });
});

describe("buildProjectSummaryMetrics", () => {
  it("renders dashes for every metric when the count is unknown", () => {
    const metrics = buildProjectSummaryMetrics(withCount(null), []);
    expect(metrics.map((m) => m.value)).toEqual(
      projectSummaryMetricDefinitions.map(() => "—")
    );
  });

  it("computes completion, count, total, and median from the artifacts", () => {
    const base = firstGeneric();
    const artifacts = [
      { ...base, aiSpend: 1 },
      { ...base, aiSpend: 3 },
      { ...base, aiSpend: 1000 },
    ];
    const metrics = buildProjectSummaryMetrics(
      { ...withCount(3), completionPercentage: 40 },
      artifacts
    );
    expect(metrics.map((m) => m.value)).toEqual([
      "40%",
      "3",
      `$${(1004).toLocaleString(undefined, {
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
      })}`,
      "$3.00",
      "—",
    ]);
  });

  it("treats a null completion percentage as 0%", () => {
    const metrics = buildProjectSummaryMetrics(
      { ...withCount(3), completionPercentage: null },
      []
    );
    expect(metrics[0]?.value).toBe("0%");
    expect(metrics[3]?.value).toBe("$0.00");
  });
});
