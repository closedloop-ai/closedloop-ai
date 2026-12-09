import { Signer } from "@aws-sdk/rds-signer";
import pg from "pg";
import { type ListenOnlyClient, listenOnly } from "./listen-only-client";
import { ListenerAuth, type ListenerConnectionConfig } from "./listener-config";

export function listenerClientConfig(
  config: ListenerConnectionConfig
): pg.ClientConfig {
  return {
    host: config.host,
    port: config.port,
    user: config.user,
    database: config.database,
    password: listenerPassword(config),
    ssl: LOCAL_HOSTS.has(config.host) ? false : { rejectUnauthorized: true },
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEPALIVE_INITIAL_DELAY_MS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    application_name: LISTENER_APPLICATION_NAME,
  };
}

export function listenerClientFactory(
  config: ListenerConnectionConfig
): () => ListenOnlyClient {
  const clientConfig = listenerClientConfig(config);
  return () => listenOnly(new pg.Client(clientConfig));
}

function listenerPassword(
  config: ListenerConnectionConfig
): string | (() => Promise<string>) {
  if (config.auth === ListenerAuth.Password) {
    return config.password;
  }
  const signer = new Signer({
    hostname: config.host,
    port: config.port,
    username: config.user,
    region: config.region,
  });
  return () => signer.getAuthToken();
}

const LOCAL_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);
const KEEPALIVE_INITIAL_DELAY_MS = 10_000;
const CONNECT_TIMEOUT_MS = 10_000;
const LISTENER_APPLICATION_NAME = "realtime-listener";
