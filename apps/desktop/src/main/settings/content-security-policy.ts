import type { Session } from "electron";
import { CONTENT_SECURITY_POLICY_HEADER } from "../../shared/content-security-policy.js";

let installed = false;

export function installAppContentSecurityPolicy(session: Session): void {
  if (installed) {
    return;
  }
  installed = true;

  session.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith("app://")) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }

    const responseHeaders = stripContentSecurityPolicy(details.responseHeaders);
    responseHeaders["Content-Security-Policy"] = [
      CONTENT_SECURITY_POLICY_HEADER,
    ];
    callback({ responseHeaders });
  });
}

function stripContentSecurityPolicy(
  headers: Record<string, string[]> | undefined
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === "content-security-policy") {
      continue;
    }
    next[key] = value;
  }
  return next;
}
