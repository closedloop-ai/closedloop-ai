import type { Page, Route } from "@playwright/test";
import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import { success } from "./mock-users";

export const CUSTOM_FIELD_COLLECTION_ROUTE = /\/custom-fields$/;

export async function rejectUnlessMethod(
  route: Route,
  method: "POST" | "PUT"
): Promise<boolean> {
  const actual = route.request().method();
  if (actual === method) {
    return false;
  }
  await fulfillMethodNotAllowed(route, method);
  return true;
}

async function fulfillMethodNotAllowed(
  route: Route,
  expected: string
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify({
      error: `Mock expected ${expected}, received ${route.request().method()}`,
    }),
    contentType: "application/json",
    status: 405,
  });
}

export async function fulfillCustomFieldRead(
  route: Route,
  data: unknown
): Promise<void> {
  await route.fulfill({
    body: JSON.stringify(success(data)),
    contentType: "application/json",
    status: 200,
  });
}

export async function installCustomFieldCollectionRead(
  page: Page,
  fields: readonly CustomFieldWithOptions[]
): Promise<void> {
  await page.route(CUSTOM_FIELD_COLLECTION_ROUTE, async (route) => {
    if (route.request().method() === "GET") {
      await fulfillCustomFieldRead(route, fields);
      return;
    }
    await fulfillMethodNotAllowed(route, "GET");
  });
}

export function buildCustomField(
  input: Pick<
    CustomFieldWithOptions,
    "entityTypes" | "fieldType" | "id" | "name" | "showInTable"
  > &
    Partial<CustomFieldWithOptions>
): CustomFieldWithOptions {
  const timestamp = new Date("2026-08-28T00:00:00.000Z");
  return {
    id: input.id,
    organizationId: "org-1",
    name: input.name,
    description: input.description ?? null,
    fieldType: input.fieldType,
    createdById: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    precision: input.precision ?? null,
    numberFormat: input.numberFormat ?? null,
    currencyCode: input.currencyCode ?? null,
    customLabel: input.customLabel ?? null,
    customLabelPosition: input.customLabelPosition ?? null,
    isGlobalToOrg: true,
    entityTypes: input.entityTypes,
    referenceTargetSources: input.referenceTargetSources ?? [],
    showInTable: input.showInTable,
    isSearchable: input.isSearchable ?? false,
    isSortable: input.isSortable ?? false,
    enumOptions: input.enumOptions ?? [],
  };
}
