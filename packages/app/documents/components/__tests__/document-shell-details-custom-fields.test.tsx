import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  CustomFieldEntityType,
  CustomFieldType,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import {
  type DocumentDetail,
  DocumentType,
} from "@repo/api/src/types/document";
import { makeField } from "@repo/app/custom-fields/lib/__tests__/custom-field-details-fixtures";
import {
  customFieldDetailsFields,
  customFieldDetailsRoutes,
} from "@repo/app/custom-fields/lib/__tests__/custom-field-details-host-routes";
import { customFieldsSection } from "@repo/app/custom-fields/lib/__tests__/custom-field-details-host-suite";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  collaboratorsRoute,
  DOCUMENT_PATH,
  DocumentShellDetailsHarness,
  documentDetail,
  OTHER_PROJECT,
  OTHER_PROJECT_OPTION,
  PROJECT,
  pickerRoutes,
} from "./document-shell-details-fixtures";

const RELATED = makeField("related", CustomFieldType.Reference, {
  entityTypes: [CustomFieldEntityType.Document],
  name: "Related",
  referenceTargetSources: [ReferenceTargetSource.Artifact],
});

function setup({
  active = true,
  document = documentDetail(),
  refuseLabels = false,
}: {
  active?: boolean;
  document?: DocumentDetail;
  refuseLabels?: boolean;
} = {}) {
  const { definitions, labels, values } = customFieldDetailsFields(
    CustomFieldEntityType.Document
  );
  const api = customFieldDetailsRoutes({
    definitions: [...definitions, RELATED],
    entityBodyWrites: true,
    entityPath: DOCUMENT_PATH,
    refuse: refuseLabels ? labels : undefined,
    values,
  });
  const moves: unknown[] = [];
  const routes: FixtureRoute[] = [
    ...api.routes,
    collaboratorsRoute(),
    ...pickerRoutes,
    {
      method: "POST",
      path: "/artifact-links/batch-move",
      respond: ({ body }) => {
        moves.push(body);
        return { movedArtifacts: [] };
      },
    },
  ];
  const tree = (shown: boolean) => (
    <AppCoreStoryProviders apiRoutes={routes}>
      <TooltipProvider>
        <DocumentShellDetailsHarness active={shown} document={document} />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
  const view = render(tree(active));
  return {
    ...api,
    moves,
    setActive: (shown: boolean) => view.rerender(tree(shown)),
    title: document.title,
  };
}

async function textbox(name: string) {
  return await within(await waitFor(customFieldsSection)).findByRole(
    "textbox",
    { name }
  );
}

describe("document Details custom fields (ISS-12859 Req 5)", () => {
  it.each([DocumentType.Doc, DocumentType.Feature])(
    "draws the custom-field rows on a %s from its values read",
    async (type) => {
      const api = setup({ document: documentDetail({ type }) });

      expect(await textbox("Risk")).toHaveValue("high");
      expect(api.requests).toContainEqual({
        body: undefined,
        method: "GET",
        path: `${DOCUMENT_PATH}/custom-field-values`,
      });
    }
  );

  it("draws an editor for a Reference field", async () => {
    const { title } = setup();

    expect(
      await within(await waitFor(customFieldsSection)).findByRole("button", {
        name: `Set Related for ${title}`,
      })
    ).toBeInTheDocument();
  });

  it("writes a value in the document's own PUT body", async () => {
    const api = setup();
    const input = await textbox("Risk");

    await userEvent.clear(input);
    await userEvent.type(input, "low");
    await userEvent.tab();

    await waitFor(() =>
      expect(api.writes()).toEqual([
        {
          body: {
            customFields: { risk: "low" },
            surface: ArtifactStatusEditSurface.Detail,
          },
          method: "PUT",
          path: DOCUMENT_PATH,
        },
      ])
    );
  });

  it("puts the confirmed value back after a refused write", async () => {
    const api = setup({ refuseLabels: true });
    const { title } = api;
    await waitFor(customFieldsSection);

    await userEvent.click(
      await screen.findByRole("button", { name: `Set Labels for ${title}` })
    );
    await userEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "Alpha" })
    );
    await waitFor(() =>
      expect(
        screen.getByRole("menuitemcheckbox", { name: "Alpha" })
      ).toHaveAttribute("aria-checked", "true")
    );
    api.release();

    await waitFor(() =>
      expect(
        screen.getByRole("menuitemcheckbox", { name: "Alpha" })
      ).toHaveAttribute("aria-checked", "false")
    );
  });

  it("reads nothing while the Details tab is hidden", async () => {
    const api = setup({ active: false });

    expect(
      await screen.findByRole("group", { name: "Name" })
    ).toBeInTheDocument();
    expect(
      document.querySelector(
        detailsTabGroupSelector(DetailsTabGroupId.CustomFields)
      )
    ).toBeNull();
    expect(api.requests).toEqual([]);
  });

  it("keeps an unsaved draft when the tab is hidden and shown again", async () => {
    const { setActive } = setup();
    const input = await textbox("Risk");
    await userEvent.clear(input);
    await userEvent.type(input, "draft");

    setActive(false);
    setActive(true);

    expect(await textbox("Risk")).toBe(input);
    expect(input).toHaveValue("draft");
  });

  it("keeps the values after the document moves to another project", async () => {
    const api = setup({
      document: documentDetail({ project: PROJECT, projectId: PROJECT.id }),
    });
    expect(await textbox("Risk")).toHaveValue("high");
    const user = userEvent.setup();

    await user.click(
      within(
        document.querySelector<HTMLElement>(
          `[data-details-field="${DetailsFieldId.Project}"]`
        ) ?? document.body
      ).getByRole("combobox")
    );
    await user.click(
      await screen.findByRole("option", { name: OTHER_PROJECT_OPTION })
    );

    await waitFor(() =>
      expect(api.moves).toEqual([
        expect.objectContaining({ targetProjectId: OTHER_PROJECT.id }),
      ])
    );
    expect(await textbox("Risk")).toHaveValue("high");
  });
});
