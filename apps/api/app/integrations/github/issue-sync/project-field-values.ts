import {
  CustomFieldOptionColor,
  type CustomFieldType,
  type CustomFieldWithOptions,
  CustomFieldType as NativeFieldType,
} from "@repo/api/src/types/custom-field";
import {
  GitHubProjectCustomFieldType,
  type GitHubProjectFieldConfiguration,
  type GitHubProjectFieldValue,
  gitHubProjectFieldConfigurationSchema,
  gitHubProjectFieldValueSchema,
} from "@repo/api/src/types/github-issue-sync";
import { Result } from "@repo/api/src/types/result";
import type { CustomFieldValue, Prisma } from "@repo/database";
import type { GitHubProjectSourceRecord } from "@repo/github/issue-projects";
import { z } from "zod";
import { parseJsonObject } from "@/lib/json-schema";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

export const providerDefinitionSchema = z.object({
  name: z.string().min(1),
  dataType: z.enum(GitHubProjectCustomFieldType),
  configuration: gitHubProjectFieldConfigurationSchema,
});
export type ProjectFieldDefinition = z.infer<typeof providerDefinitionSchema>;

export function projectFieldDefinitionFromSource(
  source: GitHubProjectSourceRecord
) {
  const kind = z.enum(GitHubProjectCustomFieldType).safeParse(source.dataType);
  if (!kind.success || kind.data === GitHubProjectCustomFieldType.Iteration) {
    return Result.ok<ProjectFieldDefinition | null, string>(null);
  }
  if (
    (kind.data === GitHubProjectCustomFieldType.SingleSelect ||
      kind.data === GitHubProjectCustomFieldType.MultiSelect) &&
    !Array.isArray(source.options)
  ) {
    return Result.err<ProjectFieldDefinition | null, string>(
      "invalid_source_field_definition"
    );
  }
  const configuration: GitHubProjectFieldConfiguration = {};
  if (kind.data === GitHubProjectCustomFieldType.SingleSelect) {
    configuration.singleSelectOptions =
      source.options as GitHubProjectFieldConfiguration["singleSelectOptions"];
  }
  if (kind.data === GitHubProjectCustomFieldType.MultiSelect) {
    configuration.multiSelectOptions =
      source.options as GitHubProjectFieldConfiguration["multiSelectOptions"];
  }
  const parsed = providerDefinitionSchema.safeParse({
    name: source.name,
    dataType: kind.data,
    configuration,
  });
  if (
    parsed.success &&
    definitionOptions(parsed.data).some((option) => !option.id)
  ) {
    return Result.err<ProjectFieldDefinition | null, string>(
      "invalid_source_field_definition"
    );
  }
  return parsed.success
    ? Result.ok<ProjectFieldDefinition | null, string>(parsed.data)
    : Result.err<ProjectFieldDefinition | null, string>(
        "invalid_source_field_definition"
      );
}

export function nativeTypeForProjectField(
  dataType: ProjectFieldDefinition["dataType"]
): CustomFieldType | null {
  if (dataType === GitHubProjectCustomFieldType.Text) {
    return NativeFieldType.Text;
  }
  if (dataType === GitHubProjectCustomFieldType.Number) {
    return NativeFieldType.Number;
  }
  if (dataType === GitHubProjectCustomFieldType.Date) {
    return NativeFieldType.Date;
  }
  if (dataType === GitHubProjectCustomFieldType.SingleSelect) {
    return NativeFieldType.Enum;
  }
  return dataType === GitHubProjectCustomFieldType.MultiSelect
    ? NativeFieldType.MultiEnum
    : null;
}

export function sourceProjectFieldValue(
  definition: ProjectFieldDefinition,
  raw: GitHubProjectSourceRecord | undefined,
  enumOptionIds: unknown
): Result<MappedProjectFieldValue, string> {
  if (!raw) {
    return Result.ok<
      {
        nativeValue: string | number | string[] | null;
        providerValue: GitHubProjectFieldValue | null;
      },
      string
    >({ nativeValue: null, providerValue: null });
  }
  const source =
    raw.__typename === "ProjectV2ItemIssueFieldValue"
      ? parseJsonObject(raw.issueFieldValue)
      : raw;
  if (!source) {
    return Result.err<
      {
        nativeValue: string | number | string[] | null;
        providerValue: GitHubProjectFieldValue | null;
      },
      string
    >("invalid_source_field_value");
  }
  const providerValue = sourceValue(definition.dataType, source);
  if (!providerValue.ok) {
    return providerValue;
  }
  const type = nativeTypeForProjectField(definition.dataType);
  if (!type) {
    return Result.err<
      {
        nativeValue: string | number | string[] | null;
        providerValue: GitHubProjectFieldValue | null;
      },
      string
    >("unsupported_source_field_type");
  }
  const nativeValue = providerValueToNative(providerValue.value, enumOptionIds);
  return nativeValue.ok
    ? Result.ok<MappedProjectFieldValue, string>({
        nativeValue: nativeValue.value,
        providerValue: providerValue.value,
      })
    : nativeValue;
}

export function nativeFieldValueToProvider(
  fieldType: CustomFieldType,
  rawValue: string | number | string[] | null,
  enumOptionIds: unknown
) {
  if (rawValue === null) {
    return Result.ok<GitHubProjectFieldValue | null, string>(null);
  }
  const ids = optionIdMap(enumOptionIds);
  const reversed = new Map(
    Object.entries(ids).map(([providerId, nativeId]) => [nativeId, providerId])
  );
  if (fieldType === NativeFieldType.Enum) {
    const id =
      typeof rawValue === "string" ? reversed.get(rawValue) : undefined;
    return id
      ? Result.ok<GitHubProjectFieldValue | null, string>({
          singleSelectOptionId: id,
        })
      : Result.err<GitHubProjectFieldValue | null, string>(
          GitHubSyncRequestReason.EnumOptionPublicationPending
        );
  }
  if (fieldType === NativeFieldType.MultiEnum) {
    if (!Array.isArray(rawValue)) {
      return Result.err<GitHubProjectFieldValue | null, string>(
        "invalid_native_field_value"
      );
    }
    if (!rawValue.length) {
      return Result.ok<GitHubProjectFieldValue | null, string>(null);
    }
    const mapped = rawValue.map((id) => reversed.get(id));
    if (mapped.some((id) => id === undefined)) {
      return Result.err<GitHubProjectFieldValue | null, string>(
        GitHubSyncRequestReason.EnumOptionPublicationPending
      );
    }
    return Result.ok<GitHubProjectFieldValue | null, string>({
      multiSelectOptionIds: mapped
        .filter((id): id is string => id !== undefined)
        .sort(),
    });
  }
  let value: unknown;
  if (fieldType === NativeFieldType.Text) {
    value = { text: rawValue };
  }
  if (fieldType === NativeFieldType.Number) {
    value = { number: rawValue };
  }
  if (fieldType === NativeFieldType.Date) {
    value = { date: rawValue };
  }
  const parsed = gitHubProjectFieldValueSchema.safeParse(value);
  return parsed.success
    ? Result.ok<GitHubProjectFieldValue | null, string>(parsed.data)
    : Result.err<GitHubProjectFieldValue | null, string>(
        "invalid_native_field_value"
      );
}

export function storedNativeFieldValue(
  fieldType: CustomFieldType,
  row: Pick<
    CustomFieldValue,
    | "textValue"
    | "numberValue"
    | "dateValue"
    | "enumValueId"
    | "multiEnumValueIds"
  > | null
) {
  if (!row) {
    return null;
  }
  if (fieldType === NativeFieldType.Text) {
    return row.textValue;
  }
  if (fieldType === NativeFieldType.Number) {
    return row.numberValue;
  }
  if (fieldType === NativeFieldType.Date) {
    return row.dateValue?.toISOString().slice(0, 10) ?? null;
  }
  if (fieldType === NativeFieldType.Enum) {
    return row.enumValueId;
  }
  return fieldType === NativeFieldType.MultiEnum ? row.multiEnumValueIds : null;
}

export function nativeProjectFieldDefinition(
  field: CustomFieldWithOptions,
  namePrefix: string,
  enumOptionIds: unknown,
  confirmed: unknown
) {
  const prior = providerDefinitionSchema.safeParse(confirmed);
  const dataType = providerTypeForNative(field.fieldType);
  if (!dataType) {
    return Result.err<ProjectFieldDefinition, string>(
      "unsupported_native_field_type"
    );
  }
  const configuration: GitHubProjectFieldConfiguration = {};
  if (
    field.fieldType === NativeFieldType.Enum ||
    field.fieldType === NativeFieldType.MultiEnum
  ) {
    const ids = optionIdMap(enumOptionIds);
    const reversed = new Map(
      Object.entries(ids).map(([providerId, nativeId]) => [
        nativeId,
        providerId,
      ])
    );
    const previous = prior.success ? definitionOptions(prior.data) : [];
    if (
      field.enumOptions.some(
        (option) =>
          !option.enabled &&
          previous.some((source) => source.id === reversed.get(option.id))
      )
    ) {
      return Result.err<ProjectFieldDefinition, string>(
        "project_option_visibility_unsupported"
      );
    }
    const options: NonNullable<
      GitHubProjectFieldConfiguration["singleSelectOptions"]
    > = [];
    for (const option of field.enumOptions
      .filter((row) => row.enabled)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))) {
      const id = reversed.get(option.id);
      const source = previous.find((row) => row.id === id);
      const color = nativeProjectOptionColor(option.color);
      if (!color) {
        return Result.err<ProjectFieldDefinition, string>(
          "invalid_native_option_color"
        );
      }
      options.push({
        ...(id ? { id } : {}),
        name: option.name,
        color,
        description: source?.description ?? "",
      });
    }
    if (field.fieldType === NativeFieldType.Enum) {
      configuration.singleSelectOptions = options;
    } else {
      configuration.multiSelectOptions = options;
    }
  }
  return Result.ok<ProjectFieldDefinition, string>({
    name: field.name.startsWith(namePrefix)
      ? field.name.slice(namePrefix.length)
      : field.name,
    dataType,
    configuration,
  });
}

export function definitionOptions(definition: ProjectFieldDefinition) {
  return (
    definition.configuration.singleSelectOptions ??
    definition.configuration.multiSelectOptions ??
    []
  );
}

export function sourceProjectOptionColor(color: string) {
  if (color === "GRAY") {
    return CustomFieldOptionColor.None;
  }
  const normalized = color.toLowerCase();
  return (
    Object.values(CustomFieldOptionColor).find(
      (value) => value === normalized
    ) ?? null
  );
}

function nativeProjectOptionColor(color: string) {
  if (color === CustomFieldOptionColor.None) {
    return "GRAY" as const;
  }
  const schema =
    gitHubProjectFieldConfigurationSchema.shape.singleSelectOptions.unwrap()
      .element.shape.color;
  const parsed = schema.safeParse(color.toUpperCase());
  return parsed.success ? parsed.data : null;
}

function sourceValue(
  dataType: ProjectFieldDefinition["dataType"],
  source: Record<string, unknown>
) {
  let raw: unknown;
  if (dataType === GitHubProjectCustomFieldType.Text) {
    raw = { text: source.text };
  }
  if (dataType === GitHubProjectCustomFieldType.Number) {
    raw = { number: source.number };
  }
  if (dataType === GitHubProjectCustomFieldType.Date) {
    raw = { date: source.date };
  }
  if (dataType === GitHubProjectCustomFieldType.SingleSelect) {
    raw = { singleSelectOptionId: source.optionId };
  }
  if (dataType === GitHubProjectCustomFieldType.MultiSelect) {
    const options = z
      .array(z.object({ id: z.string().min(1) }))
      .safeParse(source.options);
    if (!options.success) {
      return Result.err<GitHubProjectFieldValue | null, string>(
        "invalid_source_field_value"
      );
    }
    if (!options.data.length) {
      return Result.ok<GitHubProjectFieldValue | null, string>(null);
    }
    raw = {
      multiSelectOptionIds: options.data.map((option) => option.id).sort(),
    };
  }
  const parsed = gitHubProjectFieldValueSchema.safeParse(raw);
  return parsed.success
    ? Result.ok<GitHubProjectFieldValue | null, string>(parsed.data)
    : Result.err<GitHubProjectFieldValue | null, string>(
        "invalid_source_field_value"
      );
}

function providerValueToNative(
  value: GitHubProjectFieldValue | null,
  enumOptionIds: unknown
) {
  if (value === null) {
    return Result.ok<string | number | string[] | null, string>(null);
  }
  if ("text" in value) {
    return Result.ok<string | number | string[] | null, string>(value.text);
  }
  if ("number" in value) {
    return Result.ok<string | number | string[] | null, string>(value.number);
  }
  if ("date" in value) {
    return Result.ok<string | number | string[] | null, string>(value.date);
  }
  const ids = optionIdMap(enumOptionIds);
  let providerIds: string[] = [];
  if ("singleSelectOptionId" in value) {
    providerIds = [value.singleSelectOptionId];
  }
  if ("multiSelectOptionIds" in value) {
    providerIds = value.multiSelectOptionIds;
  }
  const nativeIds = providerIds.map((id) => ids[id]);
  if (!providerIds.length || nativeIds.some((id) => !id)) {
    return Result.err<string | number | string[] | null, string>(
      "source_enum_option_mapping_pending"
    );
  }
  const mapped = nativeIds.filter((id): id is string => Boolean(id));
  return Result.ok<string | number | string[] | null, string>(
    "singleSelectOptionId" in value ? mapped[0] : mapped
  );
}

function optionIdMap(raw: unknown) {
  const parsed = z.record(z.string(), z.string()).safeParse(raw);
  return parsed.success ? parsed.data : {};
}

function providerTypeForNative(type: CustomFieldType) {
  if (type === NativeFieldType.Text) {
    return GitHubProjectCustomFieldType.Text;
  }
  if (type === NativeFieldType.Number) {
    return GitHubProjectCustomFieldType.Number;
  }
  if (type === NativeFieldType.Date) {
    return GitHubProjectCustomFieldType.Date;
  }
  if (type === NativeFieldType.Enum) {
    return GitHubProjectCustomFieldType.SingleSelect;
  }
  return type === NativeFieldType.MultiEnum
    ? GitHubProjectCustomFieldType.MultiSelect
    : null;
}

export function json(value: object): Prisma.JsonObject {
  return JSON.parse(JSON.stringify(value));
}
export function jsonValue(value: unknown): Prisma.JsonValue {
  return JSON.parse(JSON.stringify(value));
}

export type MappedProjectFieldValue = {
  nativeValue: string | number | string[] | null;
  providerValue: GitHubProjectFieldValue | null;
};
