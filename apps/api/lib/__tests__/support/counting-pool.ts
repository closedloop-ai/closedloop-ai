import { gateDbAcquisitions } from "@repo/database/acquisition-budget";
import type { Pool, PoolClient } from "pg";

export type CountingPoolState = { inFlight: number; peak: number };

export function createCountingPool(): {
  pool: Pool;
  state: CountingPoolState;
} {
  const state: CountingPoolState = { inFlight: 0, peak: 0 };
  const pool = {
    on: () => pool,
    connect: async (): Promise<PoolClient> => {
      state.inFlight += 1;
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
    },
  };
  gateDbAcquisitions(pool as unknown as Pool);
  return { pool: pool as unknown as Pool, state };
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
