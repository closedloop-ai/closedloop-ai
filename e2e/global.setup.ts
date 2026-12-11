import { clerkSetup } from "@clerk/testing/playwright";
import { createE2eRunId, E2E_RUN_ID_ENV, getE2eRunId } from "./helpers/run-id";
import { runNeedsLiveClerk } from "./playwright-projects";

export default async function globalSetup() {
  const baseURL = process.env.BASE_URL ?? "http://localhost:3000";
  const { hostname } = new URL(baseURL);

  if (!getE2eRunId()) {
    process.env[E2E_RUN_ID_ENV] = createE2eRunId();
  }

  if (!process.env.CI && hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error(
      "E2E tests must not run against non-localhost targets outside CI. " +
        `Received BASE_URL with hostname: "${hostname}". ` +
        "Set BASE_URL to a localhost address (e.g. http://localhost:3000) " +
        "or set CI=true for remote targets."
    );
  }

  const visualBaseURL = process.env.VISUAL_BASE_URL;
  if (visualBaseURL) {
    const { hostname: visualHost } = new URL(visualBaseURL);
    if (
      !process.env.CI &&
      visualHost !== "localhost" &&
      visualHost !== "127.0.0.1"
    ) {
      throw new Error(
        "Visual tests must not run against non-localhost targets outside CI. " +
          `Received VISUAL_BASE_URL with hostname: "${visualHost}". ` +
          "Set VISUAL_BASE_URL to a localhost address or set CI=true."
      );
    }
  }

  if (!runNeedsLiveClerk(process.argv)) {
    return;
  }

  await clerkSetup({ debug: true });

  if (!process.env.CLERK_TESTING_TOKEN) {
    throw new Error(
      "clerkSetup() did not produce a CLERK_TESTING_TOKEN. " +
        "Verify CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY are set correctly."
    );
  }
}
