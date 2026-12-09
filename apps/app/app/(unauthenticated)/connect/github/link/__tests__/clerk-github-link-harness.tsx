import { type Mock, vi } from "vitest";

export const RETURN_TO = "/acme/branches";
export const RESUME_PATH = "/connect/github/link?returnTo=%2Facme%2Fbranches";
export const PAGE_URL =
  "http://localhost:3000/connect/github/link?returnTo=%2Facme%2Fbranches";

export const PAST_REVEAL_MS = 500;

export const CLIENT_FAILURE_PATH =
  "/integrations/github/clerk-link/client-failure";

export const LINK_REQUEST_PATH = "/integrations/github/clerk-link";

export const UNRECOGNISED_CLERK_CODE = "external_account_exists";

export const DESTROY_FAILED_CLERK_CODE = "identification_deletion_failed";

export type FakeExternalAccount = {
  provider: string;
  verification?: {
    status?: string;
    error?: unknown;
    externalVerificationRedirectURL?: URL | null;
  } | null;
  destroy?: () => Promise<void>;
  reauthorize?: ReturnType<typeof vi.fn>;
};

/**
 * Named explicitly because this module EXPORTS the factory: the inferred shape
 * reaches into `@vitest/spy` internals, which declaration emit cannot name
 * portably (TS2883). It was a file-local helper before the suite split.
 */
export type LocationMock = {
  href: string;
  origin: string;
  search: string;
  assign: Mock;
  replace: Mock;
  reload: Mock;
};

export function makeLocationMock(url: string): LocationMock {
  const parsed = new URL(url);
  return {
    href: url,
    origin: parsed.origin,
    search: parsed.search,
    assign: vi.fn(),
    replace: vi.fn(),
    reload: vi.fn(),
  };
}

export class FakeClerkApiResponseError extends Error {
  readonly errors: { code: string }[];
  constructor(code: string) {
    super(`clerk refused: ${code}`);
    this.errors = [{ code }];
  }
}

export class FakeReverificationCancelledError extends Error {
  readonly code = "reverification_cancelled";
  constructor() {
    super("reverification cancelled");
  }
}

export function makeReverificationMock() {
  const reverifiedCalls: unknown[][] = [];
  const useReverification = <Args extends unknown[], Result>(
    fetcher: (...args: Args) => Result
  ) => {
    return (...args: Args): Result => {
      reverifiedCalls.push(args);
      return fetcher(...args);
    };
  };
  return { reverifiedCalls, useReverification };
}
