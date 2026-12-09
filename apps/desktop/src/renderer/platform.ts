const MAC_USER_AGENT = /Macintosh|Mac OS X/;

const MAC_STOPLIGHT_CLEARANCE_CLASS = "pl-[5.25rem]";

export function isMacOS(): boolean {
  const platform = globalThis.window?.desktopApi?.platform;
  if (platform) {
    return platform === "darwin";
  }
  return MAC_USER_AGENT.test(globalThis.navigator?.userAgent ?? "");
}

const FIRST_MACOS_VERSION_THAT_KEEPS_INACTIVE_BUTTONS = 26;

export function macStoplightClearance(): string | false {
  return isMacOS() && MAC_STOPLIGHT_CLEARANCE_CLASS;
}

export function macStoplightUnderlayEnabled(): boolean {
  if (!isMacOS()) {
    return false;
  }
  const major = globalThis.window?.desktopApi?.macOSMajorVersion ?? null;
  return (
    major === null || major < FIRST_MACOS_VERSION_THAT_KEEPS_INACTIVE_BUTTONS
  );
}
