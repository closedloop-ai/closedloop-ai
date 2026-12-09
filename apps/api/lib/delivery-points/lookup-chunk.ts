export const LOOKUP_CHUNK = 200;

export function* chunked<T>(values: readonly T[]): Generator<T[]> {
  for (let index = 0; index < values.length; index += LOOKUP_CHUNK) {
    yield values.slice(index, index + LOOKUP_CHUNK);
  }
}
