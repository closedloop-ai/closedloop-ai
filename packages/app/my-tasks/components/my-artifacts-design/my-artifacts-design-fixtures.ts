import { EDITABLE_OWNERS } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-owners";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
  genericArtifacts,
} from "../../../shared/components/generic-artifact-surface/preview/fixtures";

export const MY_ARTIFACTS_VIEWER = {
  id: "Ottilie Eastwick",
  name: "Ottilie Eastwick",
};

export type ArtifactAssignment = {
  assignedOn: string | null;
  seen: boolean;
  selfCreated: boolean;
};

const [unified, principles, session, branch, documentsIssue, sessionsBrief] =
  genericArtifacts;

function owned(
  base: GenericArtifact | undefined,
  overrides: Partial<GenericArtifact> & Pick<GenericArtifact, "id">
): GenericArtifact {
  if (!base) {
    throw new Error("the shared artifact fixtures changed shape");
  }
  const project =
    overrides.project === undefined ? base.project : overrides.project;
  return {
    ...base,
    owner: MY_ARTIFACTS_VIEWER.name,
    ownerId: MY_ARTIFACTS_VIEWER.id,
    ownerInitials: "AE",
    ...overrides,
    project,
    creationValues: project ? { projectId: projectId(project) } : undefined,
  };
}

function projectId(name: string): string {
  return `project-${name.toLowerCase().replaceAll(" ", "-")}`;
}

export function withFixtureIds(row: GenericArtifact): GenericArtifact {
  const project = row.project === null ? undefined : projectId(row.project);
  const ownerInitials =
    EDITABLE_OWNERS.find(({ name }) => name === row.owner)?.initials ??
    row.ownerInitials;
  if (
    row.creationValues?.projectId === project &&
    row.ownerId === row.owner &&
    row.ownerInitials === ownerInitials
  ) {
    return row;
  }
  return {
    ...row,
    creationValues: project
      ? { ...row.creationValues, projectId: project }
      : undefined,
    ownerId: row.owner,
    ownerInitials,
  };
}

export const myArtifacts: readonly GenericArtifact[] = [
  owned(unified, { id: "artifact-1", slug: "ISS-2481" }),
  owned(documentsIssue, { id: "artifact-5" }),
  owned(branch, { id: "artifact-4" }),
  owned(principles, { id: "artifact-2" }),
  owned(principles, {
    id: "artifact-7",
    slug: "DOC-171",
    title: "Inbox notification model",
    kind: ArtifactKind.Document,
    status: ArtifactStatus.InReview,
    project: null,
  }),
  owned(session, { id: "artifact-3", project: null }),
  owned(sessionsBrief, { id: "artifact-6" }),
];

export const myArtifactAssignments: Readonly<
  Record<string, ArtifactAssignment>
> = {
  "artifact-1": {
    assignedOn: "2026-11-23T13:10:00Z",
    seen: false,
    selfCreated: false,
  },
  "artifact-5": {
    assignedOn: "2026-11-23T09:30:00Z",
    seen: false,
    selfCreated: false,
  },
  "artifact-4": {
    assignedOn: "2026-11-22T16:00:00Z",
    seen: false,
    selfCreated: false,
  },
  "artifact-2": {
    assignedOn: "2026-11-20T11:00:00Z",
    seen: true,
    selfCreated: false,
  },
  "artifact-7": {
    assignedOn: "2026-11-19T15:00:00Z",
    seen: true,
    selfCreated: true,
  },
  "artifact-3": {
    assignedOn: "2026-11-18T10:00:00Z",
    seen: true,
    selfCreated: true,
  },
  "artifact-6": { assignedOn: null, seen: true, selfCreated: false },
};

export const allSeenAssignments: Readonly<Record<string, ArtifactAssignment>> =
  Object.fromEntries(
    Object.entries(myArtifactAssignments).map(([id, assignment]) => [
      id,
      { ...assignment, seen: true },
    ])
  );
