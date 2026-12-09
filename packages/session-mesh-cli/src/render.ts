import { z } from "zod";
import type { MeshToolErrorCode } from "./exit-codes.js";

export type MeshOutput = {
  ok: boolean;
  operation: string;
  result?: unknown;
  complete?: boolean;
  nextCursor?: string;
  nextInboxCursor?: string;
  idempotencyKey?: string;
  error?: { code: MeshToolErrorCode; message?: string };
};

export function renderJson(output: MeshOutput): string {
  return `${escapeUnsafe(JSON.stringify(output))}\n`;
}

export function renderHuman(output: MeshOutput): {
  stdout: string;
  stderr: string;
} {
  const lines: string[] = [];
  if (output.result !== undefined) {
    renderValue(output.result, "", lines);
  }
  for (const field of [
    "complete",
    "nextCursor",
    "nextInboxCursor",
    "idempotencyKey",
  ] as const) {
    const value = output[field];
    if (value !== undefined) {
      lines.push(`${field}: ${String(value)}`);
    }
  }
  const stderr = output.error
    ? `${terminalSafe(output.error.message ?? output.error.code)}\n`
    : "";
  return {
    stdout: lines.length ? `${lines.map(terminalSafe).join("\n")}\n` : "",
    stderr,
  };
}

function renderValue(value: unknown, indent: string, lines: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (index > 0) {
        lines.push("");
      }
      renderEntry(item, indent, lines);
    });
    return;
  }
  renderEntry(value, indent, lines);
}

function renderEntry(value: unknown, indent: string, lines: string[]): void {
  if (!isRecord(value)) {
    lines.push(`${indent}${formatScalar(value)}`);
    return;
  }
  for (const [key, field] of Object.entries(value)) {
    if (isRecord(field) || (Array.isArray(field) && field.some(isRecord))) {
      lines.push(`${indent}${key}:`);
      renderValue(field, `${indent}  `, lines);
    } else {
      lines.push(`${indent}${key}: ${formatScalar(field)}`);
    }
  }
}

function formatScalar(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(formatScalar).join(", ");
  }
  return z.string().safeParse(value).success
    ? String(value)
    : JSON.stringify(value);
}

export function terminalSafe(text: string): string {
  return escapeUnsafe(text.replaceAll("\n", "\\n"));
}

const UNSAFE_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x20_2a, 0x20_2e],
  [0x20_66, 0x20_69],
];

function escapeUnsafe(text: string): string {
  let out = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    out += UNSAFE_RANGES.some(([low, high]) => code >= low && code <= high)
      ? `\\u${code.toString(16).padStart(4, "0")}`
      : character;
  }
  return out;
}

const jsonObject = z.record(z.string(), z.unknown());

function isRecord(value: unknown): value is Record<string, unknown> {
  return !Array.isArray(value) && jsonObject.safeParse(value).success;
}
