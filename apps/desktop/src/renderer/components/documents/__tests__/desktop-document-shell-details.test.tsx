import { TooltipProvider } from "@closedloop-ai/design-system/components/ui/tooltip";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  makeField,
  makeValue,
} from "@repo/app/custom-fields/lib/__tests__/custom-field-details-fixtures";
import {
  collaboratorsResponse,
  DOCUMENT_PATH,
  DocumentShellDetailsHarness,
  documentDetail,
} from "@repo/app/documents/components/__tests__/document-shell-details-fixtures";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { onlineManager } from "@tanstack/react-query";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  forceOnline,
  restoreDesktopApi,
  setupDesktopAppCoreApi,
} from "../../../shared-agent-sessions/__tests__/support/desktop-app-core-test-api";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";

const RISK = makeField("risk", CustomFieldType.Text, {
  entityTypes: [CustomFieldEntityType.Document],
  name: "Risk",
});

function respond(path: string): unknown {
  if (path.startsWith(`${DOCUMENT_PATH}/custom-field-values`)) {
    return [makeValue(RISK, { textValue: "high" })];
  }
  if (path.startsWith("/custom-fields")) {
    return [RISK];
  }
  if (path.startsWith("/artifacts/collaborators")) {
    return collaboratorsResponse();
  }
  return [];
}

let restoreOnline: (() => void) | null = null;

afterEach(() => {
  onlineManager.setOnline(true);
  restoreOnline?.();
  restoreOnline = null;
  restoreDesktopApi();
});

describe("Desktop document Details tab (ISS-12859)", () => {
  it("reads custom fields and collaborators through the cloud bridge and draws the Custom fields section", async () => {
    restoreOnline = forceOnline(true);
    const { cloudApiFetch } = setupDesktopAppCoreApi(respond);

    render(
      <NavigationProvider adapter={createMemoryNavigation().adapter}>
        <DesktopAppCoreProvider>
          <TooltipProvider>
            <DocumentShellDetailsHarness document={documentDetail()} />
          </TooltipProvider>
        </DesktopAppCoreProvider>
      </NavigationProvider>
    );

    const section = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        detailsTabGroupSelector(DetailsTabGroupId.CustomFields)
      );
      if (!element) {
        throw new Error("no Custom fields section");
      }
      return element;
    });
    expect(
      await within(section).findByRole("textbox", { name: RISK.name })
    ).toBe(await within(section).findByDisplayValue("high"));
    const paths = cloudApiFetch.mock.calls.map(([request]) => request.path);
    for (const read of [
      `${DOCUMENT_PATH}/custom-field-values`,
      "/custom-fields",
      "/artifacts/collaborators",
    ]) {
      expect(paths.some((path) => path.startsWith(read))).toBe(true);
    }
  });
});
