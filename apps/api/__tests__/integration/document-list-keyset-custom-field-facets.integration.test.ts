import { ArtifactType } from "@repo/api/src/types/artifact";
import { artifactStatusKey } from "@repo/api/src/types/artifact-status-keys";
import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  type ListFacetCounts,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const DOC_NAMES = ["d1", "d2", "d3", "d4", "d5"] as const;

describeIfDb("document list keyset custom-field facets (ISS-13111)", () => {
  let organizationId: string;
  const fields: Record<string, string> = {};
  const options: Record<string, string> = {};
  const users: Record<string, string> = {};
  const targets: Record<string, string> = {};
  const docs: Record<string, string> = {};

  beforeAll(async () => {
    organizationId = await createTestOrganization();
    users.ana = (await createTestUser(organizationId)).id;
    users.bo = (await createTestUser(organizationId)).id;
    for (const name of ["t1", "t2"]) {
      targets[name] = await createDocument(name, DocumentStatus.Approved);
    }
    for (const name of DOC_NAMES) {
      docs[name] = await createDocument(name, DocumentStatus.Draft);
    }
    fields.enum = await createField(CustomFieldType.Enum, "Lane", ["A", "B"]);
    fields.multi = await createField(CustomFieldType.MultiEnum, "Areas", [
      "X",
      "Y",
    ]);
    fields.people = await createField(CustomFieldType.People, "Reviewers");
    fields.reference = await createField(CustomFieldType.Reference, "Parent");
    fields.text = await createField(CustomFieldType.Text, "Code");
    fields.number = await createField(CustomFieldType.Number, "Estimate");
    fields.hidden = await createField(CustomFieldType.Enum, "Hidden", ["H"], {
      isSearchable: false,
    });
    for (const name of ["Wide A", "Wide B", "Wide C", "Wide D"]) {
      const values = Array.from(
        { length: 20 },
        (_, index) => `${name}-${index}`
      );
      fields[name] = await createField(CustomFieldType.MultiEnum, name, values);
      await setValue(fields[name], "d1", {
        multiEnumValueIds: values.map((value) => String(options[value])),
      });
    }

    await setValue(fields.enum, "d1", { enumValueId: options.A });
    await setValue(fields.enum, "d5", { enumValueId: options.B });
    await setValue(fields.multi, "d2", {
      multiEnumValueIds: [options.X, options.Y].map(String),
    });
    await setValue(fields.multi, "d4", {
      multiEnumValueIds: [String(options.Y)],
    });
    await setValue(fields.people, "d3", {
      peopleValueIds: [String(users.ana), String(users.bo)],
    });
    await setValue(fields.people, "d5", { peopleValueIds: [String(users.bo)] });
    await setValue(fields.reference, "d4", {}, String(targets.t1));
    await setValue(fields.reference, "d5", {}, String(targets.t2));
    await setValue(fields.text, "d1", { textValue: "alpha" });
    await setValue(fields.text, "d5", { textValue: "alpha" });
    await setValue(fields.text, "d2", { textValue: "" });
  });

  async function createDocument(name: string, status: DocumentStatus) {
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Document,
          subtype: DocumentType.Doc,
          status,
          name,
        },
        select: { id: true },
      })
    );
    return artifact.id;
  }

  async function createField(
    fieldType: CustomFieldType,
    name: string,
    optionNames: string[] = [],
    overrides: { isSearchable?: boolean } = {}
  ) {
    const field = await withDb((db) =>
      db.customField.create({
        data: {
          organizationId,
          name,
          fieldType,
          entityTypes: [CustomFieldEntityType.Document],
          showInTable: true,
          isSortable: true,
          isSearchable: overrides.isSearchable ?? true,
          enumOptions: {
            create: optionNames.map((option, sortOrder) => ({
              name: option,
              sortOrder,
            })),
          },
        },
        select: { id: true, enumOptions: { select: { id: true, name: true } } },
      })
    );
    for (const option of field.enumOptions) {
      options[option.name] = option.id;
    }
    return `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${field.id}`;
  }

  async function setValue(
    field: string | undefined,
    doc: string,
    value: {
      enumValueId?: string;
      multiEnumValueIds?: string[];
      peopleValueIds?: string[];
      textValue?: string;
    },
    referenceTarget?: string
  ) {
    await withDb((db) =>
      db.customFieldValue.create({
        data: {
          customFieldId: String(field).slice(
            LIST_QUERY_CUSTOM_FIELD_PREFIX.length
          ),
          organizationId,
          entityType: CustomFieldEntityType.Document,
          entityId: String(docs[doc]),
          multiEnumValueIds: [],
          peopleValueIds: [],
          ...value,
          ...(referenceTarget === undefined
            ? {}
            : {
                references: {
                  create: [{ targetArtifactId: referenceTarget }],
                },
              }),
        },
      })
    );
  }

  async function firstPage(facetFields: string[]) {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        facetFields,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            {
              field: DocumentListField.Status,
              operator: ListFilterOperator.IsAnyOf,
              values: [DocumentStatus.Draft],
            },
          ],
        },
      },
      { organizationId }
    );
    if (!read.ok) {
      return { refused: read.refused.code };
    }
    if (!("items" in read.body)) {
      throw new Error("expected a rows page");
    }
    return {
      rows: read.body.items.length,
      hasMore: read.body.hasMore,
      facets: read.body.facets,
    };
  }

  function counts(
    facets: ListFacetCounts | undefined,
    field: string | undefined
  ) {
    return new Map(
      (facets?.[String(field)]?.options ?? []).map((option) => [
        option.value,
        option.count,
      ])
    );
  }

  it("counts every requested field's values across the population, past the page", async () => {
    const page = await firstPage([
      String(fields.enum),
      String(fields.multi),
      String(fields.people),
      String(fields.reference),
      String(fields.text),
    ]);
    expect(page).toMatchObject({ rows: 2, hasMore: true });
    const facets = "facets" in page ? page.facets : undefined;
    expect(counts(facets, fields.enum)).toEqual(
      new Map([
        [options.A, 1],
        [options.B, 1],
        [null, 3],
      ])
    );
    expect(counts(facets, fields.multi)).toEqual(
      new Map([
        [options.X, 1],
        [options.Y, 2],
        [null, 3],
      ])
    );
    expect(counts(facets, fields.people)).toEqual(
      new Map([
        [users.ana, 1],
        [users.bo, 2],
        [null, 3],
      ])
    );
    expect(counts(facets, fields.reference)).toEqual(
      new Map([
        [targets.t1, 1],
        [targets.t2, 1],
        [null, 3],
      ])
    );
    expect(counts(facets, fields.text)).toEqual(
      new Map([
        ["alpha", 2],
        [null, 3],
      ])
    );
  });

  it("counts four wide multi-valued fields without a cross-product", async () => {
    const names = ["Wide A", "Wide B", "Wide C", "Wide D"];
    const page = await firstPage(names.map((name) => String(fields[name])));
    expect(page).toMatchObject({ rows: 2, hasMore: true });
    const facets = "facets" in page ? page.facets : undefined;
    for (const name of names) {
      const actual = counts(facets, fields[name]);
      expect(actual.size).toBe(21);
      expect(actual.get(String(options[`${name}-0`]))).toBe(1);
      expect(actual.get(null)).toBe(4);
    }
  });

  it("counts the status menu's keys over the population", async () => {
    const page = await firstPage([]);
    const facets = "facets" in page ? page.facets : undefined;
    const drafting = toDisplayedArtifactStatus(
      DocumentType.Doc,
      DocumentStatus.Draft
    );
    expect(counts(facets, DocumentListField.StatusKey)).toEqual(
      new Map([
        [artifactStatusKey(drafting), DOC_NAMES.length],
        [drafting.root, DOC_NAMES.length],
      ])
    );
  });

  it("counts no custom field nobody asked for or filtered on", async () => {
    const page = await firstPage([]);
    const facets = "facets" in page ? page.facets : undefined;
    expect(Object.keys(facets ?? {})).not.toContain(fields.enum);
  });

  it("matches an option together with documents that have no value", async () => {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            {
              field: String(fields.enum),
              operator: ListFilterOperator.IsAnyOf,
              values: [String(options.A)],
              includeEmpty: true,
            },
          ],
        },
      },
      { organizationId }
    );
    expect(read.ok).toBe(true);
    if (!(read.ok && "items" in read.body)) {
      return;
    }
    expect(read.body.items.map((item) => item.id).sort()).toEqual(
      [docs.d1, docs.d2, docs.d3, docs.d4, targets.t1, targets.t2].sort()
    );
  });

  it.each([
    [
      "a range field, which has no options",
      "number",
      ListQueryRefusal.UnsupportedField,
    ],
    [
      "a field that is not filterable",
      "hidden",
      ListQueryRefusal.UnsupportedOperator,
    ],
  ] as const)("refuses a facet on %s", async (_name, key, code) => {
    expect(await firstPage([String(fields[key])])).toEqual({ refused: code });
  });
});
