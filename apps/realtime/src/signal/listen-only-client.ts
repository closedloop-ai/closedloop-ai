import { REALTIME_SIGNAL_CHANNEL } from "@repo/realtime-contract/signal";
import type pg from "pg";

export const LISTEN_STATEMENT = `LISTEN ${REALTIME_SIGNAL_CHANNEL}`;

export type ListenOnlyClient = Pick<pg.Client, "connect" | "end" | "on"> & {
  query(statement: typeof LISTEN_STATEMENT): Promise<unknown>;
};

export class ListenOnlyViolation extends Error {
  constructor(attempted: string) {
    super(`The LISTEN connection refused ${attempted}`);
    this.name = "ListenOnlyViolation";
  }
}

export function listenOnly(client: pg.Client): ListenOnlyClient {
  return new Proxy(client, {
    get(target, property) {
      if (property === "query") {
        return (statement: unknown, ...rest: unknown[]) => {
          if (statement !== LISTEN_STATEMENT || rest.length > 0) {
            throw new ListenOnlyViolation("a statement other than LISTEN");
          }
          return target.query(LISTEN_STATEMENT);
        };
      }
      if (typeof property === "symbol") {
        return Reflect.get(target, property, target);
      }
      if (property === "then") {
        return undefined;
      }
      if (!LISTENER_SURFACE.has(property)) {
        throw new ListenOnlyViolation(`access to ${property}`);
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(_target, property) {
      throw new ListenOnlyViolation(`assignment to ${String(property)}`);
    },
  });
}

const LISTENER_SURFACE: ReadonlySet<string> = new Set(["connect", "end", "on"]);
