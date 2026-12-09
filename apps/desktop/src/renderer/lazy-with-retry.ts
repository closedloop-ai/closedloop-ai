import { type ComponentType, type LazyExoticComponent, lazy } from "react";

type ImportRetryOptions = {
  retries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const DEFAULT_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 200;

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function importWithRetry<T>(
  factory: () => Promise<T>,
  options?: ImportRetryOptions
): Promise<T> {
  const retries = options?.retries ?? DEFAULT_RETRIES;
  const baseDelayMs = options?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const sleep = options?.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await factory();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(baseDelayMs * (attempt + 1));
      }
    }
  }
  throw lastError;
}

export function lazyWithRetry<T extends ComponentType<PropsOf<T>>>(
  factory: () => Promise<{ default: T }>,
  options?: { retries?: number; baseDelayMs?: number }
): LazyExoticComponent<T> {
  return lazy(() => importWithRetry(factory, options));
}

type PropsOf<T> = T extends ComponentType<infer Props> ? Props : never;
