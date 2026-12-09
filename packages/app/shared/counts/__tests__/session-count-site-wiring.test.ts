import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import {
  ALL_SESSION_COUNT_SITES,
  reconcileSessionCountSites,
  SESSION_COUNT_RECONCILIATION,
  SESSION_COUNT_SITE,
  SESSION_COUNT_SITE_POPULATION,
  type SessionCountSite,
} from "../session-count-population-reconciliation";
import { SESSION_COUNT_SITE_DECLARING_MODULES } from "../session-count-render-site";

const EXPECTED_WIRING = [
  {
    site: "sessionsListFooterOrg",
    population: "sessionsInWindowOrg",
    why: "The v2 Sessions surface's footer sentence, fed by the web host's cloud read.",
  },
  {
    site: "sessionsListFooterThisDevice",
    population: "sessionsInWindowThisDevice",
    why: "The same shared footer, fed by the desktop view's local store query.",
  },
  {
    site: "dashboardKpiTileOrg",
    population: "sessionsInWindowOrg",
    why: "The dashboard Sessions tile over the cloud, at the org aggregation scope the registry models (SESSION_COUNT_MODELED_READ, ISS-10888) and no claim about a Me- or Team-scoped mount on either route (dashboard and insights both default to Me). ISS-10541 repointed it: `fetchSessionRollup` windows on `s.last_activity_at` unconditionally, so the tile renders the same population the list footer does and the two numbers are one number.",
  },
  {
    site: "dashboardKpiTileThisDevice",
    population: "sessionsInWindowThisDevice",
    why: "The same tile read from this machine's store, repointed with it — `computeUtilization` takes its column from a range that no longer carries a choice, so desktop cannot answer differently from the cloud half above.",
  },
] as const;

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");

const SESSION_COUNT_SITE_RENDER_GUARDS: Readonly<Record<string, string>> = {
  "apps/app/components/agent-sessions/sessions-list-v2-host.tsx":
    "apps/app/components/agent-sessions/__tests__/sessions-list-v2-host-session-count-render.test.tsx",
  "apps/desktop/src/renderer/components/sessions/sessions-v2-view.tsx":
    "apps/desktop/src/renderer/components/sessions/__tests__/sessions-v2-view-session-count-render.test.tsx",
  "packages/app/insights/components/insights-data-source-provider.tsx":
    "packages/app/insights/components/__tests__/insights-data-source-provider-session-count-render.test.tsx",
  "apps/desktop/src/renderer/components/insights/desktop-insights-provider.tsx":
    "apps/desktop/src/renderer/components/insights/__tests__/desktop-insights-provider-session-count-render.test.tsx",
};

const expectedPopulationOf = (site: string): string => {
  const row = EXPECTED_WIRING.find((entry) => entry.site === site);
  if (row === undefined) {
    throw new Error(`no independently-written expectation for site "${site}"`);
  }
  return row.population;
};

describe("ISS-10585: every render site is wired to the contract", () => {
  it("covers every member, so a new site cannot ship unwired", () => {
    const expected = EXPECTED_WIRING.map((row) => row.site).sort();
    expect([...ALL_SESSION_COUNT_SITES].sort()).toStrictEqual(expected);
  });

  it("says why each site renders what it does, so a row cannot be copied blind", () => {
    for (const row of EXPECTED_WIRING) {
      expect(row.why.length, row.site).toBeGreaterThan(40);
    }
  });

  it.each(EXPECTED_WIRING)(
    "$site is bound to its traced population and named by its own modules",
    ({ site, population }) => {
      expect(SESSION_COUNT_SITE_POPULATION[site as SessionCountSite]).toBe(
        population
      );
      const modules =
        SESSION_COUNT_SITE_DECLARING_MODULES[site as SessionCountSite];
      expect(modules.length).toBeGreaterThanOrEqual(1);
      expect(new Set(modules).size).toBe(modules.length);
      for (const relative of modules) {
        const absolute = path.join(REPO_ROOT, relative);
        const source = ts.createSourceFile(
          absolute,
          readFileSync(absolute, "utf8"),
          ts.ScriptTarget.Latest,
          true
        );
        const referenced = new Set<string>();
        const visit = (node: ts.Node): void => {
          if (
            ts.isPropertyAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === "SESSION_COUNT_SITE"
          ) {
            referenced.add(node.name.text);
          }
          ts.forEachChild(node, visit);
        };
        visit(source);
        expect(
          referenced.size,
          `${relative} references no site member`
        ).toBeGreaterThan(0);
        const referencedSites = [...referenced].map(
          (name) => SESSION_COUNT_SITE[name as keyof typeof SESSION_COUNT_SITE]
        );
        expect(referencedSites, `${relative} does not name ${site}`).toContain(
          site
        );
      }
    }
  );

  it("gives every declaring host a render guard that names it (ISS-10660)", () => {
    const declared = new Set(
      Object.values(SESSION_COUNT_SITE_DECLARING_MODULES).flat()
    );
    expect(Object.keys(SESSION_COUNT_SITE_RENDER_GUARDS).sort()).toStrictEqual(
      [...declared].sort()
    );
    for (const [host, guard] of Object.entries(
      SESSION_COUNT_SITE_RENDER_GUARDS
    )) {
      const absolute = path.join(REPO_ROOT, guard);
      expect(existsSync(absolute), `${guard} is missing`).toBe(true);
      expect(readFileSync(absolute, "utf8"), guard).toContain(`"${host}"`);
    }
  });

  it("answers every site pair the way the traced populations say it must", () => {
    let reconciles = 0;
    let differs = 0;
    for (const left of ALL_SESSION_COUNT_SITES) {
      for (const right of ALL_SESSION_COUNT_SITES) {
        const samePopulation =
          expectedPopulationOf(left) === expectedPopulationOf(right);
        const expectedVerdict = samePopulation
          ? SESSION_COUNT_RECONCILIATION.Reconciles
          : SESSION_COUNT_RECONCILIATION.IntentionallyDiffers;
        expect(
          reconcileSessionCountSites(left, right),
          `${left} vs ${right}`
        ).toBe(expectedVerdict);
        if (samePopulation) {
          reconciles += 1;
        } else {
          differs += 1;
        }
      }
    }
    expect(reconciles).toBe(8);
    expect(differs).toBe(8);
  });
});
