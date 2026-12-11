import { createHash } from "node:crypto";
import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";
import { unwrapApiResultData } from "../util/api-response-utils.js";
import { desktopClientAttributionHeaders } from "../util/desktop-client-attribution-provider.js";
import { sameUserIdentity } from "../util/user-identity.js";

export type ApiKeyUserIdentity = {
  userId: string | null;
  organizationId: string | null;
};

export type ApiKeyIdentityResolverOptions = {
  getApiKey: () => string | null;
  getApiOrigin: () => string;
  fetchImpl?: typeof fetch;
};

export class ApiKeyIdentityResolver {
  private cached: {
    credentialKey: string;
    userId: string;
    organizationId: string;
  } | null = null;
  private inFlightCredentialKey: string | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly options: ApiKeyIdentityResolverOptions;
  private readonly listeners = new Set<() => void>();
  private notified: ApiKeyUserIdentity | null = null;

  constructor(options: ApiKeyIdentityResolverOptions) {
    this.options = options;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  resolve(): ApiKeyUserIdentity | null {
    const apiKey = this.options.getApiKey();
    if (!apiKey) {
      this.cached = null;
      this.inFlightCredentialKey = null;
      this.cancelRetry();
      this.notifyIfChanged(null);
      return null;
    }

    const credentialKey = this.credentialKey(apiKey);
    if (this.cached?.credentialKey === credentialKey) {
      const identity = {
        userId: this.cached.userId,
        organizationId: this.cached.organizationId,
      };
      this.notifyIfChanged(identity);
      return identity;
    }

    this.cached = null;
    this.warm(apiKey, credentialKey, 1);
    this.notifyIfChanged(null);
    return null;
  }

  private notifyIfChanged(identity: ApiKeyUserIdentity | null): void {
    if (sameUserIdentity(this.notified, identity)) {
      return;
    }
    this.notified = identity;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {}
    }
  }

  private credentialKey(apiKey: string): string {
    const fingerprint = createHash("sha256").update(apiKey).digest("hex");
    return `${fingerprint}@${this.options.getApiOrigin()}`;
  }

  private warm(apiKey: string, credentialKey: string, attempt: number): void {
    if (this.inFlightCredentialKey === credentialKey) {
      return;
    }
    this.inFlightCredentialKey = credentialKey;
    this.cancelRetry();
    this.fetchIdentity(apiKey)
      .then((outcome) => {
        if (this.inFlightCredentialKey !== credentialKey) {
          return;
        }
        this.inFlightCredentialKey = null;
        if (outcome.identity) {
          this.cached = { credentialKey, ...outcome.identity };
          this.notifyIfChanged(outcome.identity);
          return;
        }
        if (outcome.retryable) {
          this.scheduleRetry(attempt + 1);
        }
      })
      .catch(() => {
        if (this.inFlightCredentialKey === credentialKey) {
          this.inFlightCredentialKey = null;
        }
      });
  }

  private scheduleRetry(attempt: number): void {
    if (attempt > MAX_IDENTITY_LOOKUP_ATTEMPTS) {
      return;
    }
    this.cancelRetry();
    const timer = setTimeout(
      () => {
        this.retryTimer = null;
        const activeApiKey = this.options.getApiKey();
        if (!activeApiKey) {
          return;
        }
        const activeCredentialKey = this.credentialKey(activeApiKey);
        if (this.cached?.credentialKey === activeCredentialKey) {
          return;
        }
        this.warm(activeApiKey, activeCredentialKey, attempt);
      },
      exponentialBackoffMs(
        attempt,
        IDENTITY_RETRY_BASE_MS,
        IDENTITY_RETRY_MAX_MS
      )
    );
    timer.unref?.();
    this.retryTimer = timer;
  }

  private cancelRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async fetchIdentity(apiKey: string): Promise<IdentityFetchOutcome> {
    let url: string;
    try {
      url = new URL("/me", this.options.getApiOrigin()).toString();
    } catch {
      return { identity: null, retryable: false };
    }

    const fetchImpl = this.options.fetchImpl ?? fetch;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: {
          ...desktopClientAttributionHeaders(),
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return { identity: null, retryable: true };
    }
    if (!response.ok) {
      return { identity: null, retryable: response.status >= 500 };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { identity: null, retryable: true };
    }
    const data = unwrapApiResultData(body);
    return typeof data.id === "string" &&
      typeof data.organizationId === "string"
      ? {
          identity: { userId: data.id, organizationId: data.organizationId },
          retryable: false,
        }
      : { identity: null, retryable: false };
  }
}

const MAX_IDENTITY_LOOKUP_ATTEMPTS = 4;
const IDENTITY_RETRY_BASE_MS = 2000;
const IDENTITY_RETRY_MAX_MS = 30_000;

type IdentityFetchOutcome = {
  identity: { userId: string; organizationId: string } | null;
  retryable: boolean;
};
