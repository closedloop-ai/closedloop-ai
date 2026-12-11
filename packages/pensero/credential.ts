const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const PENSERO_TOKEN_PATTERN = /^tk_[A-Za-z0-9._-]+:sk_[A-Za-z0-9._-]+$/;

export const DEFAULT_PENSERO_BASE_URL = "https://pensero.ai/api";

export const PenseroCredentialSource = {
  Organization: "organization",
  Environment: "environment",
  Default: "default",
} as const;
export type PenseroCredentialSource =
  (typeof PenseroCredentialSource)[keyof typeof PenseroCredentialSource];

export function isPenseroTokenShape(value: string): boolean {
  return PENSERO_TOKEN_PATTERN.test(value);
}

export function isSecureOrLoopbackHttpUrl(value: string): boolean {
  const parsed = parseUrl(value);
  if (!parsed) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  return parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname);
}

export function hasQueryOrFragment(url: URL): boolean {
  return Boolean(url.search || url.hash);
}

function hasUrlCredentials(url: URL): boolean {
  return url.username !== "" || url.password !== "";
}

const INTERNAL_HOST_SUFFIXES = [".localhost", ".internal", ".local"];
const INTERNAL_HOST_NAMES = new Set(["localhost", "internal"]);

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_BRACKETS_RE = /^\[|\]$/g;
const IPV6_TRAILING_IPV4_RE = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_GROUP_RE = /^[0-9a-f]{1,4}$/i;
const HEX_RADIX = 16;
const BYTE_RANGE = 256;
const IPV6_GROUP_COUNT = 8;
const IPV6_GROUP_MAX = 0xff_ff;
const SIX_TO_FOUR_PREFIX = 0x20_02;
const NAT64_PREFIX = [0x00_64, 0xff_9b];
const UNIQUE_LOCAL_FIRST_GROUP = [0xfc_00, 0xfd_ff];
const LINK_LOCAL_FIRST_GROUP = [0xfe_80, 0xfe_bf];
const SITE_LOCAL_FIRST_GROUP = [0xfe_c0, 0xfe_ff];

const INTERNAL_FIRST_GROUP_RANGES = [
  UNIQUE_LOCAL_FIRST_GROUP,
  LINK_LOCAL_FIRST_GROUP,
  SITE_LOCAL_FIRST_GROUP,
] as const;

export function unbracketIpv6Host(hostname: string): string {
  return hostname.replace(IPV6_BRACKETS_RE, "");
}

export function isInternalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    INTERNAL_HOST_NAMES.has(host) ||
    INTERNAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return true;
  }
  const ipv4 = IPV4_RE.exec(host);
  if (ipv4) {
    return isInternalIpv4([ipv4[1], ipv4[2], ipv4[3], ipv4[4]].map(Number));
  }
  return isInternalIpv6(host);
}

function isInternalIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (octets.some((octet) => octet > 255)) {
    return true;
  }
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isInternalIpv6(host: string): boolean {
  const groups = ipv6Groups(unbracketIpv6Host(host));
  if (!groups) {
    return false;
  }
  const embedded = embeddedIpv4Octets(groups);
  if (embedded) {
    return isInternalIpv4(embedded);
  }
  const first = groups[0];
  return INTERNAL_FIRST_GROUP_RANGES.some(
    ([low, high]) => first >= low && first <= high
  );
}

function embeddedIpv4Octets(groups: readonly number[]): number[] | null {
  if (isZeroPrefixedIpv4Embedding(groups)) {
    return octetsFromGroups(groups[6], groups[7]);
  }
  const [first, second, third, fourth, fifth, sixth] = groups;
  if (
    first === NAT64_PREFIX[0] &&
    second === NAT64_PREFIX[1] &&
    third === 0 &&
    fourth === 0 &&
    fifth === 0 &&
    sixth === 0
  ) {
    return octetsFromGroups(groups[6], groups[7]);
  }
  if (first === SIX_TO_FOUR_PREFIX) {
    return octetsFromGroups(groups[1], groups[2]);
  }
  return null;
}

function isZeroPrefixedIpv4Embedding(groups: readonly number[]): boolean {
  const [first, second, third, fourth, fifth, sixth] = groups;
  if (first !== 0 || second !== 0 || third !== 0 || fourth !== 0) {
    return false;
  }
  if (fifth === 0) {
    return sixth === IPV6_GROUP_MAX || sixth === 0;
  }
  return fifth === IPV6_GROUP_MAX && sixth === 0;
}

function octetsFromGroups(high: number, low: number): number[] {
  return [
    Math.floor(high / BYTE_RANGE),
    high % BYTE_RANGE,
    Math.floor(low / BYTE_RANGE),
    low % BYTE_RANGE,
  ];
}

function ipv6Groups(address: string): number[] | null {
  const normalized = withoutTrailingQuad(address.split("%")[0]);
  if (normalized === null || !normalized.includes(":")) {
    return null;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = splitGroups(halves[0]);
  const tail = halves.length === 2 ? splitGroups(halves[1]) : [];
  const elided =
    halves.length === 2 ? IPV6_GROUP_COUNT - head.length - tail.length : 0;
  if (elided < 0) {
    return null;
  }
  const groups = [...head, ...new Array<string>(elided).fill("0"), ...tail];
  if (
    groups.length !== IPV6_GROUP_COUNT ||
    !groups.every((group) => IPV6_GROUP_RE.test(group))
  ) {
    return null;
  }
  return groups.map((group) => Number.parseInt(group, HEX_RADIX));
}

function splitGroups(half: string): string[] {
  return half === "" ? [] : half.split(":");
}

function withoutTrailingQuad(address: string): string | null {
  const quad = IPV6_TRAILING_IPV4_RE.exec(address);
  if (!quad) {
    return address;
  }
  const octets = [quad[1], quad[2], quad[3], quad[4]].map(Number);
  if (octets.some((octet) => octet > 255)) {
    return null;
  }
  const high = octets[0] * BYTE_RANGE + octets[1];
  const low = octets[2] * BYTE_RANGE + octets[3];
  return `${address.slice(0, quad.index)}${high.toString(HEX_RADIX)}:${low.toString(HEX_RADIX)}`;
}

export function isSecureHttpsUrl(value: string): boolean {
  const parsed = parseUrl(value);
  if (!parsed) {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    !isInternalHost(parsed.hostname) &&
    !hasQueryOrFragment(parsed) &&
    !hasUrlCredentials(parsed)
  );
}

export type PenseroOrganizationCredential = {
  token: string;
  baseUrl?: string | null;
};

export type PenseroResolvedCredential = {
  token: string;
  baseUrl: string;
  tokenSource: PenseroCredentialSource;
  baseUrlSource: PenseroCredentialSource;
};

export function resolvePenseroCredential(input: {
  organization?: PenseroOrganizationCredential | null;
  env?: { token?: string | null; baseUrl?: string | null } | null;
}): PenseroResolvedCredential | null {
  const orgToken = blankToUndefined(input.organization?.token);
  const envToken = blankToUndefined(input.env?.token);

  const token = orgToken ?? envToken;
  if (!token) {
    return null;
  }

  const orgBaseUrl = blankToUndefined(input.organization?.baseUrl);
  const envBaseUrl = blankToUndefined(input.env?.baseUrl);

  return {
    token,
    baseUrl: orgBaseUrl ?? envBaseUrl ?? DEFAULT_PENSERO_BASE_URL,
    tokenSource: orgToken
      ? PenseroCredentialSource.Organization
      : PenseroCredentialSource.Environment,
    baseUrlSource: resolveBaseUrlSource(orgBaseUrl, envBaseUrl),
  };
}

function resolveBaseUrlSource(
  orgBaseUrl: string | null | undefined,
  envBaseUrl: string | null | undefined
): PenseroCredentialSource {
  if (orgBaseUrl) {
    return PenseroCredentialSource.Organization;
  }
  if (envBaseUrl) {
    return PenseroCredentialSource.Environment;
  }
  return PenseroCredentialSource.Default;
}

function blankToUndefined(
  value: string | null | undefined
): string | undefined {
  return value && value.trim().length > 0 ? value : undefined;
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export const PENSERO_DELIVERY_PATH = "/v1/delivery";

const TRAILING_SLASHES_RE = /\/+$/;

export function baseUrlDuplicatesDeliveryPath(value: string): boolean {
  const parsed = parseUrl(value);
  if (!parsed) {
    return false;
  }
  return parsed.pathname
    .replace(TRAILING_SLASHES_RE, "")
    .endsWith(PENSERO_DELIVERY_PATH);
}
