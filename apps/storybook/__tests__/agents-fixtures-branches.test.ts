import {
  createFixtureFetch,
  type FixtureRoute,
} from "@repo/app/shared/storybook/fixture-fetch";
import { describe, expect, it } from "vitest";
import {
  agentDetailFixture,
  agentDetailRoutes,
  agentTokenTrendFixture,
} from "../stories/surfaces-v2/fixtures/agents-fixtures";

const ORIGIN = "http://localhost";

async function read(routes: FixtureRoute[], path: string): Promise<unknown> {
  const response = await createFixtureFetch(routes)(`${ORIGIN}${path}`);
  const envelope = (await response.json()) as { data: unknown };
  return envelope.data;
}

describe("agentDetailRoutes", () => {
  it("answers the token-trend read with the trend and every other read with the detail", async () => {
    const routes = agentDetailRoutes(agentDetailFixture);
    const base = `/agent-components/${encodeURIComponent(agentDetailFixture.slug)}`;
    expect(await read(routes, `${base}/token-trend`)).toEqual(
      JSON.parse(JSON.stringify(agentTokenTrendFixture))
    );
    expect(await read(routes, base)).toEqual(
      JSON.parse(JSON.stringify(agentDetailFixture))
    );
  });

  it("answers the version-usage read with one entry per requested version, in order", async () => {
    const detail = { ...agentDetailFixture, invocations: null, sessions: 0 };
    const routes = agentDetailRoutes(detail);
    const base = `/agent-components/${encodeURIComponent(detail.slug)}`;
    const usage = await read(
      routes,
      `${base}/version-usage?version=${FIRST_HASH}&version=${SECOND_HASH}`
    );
    expect(usage).toMatchObject({
      entries: [
        { hash: FIRST_HASH, invocations: null, sessions: 0 },
        { hash: SECOND_HASH, invocations: null, sessions: 0 },
      ],
    });
  });
});

const FIRST_HASH = "9f3c2a1";
const SECOND_HASH = "1a2b3c4";
