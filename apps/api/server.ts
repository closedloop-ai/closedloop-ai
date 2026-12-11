import {
  exitAfterDrainOnSigterm,
  installWaitUntilTracking,
} from "./lib/graceful-shutdown";
import { startApiServer } from "./lib/start-api-server";

installWaitUntilTracking();
const started = startApiServer();
exitAfterDrainOnSigterm(started);
started.catch((error) => {
  console.error("Failed to start API server", error);
  process.exit(1);
});
