import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, type Page } from "@playwright/test";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract.ts";
import type {
  CustomFieldEntityType,
  CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model.ts";
import {
  DETAILS_FIELD,
  detailsCustomFieldDefinitions,
  detailsCustomFieldValues,
  storeValue,
} from "../../../../../e2e/helpers/details-custom-fields-data";
import { escapeRegExp } from "../../../../../e2e/helpers/group-sections.ts";
import { DesktopAuthStatus } from "../../../src/shared/contracts.js";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  writeApiResult,
} from "./branch-details-authenticated-cloud";
import { gotoHash } from "./desktop-app";

export type DetailsCustomFieldCloudWrite = { body: unknown; fieldId: string };

export function detailsCustomFieldCloudRoutes(options: {
  entityId: string;
  entityType: CustomFieldEntityType;
  segment: string;
}) {
  const definitions = detailsCustomFieldDefinitions(options.entityType);
  const valuesPath = `/${options.segment}/${options.entityId}/custom-field-values`;
  let values: CustomFieldValueDetail[] = detailsCustomFieldValues(
    options.entityId,
    definitions
  );
  const writes: DetailsCustomFieldCloudWrite[] = [];

  const route = (
    request: IncomingMessage,
    response: ServerResponse
  ): boolean => {
    const pathname = URL.parse(
      `${REQUEST_ORIGIN}${request.url ?? "/"}`
    )?.pathname;
    const field = definitions.find(
      (definition) => pathname === `${valuesPath}/${definition.id}`
    );
    const isRead =
      request.method === "GET" &&
      (pathname === "/custom-fields" || pathname === valuesPath);
    const isWrite = request.method === "PUT" && field !== undefined;
    if (!(isRead || isWrite)) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (!(isWrite && field)) {
      writeApiResult(response, pathname === valuesPath ? values : definitions);
      return true;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      writes.push({ body, fieldId: field.id });
      const value =
        typeof body === "object" && body !== null && "value" in body
          ? body.value
          : undefined;
      values = storeValue(values, field, value, options.entityId);
      writeApiResult(response, { deleted: true });
    });
    return true;
  };

  return { route, writes };
}

const REQUEST_ORIGIN = "http://127.0.0.1";

const MOUNT_TIMEOUT_MS = 30_000;

export function customFieldsSection(page: Page) {
  return page.locator(detailsTabGroupSelector(DetailsTabGroupId.CustomFields));
}

export async function expectCloudCustomFieldEditsSave(
  page: Page,
  options: {
    detailsHash: string;
    itemLabel: string;
    writes: readonly DetailsCustomFieldCloudWrite[];
  }
): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.desktopApi.getDesktopAuthState()))
    .toMatchObject({
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      status: DesktopAuthStatus.Authenticated,
      userId: AUTHENTICATED_USER_ID,
    });
  await gotoHash(page, options.detailsHash);

  const section = customFieldsSection(page);
  await expect(section).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  const risk = section.getByRole("textbox", { exact: true, name: "Risk" });
  await expect(risk).toHaveValue("high");
  await expect(
    section.getByRole("textbox", { exact: true, name: "Notes" })
  ).toHaveValue("");

  await risk.fill("low");
  await risk.press("Tab");
  await expect
    .poll(() => options.writes)
    .toEqual([
      {
        body: { value: "low", surface: ArtifactStatusEditSurface.Detail },
        fieldId: DETAILS_FIELD.risk,
      },
    ]);

  // The shared choice cell names its trigger "<field> for <row>" with a verb
  // that changes once a value is picked.
  const labels = section.getByRole("button", {
    name: new RegExp(
      String.raw`\bLabels for ${escapeRegExp(options.itemLabel)}(?:,|$)`
    ),
  });
  await labels.click();
  await page
    .getByRole("menuitemcheckbox", { exact: true, name: "Alpha" })
    .click();
  await expect
    .poll(() => options.writes)
    .toEqual([
      {
        body: { value: "low", surface: ArtifactStatusEditSurface.Detail },
        fieldId: DETAILS_FIELD.risk,
      },
      {
        body: {
          value: ["alpha"],
          surface: ArtifactStatusEditSurface.Detail,
        },
        fieldId: DETAILS_FIELD.labels,
      },
    ]);
  await expect(page.getByRole("menu")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(labels).not.toContainText(OVERFLOW_COUNT);
}

const OVERFLOW_COUNT = /\+\d/;
