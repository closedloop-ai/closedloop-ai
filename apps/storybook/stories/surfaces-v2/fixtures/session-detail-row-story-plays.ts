import type { ArtifactLinkEndpoint } from "@repo/api/src/types/artifact";
import { DOCUMENT_ROUTE_PREFIX } from "@repo/api/src/types/document";
import { expect, within } from "storybook/test";
import { LIVE_ORG_SLUG } from "../live-route";

export function expectSessionDetailRow(label: string, value: string | RegExp) {
  return async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const row = await within(canvasElement).findByRole("group", {
      name: label,
    });
    await expect(row).toHaveTextContent(value);
  };
}

export function expectSessionDetailRowAbsent(label: string) {
  return async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Session details")).toBeVisible();
    await expect(canvas.queryByRole("group", { name: label })).toBeNull();
  };
}

export const reportedCostPair =
  /\$1,438\.84\s*ClosedLoop estimate\s*\$1,502\.10\s*Claude reported/;

export function expectSessionDocumentLinks(
  documents: readonly ArtifactLinkEndpoint[]
) {
  return async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement);
    for (const endpoint of documents) {
      const link = await canvas.findByRole("link", {
        name: new RegExp(endpoint.slug ?? endpoint.id),
      });
      await expect(link).toHaveAttribute(
        "href",
        `/${LIVE_ORG_SLUG}/${DOCUMENT_ROUTE_PREFIX}/${endpoint.slug}`
      );
    }
  };
}
