import type { BrowserContext, Route } from "@playwright/test";
import type { JsonObject } from "@repo/api/src/types/common";
import {
  GRID_PREFERENCE_CONTRACT_VERSION,
  GRID_PREFERENCE_ROUTE,
  GRID_PREFERENCE_VALUE_MAX_BYTES,
  type GridPreference,
  GridPreferenceErrorCode,
  type GridPreferenceReadResponse,
  GridPreferenceReadStatus,
  type GridPreferenceResetResponse,
  GridPreferenceResetStatus,
  type GridPreferenceRevisionConflict,
  type GridPreferenceSelector,
  type GridPreferenceUpsertResponse,
  GridPreferenceWriteStatus,
} from "@repo/api/src/types/grid-preferences";
import {
  gridPreferenceReadQuerySchema,
  gridPreferenceResetQuerySchema,
  gridPreferenceSchema,
  gridPreferenceUpsertRequestEnvelopeSchema,
} from "@repo/api/src/types/grid-preferences-schema";

export type GridPreferenceStoreResponse = {
  body: unknown;
  status: number;
};

const OK_STATUS = 200;
const BAD_REQUEST_STATUS = 400;
const CONFLICT_STATUS = 409;
const METHOD_NOT_ALLOWED_STATUS = 405;
const API_PREFIX = "/api";

export function isGridPreferenceRoutePath(pathname: string): boolean {
  return (
    pathname === GRID_PREFERENCE_ROUTE ||
    pathname === `${API_PREFIX}${GRID_PREFERENCE_ROUTE}`
  );
}

export function createGridPreferenceStore(now: () => Date = () => new Date()) {
  const rows = new Map<string, GridPreference>();

  function read(params: URLSearchParams): GridPreferenceStoreResponse {
    const parsed = gridPreferenceReadQuerySchema.safeParse(
      Object.fromEntries(params)
    );
    if (!parsed.success) {
      return failure(BAD_REQUEST_STATUS, "Invalid grid preference query");
    }
    const { selector } = parsed.data;
    if (selector === undefined) {
      return ok<GridPreferenceReadResponse>({
        status: GridPreferenceReadStatus.List,
        preferences: [...rows.values()],
        contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
      });
    }
    const preference = rows.get(selectorKey(selector));
    return ok<GridPreferenceReadResponse>(
      preference === undefined
        ? {
            status: GridPreferenceReadStatus.Missing,
            selector,
            contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
          }
        : {
            status: GridPreferenceReadStatus.Found,
            preference,
            contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
          }
    );
  }

  function upsert(body: unknown): GridPreferenceStoreResponse {
    const parsed = gridPreferenceUpsertRequestEnvelopeSchema.safeParse(body);
    if (!parsed.success) {
      return failure(
        BAD_REQUEST_STATUS,
        "Invalid grid preference request body"
      );
    }
    const { expectedRevision, value, ...selector } = parsed.data;
    if (exceedsValueByteCap(value)) {
      return failure(
        BAD_REQUEST_STATUS,
        "Invalid grid preference request body"
      );
    }
    const current = rows.get(selectorKey(selector));
    if (isRevisionConflict(expectedRevision, current)) {
      return conflict(selector, expectedRevision, current);
    }
    const stamp = now().toISOString();
    const stored = gridPreferenceSchema.safeParse({
      ...selector,
      value,
      revision: (current?.revision ?? 0) + 1,
      createdAt: current?.createdAt ?? stamp,
      updatedAt: stamp,
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
    });
    if (!stored.success) {
      return failure(
        BAD_REQUEST_STATUS,
        "Invalid grid preference request body"
      );
    }
    rows.set(selectorKey(selector), stored.data);
    return ok<GridPreferenceUpsertResponse>({
      status: GridPreferenceWriteStatus.Stored,
      preference: stored.data,
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
    });
  }

  function reset(params: URLSearchParams): GridPreferenceStoreResponse {
    const parsed = gridPreferenceResetQuerySchema.safeParse(
      Object.fromEntries(params)
    );
    if (!parsed.success) {
      return failure(BAD_REQUEST_STATUS, "Invalid grid preference query");
    }
    const { expectedRevision, ...selector } = parsed.data;
    const current = rows.get(selectorKey(selector));
    if (isRevisionConflict(expectedRevision, current)) {
      return conflict(selector, expectedRevision, current);
    }
    if (current === undefined) {
      return ok<GridPreferenceResetResponse>({
        status: GridPreferenceResetStatus.Missing,
        selector,
        contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
      });
    }
    rows.delete(selectorKey(selector));
    return ok<GridPreferenceResetResponse>({
      status: GridPreferenceResetStatus.Deleted,
      selector,
      previousRevision: current.revision,
      contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
    });
  }

  return {
    list(): GridPreference[] {
      return [...rows.values()];
    },
    clear(): void {
      rows.clear();
    },
    editValues(edit: (value: JsonObject) => JsonObject): void {
      const stamp = now().toISOString();
      for (const [key, row] of rows) {
        rows.set(key, {
          ...row,
          value: edit(row.value),
          revision: row.revision + 1,
          updatedAt: stamp,
        });
      }
    },
    handle(
      method: string,
      params: URLSearchParams,
      body: unknown
    ): GridPreferenceStoreResponse {
      switch (method) {
        case "GET":
          return read(params);
        case "POST":
          return upsert(body);
        case "DELETE":
          return reset(params);
        default:
          return failure(METHOD_NOT_ALLOWED_STATUS, "Method not allowed");
      }
    },
  };
}

export type GridPreferenceStore = ReturnType<typeof createGridPreferenceStore>;

export async function installGridPreferenceStore(
  context: BrowserContext
): Promise<{ remove: () => Promise<void>; store: GridPreferenceStore }> {
  const store = createGridPreferenceStore();
  const matcher = (url: URL) => isGridPreferenceRoutePath(url.pathname);
  const handler = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const response = store.handle(
      request.method(),
      url.searchParams,
      parseRequestBody(request.postData())
    );
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(response.body),
      status: response.status,
    });
  };
  await context.route(matcher, handler);
  return {
    remove: async () => {
      await context.unroute(matcher, handler);
    },
    store,
  };
}

function parseRequestBody(raw: string | null): unknown {
  if (raw === null || raw.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function selectorKey(selector: GridPreferenceSelector): string {
  return `${selector.gridKey}\u0000${selector.preferenceKind}\u0000${selector.scopeKey}`;
}

function ok<T>(data: T): GridPreferenceStoreResponse {
  return { body: { success: true, data }, status: OK_STATUS };
}

function failure(status: number, error: string): GridPreferenceStoreResponse {
  return { body: { success: false, error }, status };
}

function isRevisionConflict(
  expectedRevision: number | undefined,
  current: GridPreference | undefined
): expectedRevision is number {
  return (
    expectedRevision !== undefined &&
    (current === undefined || expectedRevision !== current.revision)
  );
}

function exceedsValueByteCap(value: unknown): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(value)).byteLength >
    GRID_PREFERENCE_VALUE_MAX_BYTES
  );
}

function conflict(
  selector: GridPreferenceSelector,
  expectedRevision: number,
  current: GridPreference | undefined
): GridPreferenceStoreResponse {
  const data: GridPreferenceRevisionConflict = {
    code: GridPreferenceErrorCode.StaleRevision,
    selector,
    expectedRevision,
    contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
    ...(current === undefined
      ? {}
      : { currentRevision: current.revision, current }),
  };
  return {
    body: { success: false, error: "Grid preference revision conflict", data },
    status: CONFLICT_STATUS,
  };
}
