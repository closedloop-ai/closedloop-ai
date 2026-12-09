import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { rendersImportedComponent } from "./support/renders-imported-component";

const LAYOUT_PATH = path.join(process.cwd(), "app", "layout.tsx");
const TRACKER_MODULE = "@/lib/datadog-rum/route-view-tracker";
const TRACKER_EXPORT = "DatadogRouteViewTracker";
const VENDOR_MODULE = "@datadog/browser-rum-nextjs";
const VENDOR_EXPORT = "DatadogAppRouter";

const layoutSource = readFileSync(LAYOUT_PATH, "utf8");

describe("root layout RUM view wiring", () => {
  it("renders the de-duplicating tracker", () => {
    expect(
      rendersImportedComponent(layoutSource, TRACKER_MODULE, TRACKER_EXPORT)
    ).toBe(true);
  });

  it("never renders the vendor component directly", () => {
    expect(
      rendersImportedComponent(layoutSource, VENDOR_MODULE, VENDOR_EXPORT)
    ).toBe(false);
  });
});

describe("the wiring detector itself", () => {
  const importLine = `import { ${VENDOR_EXPORT} } from "${VENDOR_MODULE}";`;

  it("reports true when the component is rendered", () => {
    const code = `${importLine}\nexport const L = () => <${VENDOR_EXPORT} />;`;
    expect(rendersImportedComponent(code, VENDOR_MODULE, VENDOR_EXPORT)).toBe(
      true
    );
  });

  it("reports false when it is imported but never rendered", () => {
    const code = `${importLine}\nexport const unused = ${VENDOR_EXPORT};`;
    expect(rendersImportedComponent(code, VENDOR_MODULE, VENDOR_EXPORT)).toBe(
      false
    );
  });

  it("resolves an aliased import rather than the literal tag name", () => {
    const code = `import { ${VENDOR_EXPORT} as Aliased } from "${VENDOR_MODULE}";\nexport const L = () => <Aliased />;`;
    expect(rendersImportedComponent(code, VENDOR_MODULE, VENDOR_EXPORT)).toBe(
      true
    );
  });
});
