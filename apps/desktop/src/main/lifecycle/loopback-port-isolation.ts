export const E2E_EPHEMERAL_LOOPBACK_PORTS_ARG =
  "--e2e-ephemeral-loopback-ports";

const EPHEMERAL_PORT = 0;

export function resolveLoopbackListenerPort(
  defaultPort: number,
  argv: readonly string[],
  options: { isPackaged: boolean }
): number {
  return isIsolatedSecondInstanceLaunch(argv, options)
    ? EPHEMERAL_PORT
    : defaultPort;
}

export function isIsolatedSecondInstanceLaunch(
  argv: readonly string[],
  options: { isPackaged: boolean }
): boolean {
  return !options.isPackaged && argv.includes(E2E_EPHEMERAL_LOOPBACK_PORTS_ARG);
}
