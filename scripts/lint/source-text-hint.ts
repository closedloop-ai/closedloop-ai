import type { SourceRule } from "./source-scanner";

const OPAQUE_ESCAPE = /\\[ux0-9]/;

const ESCAPE = /\\(\r\n|[\s\S])/g;

const LINE_TERMINATORS = new Set(["\r\n", "\n", "\r", " ", " "]);

export const TOKEN_GAP = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\n]*)*`;

export function rulesAdmittedByText(
  rules: readonly SourceRule[],
  text: string,
  file: string
): SourceRule[] {
  if (
    rules.every((rule) => rule.textHint === undefined) ||
    OPAQUE_ESCAPE.test(text)
  ) {
    return [...rules];
  }
  const folded = foldIdentityEscapes(text);
  return rules.filter(
    (rule) => rule.textHint === undefined || rule.textHint(folded, file)
  );
}

export function foldIdentityEscapes(text: string): string {
  return text.includes("\\") ? text.replace(ESCAPE, foldEscape) : text;
}

export function textMentionsAny(
  text: string,
  needles: Iterable<string>
): boolean {
  for (const needle of needles) {
    if (text.includes(needle)) {
      return true;
    }
  }
  return false;
}

export function textMentionsAtLeast(
  text: string,
  needles: Iterable<string>,
  count: number
): boolean {
  let found = 0;
  for (const needle of needles) {
    if (text.includes(needle)) {
      found += 1;
      if (found >= count) {
        return true;
      }
    }
  }
  return count <= 0;
}

export function memberNameAfterDot(names: Iterable<string>): RegExp {
  return new RegExp(String.raw`\.${TOKEN_GAP}(?:${[...names].join("|")})\b`);
}

function foldEscape(_escape: string, escaped: string): string {
  return LINE_TERMINATORS.has(escaped) ? "" : escaped;
}
