export function toWireJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}
