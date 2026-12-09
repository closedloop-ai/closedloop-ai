import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "vitest";
import { parse } from "yaml";
import parkDmgHiddenFiles, {
  type DmgContentEntry,
} from "../scripts/dmg-hidden-files.mjs";

const CONFIG_PATH = path.resolve("electron-builder.yml");
const DEFAULT_ICON_SIZE = 80;
const SUPPORT_FILES = [".background.tiff", ".VolumeIcon.icns", ".fseventsd"];
const MISSING_CONTENTS_ERROR = /dmg\.contents/;

type BuilderConfig = {
  beforePack?: string;
  directories?: { buildResources?: string } | null;
  dmg?: {
    background?: string | null;
    backgroundColor?: string | null;
    contents?: DmgContentEntry[] | null;
    iconSize?: number | null;
  } | null;
};

function readConfig(): BuilderConfig {
  return parse(fs.readFileSync(CONFIG_PATH, "utf8")) as BuilderConfig;
}

describe("DMG hidden-file positions", () => {
  test("electron-builder.yml wires the hook as beforePack", () => {
    assert.equal(readConfig().beforePack, "./scripts/dmg-hidden-files.mjs");
  });

  test("keeps the app and the Applications link inside the window", () => {
    const config = readConfig();
    const { height } = readWindowSize(config);
    const contents = config.dmg?.contents ?? [];
    assert.deepEqual(
      contents.map(({ type, path: entryPath }) => ({ type, path: entryPath })),
      [
        { type: "file", path: undefined },
        { type: "link", path: "/Applications" },
      ]
    );
    for (const entry of contents) {
      assert.ok(entry.y < height, JSON.stringify(entry));
    }
  });

  test("positions each support file below the window, once across repeated runs", () => {
    const config = readConfig();
    const { height } = readWindowSize(config);
    parkDmgHiddenFiles({ packager: { config } });
    parkDmgHiddenFiles({ packager: { config } });

    const positioned = (config.dmg?.contents ?? []).filter(
      (entry) => entry.type === "position"
    );
    for (const file of SUPPORT_FILES) {
      const matches = positioned.filter((entry) => entry.path === file);
      assert.equal(matches.length, 1, `${file}: ${JSON.stringify(positioned)}`);
      assert.ok(matches[0].y > height, JSON.stringify(matches[0]));
    }
  });

  test("keeps every icon within the window's width", () => {
    const config = readConfig();
    const { width } = readWindowSize(config);
    const halfIcon = (config.dmg?.iconSize ?? DEFAULT_ICON_SIZE) / 2;
    parkDmgHiddenFiles({ packager: { config } });

    for (const entry of config.dmg?.contents ?? []) {
      assert.ok(
        entry.x - halfIcon >= 0 && entry.x + halfIcon <= width,
        JSON.stringify(entry)
      );
    }
  });

  test("throws when dmg.contents is not declared", () => {
    assert.throws(
      () => parkDmgHiddenFiles({ packager: { config: { dmg: {} } } }),
      MISSING_CONTENTS_ERROR
    );
  });
});

function readWindowSize(config: BuilderConfig): {
  width: number;
  height: number;
} {
  if (config.dmg?.background != null || config.dmg?.backgroundColor != null) {
    throw new Error("dmg.background or dmg.backgroundColor is set");
  }
  const resources = path.resolve(config.directories?.buildResources ?? "build");
  const background = ["background.tiff", "background.png"]
    .map((name) => path.join(resources, name))
    .find((file) => fs.existsSync(file));
  const png = path.join(resources, "background.png");
  if (background !== png) {
    throw new Error(`dmg-builder would use ${background ?? "its template"}`);
  }
  const header = fs.readFileSync(png);
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}
