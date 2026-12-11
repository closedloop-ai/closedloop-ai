import { inject } from "vitest";
import { prepareWorkerDatabase } from "@/__tests__/support/integration/worker-databases";

await prepareWorkerDatabase(
  process.env,
  inject("workerDatabaseNames"),
  process.env.VITEST_POOL_ID
);
