import { readdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export type JsonSchema = {
  type?: string;
  enum?: unknown[];
  const?: unknown;
  not?: JsonSchema;
  oneOf?: JsonSchema[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  maxProperties?: number;
  additionalProperties?: boolean | JsonSchema;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  $ref?: string;
};

export type Operation = {
  operationId?: string;
  security?: unknown[];
  requestBody?: {
    content: Record<string, { schema: JsonSchema; example?: unknown }>;
  };
  responses?: Record<
    string,
    {
      description?: string;
      content?: Record<string, { schema: JsonSchema }>;
    }
  >;
};

const SCHEMA_REF_PATTERN = /#\/components\/schemas\/[A-Za-z0-9_]+/g;
const CATCH_ALL_PREFIX = /^\.\.\.?/;

export function collectShippedV2Routes(
  directory: string,
  urlPrefix = ""
): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const childUrl = urlPrefix + urlSegment(entry.name);
    const childPath = path.join(directory, entry.name);
    if (entry.name === "v2" && readdirSync(childPath).includes("route.ts")) {
      routes.push(childUrl);
    }
    routes.push(...collectShippedV2Routes(childPath, childUrl));
  }
  return routes;
}

export function acceptedProperties(schema: {
  shape: Record<string, unknown>;
}): string[] {
  return Object.keys(schema.shape).sort();
}

export function enforcedArrayBound(
  schema: { shape: Record<string, z.ZodType> },
  field: string
): { minItems?: number; maxItems?: number } {
  return z.toJSONSchema(member(schema, field));
}

export function enforcedVocabulary(
  schema: { shape: Record<string, z.ZodType> },
  field: string
): readonly string[] {
  const converted: { const?: unknown; enum?: unknown[] } = z.toJSONSchema(
    member(schema, field)
  );
  const accepted =
    converted.enum ??
    (converted.const === undefined ? undefined : [converted.const]);
  if (!accepted) {
    throw new Error(
      `the validator's \`${field}\` member accepts no closed vocabulary, so the spec has nothing to agree with`
    );
  }
  return accepted.map(String);
}

const KEY_CAP_ISSUE = z.object({
  code: z.literal(z.ZodIssueCode.too_big),
  maximum: z.number(),
  path: z.array(z.string()),
});

export function reportedKeyCap(
  result: { error?: { issues: readonly unknown[] } },
  field: string
): number | undefined {
  for (const issue of result.error?.issues ?? []) {
    const reported = KEY_CAP_ISSUE.safeParse(issue);
    if (reported.success && reported.data.path.join(".") === field) {
      return reported.data.maximum;
    }
  }
  return undefined;
}

export function operationWithResolvedSchemas(
  operation: Operation,
  schemas: Record<string, JsonSchema>
): string {
  const resolved = new Map<string, JsonSchema>();
  const pending = schemaRefNames(operation);
  while (pending.length > 0) {
    const name = pending.pop() as string;
    const schema = schemas[name];
    if (!schema || resolved.has(name)) {
      continue;
    }
    resolved.set(name, schema);
    pending.push(...schemaRefNames(schema));
  }
  return JSON.stringify([operation, Object.fromEntries(resolved)]);
}

export function schemaRefNames(value: unknown): string[] {
  const refs = JSON.stringify(value).match(SCHEMA_REF_PATTERN) ?? [];
  return refs.map((ref) => ref.split("/").pop() as string);
}

export function reachableSchemaNames(
  value: unknown,
  schemas: Record<string, JsonSchema>
): string[] {
  const seen = new Set<string>();
  const pending = schemaRefNames(value);
  while (pending.length > 0) {
    const name = pending.pop() as string;
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const schema = schemas[name];
    if (schema) {
      pending.push(...schemaRefNames(schema));
    }
  }
  return [...seen];
}

export function sharedAndUnionKeys(objects: readonly object[]): {
  shared: string[];
  union: string[];
} {
  const keySets = objects.map((item) => Object.keys(item));
  const union = [...new Set(keySets.flat())].sort();
  return {
    shared: union.filter((key) => keySets.every((keys) => keys.includes(key))),
    union,
  };
}

function member(
  schema: { shape: Record<string, z.ZodType> },
  field: string
): z.ZodType {
  const found = schema.shape[field];
  if (!found) {
    throw new Error(`no validator member accepts the documented \`${field}\``);
  }
  return found;
}

function urlSegment(name: string): string {
  if (name.startsWith("(") && name.endsWith(")")) {
    return "";
  }
  if (name.startsWith("[") && name.endsWith("]")) {
    return `/{${name.slice(1, -1).replace(CATCH_ALL_PREFIX, "")}}`;
  }
  return `/${name}`;
}
