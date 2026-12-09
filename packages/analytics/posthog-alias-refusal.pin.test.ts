import { randomUUID } from "node:crypto";
import { PostHog } from "posthog-node";
import { describe, expect, it } from "vitest";

const PROJECT_KEY = process.env.POSTHOG_ALIAS_PIN_PROJECT_KEY;
const PERSONAL_KEY = process.env.POSTHOG_ALIAS_PIN_PERSONAL_KEY;
const PROJECT_ID = process.env.POSTHOG_ALIAS_PIN_PROJECT_ID;
const HOST = process.env.POSTHOG_ALIAS_PIN_HOST ?? "https://us.i.posthog.com";

const CREDENTIALS_PRESENT = Boolean(PROJECT_KEY && PERSONAL_KEY && PROJECT_ID);

const INGESTION_POLL_INTERVAL_MS = 5000;
const INGESTION_POLL_DEADLINE_MS = 120_000;
const TEST_TIMEOUT_MS = 3 * 60_000;

describe.skipIf(!CREDENTIALS_PRESENT)(
  "PostHog alias refusal (PRD-736 decision #13 pin)",
  () => {
    it("refuses a second alias of the same onboarding id onto a different identified person", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const onboardingId = randomUUID();
      const victim = `pin-victim-${randomUUID()}`;
      const attacker = `pin-attacker-${randomUUID()}`;
      const client = new PostHog(PROJECT_KEY as string, {
        host: HOST,
        flushAt: 1,
        flushInterval: 0,
      });

      try {
        client.identify({ distinctId: victim, properties: { pin: true } });
        client.identify({ distinctId: attacker, properties: { pin: true } });
        client.alias({ distinctId: victim, alias: onboardingId });
        await client.flush();
        await pollUntil(async () => {
          const ids = await personDistinctIds(onboardingId);
          return ids?.includes(victim) === true;
        });

        client.alias({ distinctId: attacker, alias: onboardingId });
        await client.flush();
        await sleep(INGESTION_POLL_DEADLINE_MS / 4);

        const victimIds = await personDistinctIds(victim);
        expect(victimIds).toContain(onboardingId);
        expect(victimIds).not.toContain(attacker);
        const attackerIds = await personDistinctIds(attacker);
        expect(attackerIds).not.toContain(onboardingId);
        expect(attackerIds).not.toContain(victim);
      } finally {
        await client.shutdown();
      }
    });
  }
);

async function personDistinctIds(distinctId: string): Promise<string[] | null> {
  const url = new URL(
    `/api/projects/${PROJECT_ID}/persons/`,
    HOST.replace(".i.posthog.com", ".posthog.com")
  );
  url.searchParams.set("distinct_id", distinctId);
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${PERSONAL_KEY}` },
  });
  if (!response.ok) {
    return null;
  }
  const body = (await response.json()) as {
    results?: Array<{ distinct_ids?: string[] }>;
  };
  return body.results?.[0]?.distinct_ids ?? null;
}

async function pollUntil(probe: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + INGESTION_POLL_DEADLINE_MS;
  while (Date.now() < deadline) {
    if (await probe()) {
      return;
    }
    await sleep(INGESTION_POLL_INTERVAL_MS);
  }
  throw new Error(
    "PostHog ingestion did not settle within the polling deadline"
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
