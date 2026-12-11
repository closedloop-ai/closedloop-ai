import { describe, expect, it } from "vitest";
import { DATE_REVIVAL_KEYS } from "../date-revival-keys";
import { stringOnlyDateKeysForPath } from "../endpoint-date-revival";
import {
  ENDPOINT_STRING_ONLY_DATE_KEYS,
  type EndpointStringOnlyDateKeys,
} from "../endpoint-date-revival-table";
import { loadRepoSources } from "./date-revival-discovery";
import {
  deriveEndpointStringOnlyDateKeys,
  discoverEndpointDateKeyConflicts,
  discoverEndpointDateKeyProfiles,
  discoverServedRouteUrls,
} from "./endpoint-date-key-discovery";

const MIN_ENDPOINT_PROFILES = 100;
const DYNAMIC_TEMPLATE_SEGMENT = /^\[.*\]$/;
const MIN_SUPPRESSION_ENTRIES = 20;

const UNRESOLVABLE_ENDPOINT_COLLISIONS: readonly EndpointStringOnlyDateKeys[] =
  [
    {
      keys: ["lastActivityAt", "lastSeenAt", "startedAt", "updatedAt"],
      route: "/agent-components/[slug]",
    },
    {
      keys: ["awaitingInputSince", "endedAt", "startedAt", "updatedAt"],
      route: "/agent-sessions/[id]",
    },
    { keys: ["createdAt"], route: "/documents" },
  ];

describe("endpoint-scoped date revival (ISS-6208)", () => {
  const sources = loadRepoSources();
  const profiles = discoverEndpointDateKeyProfiles(sources);
  const servedRoutes = discoverServedRouteUrls(sources);

  it("reaches a non-trivial endpoint surface", () => {
    expect(profiles.length).toBeGreaterThan(MIN_ENDPOINT_PROFILES);
    expect(ENDPOINT_STRING_ONLY_DATE_KEYS.length).toBeGreaterThan(
      MIN_SUPPRESSION_ENTRIES
    );
  });

  it("suppresses exactly the keys each endpoint declares only as `string`", () => {
    const derived = deriveEndpointStringOnlyDateKeys(
      profiles,
      DATE_REVIVAL_KEYS,
      servedRoutes
    );

    expect(
      ENDPOINT_STRING_ONLY_DATE_KEYS,
      "The shipped suppression table no longer matches the route payloads. Regenerate `ENDPOINT_STRING_ONLY_DATE_KEYS` in `endpoint-date-revival-table.ts` from this derivation — an entry that disappeared means that endpoint now declares the key as a `Date`, and an entry that appeared means a live string contract is being handed back as a `Date`."
    ).toEqual(derived);
  });

  it("pins the endpoints that declare a key both ways", () => {
    const conflicts = discoverEndpointDateKeyConflicts(
      profiles,
      DATE_REVIVAL_KEYS
    );

    expect(
      conflicts,
      "An endpoint now declares an allowlisted key as both a `string` and a `Date` in one response. A key-only reviver cannot tell the two apart, so one of them will be wrong at runtime while `tsc` sees neither. Spell the field one way on that payload, or record it in UNRESOLVABLE_ENDPOINT_COLLISIONS with the reason."
    ).toEqual(UNRESOLVABLE_ENDPOINT_COLLISIONS);
  });

  it("covers the two contracts the global list was corrupting", () => {
    expect(stringOnlyDateKeysForPath("/agent-components/my-agent")).toContain(
      "createdAt"
    );
    expect(
      stringOnlyDateKeysForPath("/agent-sessions/019ff928-8c53")
    ).toContain("createdAt");
  });

  it("keeps an endpoint that really serves `Date`s unsuppressed", () => {
    expect(stringOnlyDateKeysForPath("/documents/abc123")).not.toContain(
      "createdAt"
    );
    expect(stringOnlyDateKeysForPath("/projects/abc123").size).toBe(0);
  });

  it("ignores the query string and the hash", () => {
    expect(
      stringOnlyDateKeysForPath("/branches?limit=10&cursor=abc")
    ).toContain("createdAt");
    expect(stringOnlyDateKeysForPath("/branches#top")).toContain("createdAt");
  });

  it("decodes a percent-encoded literal segment", () => {
    expect(
      stringOnlyDateKeysForPath("/agent-components/source%2Doccurrences")
    ).toContain("lastSeenAt");
  });

  it("degrades to no suppression on a malformed escape rather than throwing", () => {
    expect(() => stringOnlyDateKeysForPath("/branches/%E0%A4%A")).not.toThrow();
    expect(stringOnlyDateKeysForPath("/agent-components/%")).toContain(
      "createdAt"
    );
  });

  it("suppresses only the keys listed for the matched endpoint", () => {
    const keys = stringOnlyDateKeysForPath("/agent-components/my-agent");

    expect(keys).toContain("createdAt");
    expect(keys).not.toContain("startedAt");
    expect(keys).not.toContain("updatedAt");
  });

  it("falls back to the unscoped allowlist for an unknown path", () => {
    expect(stringOnlyDateKeysForPath("/api/gateway/sessions").size).toBe(0);
    expect(stringOnlyDateKeysForPath("").size).toBe(0);
    expect(stringOnlyDateKeysForPath("/").size).toBe(0);
  });

  it("keeps grid preference response timestamps as strings", () => {
    expect(stringOnlyDateKeysForPath("/settings/grid-preferences")).toEqual(
      new Set(["createdAt", "updatedAt"])
    );
  });

  it("shadows a literal sibling of a dynamic suppression entry", () => {
    expect(stringOnlyDateKeysForPath("/agent-sessions/usage").size).toBe(0);
    expect(stringOnlyDateKeysForPath("/agent-sessions/analytics").size).toBe(0);
    expect(stringOnlyDateKeysForPath("/branches/usage").size).toBe(0);
    expect(stringOnlyDateKeysForPath("/agent-sessions/abc123")).toContain(
      "createdAt"
    );
  });

  it("shadows a route whose own dynamic segment could spell another's literal", () => {
    expect(
      stringOnlyDateKeysForPath("/documents/by-slug/attachments").size
    ).toBe(0);
    expect(stringOnlyDateKeysForPath("/documents/doc-1/attachments")).toContain(
      "createdAt"
    );
  });

  it("shadows every served route a dynamic entry would otherwise capture", () => {
    const described = new Set(
      ENDPOINT_STRING_ONLY_DATE_KEYS.map((entry) => entry.route)
    );
    const leaked = servedRoutes
      .filter((route) => !described.has(route))
      .filter((route) => stringOnlyDateKeysForPath(route).size > 0);

    expect(
      leaked,
      `These served routes match another endpoint's suppression entry but were never examined for those keys, so revival would be dropped on a payload that may declare them \`Date\`. Add a shadow row (empty keys) for each: ${leaked.join(", ")}`
    ).toEqual([]);
  });

  it("never suppresses a key the matched endpoint declares as a `Date`", () => {
    const violations: string[] = [];
    for (const profile of profiles) {
      const suppressed = stringOnlyDateKeysForPath(
        toConcretePath(profile.route)
      );
      for (const key of suppressed) {
        if (profile.dateKeys.has(key)) {
          violations.push(`${profile.route} -> ${key}`);
        }
      }
    }

    expect(
      violations,
      `The matcher suppresses a key these endpoints declare as a \`Date\`, so the response arrives as a \`string\` while \`tsc\` says \`Date\`. Give each endpoint its own entry (empty keys, if it suppresses nothing): ${violations.join(", ")}`
    ).toEqual([]);
  });

  it("suppresses only keys the global allowlist already revives", () => {
    for (const endpoint of ENDPOINT_STRING_ONLY_DATE_KEYS) {
      for (const key of endpoint.keys) {
        expect(
          DATE_REVIVAL_KEYS.has(key),
          `${endpoint.route} suppresses ${key}, which is not revived anyway`
        ).toBe(true);
      }
    }
  });
});

function toConcretePath(route: string): string {
  return route
    .split("/")
    .map((segment) => (DYNAMIC_TEMPLATE_SEGMENT.test(segment) ? "x" : segment))
    .join("/");
}
