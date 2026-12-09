import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import {
  extractTrayPaths,
  makeSquareTray,
} from "../scripts/generate-icons-lib.cjs";
import {
  calledIdentifiers,
  declaredFunctionNames,
  numericArgumentsOf,
  parseDesktopScript,
  requiredNamesFrom,
} from "./helpers/entrypoint-wiring.js";

const DESKTOP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TRAY_SVG_PATH = path.join(
  DESKTOP_DIR,
  "resources",
  "trayIconTemplate.svg"
);

const ENTRYPOINT = "generate-icons.cjs";
const LIB_MODULE = "./generate-icons-lib.cjs";

const NO_PATH_ELEMENTS_MESSAGE = /no <path .*\/> elements/;
const TRAY_VIEWBOX_RE = /viewBox="(\d+) (\d+) (\d+) (\d+)"/;
const PATH_OPEN_TAG_RE = /<path\b/g;

const REAL_TRAY_SVG = readFileSync(TRAY_SVG_PATH, "utf8");
const REAL_TRAY_PATHS = extractTrayPaths(REAL_TRAY_SVG);

const ENTRYPOINT_TRAY_SIZES = numericArgumentsOf(
  parseDesktopScript(ENTRYPOINT),
  "makeSquareTray"
).flat();

const EXPECTED_TRANSFORMS = new Map<number, string>([
  [72, "translate(2.6776859504132204, 0) scale(0.5950413223140496)"],
  [144, "translate(5.355371900826441, 0) scale(1.1900826446280992)"],
]);

function trayDocument(size: number, transform: string, paths: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <g transform="${transform}">
    ${paths}
  </g>
</svg>`;
}

function realTrayViewBox(): [number, number] {
  const match = TRAY_VIEWBOX_RE.exec(REAL_TRAY_SVG);
  if (!match) {
    throw new Error(`${TRAY_SVG_PATH} declares no viewBox`);
  }
  return [Number(match[3]), Number(match[4])];
}

describe("ISS-5303: the real tray source is the input this lib assumes", () => {
  test("every path element in resources/trayIconTemplate.svg is taken", () => {
    const occurrences = REAL_TRAY_SVG.match(PATH_OPEN_TAG_RE) ?? [];
    assert.equal(occurrences.length, 2);

    const elements = REAL_TRAY_PATHS.split("\n    <path");
    assert.equal(elements.length, 2);
    assert.ok(REAL_TRAY_PATHS.startsWith("<path"));
    assert.ok(REAL_TRAY_PATHS.endsWith("/>"));
    assert.equal(REAL_TRAY_PATHS.includes("<title>"), false);
    assert.equal(REAL_TRAY_PATHS.includes("<svg"), false);
  });

  test("the extracted paths carry the artwork verbatim, newlines included", () => {
    assert.ok(
      REAL_TRAY_PATHS.includes(
        'd="M 50.5000 23.2031\n       A 39.5000 39.5000 0 1 0 93.7969 66.5000'
      ),
      REAL_TRAY_PATHS
    );
    assert.ok(
      REAL_TRAY_PATHS.includes(
        'd="M 58.5000 23.2031\n       A 39.5000 39.5000 0 0 1 93.7969 58.5000'
      ),
      REAL_TRAY_PATHS
    );
    assert.equal(
      REAL_TRAY_PATHS.split('fill="#000000"').length - 1,
      2,
      "both fills survived the extraction"
    );
  });

  test("the lib's geometry constants match that source's own viewBox", () => {
    const [markWidth, extent] = realTrayViewBox();

    assert.deepEqual([markWidth, extent], [112, 121]);
    assert.equal(
      makeSquareTray(extent, REAL_TRAY_PATHS),
      trayDocument(
        extent,
        `translate(${(extent - markWidth) / 2}, 0) scale(1)`,
        REAL_TRAY_PATHS
      )
    );
  });
});

describe("ISS-5303: the tray documents generate-icons.cjs rasterizes", () => {
  test("the entrypoint builds trays at exactly the expected sizes", () => {
    assert.deepEqual(ENTRYPOINT_TRAY_SIZES, [...EXPECTED_TRANSFORMS.keys()]);
  });

  for (const size of EXPECTED_TRANSFORMS.keys()) {
    test(`emits the exact ${size}-unit document for the real mark`, () => {
      const transform = EXPECTED_TRANSFORMS.get(size);
      assert.ok(transform, `no pinned transform for size ${size}`);

      assert.equal(
        makeSquareTray(size, REAL_TRAY_PATHS),
        trayDocument(size, transform, REAL_TRAY_PATHS)
      );
    });
  }

  test("size parameterizes the canvas, the scale and the centring together", () => {
    assert.notEqual(
      makeSquareTray(72, REAL_TRAY_PATHS),
      makeSquareTray(144, REAL_TRAY_PATHS)
    );
  });
});

const STUB_PATH = '<path d="M0 0h1v1z"/>';

describe("ISS-5303: tray-path extraction branches the real SVG cannot reach", () => {
  test("drops non-path elements and descends into groups", () => {
    assert.equal(
      extractTrayPaths(
        '<svg><rect x="0"/><path d="a"/><g><path d="b" fill="#000"/></g></svg>'
      ),
      '<path d="a"/>\n    <path d="b" fill="#000"/>'
    );
  });

  test("is not stateful across calls", () => {
    const svg = '<svg><path d="a"/><path d="b"/></svg>';

    assert.equal(extractTrayPaths(svg), extractTrayPaths(svg));
  });

  test("refuses a tray SVG with no path at all", () => {
    assert.throws(
      () => extractTrayPaths('<svg><rect x="0" y="0"/></svg>'),
      NO_PATH_ELEMENTS_MESSAGE
    );
  });

  test("embeds the caller's paths verbatim", () => {
    assert.ok(
      makeSquareTray(121, STUB_PATH).includes(`\n    ${STUB_PATH}\n`),
      "the stub path is not embedded as given"
    );
  });
});

describe("ISS-5303: generate-icons.cjs is wired to the lib", () => {
  test("requires exactly the two helpers the lib exports for it", () => {
    const entrypoint = parseDesktopScript(ENTRYPOINT);

    assert.deepEqual(requiredNamesFrom(entrypoint, LIB_MODULE), [
      "extractTrayPaths",
      "makeSquareTray",
    ]);
  });

  test("the required names are the ones the lib actually exports", () => {
    const required = requiredNamesFrom(
      parseDesktopScript(ENTRYPOINT),
      LIB_MODULE
    );
    const exported: Record<string, unknown> = {
      extractTrayPaths,
      makeSquareTray,
    };

    for (const name of required) {
      assert.notEqual(
        exported[name],
        undefined,
        `${ENTRYPOINT} requires ${name}, which the lib does not export`
      );
    }
  });

  test("keeps no local copy of either helper", () => {
    const declared = declaredFunctionNames(parseDesktopScript(ENTRYPOINT));

    assert.deepEqual(
      declared.filter(
        (name) => name === "extractTrayPaths" || name === "makeSquareTray"
      ),
      []
    );
  });

  test("still extracts once and still builds one tray per size", () => {
    const called = calledIdentifiers(parseDesktopScript(ENTRYPOINT));

    assert.equal(
      called.filter((name) => name === "extractTrayPaths").length,
      1
    );
    assert.equal(
      called.filter((name) => name === "makeSquareTray").length,
      ENTRYPOINT_TRAY_SIZES.length
    );
  });
});
