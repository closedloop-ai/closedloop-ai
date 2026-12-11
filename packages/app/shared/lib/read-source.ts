import type { ReadSource } from "@repo/api/src/types/read-source";

export function withReadSource<T extends { readSource?: ReadSource }>(
  response: T,
  source: ReadSource
): T {
  return response.readSource ? response : { ...response, readSource: source };
}
