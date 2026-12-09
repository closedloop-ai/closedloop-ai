import { branchToGenericArtifact } from "@repo/app/branches/components/prototype-preview/generic-adapter";
import type { ProjectSummaryRow } from "@repo/app/projects/lib/project-summary-row";
import type { ArtifactListSummaryMetric } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import {
  ArtifactKind,
  type GenericArtifact,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { findWebMasterBranch } from "../../../../../branches/components/prototype-preview/branch-route-resolution";
import {
  middle,
  summaryDefinition,
} from "../components/specialized-artifact-list-config";
import { findProject, webMasterProjects } from "./project-model";

export const projectSummaryMetricDefinitions = [
  summaryDefinition(
    "project-completion",
    "Project completion",
    "Share of the project's child tasks currently marked Done.",
    "Done child tasks divided by all child tasks in the project.",
    7,
    MetricPolarity.HigherIsBetter
  ),
  summaryDefinition(
    "artifact-count",
    "Artifacts",
    "Artifacts currently included in this project view.",
    "Counted from project artifacts matching the active collection filters.",
    12
  ),
  summaryDefinition(
    "estimated-total-cost",
    "Est. total",
    "Estimated total token cost for the current project view.",
    "Adds attributed creation and revision session costs for matching artifacts.",
    8,
    MetricPolarity.LowerIsBetter
  ),
  summaryDefinition(
    "median-token-cost",
    "Median token cost",
    "Typical token cost per matching project artifact.",
    "Uses the median attributed cost to reduce the effect of outliers.",
    -6,
    MetricPolarity.LowerIsBetter
  ),
  summaryDefinition(
    "metric-five",
    "Metric #5",
    "Reserved for a future project metric.",
    "Requires a dedicated calculation specification before implementation.",
    0
  ),
] as const satisfies readonly Omit<ArtifactListSummaryMetric, "value">[];

export function artifactsForProject(
  project: ProjectSummaryRow
): GenericArtifact[] {
  if (!project.childTaskCount) {
    return [];
  }
  const projectArtifactCandidates = genericArtifacts.filter(
    (artifact) => artifact.kind !== ArtifactKind.Session
  );
  const projectIndex = Math.max(
    0,
    webMasterProjects.findIndex((candidate) => candidate.id === project.id)
  );
  const artifactCount = Math.min(
    projectArtifactCandidates.length,
    Math.max(3, project.childTaskCount)
  );
  const projectArtifacts = Array.from({ length: artifactCount }, (_, index) => {
    const source =
      projectArtifactCandidates[
        (projectIndex + index) % projectArtifactCandidates.length
      ];
    return {
      ...source,
      project: project.name,
    };
  });
  return applyProjectArtifactLineage(project, projectArtifacts);
}

const projectLineageFixtures = [
  {
    kind: ArtifactKind.Document,
    parentIndex: null,
    slug: "DOC-595",
    title: "Project screens v2",
  },
  {
    kind: ArtifactKind.Issue,
    parentIndex: 0,
    slug: "ISS-6560",
    title: "Add parent and child artifacts to project views",
  },
  {
    kind: ArtifactKind.Issue,
    parentIndex: 1,
    slug: "ISS-6572",
    title: "Support nested sub-issues in project lists",
  },
  {
    kind: ArtifactKind.Branch,
    parentIndex: 2,
    slug: "BR-1284",
    title: "agent/synthetic-seed-generator",
  },
  {
    kind: ArtifactKind.Document,
    parentIndex: null,
    slug: "DOC-602",
    title: "Unified status rollout",
  },
  {
    kind: ArtifactKind.Issue,
    parentIndex: 4,
    slug: "ISS-6594",
    title: "Apply normalized statuses across artifact types",
  },
  {
    kind: ArtifactKind.Branch,
    parentIndex: 5,
    slug: "BR-1281",
    title: "agent/inbox-realtime-v2",
  },
] as const;

function applyProjectArtifactLineage(
  project: ProjectSummaryRow,
  artifacts: readonly GenericArtifact[]
): GenericArtifact[] {
  return artifacts.map((artifact, index) => {
    const fixture = projectLineageFixtures[index];
    if (!fixture) {
      return { ...artifact, parentArtifactId: null };
    }
    const parentFixture =
      fixture.parentIndex === null
        ? null
        : projectLineageFixtures[fixture.parentIndex];
    const id = projectArtifactId(project, fixture.slug);
    return {
      ...lineageBaseArtifact(fixture, artifact),
      id,
      kind: fixture.kind,
      parentArtifactId: parentFixture
        ? projectArtifactId(project, parentFixture.slug)
        : null,
      project: project.name,
      slug: fixture.slug,
      title: projectArtifactTitles.get(id) ?? fixture.title,
    };
  });
}

function projectArtifactId(project: ProjectSummaryRow, slug: string): string {
  return `${project.id}-${slug}`;
}

export function projectArtifactHref(
  project: ProjectSummaryRow,
  artifact: GenericArtifact
): string {
  const params = new URLSearchParams({
    project: project.id,
    source: "projects",
    tab: artifact.kind === ArtifactKind.Session ? "details" : "artifact",
  });
  return `/p/web-master/${projectArtifactRouteSegment(artifact)}/${encodeURIComponent(projectArtifactRouteKey(artifact))}?${params.toString()}`;
}

export function projectArtifactRouteSegment(artifact: GenericArtifact): string {
  return artifactRouteSegment[artifact.kind];
}

export function projectArtifactRouteKey(artifact: GenericArtifact): string {
  if (artifact.kind === ArtifactKind.Branch) {
    return findWebMasterBranch(artifact.title)?.id ?? artifact.slug;
  }
  return artifact.slug;
}

export function findProjectArtifact(
  projectId: string | null | undefined,
  routeKey: string | null | undefined
): GenericArtifact | undefined {
  if (!(projectId && routeKey)) {
    return undefined;
  }
  const project = findProject(projectId);
  if (!project) {
    return undefined;
  }
  return artifactsForProject(project).find(
    (artifact) => artifact.id === routeKey || artifact.slug === routeKey
  );
}

export function buildProjectSummaryMetrics(
  project: ProjectSummaryRow,
  artifacts: readonly GenericArtifact[]
): ArtifactListSummaryMetric[] {
  if (!project.childTaskCount) {
    return projectSummaryMetricDefinitions.map((definition) => ({
      ...definition,
      value: "—",
    }));
  }
  const totalCost = artifacts.reduce(
    (total, artifact) => total + artifact.aiSpend,
    0
  );
  const values = [
    `${project.completionPercentage ?? 0}%`,
    String(artifacts.length),
    `$${totalCost.toLocaleString(undefined, {
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    })}`,
    `$${middle(artifacts.map((artifact) => artifact.aiSpend)).toFixed(2)}`,
    "—",
  ];
  return projectSummaryMetricDefinitions.map((definition, index) => ({
    ...definition,
    value: values[index] ?? "0",
  }));
}

const artifactRouteSegment: Record<ArtifactKind, string> = {
  [ArtifactKind.Agent]: "agents",
  [ArtifactKind.Branch]: "branches",
  [ArtifactKind.Document]: "documents",
  [ArtifactKind.Deployment]: "deployments",
  [ArtifactKind.Issue]: "issues",
  [ArtifactKind.Prototype]: "prototypes",
  [ArtifactKind.Session]: "sessions",
};

function lineageBaseArtifact(
  fixture: (typeof projectLineageFixtures)[number],
  source: GenericArtifact
): GenericArtifact {
  if (fixture.kind !== ArtifactKind.Branch) {
    return source;
  }
  const row = findWebMasterBranch(fixture.title);
  return row ? branchToGenericArtifact(row) : source;
}

const projectArtifactTitles = new Map<string, string>();

export function setProjectArtifactTitle(
  artifact: GenericArtifact,
  title: string
): void {
  if (!isProjectArtifactId(artifact.id)) {
    return;
  }
  projectArtifactTitles.set(artifact.id, title);
}

function isProjectArtifactId(id: string): boolean {
  return webMasterProjects.some((project) =>
    projectLineageFixtures.some(
      (fixture) => projectArtifactId(project, fixture.slug) === id
    )
  );
}
