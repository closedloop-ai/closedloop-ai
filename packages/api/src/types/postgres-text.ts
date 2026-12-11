import type { z } from "zod";

export const NUL_CHARACTER = "\u0000";

export const LONE_SURROGATE_RE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export const PostgresTextRejection = {
  ContainsNul: "contains_nul",
  ContainsLoneSurrogate: "contains_lone_surrogate",
} as const;
export type PostgresTextRejection =
  (typeof PostgresTextRejection)[keyof typeof PostgresTextRejection];

export function containsNulCharacter(value: string): boolean {
  return value.includes(NUL_CHARACTER);
}

export function containsLoneSurrogate(value: string): boolean {
  return LONE_SURROGATE_RE.test(value);
}

export function postgresStorableTextSchema<T extends z.ZodType<string>>(
  schema: T
): T {
  return schema
    .refine(
      (value) => !containsNulCharacter(value),
      PostgresTextRejection.ContainsNul
    )
    .refine(
      (value) => !containsLoneSurrogate(value),
      PostgresTextRejection.ContainsLoneSurrogate
    );
}
