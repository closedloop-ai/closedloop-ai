import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { z } from "zod";

type RdsCredentialsInit = {
  roleArn: string | undefined;
  region: string;
  minRemainingMs?: number;
};

type CredentialProvider = ReturnType<typeof defaultProvider>;
type Credentials = Awaited<ReturnType<CredentialProvider>>;

export function createRdsCredentialsProvider(
  init: RdsCredentialsInit
): CredentialProvider {
  const minRemainingMs = init.minRemainingMs ?? 0;
  let selected: CredentialProvider | null = null;
  let cached: Credentials | null = null;
  let inFlight: Promise<Credentials> | null = null;

  const resolve = async (): Promise<Credentials> => {
    if (selected) {
      return await selected();
    }
    const selection = await selectCredentialProvider(init);
    selected = selection.provider;
    return selection.credentials;
  };

  const refresh = (): Promise<Credentials> => {
    inFlight ??= resolve()
      .then((credentials) => {
        cached = credentials;
        return credentials;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  return async () => {
    const remaining = cached ? remainingLifetimeMs(cached) : 0;
    if (!cached || remaining <= minRemainingMs) {
      return await refresh();
    }
    if (remaining < minRemainingMs + CREDENTIAL_REFRESH_WINDOW_MS) {
      refresh().catch(() => {});
    }
    return cached;
  };
}

async function selectCredentialProvider(init: RdsCredentialsInit) {
  let oidcFailure: unknown = OIDC_NOT_CONFIGURED;
  const { roleArn } = init;

  if (roleArn) {
    try {
      const { awsCredentialsProvider } = await import("@vercel/functions/oidc");
      const oidcProvider = awsCredentialsProvider({
        roleArn,
        clientConfig: { region: init.region },
      });
      return { provider: oidcProvider, credentials: await oidcProvider() };
    } catch (error) {
      oidcFailure = error;
    }
  }

  const chainProvider = defaultProvider({
    clientConfig: { region: init.region },
  });
  try {
    return { provider: chainProvider, credentials: await chainProvider() };
  } catch (chainFailure) {
    throw credentialChainExhausted(oidcFailure, chainFailure);
  }
}

function credentialChainExhausted(
  oidcFailure: unknown,
  chainFailure: unknown
): Error {
  return new Error(
    `Unable to resolve AWS credentials for RDS IAM auth. Tried in order: (1) Vercel OIDC via @vercel/functions/oidc, which failed with ${describeFailure(oidcFailure)}; (2) the AWS credential chain (container/task role, instance role, environment, profile), which failed with ${describeFailure(chainFailure)}.`
  );
}

function describeFailure(failure: unknown): string {
  if (failure === OIDC_NOT_CONFIGURED) {
    return "no role ARN to assume, so it was never attempted";
  }
  if (!(failure instanceof Error)) {
    return "a non-Error throw";
  }
  const details = failureDiscriminators(failure);
  return details.length > 0
    ? `${failure.name} (${details.join(", ")})`
    : failure.name;
}

function failureDiscriminators(failure: Error): string[] {
  const parsed = DISCRIMINATING_ERROR_FIELDS.safeParse(failure);
  if (!parsed.success) {
    return [];
  }

  const details: string[] = [];
  if (parsed.data.code) {
    details.push(`code ${parsed.data.code}`);
  }
  const status = parsed.data.$metadata?.httpStatusCode;
  if (status !== undefined) {
    details.push(`HTTP ${status}`);
  }
  return details;
}

const DISCRIMINATING_ERROR_FIELDS = z.object({
  code: z.string().min(1).optional(),
  $metadata: z.object({ httpStatusCode: z.number().optional() }).optional(),
});

const OIDC_NOT_CONFIGURED = Symbol("oidc-not-configured");

/**
 * The AWS SDK's own window (`credentialsTreatedAsExpired` in
 * `@aws-sdk/credential-provider-node`), restated because the SDK marks that
 * export `@internal`.
 */
const CREDENTIAL_REFRESH_WINDOW_MS = 5 * 60 * 1000;

function remainingLifetimeMs(credentials: Credentials): number {
  return credentials.expiration === undefined
    ? Number.POSITIVE_INFINITY
    : credentials.expiration.getTime() - Date.now();
}
