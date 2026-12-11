import { z } from "zod";

export const ReadSource = {
  Local: "local",
  Cloud: "cloud",
  Fallback: "fallback",
} as const;
export type ReadSource = (typeof ReadSource)[keyof typeof ReadSource];

export const readSourceValues = Object.values(ReadSource) as [
  ReadSource,
  ...ReadSource[],
];

export const readSourceSchema = z.enum(readSourceValues);

export function isReadSource(value: unknown): value is ReadSource {
  return (
    typeof value === "string" &&
    (readSourceValues as readonly string[]).includes(value)
  );
}
