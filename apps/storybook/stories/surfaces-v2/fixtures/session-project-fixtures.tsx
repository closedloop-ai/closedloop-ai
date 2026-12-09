import {
  type AgentSessionListItem,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign";
import {
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
  batchItemProjectClearResult,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import {
  GRID_PREFERENCE_CONTRACT_VERSION,
  GRID_PREFERENCE_ROUTE,
  GridPreferenceReadStatus,
  GridPreferenceWriteStatus,
} from "@repo/api/src/types/grid-preferences";
import {
  gridPreferenceSelectorSchema,
  gridPreferenceUpsertRequestEnvelopeSchema,
} from "@repo/api/src/types/grid-preferences-schema";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "@repo/app/projects/lib/project-field-labels";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { z } from "zod";
import { sessionListResponse } from "./live-app-fixtures";
import { projectsFixture } from "./projects-fixtures";
import { sessionDetailFixture } from "./session-detail-fixtures";
import { liveSessionDetailsParameters } from "./session-detail-story-harness";
import { sessionsListFixtureBody } from "./sessions-keyset-fixtures";
import { sessionsListRowsFixture } from "./sessions-list-fixtures";

/**
 * ISS-13570: the project catalog the Sessions project pickers read, for the
 * bulk Move to Project picker on the list and the Project row on Session
 * Details.
 */
export const sessionProjectsRoute: FixtureRoute = {
  method: "GET",
  path: "/projects",
  respond: () =>
    projectsFixture.map((project) => {
      if (project === listedProject) {
        return listedSessionProject;
      }
      return project === filingProject ? filedSessionProject : project;
    }),
};

/**
 * A stand-in for the account copy of a saved view: the read finds no row and a
 * write is stored as sent. Without it, showing a Sessions column publishes the
 * view to a route the story does not serve, and the page shows its "Couldn't
 * save your column layout" toast.
 */
export const sessionGridPreferenceRoutes: FixtureRoute[] = [
  {
    method: "GET",
    path: GRID_PREFERENCE_ROUTE,
    respond: ({ searchParams }) => ({
      status: GridPreferenceReadStatus.Missing,
      selector: gridPreferenceSelectorSchema.parse(
        Object.fromEntries(searchParams)
      ),
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
    }),
  },
  {
    method: "POST",
    path: GRID_PREFERENCE_ROUTE,
    respond: ({ body }) => {
      const { expectedRevision, ...write } =
        gridPreferenceUpsertRequestEnvelopeSchema.parse(body);
      return {
        status: GridPreferenceWriteStatus.Stored,
        preference: {
          ...write,
          revision: (expectedRevision ?? 0) + 1,
          createdAt: GRID_PREFERENCE_FIXTURE_TIMESTAMP,
          updatedAt: GRID_PREFERENCE_FIXTURE_TIMESTAMP,
          contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
        },
        contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
      };
    },
  },
];

// A project whose name fits the Owning project column untruncated.
const filingProject = projectsFixture[2];
if (!filingProject) {
  throw new Error("Expected a projects fixture to file sessions into");
}

/** The project the filed fixture sessions belong to. */
export const filedSessionProject = {
  ...filingProject,
  id: "78fe8966-23aa-44db-8f21-e6e931ee6c01",
};

const filedProjectReference = {
  id: filedSessionProject.id,
  name: filedSessionProject.name,
  slug: filedSessionProject.slug ?? null,
};

const listedProject = projectsFixture[4];
if (!listedProject) {
  throw new Error("Expected a second project for the Sessions Undo stories");
}

/** The project initially displayed before the list refetches. */
export const listedSessionProject = {
  ...listedProject,
  id: "78fe8966-23aa-44db-8f21-e6e931ee6c02",
};

const listedProjectReference = {
  id: listedSessionProject.id,
  name: listedSessionProject.name,
  slug: listedSessionProject.slug ?? null,
};

/**
 * The first two sessions on the list page: the selection the Add Tag and Move
 * to Project stories make, and the rows filed into {@link filedSessionProject}.
 */
export const SELECTED_SESSION_IDS = sessionsListRowsFixture
  .slice(0, 2)
  .map((item) => item.id);

/** The Sessions list rows with {@link SELECTED_SESSION_IDS} filed into a project. */
export const filedSessionRows: AgentSessionListItem[] =
  sessionsListRowsFixture.map((item) =>
    SELECTED_SESSION_IDS.includes(item.id)
      ? {
          ...item,
          project: filedProjectReference,
        }
      : item
  );

const sessionDetailsParameters =
  liveSessionDetailsParameters(sessionDetailFixture);

/** Session Details, with the project catalog its Project row's picker reads. */
export const sessionDetailsWithProjectsParameters = {
  ...sessionDetailsParameters,
  appCore: {
    ...sessionDetailsParameters.appCore,
    apiRoutes: [
      sessionProjectsRoute,
      ...sessionDetailsParameters.appCore.apiRoutes,
    ],
  },
};

/** The Project row's picker trigger, named "Project: <current value>". */
export const SESSION_PROJECT_TRIGGER_NAME = new RegExp(
  `^${ARTIFACT_PROJECT_FIELD_LABEL}: `
);

/** The single-row project picker's clear option (project-select-popover.tsx). */
export const SESSION_PROJECT_CLEAR_OPTION = "Clear selection";

const GRID_PREFERENCE_FIXTURE_TIMESTAMP = "2026-06-10T07:00:00.000Z";

const projectWriteBody = z.object({
  sessionIds: z.array(z.string()),
  field: z.literal(AgentSessionBulkAssignField.Project),
  value: z
    .literal([filedSessionProject.id, listedSessionProject.id])
    .nullable(),
});

/** The Sessions read, with rows supplied again on an invalidation refetch. */
export function sessionListRoute(
  getRows: () => AgentSessionListItem[]
): FixtureRoute {
  return {
    method: "GET",
    path: "/agent-sessions",
    respond: ({ searchParams }) =>
      sessionsListFixtureBody(searchParams, {
        ...sessionListResponse(getRows()),
        viewerScope: AgentSessionViewerScope.Organization,
      }),
  };
}

/** Model a stale list and the server's actual project state at clear time. */
export function sessionProjectClearFixture(
  removedIds: readonly string[],
  refusedUndoId?: string
) {
  const listedRows = filedSessionRows.map((row) =>
    SELECTED_SESSION_IDS.includes(row.id)
      ? { ...row, project: listedProjectReference }
      : row
  );
  let rows = listedRows;
  const filedOnServer = new Map<string, string>();
  const writeRoute: FixtureRoute = {
    method: "POST",
    path: `${BatchMutationRoute.AgentSessionsAssign}/v2`,
    respond: ({ body }) => {
      const { sessionIds, value } = projectWriteBody.parse(body);
      const project = projectReferenceForWrite(value);
      const applied = new Set(
        sessionIds.filter((id) => value === null || id !== refusedUndoId)
      );
      rows = rows.map((row) =>
        applied.has(row.id) ? { ...row, project } : row
      );
      if (value !== null) {
        for (const id of applied) {
          filedOnServer.set(id, value);
        }
        return {
          results: sessionIds.map((id) =>
            applied.has(id)
              ? batchItemApplied(id)
              : batchItemFailed(id, BatchItemFailureCode.BatchRefused)
          ),
        };
      }
      return {
        results: sessionIds.map((id) => {
          const priorProjectId = filedOnServer.get(id) ?? null;
          filedOnServer.delete(id);
          return batchItemProjectClearResult(id, priorProjectId);
        }),
      };
    },
  };
  return {
    routes: [
      sessionProjectsRoute,
      ...sessionGridPreferenceRoutes,
      sessionListRoute(() => rows),
      writeRoute,
    ],
    reset() {
      rows = listedRows;
      filedOnServer.clear();
      for (const id of removedIds) {
        filedOnServer.set(
          id,
          id === SELECTED_SESSION_IDS[0]
            ? filedSessionProject.id
            : listedSessionProject.id
        );
      }
    },
  };
}

function projectReferenceForWrite(
  value: z.infer<typeof projectWriteBody>["value"]
) {
  if (value === null) {
    return null;
  }
  return value === filedSessionProject.id
    ? filedProjectReference
    : listedProjectReference;
}
