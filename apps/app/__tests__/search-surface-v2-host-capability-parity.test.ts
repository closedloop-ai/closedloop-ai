import { readFileSync } from "node:fs";
import path from "node:path";
import { SEARCH_SURFACE_V2_CAPABILITY_KINDS } from "@repo/app/search/components/search-surface-v2-capability-kinds";
import { describe, expect, it } from "vitest";
import { propsPassedToImported } from "./support/jsx-mount-props";
import {
  capabilityDrift,
  declaredOptionalProps,
  type HostCapabilityLedger,
  productionMountsOf,
  SUPPLIED,
  unledgeredMounts,
} from "./support/surface-capability-parity";

const REPO_ROOT = path.join(process.cwd(), "..", "..");
const SEARCH_ROOTS = ["apps", "packages"];
const REPO_WALK_TIMEOUT_MS = 60_000;

const COMPONENT_NAME = "SearchSurfaceV2";
const COMPONENT_MODULE = "@repo/app/search/components/search-surface-v2";
const COMPONENT_PATH = "packages/app/search/components/search-surface-v2.tsx";
const COMPONENT_MODULE_SUFFIX = "search-surface-v2";

const WEB_HOST_PATH =
  "apps/app/app/(authenticated)/[orgSlug]/search/components/search-results.tsx";
const DESKTOP_HOST_PATH =
  "apps/desktop/src/renderer/components/command-palette/docs-search-surface-group.tsx";

const NO_DISMISSIBLE_CONTAINER =
  "The `/search` route body is not hosted in a dismissible container: the surface IS the page, so an activated row has nothing above it to close and the anchor's own navigation is the entire activation. The web overlay that does have one is the mobile search sheet, which is a different mount and not this host.";

const WEB_LEDGER: HostCapabilityLedger = {
  componentModule: COMPONENT_MODULE,
  componentName: COMPONENT_NAME,
  componentPath: COMPONENT_PATH,
  hostPath: WEB_HOST_PATH,
  kinds: SEARCH_SURFACE_V2_CAPABILITY_KINDS,
  capabilities: {
    onActivateResult: { notSupported: NO_DISMISSIBLE_CONTAINER },
  },
};

const DESKTOP_LEDGER: HostCapabilityLedger = {
  componentModule: COMPONENT_MODULE,
  componentName: COMPONENT_NAME,
  componentPath: COMPONENT_PATH,
  hostPath: DESKTOP_HOST_PATH,
  kinds: SEARCH_SURFACE_V2_CAPABILITY_KINDS,
  capabilities: {
    onActivateResult: SUPPLIED,
  },
};

const LEDGERS = [WEB_LEDGER, DESKTOP_LEDGER];

describe.each(LEDGERS)("$hostPath SearchSurfaceV2 capabilities", (ledger) => {
  const componentFile = path.join(REPO_ROOT, ledger.componentPath);
  const declaredOptional = declaredOptionalProps(
    readFileSync(componentFile, "utf8"),
    ledger.componentName,
    componentFile
  );
  const supplied = propsPassedToImported(
    readFileSync(path.join(REPO_ROOT, ledger.hostPath), "utf8"),
    ledger.componentModule,
    ledger.componentName
  );

  it("classifies every optional capability, and every claim matches the JSX", () => {
    expect(
      capabilityDrift({ declaredOptional, ledger, supplied })
    ).toStrictEqual([]);
  });

  it("reads a non-empty capability set from both sources", () => {
    expect(declaredOptional.size).toBeGreaterThan(0);
    expect(supplied.size).toBeGreaterThan(0);
    expect(Object.keys(ledger.capabilities)).toHaveLength(
      declaredOptional.size
    );
    expect(Object.keys(ledger.kinds)).toHaveLength(declaredOptional.size);
  });
});

describe("SearchSurfaceV2 production mounts (AC4)", () => {
  it(
    "is mounted by exactly the web search route and the desktop command palette",
    () => {
      const mounts = productionMountsOf({
        exportName: COMPONENT_NAME,
        moduleSuffix: COMPONENT_MODULE_SUFFIX,
        repoRoot: REPO_ROOT,
        searchRoots: SEARCH_ROOTS,
      });

      expect([...mounts].sort()).toStrictEqual(
        [WEB_HOST_PATH, DESKTOP_HOST_PATH].sort()
      );
      expect(
        unledgeredMounts({
          componentName: COMPONENT_NAME,
          ledgers: LEDGERS,
          mounts,
        })
      ).toStrictEqual([]);
    },
    REPO_WALK_TIMEOUT_MS
  );
});
