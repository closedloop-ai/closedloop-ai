import { resolve } from "node:path";
import { DESKTOP_DEEP_LINK_SCHEME } from "@repo/api/src/types/desktop-deep-link";
import { handleActivateEvent } from "./app-lifecycle.js";

export const DeepLinkRejection = {
  Unparseable: "unparseable",
  ForeignScheme: "foreign-scheme",
  EmbeddedCredentials: "embedded-credentials",
  UnexpectedPayload: "unexpected-payload",
} as const;
export type DeepLinkRejection =
  (typeof DeepLinkRejection)[keyof typeof DeepLinkRejection];

export type ProtocolClientRegistration = {
  scheme: string;
  path?: string;
  args?: string[];
};

export function classifyDeepLink(url: string): DeepLinkRejection | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return DeepLinkRejection.Unparseable;
  }
  if (parsed.protocol !== `${DESKTOP_DEEP_LINK_SCHEME}:`) {
    return DeepLinkRejection.ForeignScheme;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return DeepLinkRejection.EmbeddedCredentials;
  }
  const hasPathPayload = parsed.pathname !== "" && parsed.pathname !== "/";
  if (
    parsed.host !== "" ||
    hasPathPayload ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return DeepLinkRejection.UnexpectedPayload;
  }
  if (!isAcceptedDeepLinkSpelling(url)) {
    return DeepLinkRejection.UnexpectedPayload;
  }
  return null;
}

export function isAllowedDeepLink(url: string): boolean {
  return classifyDeepLink(url) === null;
}

export function findDeepLinkInArgv(argv: readonly string[]): string | null {
  for (const arg of argv) {
    if (arg.toLowerCase().startsWith(DEEP_LINK_PREFIX)) {
      return arg;
    }
  }
  return null;
}

export function shouldRegisterProtocolClient(options: {
  isPackaged: boolean;
  platform: NodeJS.Platform;
}): boolean {
  return options.isPackaged || options.platform !== "darwin";
}

export function resolveProtocolClientRegistration(options: {
  isPackaged: boolean;
  execPath: string;
  argv: readonly string[];
}): ProtocolClientRegistration {
  if (options.isPackaged) {
    return { scheme: DESKTOP_DEEP_LINK_SCHEME };
  }
  const appPath = options.argv[1];
  if (
    appPath === undefined ||
    appPath.toLowerCase().startsWith(DEEP_LINK_PREFIX)
  ) {
    return { scheme: DESKTOP_DEEP_LINK_SCHEME };
  }
  return {
    scheme: DESKTOP_DEEP_LINK_SCHEME,
    path: options.execPath,
    args: [resolve(appPath)],
  };
}

export function registerDeepLinkProtocolClient(deps: {
  isPackaged: boolean;
  execPath: string;
  argv: readonly string[];
  platform: NodeJS.Platform;
  setAsDefaultProtocolClient: (
    scheme: string,
    path?: string,
    args?: string[]
  ) => boolean;
  log: (message: string) => void;
}): boolean {
  if (
    !shouldRegisterProtocolClient({
      isPackaged: deps.isPackaged,
      platform: deps.platform,
    })
  ) {
    deps.log(
      `not claiming ${DESKTOP_DEEP_LINK_SCHEME}:// from an unpackaged macOS build; only the packaged bundle can own it`
    );
    return false;
  }
  const registration = resolveProtocolClientRegistration({
    argv: deps.argv,
    execPath: deps.execPath,
    isPackaged: deps.isPackaged,
  });
  let registered: boolean;
  try {
    registered = deps.setAsDefaultProtocolClient(
      registration.scheme,
      registration.path,
      registration.args
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.log(
      `failed to claim ${DESKTOP_DEEP_LINK_SCHEME}://: ${message}; the web launch control will not reach this app`
    );
    return false;
  }
  deps.log(
    registered
      ? `claimed ${DESKTOP_DEEP_LINK_SCHEME}:// as the default protocol client`
      : `the OS refused ${DESKTOP_DEEP_LINK_SCHEME}://; the web launch control will not reach this app`
  );
  return registered;
}

export async function handleDeepLinkActivation(deps: {
  url: string;
  activate: () => Promise<void>;
  log: (message: string) => void;
}): Promise<void> {
  const rejection = classifyDeepLink(deps.url);
  if (rejection !== null) {
    deps.log(`refused ${DESKTOP_DEEP_LINK_SCHEME} deep link: ${rejection}`);
    return;
  }
  await handleActivateEvent({
    handleActivate: deps.activate,
    log: deps.log,
  });
}

export type DeepLinkListeners = {
  onOpenUrl: (
    event: { preventDefault: () => void },
    url: string
  ) => Promise<void>;
  onSecondInstance: (event: unknown, argv: readonly string[]) => Promise<void>;
};

export function createDeepLinkListeners(deps: {
  isReady: () => boolean;
  activate: () => Promise<void>;
  logDeepLink: (message: string) => void;
  logDeepLinkInfo: (message: string) => void;
  logSecondInstance: (message: string) => void;
}): DeepLinkListeners {
  return {
    onOpenUrl: (event, url) => {
      event.preventDefault();
      if (!deps.isReady()) {
        const rejection = classifyDeepLink(url);
        if (rejection !== null) {
          deps.logDeepLink(
            `refused ${DESKTOP_DEEP_LINK_SCHEME} deep link delivered before ready: ${rejection}`
          );
          return Promise.resolve();
        }
        deps.logDeepLinkInfo(
          "deep link arrived before ready; this launch already serves it"
        );
        return Promise.resolve();
      }
      return handleDeepLinkActivation({
        activate: deps.activate,
        log: deps.logDeepLink,
        url,
      });
    },
    onSecondInstance: (_event, argv) => {
      const deepLink = findDeepLinkInArgv(argv);
      if (deepLink === null) {
        return handleActivateEvent({
          handleActivate: deps.activate,
          log: deps.logSecondInstance,
        });
      }
      return handleDeepLinkActivation({
        activate: deps.activate,
        log: deps.logDeepLink,
        url: deepLink,
      });
    },
  };
}

export type InitialDeepLink = {
  rejection: DeepLinkRejection | null;
};

export function classifyInitialDeepLink(
  argv: readonly string[]
): InitialDeepLink | null {
  const url = findDeepLinkInArgv(argv);
  if (url === null) {
    return null;
  }
  return { rejection: classifyDeepLink(url) };
}

export function reportInitialDeepLink(deps: {
  argv: readonly string[];
  logRefused: (message: string) => void;
  logAccepted: (message: string) => void;
}): void {
  const initial = classifyInitialDeepLink(deps.argv);
  if (initial === null) {
    return;
  }
  if (initial.rejection !== null) {
    deps.logRefused(
      `refused the ${DESKTOP_DEEP_LINK_SCHEME} deep link this launch started with: ${initial.rejection}; booting without acting on it`
    );
    return;
  }
  deps.logAccepted(
    `launched by a ${DESKTOP_DEEP_LINK_SCHEME} deep link; this boot serves it`
  );
}

const DEEP_LINK_PREFIX = `${DESKTOP_DEEP_LINK_SCHEME}:`;

const ACCEPTED_DEEP_LINK_AUTHORITIES: ReadonlySet<string> = new Set([
  "",
  "//",
  "///",
]);

const RE_TRAILING_EMPTY_DELIMITERS = /[?#]*$/;

function isAcceptedDeepLinkSpelling(url: string): boolean {
  const authority = url
    .slice(DEEP_LINK_PREFIX.length)
    .replace(RE_TRAILING_EMPTY_DELIMITERS, "");
  return ACCEPTED_DEEP_LINK_AUTHORITIES.has(authority);
}
