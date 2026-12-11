"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  ArtifactTagAvailability,
  TagEntityType,
} from "@repo/api/src/types/tag";
import { ArtifactProjectValue } from "@repo/app/projects/components/artifact-project-value";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "@repo/app/projects/lib/project-field-labels";
import {
  type DetailsField,
  DetailsFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import { selfSavingField } from "@repo/app/shared/lib/details-field-constructors";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import { EntityTagsCell } from "@repo/app/tags/components/entity-tags-cell";
import { sessionTitle } from "../../lib/session-title";
import { SessionPriorityValue } from "../sessions/session-priority-cell";

export function priorityRow(
  session: AgentSessionDetail
): readonly DetailsField<DetailsFieldId>[] {
  const priority = session.priority;
  if (priority === undefined) {
    return [];
  }
  return [
    selfSavingField(DetailsFieldId.Priority, PRIORITY_COLUMN_LABEL, {
      kind: "self-saving",
      empty: false,
      render: (editable) => (
        <SessionPriorityValue
          artifactId={session.id}
          priority={priority}
          readOnly={!editable}
          surface={ArtifactStatusEditSurface.Detail}
          variant={ArtifactPriorityVariant.DetailField}
        />
      ),
    }),
  ];
}

export function tagsRow(
  session: AgentSessionDetail
): readonly DetailsField<DetailsFieldId>[] {
  const tags = session.tags;
  if (
    tags === undefined ||
    session.tagAvailability !== ArtifactTagAvailability.Available
  ) {
    return [];
  }
  return [
    {
      ...selfSavingField(DetailsFieldId.Tags, "Tags", {
        kind: "self-saving",
        empty: tags.length === 0,
        fill: true,
        render: (editable) => (
          <EntityTagsCell
            canApply={editable && (session.tagPermissions?.canApply ?? false)}
            canRemove={editable && (session.tagPermissions?.canRemove ?? false)}
            editLabel={`Edit tags for ${sessionTitle(session)}`}
            entityId={session.id}
            entityType={TagEntityType.Artifact}
            maxVisible={tags.length}
            surface={ArtifactStatusEditSurface.Detail}
            tags={tags}
          />
        ),
      }),
    },
  ];
}

export function sessionProjectRow(
  session: AgentSessionDetail
): readonly DetailsField<DetailsFieldId>[] {
  const project = session.project;
  if (project === undefined) {
    return [];
  }
  return [
    selfSavingField(DetailsFieldId.Project, ARTIFACT_PROJECT_FIELD_LABEL, {
      kind: "self-saving",
      empty: false,
      render: (editable) => (
        <ArtifactProjectValue
          artifactId={session.id}
          clearable
          projectId={project?.id ?? null}
          projectName={project?.name ?? null}
          readOnly={!editable}
        />
      ),
    }),
  ];
}
