import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { propsPassedToImported } from "./support/jsx-mount-props";
import { rendersImportedComponent } from "./support/renders-imported-component";
import { declaredOptionalProps } from "./support/surface-capability-parity";

const REPO_ROOT = path.join(process.cwd(), "..", "..");

const PAGINATION_PRESENTATION_PROPS = [
  "footerClassName",
  "pageSizeOptions",
  "paginationDisabled",
  "paginationReadout",
  "showPagination",
] as const;

type SurfaceUnderTest = {
  readonly componentPath: string;
  readonly componentName: string;
  readonly componentModule: string;
  readonly hostPaths: readonly string[];
  readonly sharedPaginationInputs: readonly string[];
  readonly label: string;
  readonly paginationFooterModule?: string;
  readonly declaresNoOptionalProps?: true;
};

const SESSIONS_SURFACE: SurfaceUnderTest = {
  componentModule:
    "@repo/app/agents/components/sessions/sessions-list-surface-v2",
  componentName: "SessionsListSurfaceV2",
  componentPath:
    "packages/app/agents/components/sessions/sessions-list-surface-v2.tsx",
  hostPaths: [
    "apps/app/components/agent-sessions/sessions-list-v2-host.tsx",
    "apps/desktop/src/renderer/components/sessions/sessions-v2-view.tsx",
  ],
  label: "Sessions v2",
  paginationFooterModule:
    "../../../shared/components/list-surface-pagination-footer",
  sharedPaginationInputs: ["isPlaceholderPage", "pagedSource"],
};

const BRANCHES_SURFACE: SurfaceUnderTest = {
  componentModule: "@repo/app/branches/components/branches-list-surface-v2",
  componentName: "BranchesListSurfaceV2",
  componentPath:
    "packages/app/branches/components/branches-list-surface-v2.tsx",
  hostPaths: [
    "apps/app/app/(authenticated)/[orgSlug]/branches/page.tsx",
    "apps/desktop/src/renderer/components/branches/branches-view.tsx",
  ],
  label: "Branches v2",
  paginationFooterModule:
    "../../shared/components/list-surface-pagination-footer",
  sharedPaginationInputs: [
    "isPlaceholderData",
    "onPageChange",
    "onPageSizeChange",
    "page",
    "pageSize",
    "total",
    "totalPages",
  ],
};

const SESSIONS_PAGE_HOST: SurfaceUnderTest = {
  componentModule: "@/components/agent-sessions/sessions-list-v2-host",
  componentName: "SessionsListV2Host",
  componentPath: "apps/app/components/agent-sessions/sessions-list-v2-host.tsx",
  hostPaths: [
    "apps/app/app/(authenticated)/[orgSlug]/sessions/sessions-v2-page.tsx",
  ],
  label: "Sessions v2 page host",
  sharedPaginationInputs: [],
};

const AGENTS_SURFACE: SurfaceUnderTest = {
  componentModule:
    "@repo/app/agents/components/workspace/agents-list-surface-v2",
  componentName: "AgentsListSurfaceV2",
  componentPath:
    "packages/app/agents/components/workspace/agents-list-surface-v2.tsx",
  hostPaths: [
    "apps/app/app/(authenticated)/[orgSlug]/agents/components/agents-list-host.tsx",
    "apps/desktop/src/renderer/components/agents/agents-view.tsx",
  ],
  declaresNoOptionalProps: true,
  label: "Agents v2",
  sharedPaginationInputs: [],
};

const SURFACES = [
  SESSIONS_SURFACE,
  BRANCHES_SURFACE,
  SESSIONS_PAGE_HOST,
  AGENTS_SURFACE,
];

describe.each(SURFACES)(
  "$label owns its pagination",
  (surface: SurfaceUnderTest) => {
    const componentFile = path.join(REPO_ROOT, surface.componentPath);
    const declaredOptional = declaredOptionalProps(
      readFileSync(componentFile, "utf8"),
      surface.componentName,
      componentFile
    );
    const suppliedByHost = surface.hostPaths.map((hostPath) => ({
      hostPath,
      supplied: propsPassedToImported(
        readFileSync(path.join(REPO_ROOT, hostPath), "utf8"),
        surface.componentModule,
        surface.componentName
      ),
    }));

    it("declares no prop through which a host could decide presentation", () => {
      expect(
        PAGINATION_PRESENTATION_PROPS.filter((prop) =>
          declaredOptional.has(prop)
        )
      ).toStrictEqual([]);
      if (surface.declaresNoOptionalProps) {
        expect([...declaredOptional]).toStrictEqual([]);
      } else {
        expect(declaredOptional.size).toBeGreaterThan(0);
      }
    });

    it.each(suppliedByHost)(
      "$hostPath passes no pagination presentation prop",
      ({ supplied }) => {
        expect(
          PAGINATION_PRESENTATION_PROPS.filter((prop) => supplied.has(prop))
        ).toStrictEqual([]);
        expect(supplied.size).toBeGreaterThan(0);
      }
    );
  }
);

describe.each([SESSIONS_SURFACE, BRANCHES_SURFACE])(
  "$label renders identical pagination on both shells",
  (surface: SurfaceUnderTest) => {
    const suppliedByHost = surface.hostPaths.map((hostPath) =>
      propsPassedToImported(
        readFileSync(path.join(REPO_ROOT, hostPath), "utf8"),
        surface.componentModule,
        surface.componentName
      )
    );

    it("hands the surface the same pagination inputs from every host", () => {
      const [web, desktop] = suppliedByHost;
      const paginationInputs = (supplied: ReadonlySet<string>) =>
        surface.sharedPaginationInputs.filter((prop) => supplied.has(prop));
      expect(paginationInputs(web)).toStrictEqual([
        ...surface.sharedPaginationInputs,
      ]);
      expect(paginationInputs(desktop)).toStrictEqual(paginationInputs(web));
    });
  }
);

describe.each([SESSIONS_SURFACE, BRANCHES_SURFACE])(
  "$label renders the shared pagination footer",
  (surface: SurfaceUnderTest) => {
    const code = readFileSync(
      path.join(REPO_ROOT, surface.componentPath),
      "utf8"
    );
    const footerModule = surface.paginationFooterModule as string;

    it("mounts ListSurfacePaginationFooter", () => {
      expect(
        rendersImportedComponent(
          code,
          footerModule,
          "ListSurfacePaginationFooter"
        )
      ).toBe(true);
    });

    it("does not build a second strip out of the design-system footer", () => {
      expect(
        rendersImportedComponent(
          code,
          "@repo/design-system/components/ui/table-pagination-footer",
          "TablePaginationFooter"
        )
      ).toBe(false);
    });
  }
);

const PAGINATION_INPUT_PROPS = [
  "isPlaceholderData",
  "isPlaceholderPage",
  "isResolved",
  "maxOffset",
  "onPageChange",
  "onPageSizeChange",
  "page",
  "pageSize",
  "total",
  "totalPages",
] as const;

describe("Agents v2 takes no pagination input from either shell", () => {
  const componentFile = path.join(REPO_ROOT, AGENTS_SURFACE.componentPath);
  const declaredOptional = declaredOptionalProps(
    readFileSync(componentFile, "utf8"),
    AGENTS_SURFACE.componentName,
    componentFile
  );

  it("declares no optional pagination prop, presentation or data", () => {
    expect(
      PAGINATION_INPUT_PROPS.filter((prop) => declaredOptional.has(prop))
    ).toStrictEqual([]);
    expect(
      PAGINATION_PRESENTATION_PROPS.filter((prop) => declaredOptional.has(prop))
    ).toStrictEqual([]);
    expect([...declaredOptional]).toStrictEqual([]);
  });

  it.each(AGENTS_SURFACE.hostPaths)("%s passes none of them", (hostPath) => {
    const supplied = propsPassedToImported(
      readFileSync(path.join(REPO_ROOT, hostPath), "utf8"),
      AGENTS_SURFACE.componentModule,
      AGENTS_SURFACE.componentName
    );
    expect(
      PAGINATION_INPUT_PROPS.filter((prop) => supplied.has(prop))
    ).toStrictEqual([]);
    expect(supplied.size).toBeGreaterThan(0);
  });
});
