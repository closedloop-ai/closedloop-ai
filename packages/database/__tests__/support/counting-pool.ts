import type { Pool, PoolClient } from "pg";
import { gateDbAcquisitions } from "../../acquisition-budget";

export type CountingPoolState = {
  inFlight: number;
  peak: number;
  handedOut: number;
};

export type CountingPool = {
  pool: Pool;
  state: CountingPoolState;
  removeClient: (client: PoolClient) => void;
  failNext: (error: Error) => void;
};

export function createCountingPool(): CountingPool {
  const state: CountingPoolState = { inFlight: 0, peak: 0, handedOut: 0 };
  let removeListener: ((client: PoolClient) => void) | undefined;
  let pendingError: Error | undefined;

  const connect = async (): Promise<PoolClient> => {
    if (pendingError) {
      const error = pendingError;
      pendingError = undefined;
      await Promise.resolve();
      throw error;
    }
    state.inFlight += 1;
    state.handedOut += 1;
    state.peak = Math.max(state.peak, state.inFlight);
    await Promise.resolve();
    let released = false;
    return {
      release: () => {
        if (!released) {
          released = true;
          state.inFlight -= 1;
        }
      },
    } as unknown as PoolClient;
  };

  const pool = {
    connect,
    on: (event: string, listener: (client: PoolClient) => void) => {
      if (event === "remove") {
        removeListener = listener;
      }
      return pool;
    },
  };

  gateDbAcquisitions(pool as unknown as Pool);

  return {
    pool: pool as unknown as Pool,
    state,
    removeClient: (client) => removeListener?.(client),
    failNext: (error) => {
      pendingError = error;
    },
  };
}

export async function readWithRelations(
  pool: Pool,
  relationEdges: number
): Promise<void> {
  await Promise.all(
    Array.from({ length: relationEdges + 1 }, async () => {
      const client = await pool.connect();
      await Promise.resolve();
      client.release();
    })
  );
}

export function createCallbackCountingPool(): {
  pool: Pool;
  state: CountingPoolState;
} {
  const state: CountingPoolState = { inFlight: 0, peak: 0, handedOut: 0 };

  const pool = {
    on: () => pool,
    connect: (cb?: PoolConnectCallback) => {
      state.inFlight += 1;
      state.handedOut += 1;
      state.peak = Math.max(state.peak, state.inFlight);
      let released = false;
      const client = {} as PoolClient;
      const done = () => {
        if (!released) {
          released = true;
          state.inFlight -= 1;
        }
      };
      (client as { release: unknown }).release = done;
      queueMicrotask(() => cb?.(undefined, client, done));
    },
  };

  gateDbAcquisitions(pool as unknown as Pool);

  return { pool: pool as unknown as Pool, state };
}

type PoolConnectCallback = (
  err: Error | undefined,
  client: PoolClient | undefined,
  done: (release?: unknown) => void
) => void;

export function acquireAndReleaseViaDone(pool: Pool): Promise<void> {
  return new Promise((resolve, reject) => {
    (pool.connect as unknown as (cb: PoolConnectCallback) => void)(
      (err, _client, done) => {
        if (err) {
          reject(err);
          return;
        }
        done();
        resolve();
      }
    );
  });
}
