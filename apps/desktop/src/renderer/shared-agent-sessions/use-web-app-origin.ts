import { useEffect, useState } from "react";
import { z } from "zod";

export type WebAppOriginResolution = Readonly<{
  origin: string | null;
  isResolved: boolean;
}>;

let settledOrigin: { value: string | null } | null = null;

let inFlightOrigin: Promise<string | null> | null = null;

function readOriginOnce(): Promise<string | null> {
  if (inFlightOrigin) {
    return inFlightOrigin;
  }
  const readSettings = window.desktopApi?.getSettings;
  if (!readSettings) {
    settledOrigin = { value: null };
    return Promise.resolve(null);
  }
  const pending = readSettings()
    .then((settings) => {
      const value = readWebAppOrigin(settings);
      settledOrigin = { value };
      return value;
    })
    .catch(() => {
      settledOrigin = { value: null };
      return null;
    })
    .finally(() => {
      inFlightOrigin = null;
    });
  inFlightOrigin = pending;
  return pending;
}

export function resetWebAppOriginCacheForTests(): void {
  settledOrigin = null;
  inFlightOrigin = null;
}

export function useWebAppOrigin(): WebAppOriginResolution {
  const [resolution, setResolution] = useState<WebAppOriginResolution>(
    initialOriginResolution
  );

  useEffect(() => {
    let cancelled = false;
    readOriginOnce()
      .then((origin) => {
        if (!cancelled) {
          setResolution({ origin, isResolved: true });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolution({ origin: null, isResolved: true });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return resolution;
}

function initialOriginResolution(): WebAppOriginResolution {
  if (settledOrigin) {
    return { origin: settledOrigin.value, isResolved: true };
  }
  return { origin: null, isResolved: false };
}

const webAppOriginSettingsSchema = z
  .object({ webAppOrigin: z.string().trim().min(1) })
  .partial();

function readWebAppOrigin(settings: unknown): string | null {
  const parsed = webAppOriginSettingsSchema.safeParse(settings);
  const configured = parsed.success ? parsed.data.webAppOrigin : undefined;
  if (!configured) {
    return null;
  }
  try {
    const url = new URL(configured);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}
