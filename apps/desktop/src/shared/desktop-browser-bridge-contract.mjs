export const desktopBrowserBridgeEvent = Object.freeze({
  callback: "desktop-browser-bridge:callback",
  clientDisconnected: "desktop-browser-bridge:client-disconnected",
  hostDisconnected: "desktop-browser-bridge:host-disconnected",
  manifest: "desktop-browser-bridge:manifest",
  request: "desktop-browser-bridge:request",
  response: "desktop-browser-bridge:response",
});

export const desktopBrowserBridgeRole = Object.freeze({
  Client: "client",
  Host: "host",
});

export const desktopBrowserBridgeErrorReason = Object.freeze({
  HostDisconnected: "host-disconnected",
  HostError: "host-error",
  HostUnavailable: "host-unavailable",
  InvalidRequest: "invalid-request",
  PayloadTooLarge: "payload-too-large",
  SocketDisconnected: "socket-disconnected",
  Timeout: "timeout",
  Unknown: "unknown",
});

export const desktopBrowserBridgePayloadTooLargeMessage =
  "Desktop browser bridge response exceeds the size limit";

export const desktopBrowserBridgePath = "/closedloop-desktop-browser-bridge";

export const desktopBrowserBridgeTokenParam = "closedloopBridgeToken";

export const desktopBrowserBridgeHostTokenEnvVar =
  "CLOSEDLOOP_DESKTOP_BROWSER_BRIDGE_HOST_TOKEN";

export const desktopBrowserBridgeMinimumTokenLength = 43;

export const desktopBrowserBridgeHostRejoinWindowMs = 5 * 60 * 1000;

export const desktopBrowserBridgeHostExpiredMessage =
  "Desktop browser bridge host token has expired; relaunch the bridge";

export const desktopBrowserBridgeRequestTooLargeMessage =
  "Desktop browser bridge request exceeds the size limit";

export const desktopBrowserBridgeInvalidRequestMessage =
  "Desktop browser bridge request is invalid";
