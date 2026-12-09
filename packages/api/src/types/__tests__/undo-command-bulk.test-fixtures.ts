import { ApiKeyScope } from "../api-key.ts";
import { Priority } from "../common.ts";
import { ProjectStatus } from "../project.ts";
import {
  type UndoApiCall,
  UndoApiMethod,
  type UndoCommandContext,
  UndoEntityType,
  UndoMutationKind,
} from "../undo-command.ts";

const id = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const ownerId = "33333333-3333-4333-8333-333333333333";
const secondId = "44444444-4444-4444-8444-444444444444";
const thirdId = "55555555-5555-4555-8555-555555555555";

export const BULK_UNDO_EXPECTATIONS: readonly {
  kind: UndoMutationKind;
  context: UndoCommandContext;
  inverse: readonly UndoApiCall[];
}[] = [
  {
    kind: UndoMutationKind.ArtifactFavoriteChange,
    context: {
      entity: { type: UndoEntityType.Artifact, ids: [id, secondId, thirdId] },
      priorValue: { [id]: false, [secondId]: true, [thirdId]: false },
      newValue: { [id]: true, [secondId]: false, [thirdId]: true },
    },
    inverse: [
      {
        method: UndoApiMethod.Post,
        path: "/artifacts/favorites/batch/v2",
        requiredScope: ApiKeyScope.Write,
        body: { artifactIds: [id, thirdId], favorite: false },
      },
      {
        method: UndoApiMethod.Post,
        path: "/artifacts/favorites/batch/v2",
        requiredScope: ApiKeyScope.Write,
        body: { artifactIds: [secondId], favorite: true },
      },
    ],
  },
  {
    kind: UndoMutationKind.ProjectFavoriteChange,
    context: context(false, true, UndoEntityType.Project),
    inverse: [
      {
        method: UndoApiMethod.Delete,
        path: `/projects/${id}/favorite`,
        requiredScope: ApiKeyScope.Delete,
      },
    ],
  },
  {
    kind: UndoMutationKind.ProjectStatusChange,
    context: context(
      ProjectStatus.NotStarted,
      ProjectStatus.InProgress,
      UndoEntityType.Project
    ),
    inverse: [
      {
        method: UndoApiMethod.Put,
        path: `/projects/${id}`,
        requiredScope: ApiKeyScope.Write,
        body: {
          status: ProjectStatus.NotStarted,
          expectedStatus: ProjectStatus.InProgress,
        },
      },
    ],
  },
  {
    kind: UndoMutationKind.ProjectPriorityChange,
    context: context(null, Priority.High, UndoEntityType.Project),
    inverse: [
      {
        method: UndoApiMethod.Put,
        path: `/projects/${id}`,
        requiredScope: ApiKeyScope.Write,
        body: { priority: null, expectedPriority: Priority.High },
      },
    ],
  },
  {
    kind: UndoMutationKind.ProjectAssigneeChange,
    context: context(null, ownerId, UndoEntityType.Project),
    inverse: [
      {
        method: UndoApiMethod.Put,
        path: `/projects/${id}`,
        requiredScope: ApiKeyScope.Write,
        body: { assigneeId: null, expectedAssigneeId: ownerId },
      },
    ],
  },
  {
    kind: UndoMutationKind.SessionPriorityChange,
    context: context(Priority.Low, Priority.High),
    inverse: [
      {
        method: UndoApiMethod.Patch,
        path: `/agent-sessions/${id}`,
        requiredScope: ApiKeyScope.Write,
        body: { priority: Priority.Low, expectedPriority: Priority.High },
      },
    ],
  },
  {
    kind: UndoMutationKind.BranchPriorityChange,
    context: context(null, Priority.High),
    inverse: [
      {
        method: UndoApiMethod.Patch,
        path: `/branches/${id}`,
        requiredScope: ApiKeyScope.Write,
        body: { priority: null, expectedPriority: Priority.High },
      },
    ],
  },
  {
    kind: UndoMutationKind.ArtifactProjectChange,
    context: {
      entity: { type: UndoEntityType.Artifact, ids: [id, secondId, thirdId] },
      priorValue: { [id]: null, [secondId]: ownerId, [thirdId]: null },
      newValue: {
        [id]: projectId,
        [secondId]: projectId,
        [thirdId]: projectId,
      },
    },
    inverse: [
      {
        method: UndoApiMethod.Post,
        path: "/artifact-links/batch-move",
        requiredScope: ApiKeyScope.Write,
        body: {
          artifactId: id,
          additionalArtifactIds: [thirdId],
          targetProjectId: null,
          includeDownstream: false,
          expectedProjectIdById: {
            [id]: projectId,
            [secondId]: projectId,
            [thirdId]: projectId,
          },
        },
      },
      {
        method: UndoApiMethod.Post,
        path: "/artifact-links/batch-move",
        requiredScope: ApiKeyScope.Write,
        body: {
          artifactId: secondId,
          additionalArtifactIds: [],
          targetProjectId: ownerId,
          includeDownstream: false,
          expectedProjectIdById: {
            [id]: null,
            [secondId]: projectId,
            [thirdId]: null,
          },
        },
      },
    ],
  },
];

function context(
  prior: UndoCommandContext["priorValue"][string],
  next: UndoCommandContext["newValue"][string],
  type: UndoEntityType = UndoEntityType.Artifact
): UndoCommandContext {
  return {
    entity: { type, ids: [id] },
    priorValue: { [id]: prior },
    newValue: { [id]: next },
  };
}
