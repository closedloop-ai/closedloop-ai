import { createHash } from "node:crypto";
import { AppTelemetrySchema } from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { z } from "zod";
import { unwrapApiResultData } from "../util/api-response-utils.js";
import { fetchJsonAndParse } from "../util/fetch-json-and-parse.js";

export type TelemetryOrgApiKeyReader = {
  getApiKey: () => string | null;
};

export type CreateTelemetryOrgProviderOptions = {
  apiKeyStore: TelemetryOrgApiKeyReader;
  getApiOrigin: () => string;
  fetchImpl?: typeof fetch;
};

export type TelemetryOrgProvider = {
  getOrganizationId: () => string | undefined;
  warm: () => void;
};

const meOrganizationSchema = z
  .object({ organizationId: z.string().min(1) })
  .passthrough();

const ME_PATH = "/me";

const ME_REQUEST_TIMEOUT_MS = 10_000;

function asTelemetryValidOrganizationId(
  organizationId: string
): string | undefined {
  const result = AppTelemetrySchema.safeParse({
    [TelemetryAttribute.AppOrganizationId]: organizationId,
  });
  return result.success ? organizationId : undefined;
}

export function createTelemetryOrgProvider(
  options: CreateTelemetryOrgProviderOptions
): TelemetryOrgProvider {
  const fetchImpl = options.fetchImpl ?? fetch;

  let cachedFingerprint: string | null = null;
  let cachedOrganizationId: string | undefined;
  let inFlightFingerprint: string | null = null;

  function reset(): void {
    cachedFingerprint = null;
    cachedOrganizationId = undefined;
    inFlightFingerprint = null;
  }

  function fingerprintOf(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }

  function ensureResolution(key: string, fingerprint: string): void {
    if (inFlightFingerprint === fingerprint) {
      return;
    }
    inFlightFingerprint = fingerprint;
    resolveOrganizationId(key)
      .then((organizationId) => {
        if (organizationId && cachedFingerprint === fingerprint) {
          cachedOrganizationId = organizationId;
        }
      })
      .catch(() => {})
      .finally(() => {
        if (inFlightFingerprint === fingerprint) {
          inFlightFingerprint = null;
        }
      });
  }

  async function resolveOrganizationId(
    key: string
  ): Promise<string | undefined> {
    let apiOrigin: string;
    try {
      apiOrigin = options.getApiOrigin();
    } catch {
      return undefined;
    }

    const parsed = await fetchJsonAndParse(ME_PATH, meOrganizationSchema, {
      apiOrigin,
      token: key,
      unwrap: unwrapApiResultData,
      sentinel: undefined,
      headers: { Accept: "application/json" },
      timeoutMs: ME_REQUEST_TIMEOUT_MS,
      fetchImpl,
    });
    return parsed
      ? asTelemetryValidOrganizationId(parsed.organizationId)
      : undefined;
  }

  function sync(): { key: string; fingerprint: string } | null {
    const key = options.apiKeyStore.getApiKey();
    if (!key) {
      if (cachedFingerprint !== null || cachedOrganizationId !== undefined) {
        reset();
      }
      return null;
    }

    const fingerprint = fingerprintOf(key);
    if (fingerprint !== cachedFingerprint) {
      cachedFingerprint = fingerprint;
      cachedOrganizationId = undefined;
    }
    return { key, fingerprint };
  }

  return {
    getOrganizationId() {
      const current = sync();
      if (!current) {
        return undefined;
      }
      if (cachedOrganizationId === undefined) {
        ensureResolution(current.key, current.fingerprint);
      }
      return cachedOrganizationId;
    },
    warm() {
      const current = sync();
      if (current && cachedOrganizationId === undefined) {
        ensureResolution(current.key, current.fingerprint);
      }
    },
  };
}
