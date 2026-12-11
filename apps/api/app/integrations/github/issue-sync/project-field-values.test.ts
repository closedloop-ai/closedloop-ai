import {
  CustomFieldOptionColor,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { GitHubProjectCustomFieldType } from "@repo/api/src/types/github-issue-sync";
import { describe, expect, it } from "vitest";
import {
  nativeFieldValueToProvider,
  nativeProjectFieldDefinition,
  type ProjectFieldDefinition,
  projectFieldDefinitionFromSource,
  sourceProjectFieldValue,
  sourceProjectOptionColor,
  storedNativeFieldValue,
} from "./project-field-values";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const types = GitHubProjectCustomFieldType;
const ids = { githubA: "nativeA", githubB: "nativeB" };
function definition(
  dataType: ProjectFieldDefinition["dataType"]
): ProjectFieldDefinition {
  return { name: "Estimate", dataType, configuration: {} };
}
function raw(data: object) {
  return { __typename: "ProjectV2Field", ...data };
}

describe("GitHub Project item value conversion", () => {
  it.each([
    [types.Text, CustomFieldType.Text, { text: "" }, ""],
    [
      types.Text,
      CustomFieldType.Text,
      { text: "actual title" },
      "actual title",
    ],
    [types.Number, CustomFieldType.Number, { number: 0 }, 0],
    [types.Number, CustomFieldType.Number, { number: -2.5 }, -2.5],
    [types.Date, CustomFieldType.Date, { date: "2026-12-04" }, "2026-12-04"],
  ])(
    "round-trips %s %j without coercion",
    (dataType, fieldType, value, native) => {
      const source = sourceProjectFieldValue(
        definition(dataType),
        raw(value),
        ids
      );
      expect(source).toMatchObject({
        ok: true,
        value: { nativeValue: native, providerValue: value },
      });
      expect(nativeFieldValueToProvider(fieldType, native, ids)).toMatchObject({
        ok: true,
        value,
      });
    }
  );
  it("keeps a missing source value distinct from empty text", () => {
    expect(
      sourceProjectFieldValue(definition(types.Text), undefined, ids)
    ).toMatchObject({
      ok: true,
      value: { nativeValue: null, providerValue: null },
    });
    expect(
      nativeFieldValueToProvider(CustomFieldType.Text, null, ids)
    ).toMatchObject({ ok: true, value: null });
  });
  it("unwraps GitHub issue-field values", () => {
    expect(
      sourceProjectFieldValue(
        definition(types.Number),
        raw({
          __typename: "ProjectV2ItemIssueFieldValue",
          issueFieldValue: { number: 0 },
        }),
        ids
      )
    ).toMatchObject({
      ok: true,
      value: { nativeValue: 0, providerValue: { number: 0 } },
    });
  });
  it("maps single-select stable identities in both directions", () => {
    expect(
      sourceProjectFieldValue(
        definition(types.SingleSelect),
        raw({ optionId: "githubA" }),
        ids
      )
    ).toMatchObject({ ok: true, value: { nativeValue: "nativeA" } });
    expect(
      nativeFieldValueToProvider(CustomFieldType.Enum, "nativeA", ids)
    ).toMatchObject({ ok: true, value: { singleSelectOptionId: "githubA" } });
  });
  it("sorts multi-select provider identities and treats no selection as cleared", () => {
    expect(
      sourceProjectFieldValue(
        definition(types.MultiSelect),
        raw({ options: [{ id: "githubB" }, { id: "githubA" }] }),
        ids
      )
    ).toMatchObject({
      ok: true,
      value: {
        providerValue: { multiSelectOptionIds: ["githubA", "githubB"] },
      },
    });
    expect(
      nativeFieldValueToProvider(
        CustomFieldType.MultiEnum,
        ["nativeB", "nativeA"],
        ids
      )
    ).toMatchObject({
      ok: true,
      value: { multiSelectOptionIds: ["githubA", "githubB"] },
    });
    expect(
      nativeFieldValueToProvider(CustomFieldType.MultiEnum, [], ids)
    ).toMatchObject({ ok: true, value: null });
  });
  it("waits for native option publication rather than inventing a provider ID", () => {
    expect(
      nativeFieldValueToProvider(CustomFieldType.Enum, "unpublished", ids)
    ).toMatchObject({
      ok: false,
      error: GitHubSyncRequestReason.EnumOptionPublicationPending,
    });
    expect(
      sourceProjectFieldValue(
        definition(types.SingleSelect),
        raw({ optionId: "unknown" }),
        ids
      )
    ).toMatchObject({ ok: false, error: "source_enum_option_mapping_pending" });
  });
  it.each([
    { number: Number.NaN },
    { number: Number.POSITIVE_INFINITY },
    { number: "" },
  ])("rejects impossible numeric input at the source boundary: %j", (value) => {
    expect(
      sourceProjectFieldValue(definition(types.Number), raw(value), ids).ok
    ).toBe(false);
  });
  it("rejects an impossible calendar date", () => {
    expect(
      sourceProjectFieldValue(
        definition(types.Date),
        raw({ date: "2026-02-31" }),
        ids
      ).ok
    ).toBe(false);
  });
  it("reads numeric zero from native storage", () => {
    expect(
      storedNativeFieldValue(CustomFieldType.Number, {
        textValue: null,
        numberValue: 0,
        dateValue: null,
        enumValueId: null,
        multiEnumValueIds: [],
      })
    ).toBe(0);
  });
});

describe("GitHub Project definition mapping", () => {
  it.each([types.Iteration, "ASSIGNEES", "REPOSITORY"])(
    "keeps %s source-only",
    (dataType) => {
      expect(
        projectFieldDefinitionFromSource(raw({ name: "Source", dataType }))
      ).toMatchObject({ ok: true, value: null });
    }
  );
  it("retains source option IDs, descriptions and colors", () => {
    const options = [
      {
        id: "githubA",
        name: "Ready",
        color: "GRAY",
        description: "Human description",
      },
    ];
    expect(
      projectFieldDefinitionFromSource(
        raw({ name: "Stage", dataType: types.SingleSelect, options })
      )
    ).toMatchObject({
      ok: true,
      value: { configuration: { singleSelectOptions: options } },
    });
    expect(sourceProjectOptionColor("GRAY")).toBe(CustomFieldOptionColor.None);
    expect(sourceProjectOptionColor("BLUE")).toBe(CustomFieldOptionColor.Blue);
  });
  it("rejects existing source options without stable IDs", () => {
    expect(
      projectFieldDefinitionFromSource(
        raw({
          name: "Stage",
          dataType: types.SingleSelect,
          options: [{ name: "Ready", color: "GRAY", description: "" }],
        })
      ).ok
    ).toBe(false);
  });
  it("strips only the owned prefix and preserves source option descriptions on native edits", () => {
    const confirmed = {
      name: "Stage",
      dataType: types.SingleSelect,
      configuration: {
        singleSelectOptions: [
          {
            id: "githubA",
            name: "Ready",
            color: "BLUE",
            description: "GitHub description",
          },
        ],
      },
    };
    const field = {
      name: "Project / Stage renamed",
      fieldType: CustomFieldType.Enum,
      enumOptions: [
        {
          id: "nativeA",
          name: "Ready renamed",
          color: CustomFieldOptionColor.Blue,
          enabled: true,
          sortOrder: 0,
        },
      ],
    } as CustomFieldWithOptions;
    expect(
      nativeProjectFieldDefinition(field, "Project / ", ids, confirmed)
    ).toMatchObject({
      ok: true,
      value: {
        name: "Stage renamed",
        configuration: {
          singleSelectOptions: [
            {
              id: "githubA",
              name: "Ready renamed",
              color: "BLUE",
              description: "GitHub description",
            },
          ],
        },
      },
    });
    field.enumOptions[0].enabled = false;
    expect(
      nativeProjectFieldDefinition(field, "Project / ", ids, confirmed)
    ).toMatchObject({
      ok: false,
      error: "project_option_visibility_unsupported",
    });
  });
});
