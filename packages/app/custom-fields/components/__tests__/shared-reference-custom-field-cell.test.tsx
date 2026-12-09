import { ArtifactType } from "@repo/api/src/types/artifact";
import type {
  CustomFieldReferenceSearchResponse,
  CustomFieldReferenceTarget,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { CUSTOM_FIELD_VALUE_CLEAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/custom-field-feature-flags";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SharedReferenceCustomFieldCell } from "../shared-reference-custom-field-cell";

afterEach(cleanup);

const OWNER_ID = "entity-owner";
const EDIT_LINKS = /Edit Links for Row one/;
const SECOND_SESSION = /Second session/;
const LINKS_FOR_ROW = /Links for Row one/;

function target(
  id: string,
  slug: string | null,
  name: string
): CustomFieldReferenceTarget {
  return {
    artifactType: ArtifactType.Session,
    id,
    name,
    slug,
    status: SESSION_STATUS.ACTIVE,
    subtype: null,
  };
}

const FIRST = target("t-1", "SES-1", "First session");
const SECOND = target("t-2", "SES-2", "Second session");
const NO_SLUG = target("t-3", null, "Unslugged session");

function field(fieldType: CustomFieldType): CustomFieldWithOptions {
  return {
    createdAt: new Date("2026-08-25T12:00:00.000Z"),
    createdById: "user-1",
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    description: null,
    entityTypes: [CustomFieldEntityType.Session],
    enumOptions: [],
    fieldType,
    id: "field-links",
    isGlobalToOrg: false,
    isSearchable: false,
    isSortable: true,
    name: "Links",
    numberFormat: null,
    organizationId: "org-1",
    precision: null,
    referenceTargetSources: [ReferenceTargetSource.Session],
    showInTable: true,
    updatedAt: new Date("2026-08-25T12:00:00.000Z"),
  };
}

function stored(
  referenceValues: CustomFieldReferenceTarget[]
): CustomFieldValueDetail {
  return {
    customFieldId: "field-links",
    dateValue: null,
    displayValue: null,
    entityId: OWNER_ID,
    enumValue: null,
    fieldType: CustomFieldType.Reference,
    id: "value-1",
    multiEnumValues: [],
    name: "Links",
    numberValue: null,
    peopleValues: [],
    referenceValues,
    showInTable: true,
    textValue: null,
  };
}

function withFlags(node: ReactElement, flags: string[] = []) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: flags })}
    >
      {node}
    </FeatureFlagAdapterProvider>
  );
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("SharedReferenceCustomFieldCell", () => {
  it("names a stored target by slug, falling back to its name", () => {
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.ReferenceMulti)}
        itemLabel="Row one"
        onValueChange={vi.fn()}
        ownerEntityId={OWNER_ID}
        value={stored([FIRST, NO_SLUG])}
      />
    );
    expect(screen.getByText("SES-1")).toBeTruthy();
    expect(screen.getByText("Unslugged session")).toBeTruthy();
  });

  it("does not offer Clear for a single reference with the clear gate off", () => {
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.Reference)}
        itemLabel="Row one"
        onValueChange={vi.fn()}
        options={[FIRST]}
        ownerEntityId={OWNER_ID}
        value={stored([FIRST])}
      />
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit Links for Row one, currently SES-1",
      })
    );
    expect(screen.queryByRole("button", { name: "Clear Links" })).toBeNull();
  });

  it("never offers Clear for a multi reference, and commits the whole set behind Done", async () => {
    const onValueChange = vi.fn(() => Promise.resolve());
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.ReferenceMulti)}
        itemLabel="Row one"
        onValueChange={onValueChange}
        options={[FIRST, SECOND]}
        ownerEntityId={OWNER_ID}
        value={stored([FIRST])}
      />,
      [CUSTOM_FIELD_VALUE_CLEAR_FEATURE_FLAG_KEY]
    );
    fireEvent.click(screen.getByRole("button", { name: EDIT_LINKS }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).queryByRole("button", { name: "Clear Links" })
    ).toBeNull();
    fireEvent.click(
      within(dialog).getByRole("option", { name: SECOND_SESSION })
    );
    await settle();
    await waitFor(() =>
      expect(onValueChange).toHaveBeenCalledWith([FIRST.id, SECOND.id])
    );
    expect(within(dialog).getByText("2 selected")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("commits a single pick as its id", async () => {
    const onValueChange = vi.fn(() => Promise.resolve());
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.Reference)}
        itemLabel="Row one"
        onValueChange={onValueChange}
        options={[FIRST, SECOND]}
        ownerEntityId={OWNER_ID}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: LINKS_FOR_ROW }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("option", {
        name: SECOND_SESSION,
      })
    );
    await settle();
    expect(onValueChange).toHaveBeenCalledWith(SECOND.id);
  });

  it("shows the search status when there is nothing to offer", () => {
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.Reference)}
        itemLabel="Row one"
        onValueChange={vi.fn()}
        ownerEntityId={OWNER_ID}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: LINKS_FOR_ROW }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryAllByRole("option")).toHaveLength(0);
    expect(within(dialog).getByRole("status").textContent).toBe(
      "No references available"
    );
  });

  it("excludes the owner from server results while offering other targets", async () => {
    const owner = target(OWNER_ID, "SES-OWNER", "Owner session");
    const loadOptions = vi.fn(() =>
      Promise.resolve({ hasMore: false, targets: [owner, FIRST, SECOND] })
    );
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.Reference)}
        itemLabel="Row one"
        loadOptions={loadOptions}
        onValueChange={vi.fn()}
        ownerEntityId={OWNER_ID}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: LINKS_FOR_ROW }));
    const results = within(screen.getByRole("dialog"));
    expect(await results.findByText("SES-1")).toBeVisible();
    expect(results.getByText("SES-2")).toBeVisible();
    expect(results.queryByText("SES-OWNER")).toBeNull();
    expect(loadOptions).toHaveBeenCalledExactlyOnceWith("");
  });

  it.each([CustomFieldType.Reference, CustomFieldType.ReferenceMulti])(
    "excludes the owner from the %s static picker",
    (fieldType) => {
      const owner = target(OWNER_ID, "SES-OWNER", "Owner session");
      withFlags(
        <SharedReferenceCustomFieldCell
          field={field(fieldType)}
          itemLabel="Row one"
          onValueChange={vi.fn()}
          options={[owner, FIRST]}
          ownerEntityId={OWNER_ID}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: LINKS_FOR_ROW }));
      const results = within(screen.getByRole("dialog"));
      expect(results.getByText("SES-1")).toBeVisible();
      expect(results.queryByText("SES-OWNER")).toBeNull();
    }
  );

  it("offers Retry on a failed server load and shows the empty result", async () => {
    const loadOptions = vi
      .fn<(query: string) => Promise<CustomFieldReferenceSearchResponse>>()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({ hasMore: false, targets: [] });
    withFlags(
      <SharedReferenceCustomFieldCell
        field={field(CustomFieldType.Reference)}
        itemLabel="Row one"
        loadOptions={loadOptions}
        onValueChange={vi.fn()}
        ownerEntityId={OWNER_ID}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: LINKS_FOR_ROW }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't load references."
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "No references available"
      )
    );
    expect(loadOptions.mock.calls).toEqual([[""], [""]]);
  });
});
