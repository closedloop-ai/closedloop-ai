import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";

const GIT_INTERNAL_REFS = new Set([
  "FETCH_HEAD",
  "HEAD",
  "ORIG_HEAD",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REBASE_HEAD",
]);

const BARE_SHA_RE = /^[0-9a-f]{8,40}$/;

const INVALID_BRANCH_CHAR_RE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are precisely what git forbids in ref names
  /[\s~^:?*[\]\\'"`,;|&<>(){}$\u0000-\u001f\u007f]/;

export function isValidBranchName(name: string): boolean {
  if (name.length === 0 || name.length > BRANCH_NAME_MAX_LENGTH) {
    return false;
  }
  if (GIT_INTERNAL_REFS.has(name)) {
    return false;
  }
  if (name.startsWith("origin/")) {
    return false;
  }
  if (name.startsWith("refs/")) {
    return false;
  }
  if (BARE_SHA_RE.test(name)) {
    return false;
  }
  if (INVALID_BRANCH_CHAR_RE.test(name)) {
    return false;
  }
  if (name.startsWith("-") || name.startsWith(".")) {
    return false;
  }
  if (name.endsWith(".") || name.endsWith("/") || name.endsWith(".lock")) {
    return false;
  }
  if (name.startsWith("/") || name.includes("//")) {
    return false;
  }
  if (name.includes("..") || name.includes("@{")) {
    return false;
  }
  return true;
}
