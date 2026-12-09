import {
  buildDesktopClientAttributionHeaders,
  type DesktopClientAttribution,
} from "@repo/api/src/types/desktop-client-attribution";

let desktopClientAttributionResolver:
  | (() => DesktopClientAttribution)
  | undefined;

export function setDesktopClientAttributionResolver(
  resolve: () => DesktopClientAttribution
): void {
  desktopClientAttributionResolver = resolve;
}

export function desktopClientAttributionHeaders(): Record<string, string> {
  if (!desktopClientAttributionResolver) {
    return {};
  }
  try {
    return buildDesktopClientAttributionHeaders(
      desktopClientAttributionResolver()
    );
  } catch {
    return {};
  }
}

export function resetDesktopClientAttribution(): void {
  desktopClientAttributionResolver = undefined;
}

export function applyDesktopClientAttribution(headers: Headers): Headers {
  for (const [name, value] of Object.entries(
    desktopClientAttributionHeaders()
  )) {
    if (!headers.has(name)) {
      headers.set(name, value);
    }
  }
  return headers;
}

export function desktopInstallationId(): string | undefined {
  try {
    return desktopClientAttributionResolver?.().installationId;
  } catch {
    return undefined;
  }
}
