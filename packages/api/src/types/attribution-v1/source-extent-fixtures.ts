import { parseExactJson } from "./exact-json.ts";

export const extentFixture = {
  plain: ['{"record":1}\n{"record":2}\n'],
  split: ['{"record":1}\n', '{"record":2}\n'],
  unread: ['{"record":1}\n', '{"record":2}\n{"record":'],
  completeUnterminated: ['{"record":1}\n', '{"record":2}'],
  consumedBytes: 26,
  unreadBytes: 10,
} as const;

export function fixturePartExtent(bytes: Uint8Array): {
  consumedBytes: number;
  unreadBytes: number;
} {
  const lineEnd = bytes.lastIndexOf(10) + 1;
  try {
    const tail = parseExactJson(bytes.subarray(lineEnd));
    if (tail !== null && typeof tail === "object" && tail.kind === "object") {
      return { consumedBytes: bytes.length, unreadBytes: 0 };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) {
      throw error;
    }
  }
  return { consumedBytes: lineEnd, unreadBytes: bytes.length - lineEnd };
}
