import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PostHogConsentStoreGuard } from "./posthog-consent-store-guard";

class FakeConsentManager {
  readonly instance: unknown;
  constructor(instance: unknown) {
    this.instance = instance;
  }
}

const client = {
  __loaded: false,
  consent: new FakeConsentManager(null),
};

vi.mock("@posthog/next", () => ({ usePostHog: () => client }));

beforeEach(() => {
  client.__loaded = false;
  client.consent = new FakeConsentManager(null);
});

describe("PostHogConsentStoreGuard", () => {
  it("gives an uninitialized client a fresh consent manager of the same class", () => {
    const stale = client.consent;

    render(<PostHogConsentStoreGuard />);

    expect(client.consent).not.toBe(stale);
    expect(client.consent).toBeInstanceOf(FakeConsentManager);
    expect(client.consent.instance).toBe(client);
  });

  it("leaves an initialized client's consent manager alone", () => {
    client.__loaded = true;
    const live = client.consent;

    render(<PostHogConsentStoreGuard />);

    expect(client.consent).toBe(live);
  });
});
