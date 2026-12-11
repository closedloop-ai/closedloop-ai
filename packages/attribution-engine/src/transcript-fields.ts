import { z } from "zod";
import type { Position } from "./model.ts";

const dictionary = z.record(z.string(), z.unknown());
const list = z.array(z.unknown());
const string = z.string();
const bool = z.boolean();
const count = z.number().int().nonnegative();

export const envelope = z
  .looseObject({ type: z.string() })
  .transform(({ type, ...fields }) => ({ type, fields }));

export function object(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) {
    return {};
  }
  return dictionary.safeParse(value).data ?? {};
}

export function items(value: unknown): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  return list.safeParse(value).data ?? [];
}

export function str(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return;
  }
  const text = string.safeParse(value).data;
  return text?.length ? text : undefined;
}

export function flag(value: unknown): boolean | undefined {
  if (value === undefined || value === null) {
    return;
  }
  return bool.safeParse(value).data;
}

export function integer(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return;
  }
  return count.safeParse(value).data;
}

export function decode(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function structure(value: unknown): Record<string, unknown> {
  const raw = str(value);
  return object(raw === undefined ? value : decode(raw));
}

export function textContent(value: unknown): string {
  const raw = str(value);
  if (raw !== undefined) {
    return raw;
  }
  return items(value)
    .map((item) => str(object(item).text) ?? "")
    .join("\n");
}

export function location(
  fields: Record<string, unknown>,
  line: number,
  cwd?: string
): Position {
  const stamp = str(fields.timestamp);
  return {
    cwd: str(fields.cwd) ?? cwd,
    line,
    ordinal: integer(fields.ordinal),
    time: stamp && Number.isFinite(Date.parse(stamp)) ? stamp : undefined,
  };
}
