export const HOSTED_STORYBOOK_REPOSITORY_FULL_NAME =
  "closedloop-ai/closedloop-ai";

export const HOSTED_STORYBOOK_PRODUCTION_BRANCH = "green";

export const PRODUCTION_STORYBOOK_BASE_URL =
  "https://prototypes.preview.stage.example/storybook";

export const PUBLIC_STORYBOOK_BASE_URLS = [
  PRODUCTION_STORYBOOK_BASE_URL,
  "https://storybook.preview.stage.example",
] as const;

export const PUBLIC_STORYBOOK_FRAME_ORIGINS = PUBLIC_STORYBOOK_BASE_URLS.map(
  (base) => new URL(base).origin
);

export function isPublicStorybookFrameUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return false;
  }
  const location = `${parsed.origin}${parsed.pathname}`;
  return PUBLIC_STORYBOOK_BASE_URLS.some((base) =>
    location.startsWith(`${base}/`)
  );
}

const BRANCH_PREVIEW_PROJECT = "prototypes";
const BRANCH_PREVIEW_BRANCH_PREFIX = "vibe/";
const DNS_LABEL_MAX_LENGTH = 63;
const NON_ALPHANUMERIC_RUNS = /[^a-z0-9]+/g;
const EDGE_DASHES = /^-+|-+$/g;

export function isPublicStorybookBase(baseUrl: string): boolean {
  return (PUBLIC_STORYBOOK_BASE_URLS as readonly string[]).includes(baseUrl);
}

export function branchPreviewStorybookBaseUrl(
  branchName: string
): string | null {
  if (!branchName.startsWith(BRANCH_PREVIEW_BRANCH_PREFIX)) {
    return null;
  }
  const slug = branchName
    .toLowerCase()
    .replace(NON_ALPHANUMERIC_RUNS, "-")
    .replace(EDGE_DASHES, "");
  const label = `${BRANCH_PREVIEW_PROJECT}-git-${slug}`;
  if (slug === "" || label.length > DNS_LABEL_MAX_LENGTH) {
    return null;
  }
  return `https://${label}${HOSTED_STORYBOOK_DOMAIN}/storybook`;
}

/**
 * ISS-14805: whether a build base is one this repo's Storybook is served
 * from: a public base, or a `prototypes` branch-preview alias in the exact
 * form {@link branchPreviewStorybookBaseUrl} predicts. Session ref extraction
 * mints story refs only for these bases.
 */
export function isHostedStorybookBase(baseUrl: string): boolean {
  if (isPublicStorybookBase(baseUrl)) {
    return true;
  }
  const prefix = `https://${BRANCH_PREVIEW_PROJECT}-git-`;
  const suffix = `${HOSTED_STORYBOOK_DOMAIN}/storybook`;
  if (!(baseUrl.startsWith(prefix) && baseUrl.endsWith(suffix))) {
    return false;
  }
  const slug = baseUrl.slice(prefix.length, baseUrl.length - suffix.length);
  return (
    branchPreviewStorybookBaseUrl(
      `${BRANCH_PREVIEW_BRANCH_PREFIX}${slug.replace(BRANCH_PREVIEW_SLUG_PREFIX_RE, "")}`
    ) === baseUrl
  );
}

const BRANCH_PREVIEW_SLUG_PREFIX_RE = /^vibe-?/;

/** The domain every hosted Storybook base, production and branch preview, is served under. */
export const HOSTED_STORYBOOK_DOMAIN = ".preview.stage.example";
