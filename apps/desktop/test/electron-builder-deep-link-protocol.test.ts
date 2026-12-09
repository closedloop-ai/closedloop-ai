import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DESKTOP_DEEP_LINK_SCHEME } from "@repo/api/src/types/desktop-deep-link";
import { describe, test } from "vitest";
import { parse } from "yaml";

const CONFIG_PATH = path.resolve("electron-builder.yml");

type ProtocolEntry = {
  name?: string;
  schemes?: string[];
  role?: string;
};

function readProtocols(): ProtocolEntry[] {
  const config = parse(fs.readFileSync(CONFIG_PATH, "utf8")) as {
    protocols?: ProtocolEntry[];
  };
  return config.protocols ?? [];
}

describe("electron-builder deep-link protocol (ISS-6109)", () => {
  test("declares the shared deep-link scheme so installers register it", () => {
    const schemes = readProtocols().flatMap((entry) => entry.schemes ?? []);
    assert.ok(
      schemes.includes(DESKTOP_DEEP_LINK_SCHEME),
      `electron-builder.yml must declare the "${DESKTOP_DEEP_LINK_SCHEME}" scheme; found: ${JSON.stringify(schemes)}`
    );
  });

  test("gives the protocol entry a name, which macOS requires", () => {
    const entry = readProtocols().find((candidate) =>
      (candidate.schemes ?? []).includes(DESKTOP_DEEP_LINK_SCHEME)
    );
    assert.ok(entry, "deep-link protocol entry missing");
    assert.equal(typeof entry.name, "string");
    assert.notEqual(entry.name, "");
  });

  test("claims only the one scheme the handler actually accepts", () => {
    const schemes = readProtocols().flatMap((entry) => entry.schemes ?? []);
    assert.deepEqual(schemes, [DESKTOP_DEEP_LINK_SCHEME]);
  });
});
