import { z } from "zod";

export const DesktopReleaseOwner = "closedloop-ai" as const;
export const DesktopReleaseRepo = "closedloop-ai" as const;
export const DesktopPublicMirrorRepo = "closedloop-ai" as const;
const AllowedDesktopReleaseDownloadRepos: ReadonlySet<string> = new Set([
  DesktopReleaseRepo,
  DesktopPublicMirrorRepo,
]);
export const DesktopReleaseRepository =
  `${DesktopReleaseOwner}/${DesktopReleaseRepo}` as const;
export const DesktopReleaseTagPrefix = "desktop-v" as const;
export const DesktopReleaseChannel = "desktop-latest" as const;
export const DesktopReleaseCandidateChannel = "desktop-candidate" as const;

export type DesktopReleaseChannelName =
  | typeof DesktopReleaseChannel
  | typeof DesktopReleaseCandidateChannel;
export const DesktopReleaseMetadataAssetName = "desktop-release.json" as const;
export const DesktopReleaseUpdaterMetadataAssetName = "latest-mac.yml" as const;
export const DesktopReleaseLinuxUpdaterMetadataAssetName =
  "latest-linux.yml" as const;
export const DesktopReleaseDmgAssetSuffix = "-universal.dmg" as const;
export const DesktopReleaseZipAssetSuffix = "-universal-mac.zip" as const;
const DesktopReleaseVersionRegex = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DesktopReleaseUpdaterZipAssetNameRegex =
  /^Closed[Ll]oop-(?<version>(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))-universal-mac\.zip$/;
const DesktopReleaseUpdaterFeedFileUrlRegex =
  /^\s*-\s*url:\s*['"]?([^'"\s#]+)['"]?/gm;
const DesktopReleaseUpdaterFeedPathRegex = /^path:\s*['"]?([^'"\s#]+)['"]?/m;
const DesktopReleaseUpdaterFeedLegacyUrlRegex =
  /^url:\s*['"]?([^'"\s#]+)['"]?/m;
const DesktopReleaseUpdaterFeedVersionRegex =
  /^version:\s*['"]?([^'"\s#]+)['"]?/m;
const AllowedDesktopReleaseAssetRedirectHosts = new Set([
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

export const DesktopReleasePreflightStatus = {
  PublishRequiredMissingRelease: "publish_required_missing_release",
  SkipExistingCompleteCurrent: "skip_existing_complete_current",
  FailExistingDraft: "fail_existing_draft",
  FailPartialAssets: "fail_partial_assets",
  FailWrongTarget: "fail_wrong_target",
  FailMalformedMetadata: "fail_malformed_metadata",
  FailNonDesktopReleaseSelected: "fail_non_desktop_release_selected",
  /**
   * @deprecated ISS-5434 removed the packaging gate from the release path, so
   * nothing emits this any more — the release job proves packaging by building
   * it. Retained rather than deleted under the AGENTS.md Compatibility
   * Guardrail: dropping a contract value needs explicit human approval, and
   * historical workflow runs still carry this string.
   * `desktop-release-preflight.test.ts` asserts it is now unreachable.
   */
  FailUnvalidatedPackaging: "fail_unvalidated_packaging",
  FailGitHubApiError: "fail_github_api_error",
} as const;
export type DesktopReleasePreflightStatus =
  (typeof DesktopReleasePreflightStatus)[keyof typeof DesktopReleasePreflightStatus];

export const DesktopPackagingValidationContext =
  "desktop-packaging/validated" as const;

export const DesktopTestValidationContext = "desktop-test/validated" as const;

export const DesktopCandidateValidationContext =
  "desktop-candidate/validated" as const;

export const DesktopMacosTestNodeValidationContext =
  "desktop-testnode-macos/validated" as const;

export const DesktopPackagingValidationState = {
  Success: "success",
  Pending: "pending",
  Failure: "failure",
  Error: "error",
  Missing: "missing",
  Unrecognized: "unrecognized",
} as const;
export type DesktopPackagingValidationState =
  (typeof DesktopPackagingValidationState)[keyof typeof DesktopPackagingValidationState];

export const GithubCommitStatusState = DesktopPackagingValidationState;
export type GithubCommitStatusState = DesktopPackagingValidationState;

export function isDesktopPackagingValidated(
  state: DesktopPackagingValidationState
): boolean {
  return state === DesktopPackagingValidationState.Success;
}

export const DesktopReleasePlatformSchema = z.object({
  version: z.string().refine(isSupportedDesktopReleaseVersion),
  tagName: z.string().min(1),
  targetCommitish: z.string().min(1),
  artifacts: z.record(z.string(), z.string().min(1)),
  updaterMetadata: z.string().min(1),
});

export const DesktopReleasePlatformsMetadataSchema = z.object({
  owner: z.literal(DesktopReleaseOwner),
  repo: z.literal(DesktopReleaseRepo),
  version: z.string().refine(isSupportedDesktopReleaseVersion),
  tagName: z.string().min(1),
  channel: z.union([
    z.literal(DesktopReleaseChannel),
    z.literal(DesktopReleaseCandidateChannel),
  ]),
  targetCommitish: z.string().min(1),
  platforms: z.record(z.string(), DesktopReleasePlatformSchema).optional(),
});

export const DesktopReleaseMetadataSchema =
  DesktopReleasePlatformsMetadataSchema.extend({
    assets: z.object({
      dmg: z.string().min(1),
      zip: z.string().min(1),
      updaterMetadata: z.literal(DesktopReleaseUpdaterMetadataAssetName),
    }),
    downloadUrl: z.string().min(1),
  });

export type DesktopReleaseMetadata = z.infer<
  typeof DesktopReleaseMetadataSchema
>;

export function getDesktopReleaseTag(version: string): string {
  return `${DesktopReleaseTagPrefix}${version}`;
}

export function getDesktopReleaseDmgAssetName(version: string): string {
  return `Closedloop-${version}${DesktopReleaseDmgAssetSuffix}`;
}

export function getPublicDesktopReleaseDownloadUrl(version: string): string {
  return buildDesktopReleaseAssetDownloadUrl(
    DesktopPublicMirrorRepo,
    version,
    getDesktopReleaseDmgAssetName(version)
  );
}

export function isDesktopReleaseDownloadUrlForRelease(
  downloadUrl: string,
  releaseDmgAssetUrl: string,
  version: string
): boolean {
  return (
    downloadUrl === releaseDmgAssetUrl ||
    downloadUrl === getPublicDesktopReleaseDownloadUrl(version)
  );
}

export function getDesktopReleaseLegacyDmgAssetName(version: string): string {
  return `ClosedLoop-${version}${DesktopReleaseDmgAssetSuffix}`;
}

export function getDesktopReleaseZipAssetName(version: string): string {
  return `Closedloop-${version}${DesktopReleaseZipAssetSuffix}`;
}

export function getDesktopReleaseLegacyZipAssetName(version: string): string {
  return `ClosedLoop-${version}${DesktopReleaseZipAssetSuffix}`;
}

export function isAcceptedDesktopReleaseDmgAssetName(
  assetName: string,
  version: string
): boolean {
  return (
    assetName === getDesktopReleaseDmgAssetName(version) ||
    assetName === getDesktopReleaseLegacyDmgAssetName(version)
  );
}

export function isAcceptedDesktopReleaseZipAssetName(
  assetName: string,
  version: string
): boolean {
  return (
    assetName === getDesktopReleaseZipAssetName(version) ||
    assetName === getDesktopReleaseLegacyZipAssetName(version)
  );
}

export function isSupportedDesktopReleaseVersion(version: string): boolean {
  return DesktopReleaseVersionRegex.test(version);
}

export function getDesktopReleaseVersionFromTag(
  tagName: string
): string | null {
  if (!tagName.startsWith(DesktopReleaseTagPrefix)) {
    return null;
  }

  const version = tagName.slice(DesktopReleaseTagPrefix.length);
  return isSupportedDesktopReleaseVersion(version) ? version : null;
}

export function isVersionedDesktopReleaseTag(tagName: string): boolean {
  return getDesktopReleaseVersionFromTag(tagName) !== null;
}

export type DesktopReleaseVersionParts = {
  major: number;
  minor: number;
  patch: number;
};

export function parseDesktopReleaseVersion(
  version: string
): DesktopReleaseVersionParts | null {
  if (!isSupportedDesktopReleaseVersion(version)) {
    return null;
  }
  const [major, minor, patch] = version
    .split(".")
    .map((part) => Number.parseInt(part, 10));
  return { major, minor, patch };
}

export function getDesktopReleaseSeries(version: string): string | null {
  const parts = parseDesktopReleaseVersion(version);
  if (parts === null) {
    return null;
  }
  return `${parts.major}.${parts.minor}`;
}

export function getHighestDesktopReleaseVersion(
  versions: string[]
): string | null {
  let highest: { version: string; parts: DesktopReleaseVersionParts } | null =
    null;
  for (const candidate of versions) {
    const parts = parseDesktopReleaseVersion(candidate);
    if (parts === null) {
      continue;
    }
    if (
      highest === null ||
      parts.major > highest.parts.major ||
      (parts.major === highest.parts.major &&
        parts.minor > highest.parts.minor) ||
      (parts.major === highest.parts.major &&
        parts.minor === highest.parts.minor &&
        parts.patch > highest.parts.patch)
    ) {
      highest = { version: candidate, parts };
    }
  }
  return highest === null ? null : highest.version;
}

export function resolveDesktopReleaseVersion(input: {
  seriesVersion: string;
  releasedVersions: string[];
  shaReleasedVersion: string | null;
}): { version: string } | { error: string } {
  if (
    input.shaReleasedVersion !== null &&
    isSupportedDesktopReleaseVersion(input.shaReleasedVersion)
  ) {
    return { version: input.shaReleasedVersion };
  }

  const series = parseDesktopReleaseVersion(input.seriesVersion);
  if (series === null) {
    return {
      error: `Desktop series anchor "${input.seriesVersion}" is not a supported major.minor.patch version.`,
    };
  }

  let maxPatch = -1;
  let highestMajor = series.major;
  let highestMinor = series.minor;
  for (const candidate of input.releasedVersions) {
    const parts = parseDesktopReleaseVersion(candidate);
    if (parts === null) {
      continue;
    }
    if (
      parts.major > highestMajor ||
      (parts.major === highestMajor && parts.minor > highestMinor)
    ) {
      highestMajor = parts.major;
      highestMinor = parts.minor;
    }
    if (
      parts.major === series.major &&
      parts.minor === series.minor &&
      parts.patch > maxPatch
    ) {
      maxPatch = parts.patch;
    }
  }

  if (highestMajor !== series.major || highestMinor !== series.minor) {
    return {
      error: `Desktop series anchor ${series.major}.${series.minor} is behind the highest released series ${highestMajor}.${highestMinor}; refusing to derive a lower release series (would downgrade the channel). Advance the apps/desktop/package.json anchor first.`,
    };
  }

  const nextPatch = Math.max(maxPatch + 1, series.patch);
  return { version: `${series.major}.${series.minor}.${nextPatch}` };
}

export function isDesktopReleaseUpdaterZipAssetName(
  assetName: string
): boolean {
  return (
    isSafeDesktopReleaseAssetBasename(assetName) &&
    DesktopReleaseUpdaterZipAssetNameRegex.test(assetName)
  );
}

export function getDesktopReleaseVersionFromUpdaterZipAssetName(
  assetName: string
): string | null {
  if (!isSafeDesktopReleaseAssetBasename(assetName)) {
    return null;
  }

  return (
    DesktopReleaseUpdaterZipAssetNameRegex.exec(assetName)?.groups?.version ??
    null
  );
}

export function getDesktopReleaseUpdaterZipAssetNameFromFeed(
  feedText: string
): string | null {
  return getDesktopReleaseUpdaterAssetNameFromFeed(
    feedText,
    isDesktopReleaseUpdaterZipAssetName
  );
}

export function getDesktopReleaseUpdaterAssetNameFromFeed(
  feedText: string,
  isAccepted: (assetName: string) => boolean
): string | null {
  const candidates = [
    ...Array.from(
      feedText.matchAll(DesktopReleaseUpdaterFeedFileUrlRegex),
      (match) => match[1]
    ),
    DesktopReleaseUpdaterFeedPathRegex.exec(feedText)?.[1],
    DesktopReleaseUpdaterFeedLegacyUrlRegex.exec(feedText)?.[1],
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }

    const zipAssetName = getDesktopReleaseUpdaterAssetNameFromCandidate(
      candidate,
      isAccepted
    );
    if (zipAssetName !== null) {
      return zipAssetName;
    }
  }

  return null;
}

export function getDesktopReleaseUpdaterVersionFromFeed(
  feedText: string
): string | null {
  const version = DesktopReleaseUpdaterFeedVersionRegex.exec(feedText)?.[1];
  return version !== undefined && isSupportedDesktopReleaseVersion(version)
    ? version
    : null;
}

export function getDesktopReleaseUpdaterZipAssetNameFromMetadata(
  metadata: unknown
): string | null {
  const parsed = DesktopReleaseMetadataSchema.safeParse(metadata);
  if (!parsed.success) {
    return null;
  }

  const zipAssetName = parsed.data.assets.zip;
  return isDesktopReleaseUpdaterZipAssetName(zipAssetName)
    ? zipAssetName
    : null;
}

export function isAllowedDesktopReleaseAssetRedirectUrl(
  candidateUrl: string
): boolean {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(candidateUrl);
  } catch {
    return false;
  }

  if (parsedUrl.protocol !== "https:") {
    return false;
  }
  if (parsedUrl.username !== "" || parsedUrl.password !== "") {
    return false;
  }
  if (!AllowedDesktopReleaseAssetRedirectHosts.has(parsedUrl.hostname)) {
    return false;
  }
  if (parsedUrl.pathname === "" || parsedUrl.pathname === "/") {
    return false;
  }

  return parsedUrl.hash === "";
}

export function isAllowedDesktopReleaseDownloadUrl(
  candidateUrl: string
): boolean {
  const parts = parseDesktopReleaseDownloadUrl(candidateUrl);
  if (parts === null) {
    return false;
  }

  return isAcceptedDesktopReleaseDmgAssetName(parts.assetName, parts.version);
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function getDesktopReleaseUpdaterAssetNameFromCandidate(
  candidate: string,
  isAccepted: (assetName: string) => boolean
): string | null {
  const decodedCandidate = safeDecodeURIComponent(candidate);
  if (decodedCandidate === null) {
    return null;
  }

  if (decodedCandidate.includes("/") || decodedCandidate.includes("\\")) {
    return null;
  }

  return isAccepted(decodedCandidate) ? decodedCandidate : null;
}

export type DesktopReleaseDownloadUrlParts = {
  version: string;
  assetName: string;
};

export function parseDesktopReleaseDownloadUrl(
  candidateUrl: string
): DesktopReleaseDownloadUrlParts | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:") {
    return null;
  }
  if (parsedUrl.username !== "" || parsedUrl.password !== "") {
    return null;
  }
  if (parsedUrl.hostname !== "github.com") {
    return null;
  }
  if (parsedUrl.search !== "" || parsedUrl.hash !== "") {
    return null;
  }

  const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
  const decodedPathParts = pathParts.map((part) =>
    safeDecodeURIComponent(part)
  );
  if (decodedPathParts.some((part) => part === null)) {
    return null;
  }

  const [owner, repo, releasesSegment, downloadSegment, tagName, assetName] =
    decodedPathParts as [string, string, string, string, string, string];
  if (
    pathParts.length !== 6 ||
    owner !== DesktopReleaseOwner ||
    !AllowedDesktopReleaseDownloadRepos.has(repo) ||
    releasesSegment !== "releases" ||
    downloadSegment !== "download"
  ) {
    return null;
  }

  const version = getDesktopReleaseVersionFromTag(tagName);
  if (version === null) {
    return null;
  }

  if (
    assetName.includes("/") ||
    assetName.includes("\\") ||
    assetName.includes("..")
  ) {
    return null;
  }

  return { version, assetName };
}

export function buildDesktopReleaseAssetDownloadUrl(
  repo: string,
  version: string,
  assetName: string
): string {
  return `https://github.com/${DesktopReleaseOwner}/${repo}/releases/download/${getDesktopReleaseTag(version)}/${assetName}`;
}

export function buildDesktopReleaseChannelPageUrl(repo: string): string {
  return `https://github.com/${DesktopReleaseOwner}/${repo}/releases/tag/${DesktopReleaseChannel}`;
}

export function isSafeDesktopReleaseAssetBasename(assetName: string): boolean {
  return (
    assetName.length > 0 &&
    !assetName.includes("/") &&
    !assetName.includes("\\") &&
    !assetName.includes("..") &&
    safeDecodeURIComponent(assetName) === assetName
  );
}

export const DesktopReleaseRing = {
  Internal: "internal",
  General: "general",
} as const;

export type DesktopReleaseRing =
  (typeof DesktopReleaseRing)[keyof typeof DesktopReleaseRing];

const DESKTOP_RELEASE_CHANNELS_BY_RING: Record<
  DesktopReleaseRing,
  readonly DesktopReleaseChannelName[]
> = {
  [DesktopReleaseRing.Internal]: [
    DesktopReleaseCandidateChannel,
    DesktopReleaseChannel,
  ],
  [DesktopReleaseRing.General]: [DesktopReleaseChannel],
};

export function desktopReleaseChannelsForRing(
  ring: DesktopReleaseRing
): readonly DesktopReleaseChannelName[] {
  return DESKTOP_RELEASE_CHANNELS_BY_RING[ring];
}

export const DesktopReleaseAssetChannels: readonly DesktopReleaseChannelName[] =
  [DesktopReleaseChannel, DesktopReleaseCandidateChannel];

export const DesktopReleaseStagedUpdaterMetadataAssetName =
  "latest-mac.next.yml" as const;

export const DesktopReleaseUpdaterFeedAssetNames = [
  DesktopReleaseUpdaterMetadataAssetName,
  DesktopReleaseStagedUpdaterMetadataAssetName,
] as const;
