import { EventEmitter } from "node:events";
import pg from "pg";
import { DB_POOL_ACQUIRE_TIMEOUT_MS } from "../../pool-config";

/**
 * A `pg.Client` stand-in whose handshake outcome the test scripts, for driving
 * a REAL `pg.Pool` through a failover (ISS-10819). Everything the remedy reacts
 * to — the queue, its 30s timer, the handshake timer, the error messages — is
 * pg-pool's own; only the server is faked.
 *
 * Failure shapes mirror the 2026-12-01 stage failover: `refuse` (TCP refused,
 * `ECONNREFUSED`), `authFail` (RDS IAM auth, SQLSTATE `28000`), and
 * `blackhole` (a connect that never answers until pg-pool's handshake timer
 * ends it).
 */
export const ServerMode = {
  Up: "up",
  Refuse: "refuse",
  AuthFail: "authFail",
  Blackhole: "blackhole",
  TooManyConnections: "tooManyConnections",
} as const;
export type ServerMode = (typeof ServerMode)[keyof typeof ServerMode];

export type ScriptedServer = {
  mode: ServerMode;
  /** Handshakes the pool has started against this server. */
  handshakes: number;
};

/** A real `pg.Pool` of `max` stub clients answering as `server.mode` says. */
export function createScriptedPool(server: ScriptedServer, max: number) {
  class ScriptedClient extends EventEmitter {
    private pendingConnect: ConnectCallback | undefined;

    private connected = false;

    // pg-pool keeps a released client idle only when this is set
    // (`pg-pool@3.13.0/index.js` `_release`); a real pg client sets it.
    _queryable = true;

    connect(cb: ConnectCallback): void {
      server.handshakes += 1;
      if (server.mode === ServerMode.Blackhole) {
        this.pendingConnect = cb;
        return;
      }
      const failure = handshakeFailure(server.mode);
      process.nextTick(() => {
        this.connected = failure === undefined;
        cb(failure ?? null, this);
      });
    }

    isConnected(): boolean {
      return this.connected;
    }

    query(): Promise<{ rows: unknown[] }> {
      return Promise.resolve({ rows: [] });
    }

    // pg-pool ends an unanswered handshake through here; pg reports that as a
    // terminated connection, which pg-pool renames to its timeout message.
    end(cb?: () => void): Promise<void> {
      const pending = this.pendingConnect;
      this.pendingConnect = undefined;
      if (pending) {
        process.nextTick(() => pending(new Error("Connection terminated")));
      }
      cb?.();
      return Promise.resolve();
    }

    release(): void {
      // pg-pool attaches its own release; this satisfies the type only.
    }
  }

  return new pg.Pool({
    Client: ScriptedClient as unknown as typeof pg.Client,
    max,
    connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
  });
}

type ConnectCallback = (err: Error | null, client?: unknown) => void;

function handshakeFailure(mode: ServerMode): Error | undefined {
  if (mode === ServerMode.Refuse) {
    return Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), {
      code: "ECONNREFUSED",
    });
  }
  if (mode === ServerMode.AuthFail) {
    return Object.assign(
      new Error('PAM authentication failed for user "vercel_iam"'),
      { code: "28000" }
    );
  }
  if (mode === ServerMode.TooManyConnections) {
    return Object.assign(
      new Error('too many connections for role "vercel_iam"'),
      { code: "53300" }
    );
  }
  return;
}
