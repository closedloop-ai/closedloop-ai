import assert from "node:assert/strict";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import type { BrowserWindow } from "electron";
import { afterAll, afterEach, beforeAll, describe, test } from "vitest";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  openedExternalUrls,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

type WindowOpenHandler = (details: { url: string }) => { action: string };
type WillNavigateListener = (
  event: { preventDefault: () => void },
  url: string
) => void;

type WillFrameNavigateListener = (details: {
  url: string;
  isMainFrame: boolean;
  preventDefault: () => void;
}) => void;

type InstallGuards = (options: {
  browserWindow: BrowserWindow;
  isAllowedNavigation: (url: string) => boolean;
  isCurrentWindow: () => boolean;
}) => void;

describe("renderer window-open guard", () => {
  let mock: ElectronModuleMock;
  let installRendererNavigationGuards: InstallGuards;

  beforeAll(async () => {
    mock = registerElectronModuleMock();
    const guards = await import(
      "../src/main/lifecycle/renderer-navigation-guards.js"
    );
    installRendererNavigationGuards = guards.installRendererNavigationGuards;
  });

  afterAll(() => {
    mock.deregister();
  });

  afterEach(() => {
    resetElectronModuleStub();
  });

  function installOnFakeWindow(): {
    openWindow: WindowOpenHandler;
    navigate: (url: string) => boolean;
    navigateFrame: (url: string, isMainFrame: boolean) => boolean;
  } {
    const registered: {
      open?: WindowOpenHandler;
      navigate?: WillNavigateListener;
      navigateFrame?: WillFrameNavigateListener;
    } = {};
    const browserWindow = {
      webContents: {
        setWindowOpenHandler: (handler: WindowOpenHandler) => {
          registered.open = handler;
        },
        on: (event: string, listener: unknown) => {
          if (event === "will-navigate") {
            registered.navigate = listener as WillNavigateListener;
          }
          if (event === "will-frame-navigate") {
            registered.navigateFrame = listener as WillFrameNavigateListener;
          }
        },
        downloadURL: () => undefined,
      },
    } as unknown as BrowserWindow;
    installRendererNavigationGuards({
      browserWindow,
      isAllowedNavigation: (url) => url.startsWith("app://renderer/"),
      isCurrentWindow: () => true,
    });
    const { open, navigate, navigateFrame } = registered;
    if (!(open && navigate && navigateFrame)) {
      throw new Error("the guards did not register every handler");
    }
    return {
      openWindow: open,
      navigate: (url) => {
        let prevented = false;
        navigate(
          {
            preventDefault: () => {
              prevented = true;
            },
          },
          url
        );
        return prevented;
      },
      navigateFrame: (url, isMainFrame) => {
        let prevented = false;
        navigateFrame({
          url,
          isMainFrame,
          preventDefault: () => {
            prevented = true;
          },
        });
        return prevented;
      },
    };
  }

  for (const url of [
    "https://preview-abc123.vercel.app/",
    "http://example.com/docs?page=1",
  ]) {
    test(`opens ${url} in the system browser, never in a new app window`, () => {
      const { openWindow } = installOnFakeWindow();

      assert.deepEqual(openWindow({ url }), { action: "deny" });
      assert.deepEqual(openedExternalUrls(), [url]);
    });
  }

  for (const url of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "custom-scheme://open",
    "not a url",
  ]) {
    test(`refuses ${url}`, () => {
      const { openWindow } = installOnFakeWindow();

      assert.deepEqual(openWindow({ url }), { action: "deny" });
      assert.deepEqual(openedExternalUrls(), []);
    });
  }

  test("the window itself does not navigate to an external page", () => {
    const { navigate } = installOnFakeWindow();

    assert.equal(navigate("https://preview-abc123.vercel.app/"), true);
    assert.equal(navigate("app://renderer/index.html"), false);
  });

  test("lets an iframe load a public Storybook story and nothing else", () => {
    const { navigateFrame } = installOnFakeWindow();
    const story = `${PRODUCTION_STORYBOOK_BASE_URL}/iframe.html?id=a--b&viewMode=story`;

    assert.equal(navigateFrame(story, false), false);
    assert.equal(
      navigateFrame(
        "https://prototypes-git-vibe-x.preview.stage.example/storybook/iframe.html",
        false
      ),
      true
    );
    assert.equal(
      navigateFrame(
        "https://prototypes.preview.stage.example/style-lab",
        false
      ),
      true
    );
    assert.equal(navigateFrame(story, true), true);
  });
});
