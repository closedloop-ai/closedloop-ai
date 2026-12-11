import assert from "node:assert/strict";
import type { MenuItemConstructorOptions } from "electron";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  installedMenu,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

type AppMenuModule = typeof import("../src/main/app-menu.js");

const APP_NAME = "Closedloop";
const APP_MENU_ROLES = ["about", "services", "hide", "quit"];
const MENU_BAR_ROLES = ["fileMenu", "editMenu", "viewMenu", "windowMenu"];

let mock: ElectronModuleMock;
let appMenu: AppMenuModule;

beforeAll(async () => {
  mock = registerElectronModuleMock();
  appMenu = (await import("../src/main/app-menu.js")) as AppMenuModule;
});

afterAll(() => {
  mock.deregister();
});

afterEach(() => {
  resetElectronModuleStub();
});

const CHECK_FOR_UPDATES = "Check for updates";
const SHOW_WINDOW = "showWindow";
const CHECK = "checkForUpdates";
const NON_DARWIN_PLATFORMS: NodeJS.Platform[] = ["win32", "linux"];
const ALL_PLATFORMS: NodeJS.Platform[] = ["darwin", ...NON_DARWIN_PLATFORMS];

const darwinDeps = {
  appName: APP_NAME,
  platform: "darwin" as NodeJS.Platform,
  showWindow: () => undefined,
  checkForUpdates: () => undefined,
};

describe("application menu", () => {
  it("names the macOS application menu after the app, not Electron", () => {
    const template = appMenu.buildApplicationMenuTemplate(darwinDeps);

    assert.equal(template[0]?.label, APP_NAME);
  });

  it("keeps every standard role the inherited default menu provided", () => {
    const template = appMenu.buildApplicationMenuTemplate(darwinDeps);

    const appRoles = (template[0]?.submenu ?? []).map((entry) => entry.role);
    for (const role of APP_MENU_ROLES) {
      assert.ok(appRoles.includes(role), `app menu must keep the ${role} role`);
    }
    const topRoles = template.map((entry) => entry.role);
    for (const role of MENU_BAR_ROLES) {
      assert.ok(topRoles.includes(role), `menu bar must keep the ${role} role`);
    }
  });

  it("keeps the standard roles off macOS too, where there is no app menu", () => {
    const template = appMenu.buildApplicationMenuTemplate({
      ...darwinDeps,
      platform: "win32",
    });

    const topRoles = template.map((entry) => entry.role);
    for (const role of MENU_BAR_ROLES) {
      assert.ok(topRoles.includes(role), `menu bar must keep the ${role} role`);
    }
    assert.equal(
      template.find((entry) => entry.label === APP_NAME),
      undefined,
      "no macOS-style application menu off darwin"
    );
  });

  it("installs the template it builds", () => {
    appMenu.installApplicationMenu(darwinDeps);

    const menu = installedMenu();
    assert.ok(menu, "an application menu must be installed");
    assert.equal(menu[0]?.label, APP_NAME);
  });
});

describe("Check for updates (ISS-14765)", () => {
  it("sits directly under About in the macOS application menu", () => {
    const appSubmenu = submenuEntries(
      appMenu.buildApplicationMenuTemplate(darwinDeps)[0]
    );

    assert.deepEqual(appSubmenu.slice(0, 3).map(entryName), [
      "about",
      CHECK_FOR_UPDATES,
      "separator",
    ]);
    assert.equal(
      appSubmenu.filter((entry) => entry.label === CHECK_FOR_UPDATES).length,
      1,
      "exactly one Check for updates item"
    );
  });

  it("is first in the File menu off macOS, above Quit, with no other menu changed", () => {
    for (const platform of NON_DARWIN_PLATFORMS) {
      const template = appMenu.buildApplicationMenuTemplate({
        ...darwinDeps,
        platform,
      });

      assert.deepEqual(template.map(entryName), MENU_BAR_ROLES, platform);
      assert.deepEqual(
        submenuEntries(template[0]).map(entryName),
        [CHECK_FOR_UPDATES, "separator", "quit"],
        platform
      );
    }
  });

  it("shows the main window, then runs the injected update check, once per click, on every platform", () => {
    for (const platform of ALL_PLATFORMS) {
      const calls: string[] = [];
      const item = findCheckForUpdatesItem(
        appMenu.buildApplicationMenuTemplate({
          ...darwinDeps,
          platform,
          showWindow: () => calls.push(SHOW_WINDOW),
          checkForUpdates: () => calls.push(CHECK),
        })
      );
      assert.ok(item?.click, `${platform} has a clickable Check for updates`);

      item.click({} as never, {} as never, {} as never);

      assert.deepEqual(calls, [SHOW_WINDOW, CHECK], platform);
    }
  });
});

function entryName(entry: MenuItemConstructorOptions): string | undefined {
  return entry.role ?? entry.label ?? entry.type;
}

function submenuEntries(
  item: MenuItemConstructorOptions | undefined
): MenuItemConstructorOptions[] {
  const submenu = item?.submenu;
  return Array.isArray(submenu) ? submenu : [];
}

function findCheckForUpdatesItem(
  template: MenuItemConstructorOptions[]
): MenuItemConstructorOptions | undefined {
  return template
    .flatMap(submenuEntries)
    .find((entry) => entry.label === CHECK_FOR_UPDATES);
}
