import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { formatUrl } from "@aws-sdk/util-format-url";
import { describeCause } from "@repo/http-service/describe-cause";
import { log } from "@repo/observability/log";
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";

export type RedisIamConfig = {
  cacheName: string;
  userId: string;
  region: string;
};

export type RedisIamAuth = {
  userId: string;
  mintToken(): Promise<string>;
};

type CredentialProvider = ReturnType<typeof fromNodeProviderChain>;
type AwsCredentials = Awaited<ReturnType<CredentialProvider>>;

export function createRedisIamAuth(
  config: RedisIamConfig,
  deps: { credentials?: CredentialProvider; now?: () => Date } = {}
): RedisIamAuth {
  const credentials = deps.credentials ?? fromNodeProviderChain();
  const now = deps.now ?? (() => new Date());
  const signer = new SignatureV4({
    service: ELASTICACHE_SIGNING_NAME,
    region: config.region,
    credentials: () => credentialsOutlivingFloor(credentials, now()),
    sha256: Hash.bind(null, "sha256"),
  });
  return {
    userId: config.userId,
    async mintToken() {
      const presigned = await signer.presign(
        {
          method: "GET",
          protocol: TOKEN_PROTOCOL,
          hostname: config.cacheName,
          path: "/",
          query: {
            Action: "connect",
            User: config.userId,
            ResourceType: "ServerlessCache",
          },
          headers: { host: config.cacheName },
        },
        { expiresIn: TOKEN_TTL_SECONDS, signingDate: now() }
      );
      return formatUrl(presigned).replace(`${TOKEN_PROTOCOL}//`, "");
    },
  };
}

export type IamRedisClient = {
  readonly options: { username?: string; password?: string; db?: number };
  condition: { select: number; subscriber: unknown } | null;
  readonly mode: string;
  auth(username: string, password: string): Promise<unknown>;
  connect(): Promise<void>;
  disconnect(reconnect?: boolean): void;
  on(event: "ready" | "close" | "end", listener: () => void): unknown;
};

export function connectWithIamAuth(
  client: IamRedisClient,
  auth: RedisIamAuth
): void {
  client.options.username = auth.userId;
  let ended = false;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let ageTimer: ReturnType<typeof setTimeout> | undefined;
  let tokenMinted: () => void = () => undefined;
  const firstToken = new Promise<void>((resolve) => {
    tokenMinted = resolve;
  });
  client.condition ??= { select: client.options.db ?? 0, subscriber: false };
  const connectNow = client.connect.bind(client);
  const firstConnect = firstToken.then(() => {
    client.connect = connectNow;
    return connectNow();
  });
  client.connect = () => firstConnect;

  const refresh = (): void => {
    auth.mintToken().then(
      (token) => {
        if (ended) {
          return;
        }
        client.options.password = token;
        tokenMinted();
        refreshTimer = setTimeout(refresh, TOKEN_REFRESH_MS).unref();
      },
      (error: unknown) => {
        if (ended) {
          return;
        }
        log.warn("Realtime Redis IAM token mint failed", {
          event: REDIS_IAM_TOKEN_FAILED_EVENT,
          cause: describeCause(error),
        });
        refreshTimer = setTimeout(refresh, TOKEN_RETRY_MS).unref();
      }
    );
  };

  const armRenewal = (): void => {
    clearTimeout(ageTimer);
    ageTimer = setTimeout(renew, MAX_CONNECTION_AGE_MS).unref();
  };
  const renew = (): void => {
    if (client.mode !== NORMAL_MODE) {
      log.info("Realtime Redis IAM connection renewed", {
        event: REDIS_IAM_RECONNECT_EVENT,
      });
      client.disconnect(true);
      return;
    }
    auth
      .mintToken()
      .then((token) => client.auth(auth.userId, token))
      .then(armRenewal, (error: unknown) => {
        log.warn("Realtime Redis IAM re-authentication failed", {
          event: REDIS_IAM_REAUTH_FAILED_EVENT,
          cause: describeCause(error),
        });
      });
  };

  client.on("ready", armRenewal);
  client.on("close", () => clearTimeout(ageTimer));
  client.on("end", () => {
    ended = true;
    clearTimeout(ageTimer);
    clearTimeout(refreshTimer);
  });
  client.connect().catch(() => undefined);
  refresh();
}

const ELASTICACHE_SIGNING_NAME = "elasticache";
const TOKEN_PROTOCOL = "http:";
export const TOKEN_TTL_SECONDS = 900;
export const TOKEN_REFRESH_MS = 4 * 60 * 1000;
export const CREDENTIALS_FLOOR_MS = 5 * 60 * 1000;
export const TOKEN_RETRY_MS = 30 * 1000;
export const MAX_CONNECTION_AGE_MS = 11 * 60 * 60 * 1000;

export const REDIS_IAM_TOKEN_FAILED_EVENT = "realtime.redis_iam_token_failed";
export const REDIS_IAM_RECONNECT_EVENT = "realtime.redis_iam_reconnect";
export const REDIS_IAM_REAUTH_FAILED_EVENT = "realtime.redis_iam_reauth_failed";
export const CREDENTIALS_EXPIRING_CODE = "credentials_expiring";
const NORMAL_MODE = "normal";

async function credentialsOutlivingFloor(
  provider: CredentialProvider,
  now: Date
): Promise<AwsCredentials> {
  const cached = await provider();
  if (outlivesFloor(cached, now)) {
    return cached;
  }
  const refreshed = await provider({ forceRefresh: true });
  if (outlivesFloor(refreshed, now)) {
    return refreshed;
  }
  throw Object.assign(
    new Error("AWS credentials expire inside the token refresh floor"),
    { code: CREDENTIALS_EXPIRING_CODE }
  );
}

function outlivesFloor(credentials: AwsCredentials, now: Date): boolean {
  return (
    credentials.expiration === undefined ||
    credentials.expiration.getTime() - now.getTime() >= CREDENTIALS_FLOOR_MS
  );
}
