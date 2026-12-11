import { TAG_COLOR_LABEL_HEX } from "@repo/api/src/types/pull-request-label";
import { TagColor } from "@repo/api/src/types/tag";

const sourceColorPattern = /^[0-9a-f]{6}$/i;

export function sourceLabelColor(hex: string) {
  const source = Number.parseInt(hex, 16);
  if (!sourceColorPattern.test(hex)) {
    throw new Error("Invalid source label color");
  }
  let result: TagColor = TagColor.Blue;
  let distance = Number.POSITIVE_INFINITY;
  for (const [color, value] of Object.entries(TAG_COLOR_LABEL_HEX)) {
    const candidate = Number.parseInt(value, 16);
    const difference = [16, 8, 0].reduce(
      (sum, shift) =>
        sum +
        ((Math.floor(source / 2 ** shift) % 256) -
          (Math.floor(candidate / 2 ** shift) % 256)) **
          2,
      0
    );
    if (difference < distance) {
      distance = difference;
      result = color as TagColor;
    }
  }
  return result;
}

export function mergeGitHubMembershipSet(
  base: readonly string[],
  local: readonly string[],
  remote: readonly string[]
) {
  const baseline = new Set(base),
    localSet = new Set(local),
    remoteSet = new Set(remote);
  return [...new Set([...base, ...local, ...remote])].filter((value) =>
    localSet.has(value) === baseline.has(value)
      ? remoteSet.has(value)
      : localSet.has(value)
  );
}
