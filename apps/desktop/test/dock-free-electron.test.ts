import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, test } from "vitest";
import config from "../playwright.config.js";
import dockFreeElectronGlobalSetup, {
  bundleOfExecutable,
  type DockFreeElectronContext,
  ELECTRON_OVERRIDE_DIST_PATH_ENV,
  installDockFreeElectron,
  processDockFreeElectronContext,
} from "./e2e/helpers/dock-free-electron.js";

const DESKTOP_ROOT = fileURLToPath(new URL("..", import.meta.url));
const STOCK_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>com.github.Electron</string>
</dict>
</plist>
`;
const UI_ELEMENT_ENTRY = "\t<key>LSUIElement</key>\n\t<true/>\n</dict>";
const EXECUTABLE_MODE = 0o755;
const FRAMEWORK_LINK_TARGET = "Versions/Current/Electron Framework";
const CANNOT_MARK = /cannot set it/;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("Dock-free Electron for local e2e runs (ISS-14383)", () => {
  test("a macOS run launches a clone marked LSUIElement and removes it after", () => {
    const fixture = newFixture({ platform: "darwin" });

    const teardown = installDockFreeElectron(fixture.context);

    const distDir = fixture.context.env[ELECTRON_OVERRIDE_DIST_PATH_ENV];
    assert.ok(distDir, "the run points require('electron') at the clone");
    assert.equal(path.dirname(distDir), fixture.context.tempRoot);
    const clone = path.join(distDir, "Electron.app");
    const plist = fs.readFileSync(
      path.join(clone, "Contents/Info.plist"),
      "utf8"
    );
    assert.ok(plist.endsWith(`${UI_ELEMENT_ENTRY}\n</plist>\n`));
    fs.accessSync(
      path.join(clone, "Contents/MacOS/Electron"),
      fs.constants.X_OK
    );
    assert.equal(
      fs.readlinkSync(
        path.join(
          clone,
          "Contents/Frameworks/Electron Framework.framework/Electron Framework"
        )
      ),
      FRAMEWORK_LINK_TARGET
    );
    assert.equal(
      fs.readFileSync(
        path.join(fixture.stockBundle, "Contents/Info.plist"),
        "utf8"
      ),
      STOCK_PLIST,
      "the installed bundle is left as it was"
    );

    assert.ok(teardown);
    teardown();
    assert.equal(fs.existsSync(distDir), false);
  });

  const previousOverrideCases: { name: string; env: NodeJS.ProcessEnv }[] = [
    { name: "unset", env: {} },
    { name: "blank", env: { [ELECTRON_OVERRIDE_DIST_PATH_ENV]: "" } },
  ];
  for (const previousCase of previousOverrideCases) {
    test(`teardown restores a ${previousCase.name} override, so a second setup in the same process clones again`, () => {
      const fixture = newFixture({ platform: "darwin", env: previousCase.env });
      const envBefore = { ...fixture.context.env };

      const firstTeardown = installDockFreeElectron(fixture.context);
      assert.ok(firstTeardown);
      firstTeardown();
      assert.deepEqual(fixture.context.env, envBefore);

      const secondTeardown = installDockFreeElectron(fixture.context);
      const distDir = fixture.context.env[ELECTRON_OVERRIDE_DIST_PATH_ENV];
      assert.ok(secondTeardown, "the second setup clones instead of skipping");
      assert.ok(distDir);
      fs.accessSync(
        path.join(distDir, "Electron.app/Contents/MacOS/Electron"),
        fs.constants.X_OK
      );
      secondTeardown();
      assert.deepEqual(fixture.context.env, envBefore);
    });
  }

  test("a macOS run first removes clones a killed run left over an hour ago", () => {
    const fixture = newFixture({ platform: "darwin" });
    const { tempRoot } = fixture.context;
    const staleClone = path.join(tempRoot, "desktop-e2e-electron-stale");
    const recentClone = path.join(tempRoot, "desktop-e2e-electron-recent");
    const unrelated = path.join(tempRoot, "unrelated-old-dir");
    fs.mkdirSync(path.join(staleClone, "Electron.app"), { recursive: true });
    fs.mkdirSync(recentClone);
    fs.mkdirSync(unrelated);
    const twoHoursAgo = new Date(Date.now() - TWO_HOURS_MS);
    fs.utimesSync(staleClone, twoHoursAgo, twoHoursAgo);
    fs.utimesSync(unrelated, twoHoursAgo, twoHoursAgo);

    const teardown = installDockFreeElectron(fixture.context);

    assert.equal(fs.existsSync(staleClone), false);
    assert.ok(
      fs.existsSync(recentClone),
      "a clone made inside the hour may belong to a running suite"
    );
    assert.ok(fs.existsSync(unrelated));
    assert.ok(teardown);
    teardown();
  });

  const stockCases: {
    name: string;
    platform: NodeJS.Platform;
    env: NodeJS.ProcessEnv;
  }[] = [
    { name: "Linux has no Dock", platform: "linux", env: {} },
    {
      name: "a PWDEBUG run is watched",
      platform: "darwin",
      env: { PWDEBUG: "1" },
    },
    {
      name: "a caller-set override wins",
      platform: "darwin",
      env: { [ELECTRON_OVERRIDE_DIST_PATH_ENV]: "/opt/custom-electron" },
    },
  ];
  for (const stockCase of stockCases) {
    test(`keeps the stock bundle: ${stockCase.name}`, () => {
      const fixture = newFixture({
        platform: stockCase.platform,
        env: stockCase.env,
      });
      const envBefore = { ...fixture.context.env };

      assert.equal(installDockFreeElectron(fixture.context), undefined);

      assert.deepEqual(fixture.context.env, envBefore);
      assert.deepEqual(fs.readdirSync(fixture.context.tempRoot), []);
      assert.equal(fixture.stockBundleReads(), 0);
    });
  }

  test("a plist it cannot mark fails the setup instead of launching a Dock icon", () => {
    const fixture = newFixture({ platform: "darwin" });
    fs.writeFileSync(
      path.join(fixture.stockBundle, "Contents/Info.plist"),
      STOCK_PLIST.replace(
        "</dict>",
        "\t<key>LSUIElement</key>\n\t<false/>\n</dict>"
      )
    );

    assert.throws(() => installDockFreeElectron(fixture.context), CANNOT_MARK);
    assert.equal(
      fixture.context.env[ELECTRON_OVERRIDE_DIST_PATH_ENV],
      undefined
    );
    assert.deepEqual(fs.readdirSync(fixture.context.tempRoot), []);
  });

  test("the desktop e2e config runs it as its global setup", () => {
    assert.equal(
      config.globalSetup,
      path.join(DESKTOP_ROOT, "test/e2e/helpers/dock-free-electron.ts")
    );
    assert.equal(typeof dockFreeElectronGlobalSetup, "function");
  });

  test("processDockFreeElectronContext passes process.env itself, this platform and the OS temp dir", () => {
    const context = processDockFreeElectronContext();

    assert.equal(context.env, process.env);
    assert.equal(context.platform, process.platform);
    assert.equal(context.tempRoot, tmpdir());
  });

  test("the stock bundle is the .app three levels above electron's executable", () => {
    assert.equal(
      bundleOfExecutable(
        "/opt/electron/dist/Electron.app/Contents/MacOS/Electron"
      ),
      "/opt/electron/dist/Electron.app"
    );
  });
});

function newFixture({
  platform,
  env = {},
}: {
  platform: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
}): {
  context: DockFreeElectronContext;
  stockBundle: string;
  stockBundleReads: () => number;
} {
  const root = fs.mkdtempSync(path.join(tmpdir(), "dock-free-electron-"));
  roots.push(root);
  const stockBundle = path.join(root, "dist/Electron.app");
  const executable = path.join(stockBundle, "Contents/MacOS/Electron");
  const framework = path.join(
    stockBundle,
    "Contents/Frameworks/Electron Framework.framework"
  );
  fs.mkdirSync(path.dirname(executable), { recursive: true });
  fs.mkdirSync(framework, { recursive: true });
  fs.writeFileSync(path.join(stockBundle, "Contents/Info.plist"), STOCK_PLIST);
  fs.writeFileSync(executable, "#!/bin/sh\n", { mode: EXECUTABLE_MODE });
  fs.symlinkSync(
    FRAMEWORK_LINK_TARGET,
    path.join(framework, "Electron Framework")
  );
  const tempRoot = path.join(root, "tmp");
  fs.mkdirSync(tempRoot);
  let reads = 0;
  return {
    context: {
      platform,
      env: { ...env },
      stockBundle: () => {
        reads += 1;
        return stockBundle;
      },
      tempRoot,
    },
    stockBundle,
    stockBundleReads: () => reads,
  };
}

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
