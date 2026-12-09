const NETWORK_ERROR_RE =
  /ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET/i;

/**
 * Chromium codes held back as ISS-11645 AC1's "transient network error" that
 * `isNetworkError` does not match. They join it in
 * `isTransientUpdateNetworkError` rather than widening `isNetworkError`, which
 * also picks the updater's log level. `ERR_TIMED_OUT` and
 * `ERR_NETWORK_IO_SUSPENDED` are ISS-11645's; `ERR_NETWORK_CHANGED` is
 * ISS-12174's. The `ERR_CONNECTION_*`
 * three are what Chromium maps `ECONNRESET`, `ECONNREFUSED` and a connect's
 * `ETIMEDOUT` to (`MapSystemError`, `MapConnectError`), and `isNetworkError`
 * already holds those Node spellings back (ISS-12174 AC1).
 * `ERR_SOCKET_NOT_CONNECTED` is what Linux Electron reported for a feed whose
 * listener resets the connection (ISS-14691, e2e-test.yml run 46740971126).
 */
const HELD_BACK_NETWORK_ERROR_RE =
  /ERR_TIMED_OUT|ERR_NETWORK_IO_SUSPENDED|ERR_NETWORK_CHANGED|ERR_CONNECTION_(?:RESET|REFUSED|TIMED_OUT)|ERR_SOCKET_NOT_CONNECTED/;

export function isNetworkError(message: string): boolean {
  return NETWORK_ERROR_RE.test(message);
}

export function isTransientUpdateNetworkError(message: string): boolean {
  return isNetworkError(message) || HELD_BACK_NETWORK_ERROR_RE.test(message);
}
