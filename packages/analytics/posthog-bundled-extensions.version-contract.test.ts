import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { shippedPostHogVersion } from "./posthog-test-harness";

const packageManifest = z.object({ version: z.string() });

describe("posthog-js-shipped (ISS-13487)", () => {
  it("is the posthog-js version @posthog/next initializes, so a bundled extension matches its core", () => {
    const manifest = packageManifest.parse(
      createRequire(import.meta.url)("posthog-js-shipped/package.json")
    );

    expect(manifest.version).toBe(shippedPostHogVersion());
  });
});
