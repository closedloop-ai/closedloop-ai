import type { DbHostAgentDatabase } from "../sqlite.js";
import type { DbHostClient } from "./db-host-client.js";

function noop(): void {}

const NON_OP_PROPS = new Set([
  "then",
  "catch",
  "finally",
  "bind",
  "call",
  "apply",
]);

const ABSENT_OP_PATHS = new Set(["syncSource.close"]);

export function createDbHostAgentDatabase(
  client: DbHostClient
): DbHostAgentDatabase {
  const build = (path: string): unknown =>
    new Proxy(noop, {
      get(_target, prop) {
        if (typeof prop !== "string" || NON_OP_PROPS.has(prop)) {
          return undefined;
        }
        if (path === "") {
          if (prop === "backend") {
            return "sqlite";
          }
          if (prop === "connection") {
            return null;
          }
        }
        const nextPath = path === "" ? prop : `${path}.${prop}`;
        if (ABSENT_OP_PATHS.has(nextPath)) {
          return undefined;
        }
        return build(nextPath);
      },
      apply(_target, _thisArg, args: unknown[]) {
        return client.invoke(path, args);
      },
    });

  return build("") as DbHostAgentDatabase;
}
