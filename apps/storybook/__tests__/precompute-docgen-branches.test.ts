// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOCGEN_TS_PLUGIN_NAME,
  type DocgenScope,
  docgenPluginGlob,
  precomputeDocgen,
} from "../.storybook/precompute-docgen";

type Transform = (this: unknown, code: string, id: string) => unknown;
type Hook = (this: unknown) => unknown;

const fsControl = vi.hoisted(() => ({ hidePackages: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) =>
      fsControl.hidePackages ? false : actual.existsSync(path),
  };
});

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "precompute-docgen-branches-"));
  fsControl.hidePackages = false;
});

afterEach(() => {
  fsControl.hidePackages = false;
  rmSync(root, { recursive: true, force: true });
});

describe("precomputeDocgen branches", () => {
  it("replays a block recorded from a disk source with no trailing newline", async () => {
    const path = join(root, "packages/app/no-newline.tsx");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "disk");
    const docgen: Plugin = {
      name: DOCGEN_TS_PLUGIN_NAME,
      transform: vi.fn(function plugin(this: unknown, code: string) {
        return { code: `${code}\nBLOCK`, map: null };
      }),
    };
    const releaseHeap = vi.fn();
    const plugin = precomputeDocgen(docgen, scope(), releaseHeap);
    (plugin.configResolved as (c: { root: string }) => void)({ root });
    await (plugin.buildStart as Hook).call({ warn: vi.fn() });
    expect(releaseHeap).toHaveBeenCalledTimes(1);

    expect(
      (docgen.transform as Transform).call({ warn: vi.fn() }, "compiled", path)
    ).toEqual({ code: "compiled\nBLOCK", map: null });
  });

  it("throws when the docgen plugin package cannot be found", () => {
    fsControl.hidePackages = true;
    expect(() => docgenPluginGlob()).toThrow(
      "react-docgen-typescript is not installed"
    );
  });
});

function scope(): DocgenScope {
  return { include: [`${root}/**/*.tsx`], exclude: [] };
}
