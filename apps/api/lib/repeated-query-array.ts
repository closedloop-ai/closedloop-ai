import { z } from "zod";

export function repeatedQueryArray<T extends z.ZodTypeAny>(
  element: T,
  max: number
) {
  return normalizedArray(element, max).optional();
}

export function repeatedQueryArrayOrEmpty<T extends z.ZodTypeAny>(
  element: T,
  max: number
) {
  return normalizedArray(element, max).default([]);
}

function normalizedArray<T extends z.ZodTypeAny>(element: T, max: number) {
  return z.preprocess(
    (value) => (Array.isArray(value) ? [...new Set(value)] : [value]),
    z.array(element).max(max)
  );
}
