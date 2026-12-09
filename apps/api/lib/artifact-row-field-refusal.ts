import {
  type ArtifactRowFieldMutationError,
  unsupportedRowFieldRefusal,
} from "@repo/api/src/types/artifact-row-field-edit";
import { z } from "zod";
import { formatZodErrors } from "@/lib/route-utils";
import { isRecord } from "@/lib/type-guards";

const NO_KEYS_BODY = z.strictObject({});

export function unsupportedRowFieldError(
  rawBody: unknown,
  rowFieldEdit: Readonly<Record<string, string>>,
  writableFields: readonly string[]
): ArtifactRowFieldMutationError | null {
  if (!isRecord(rawBody)) {
    return null;
  }
  const unsupported = Object.entries(rowFieldEdit).filter(
    ([key]) => Object.hasOwn(rawBody, key) && !writableFields.includes(key)
  );
  if (unsupported.length === 0) {
    return null;
  }
  const unsupportedFields = unsupported.map(([key]) => key);
  const useFields: Record<string, string> = {};
  for (const [key, edit] of unsupported) {
    if (writableFields.includes(edit)) {
      useFields[key] = edit;
    }
  }
  return unsupportedRowFieldRefusal(
    unrecognizedKeysMessage(unsupportedFields),
    {
      unsupportedFields,
      writableFields: [...writableFields],
      ...(Object.keys(useFields).length > 0 ? { useFields } : {}),
    }
  );
}

function unrecognizedKeysMessage(keys: readonly string[]): string {
  const result = NO_KEYS_BODY.safeParse(
    Object.fromEntries(keys.map((key) => [key, null]))
  );
  return result.success ? "" : formatZodErrors(result.error.issues);
}
