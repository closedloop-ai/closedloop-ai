import { resultJson } from "./result-json.ts";
import { type ShellSegment, shellDirectory } from "./shell-segments.ts";
import { integer, object, str } from "./transcript-fields.ts";

export function uploadedPlanPath(
  segments: readonly ShellSegment[]
): string | undefined {
  const [dispatch, ...filters] = segments;
  if (
    !(
      dispatch &&
      filters.every(
        ({ words, before }) =>
          before === "|" && outputFilters.has(words[0] ?? "")
      )
    )
  ) {
    return;
  }
  const { words, cwd } = dispatch;
  const scriptAt = words[0] === "python3" ? 1 : 4;
  const uv = words[0] === "uv" && words[1] === "run" && words[2] === "--with";
  const script = words[scriptAt];
  if (!(script && uploadScript.test(script)) || (scriptAt === 4 && !uv)) {
    return;
  }
  const args = words.slice(scriptAt + 1);
  const type = exactFlag(args, "--type");
  const path = exactFlag(args, "--file");
  if (
    type === "IMPLEMENTATION_PLAN" &&
    path &&
    planFile.test(path) &&
    args.includes("--verify")
  ) {
    return shellDirectory(path, cwd);
  }
}

export function uploadedPlanReceipt(text: string): string | undefined {
  const full = resultJson(text);
  if (full.repeatedKeys || full.row.error || full.row.success === false) {
    return;
  }
  const fragment = uploadTail.exec(text);
  const doc = object(full.row.document ?? full.row.artifact);
  const url = str(doc.webUrl) ?? fragment?.groups?.url;
  const slug = url && uploadedUrl.exec(url)?.[1];
  const proof = Object.keys(full.row).length
    ? { row: object(full.row.verify), repeatedKeys: false }
    : resultJson(fragment?.groups?.verify ?? "");
  const {
    expected_length,
    stored_content_length,
    returned_content_length,
    stored_match,
    returned_match,
  } = proof.row;
  const expected = integer(expected_length);
  if (
    slug &&
    (!doc.slug || doc.slug === slug) &&
    !proof.repeatedKeys &&
    expected &&
    expected > 0 &&
    expected === stored_content_length &&
    expected === returned_content_length &&
    stored_match === true &&
    returned_match === true
  ) {
    return slug;
  }
}

function exactFlag(args: readonly string[], flag: string): string | undefined {
  const matches = args.flatMap((arg, index) =>
    arg === flag ? [args[index + 1]] : []
  );
  return matches.length === 1 ? matches[0] : undefined;
}

const uploadScript =
  /^\/[\w./-]+\/skills\/upload-artifact\/scripts\/upload_artifact\.py$/;
const planFile = /\.md$/i;
const outputFilters = new Set(["grep", "tail"]);
const uploadedUrl =
  /^https:\/\/app\.closedloop\.ai\/[\w-]+\/implementation-plans\/(PLN-[1-9]\d*)$/;
const uploadTail =
  /^\s*"webUrl":\s*"(?<url>[^"\r\n]+)"\s*\r?\n[ \t]*\},\s*"verify":\s*(?<verify>\{[^{}]{1,400}\})\s*\}\s*$/m;
