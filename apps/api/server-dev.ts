import { startDevCronScheduler } from "./lib/dev-cron-scheduler";
import { startApiServer } from "./lib/start-api-server";

startApiServer()
  .then(({ server, port }) => {
    startDevCronScheduler({ address: server.address(), fallbackPort: port });
  })
  .catch((error) => {
    console.error("Failed to start API server", error);
    process.exit(1);
  });
