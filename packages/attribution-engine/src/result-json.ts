import { z } from "zod";
import { decode, object } from "./transcript-fields.ts";

export function resultJson(text: string): {
  row: Record<string, unknown>;
  repeatedKeys: boolean;
} {
  const decoded = decode(text);
  const repeatedKeys = decoded !== undefined && hasRepeatedKeys(text);
  return { row: repeatedKeys ? {} : object(decoded), repeatedKeys };
}

function hasRepeatedKeys(text: string): boolean {
  const stack: (Set<string> | null)[] = [];
  for (let cursor = 0; cursor < text.length; cursor += 1) {
    switch (text[cursor]) {
      case "{":
        stack.push(new Set());
        break;
      case "[":
        stack.push(null);
        break;
      case "]":
      case "}":
        stack.pop();
        break;
      case '"': {
        const end = stringEnd(text, cursor + 1);
        const scope = stack.at(-1);
        if (scope && repeatedMember(text, cursor, end, scope)) {
          return true;
        }
        cursor = end;
        break;
      }
      default:
        break;
    }
  }
  return false;
}

function stringEnd(text: string, start: number): number {
  for (let cursor = start; cursor < text.length; cursor += 1) {
    const char = text[cursor];
    if (char === "\\") {
      cursor += 1;
    } else if (char === '"') {
      return cursor;
    }
  }
  return text.length;
}

function repeatedMember(
  text: string,
  start: number,
  end: number,
  seen: Set<string>
): boolean {
  let after = end + 1;
  while (jsonSpace.test(text[after] ?? "")) {
    after += 1;
  }
  if (text[after] !== ":") {
    return false;
  }
  const key = memberName.safeParse(decode(text.slice(start, end + 1))).data;
  if (key === undefined) {
    return false;
  }
  const repeated = seen.has(key);
  seen.add(key);
  return repeated;
}

const jsonSpace = /[ \t\r\n]/;
const memberName = z.string();
