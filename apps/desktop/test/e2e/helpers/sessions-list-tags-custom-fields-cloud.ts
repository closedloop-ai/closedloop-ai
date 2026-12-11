import type { IncomingMessage, ServerResponse } from "node:http";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session.ts";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field.ts";
import {
  ArtifactTagAvailability,
  type Tag,
  TagColor,
} from "@repo/api/src/types/tag.ts";
import { sessionsListResponseBody } from "../../../../../e2e/helpers/sessions-keyset-fixtures.ts";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  writeApiResult,
} from "./branch-details-authenticated-cloud";

const REQUEST_ORIGIN = "http://127.0.0.1";
const HOUR_MS = 60 * 60 * 1000;
const FIELD_ID = "4b8c1d26-9f47-4a03-8e51-7c2a6b9d0e38";

export const LIST_SESSION_ID = "6e3a9c41-2b78-4d50-9f16-8a4c7d2e5b93";
export const LIST_SESSION_NAME = "iss-12455 list row";
export const CUSTOM_FIELD_NAME = "Squad";
export const CUSTOM_FIELD_VALUE = "Platform";
export const CUSTOM_FIELD_COLUMN_ID = `custom-field:${FIELD_ID}`;

export const CLOUD_TAG: Tag = {
  id: "0f5d8a73-6c24-4b19-9e08-3a1f7b6c2d45",
  organizationId: AUTHENTICATED_ORGANIZATION_ID,
  name: "needs-triage",
  color: TagColor.Blue,
  createdById: AUTHENTICATED_USER_ID,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const SESSION_FIELD = {
  id: FIELD_ID,
  organizationId: AUTHENTICATED_ORGANIZATION_ID,
  name: CUSTOM_FIELD_NAME,
  description: null,
  fieldType: CustomFieldType.Text,
  createdById: AUTHENTICATED_USER_ID,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  precision: null,
  numberFormat: null,
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  isGlobalToOrg: true,
  entityTypes: [CustomFieldEntityType.Session],
  referenceTargetSources: [],
  showInTable: true,
  isSearchable: false,
  isSortable: false,
  enumOptions: [],
};

const FAVORITE_ROUTE_PATTERN = /^\/artifacts\/([^/]+)\/favorite$/;

export function sessionsListTagsCustomFieldsCloudRoutes() {
  const favoriteIds = new Set<string>();

  const route = (
    request: IncomingMessage,
    response: ServerResponse
  ): boolean => {
    const pathname = URL.parse(
      `${REQUEST_ORIGIN}${request.url ?? "/"}`
    )?.pathname;
    if (!isOwnedPath(request.method, pathname)) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    return respondToOwnedPath({
      favoriteIds,
      method: request.method,
      pathname,
      requestUrl: `${REQUEST_ORIGIN}${request.url ?? "/"}`,
      response,
    });
  };

  return { route };
}

function isOwnedPath(
  method: string | undefined,
  pathname: string | null | undefined
): boolean {
  if (method === "GET") {
    return (
      pathname === "/agent-sessions" ||
      pathname === "/custom-fields" ||
      pathname === "/tags" ||
      pathname === "/artifacts/favorites"
    );
  }
  return (
    (method === "POST" || method === "DELETE") &&
    FAVORITE_ROUTE_PATTERN.test(pathname ?? "")
  );
}

function respondToOwnedPath({
  favoriteIds,
  method,
  pathname,
  requestUrl,
  response,
}: {
  favoriteIds: Set<string>;
  method: string | undefined;
  pathname: string | null | undefined;
  requestUrl: string;
  response: ServerResponse;
}): boolean {
  const favoriteId = pathname?.match(FAVORITE_ROUTE_PATTERN)?.[1];
  if (favoriteId) {
    if (method === "POST") {
      favoriteIds.add(favoriteId);
    } else {
      favoriteIds.delete(favoriteId);
    }
    writeApiResult(response, { favorited: favoriteIds.has(favoriteId) });
    return true;
  }
  if (pathname === "/custom-fields") {
    writeApiResult(response, [SESSION_FIELD]);
    return true;
  }
  if (pathname === "/tags") {
    writeApiResult(response, [CLOUD_TAG]);
    return true;
  }
  if (pathname === "/artifacts/favorites") {
    writeApiResult(
      response,
      [...favoriteIds].map((id) => ({ id }))
    );
    return true;
  }
  writeApiResult(
    response,
    sessionsListResponseBody(requestUrl, {
      items: [listItem()],
      total: 1,
      viewerScope: AgentSessionViewerScope.Organization,
    })
  );
  return true;
}

function listItem() {
  return {
    id: LIST_SESSION_ID,
    // The Desktop cloud read keeps only rows with a stable identity: the
    // compute target id plus the external session id.
    computeTarget: { id: "iss-12455-compute-target" },
    externalSessionId: "iss-12455-external-session",
    name: LIST_SESSION_NAME,
    commentCount: 3,
    status: "inactive",
    linkedArtifacts: [],
    tags: [{ color: CLOUD_TAG.color, id: CLOUD_TAG.id, name: CLOUD_TAG.name }],
    tagAvailability: ArtifactTagAvailability.Available,
    tagPermissions: { canApply: true, canRemove: true },
    customFields: [
      {
        id: `${FIELD_ID}-value`,
        customFieldId: FIELD_ID,
        entityId: LIST_SESSION_ID,
        name: CUSTOM_FIELD_NAME,
        fieldType: CustomFieldType.Text,
        displayValue: CUSTOM_FIELD_VALUE,
        showInTable: true,
        textValue: CUSTOM_FIELD_VALUE,
        numberValue: null,
        dateValue: null,
        enumValue: null,
        multiEnumValues: [],
        peopleValues: [],
        referenceValues: [],
      },
    ],
    startedAt: new Date(Date.now() - HOUR_MS).toISOString(),
    lastActivityAt: new Date(Date.now() - HOUR_MS / 2).toISOString(),
  };
}
