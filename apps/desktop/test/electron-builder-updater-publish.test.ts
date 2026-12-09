import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "vitest";
import { parse } from "yaml";

const CONFIG_PATH = path.resolve("electron-builder.yml");

type PublishConfig = {
  provider?: string;
  url?: string;
  useMultipleRangeRequest?: boolean;
};

function readPublish(): PublishConfig {
  const config = parse(fs.readFileSync(CONFIG_PATH, "utf8")) as {
    publish?: PublishConfig;
  };
  return config.publish ?? {};
}

describe("electron-builder updater publish config (ISS-10424)", () => {
  test("asks for one byte range per differential request", () => {
    const publish = readPublish();
    assert.equal(publish.provider, "generic");
    assert.equal(publish.useMultipleRangeRequest, false);
  });
});
