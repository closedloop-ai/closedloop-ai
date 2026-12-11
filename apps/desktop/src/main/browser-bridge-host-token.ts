import {
  desktopBrowserBridgeHostTokenEnvVar,
  desktopBrowserBridgeMinimumTokenLength,
  desktopBrowserBridgeTokenParam,
} from "../shared/desktop-browser-bridge-contract.mjs";
import {
  isLoopbackHttpUrl,
  resolveDevRendererUrl,
} from "./renderer-dev-url.js";

export function takeBridgeHostTokenFromEnv(
  env: Record<string, string | undefined>
): string | null {
  const raw = env[desktopBrowserBridgeHostTokenEnvVar];
  Reflect.deleteProperty(env, desktopBrowserBridgeHostTokenEnvVar);
  if (
    typeof raw !== "string" ||
    raw.length < desktopBrowserBridgeMinimumTokenLength
  ) {
    return null;
  }
  return raw;
}

export function appendBridgeHostToken(
  devRendererUrl: string | null,
  hostToken: string | null
): string | null {
  if (devRendererUrl === null || hostToken === null) {
    return devRendererUrl;
  }
  let url: URL;
  try {
    url = new URL(devRendererUrl);
  } catch {
    return devRendererUrl;
  }
  if (!isLoopbackHttpUrl(url)) {
    return devRendererUrl;
  }
  url.searchParams.set(desktopBrowserBridgeTokenParam, hostToken);
  return url.href;
}

export function consumeBrowserBridgeHostToken(): void {
  if (!consumed) {
    consumed = true;
    hostToken = takeBridgeHostTokenFromEnv(process.env);
  }
}

export function resolveDevRendererUrlWithBridgeToken(
  argv: readonly string[],
  options: { isPackaged: boolean }
): string | null {
  consumeBrowserBridgeHostToken();
  return appendBridgeHostToken(resolveDevRendererUrl(argv, options), hostToken);
}

let consumed = false;
let hostToken: string | null = null;
