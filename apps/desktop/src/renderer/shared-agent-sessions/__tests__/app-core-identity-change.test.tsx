import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { useAgentSessionsDataSource } from "@repo/app/agents/data-source/provider";
import { useCustomFields } from "@repo/app/custom-fields/hooks/use-custom-fields";
import { makeField } from "@repo/app/custom-fields/lib/__tests__/custom-field-details-fixtures";
import { queryCacheScopeOf } from "@repo/app/shared/query/query-cache-scope";
import { currentQueryCacheScope } from "@repo/app/shared/query/query-client";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import type { DesktopAuthState } from "../../types/desktop-api";
import { DesktopAppCoreMode } from "../desktop-app-core-mode";
import {
  DesktopAppCoreProvider,
  useDesktopAppCoreMode,
} from "../desktop-app-core-provider";
import {
  forceOnline,
  restoreDesktopApi,
  setupDesktopAppCoreApi,
} from "./support/desktop-app-core-test-api";

const SECOND: DesktopAuthState = {
  status: DesktopAuthStatus.Authenticated,
  userId: "user-2",
  organizationId: "org-2",
};

const FIELDS_BY_ORG: Record<string, CustomFieldWithOptions[]> = {
  "org-1": [
    makeField("org-1-risk", CustomFieldType.Text, {
      name: "Org one risk",
      organizationId: "org-1",
    }),
  ],
  "org-2": [
    makeField("org-2-estimate", CustomFieldType.Number, {
      name: "Org two estimate",
      organizationId: "org-2",
    }),
  ],
};

function setupDesktopApi() {
  return setupDesktopAppCoreApi(
    (_path, current) => FIELDS_BY_ORG[current.organizationId ?? ""] ?? []
  );
}

let restoreOnline: (() => void) | null = null;

afterEach(() => {
  onlineManager.setOnline(true);
  restoreOnline?.();
  restoreOnline = null;
  restoreDesktopApi();
});

function definitionReads(
  cloudApiFetch: ReturnType<typeof setupDesktopApi>["cloudApiFetch"]
) {
  return cloudApiFetch.mock.calls.filter(([request]) =>
    request.path.includes("/custom-fields")
  );
}

function fieldNames(fields: readonly CustomFieldWithOptions[] | undefined) {
  return (fields ?? [])
    .filter((field) =>
      field.entityTypes.includes(CustomFieldEntityType.Session)
    )
    .map((field) => field.name);
}

describe("Desktop app-core cache across a direct identity change", () => {
  it("AC-009 DT-SP-14 serves the next organization its own fields and source cache", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch, push } = setupDesktopApi();
    const { result } = renderHook(
      () => ({
        client: useQueryClient(),
        fields: useCustomFields(),
        mode: useDesktopAppCoreMode(),
        sessionsSource: useAgentSessionsDataSource(),
      }),
      { wrapper: DesktopAppCoreProvider }
    );
    await waitFor(() =>
      expect(fieldNames(result.current.fields.data)).toEqual(["Org one risk"])
    );
    expect(result.current.mode).toBe(DesktopAppCoreMode.Cloud);
    const client = result.current.client;
    const sessionsSource = result.current.sessionsSource;
    const readsBefore = definitionReads(cloudApiFetch).length;

    act(() => push(SECOND));

    expect(result.current.mode).toBe(DesktopAppCoreMode.Cloud);
    expect(result.current.client).toBe(client);
    expect(result.current.sessionsSource).not.toBe(sessionsSource);
    expect(fieldNames(result.current.fields.data)).not.toContain(
      "Org one risk"
    );
    await waitFor(() =>
      expect(fieldNames(result.current.fields.data)).toEqual([
        "Org two estimate",
      ])
    );
    expect(definitionReads(cloudApiFetch).length).toBe(readsBefore + 1);
    const cached = client
      .getQueryCache()
      .getAll()
      .map((query) => JSON.stringify(query.state.data ?? null));
    expect(cached.some((data) => data.includes("Org one risk"))).toBe(false);
    expect(currentQueryCacheScope(client)).toBe(
      queryCacheScopeOf(SECOND.userId, SECOND.organizationId)
    );
  });
});
