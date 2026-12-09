import type { BrowserSessionActivity } from "@repo/api/src/types/browser-session";

export function browserActivityFromUserAgent(
  userAgent: string | undefined
): BrowserSessionActivity | null {
  const header = userAgent?.trim();
  if (!header) {
    return null;
  }
  const deviceType = PLATFORM_TOKEN.exec(header)?.[1]?.trim();
  const browser = BROWSER_PATTERNS.map(({ name, pattern }) => {
    const version = pattern.exec(header)?.[1];
    return version ? { name, version } : null;
  }).find((match) => match !== null);
  return {
    ...(browser && {
      browserName: browser.name,
      browserVersion: browser.version,
    }),
    ...(deviceType && { deviceType }),
    isMobile: MOBILE_TOKEN.test(header),
  };
}

const PLATFORM_TOKEN = /\(([^;)]+)/;
const MOBILE_TOKEN = /Mobi/;

const BROWSER_PATTERNS = [
  { name: "Edge", pattern: /Edg(?:e|A|iOS)?\/([\d.]+)/ },
  { name: "Opera", pattern: /OPR\/([\d.]+)/ },
  { name: "Firefox", pattern: /Firefox\/([\d.]+)/ },
  { name: "Chrome", pattern: /(?:Chrome|CriOS)\/([\d.]+)/ },
  { name: "Safari", pattern: /Version\/([\d.]+).*Safari\// },
] as const;
