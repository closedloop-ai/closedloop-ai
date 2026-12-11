export function splitGitNulPaths(stdout: string): string[] {
  if (stdout.length === 0) {
    return [];
  }
  if (!stdout.endsWith("\0")) {
    throw new Error(
      `git output is not NUL-terminated, so it is not a \`-z\` listing: ${JSON.stringify(stdout.slice(0, 120))}`
    );
  }
  return stdout.slice(0, -1).split("\0");
}

export type GitNameStatusRow = {
  readonly status: string;
  readonly paths: readonly string[];
};

export function splitGitNulNameStatus(stdout: string): GitNameStatusRow[] {
  return pairGitNameStatus(splitGitNulPaths(stdout));
}

export function pairGitNameStatus(
  records: readonly string[]
): GitNameStatusRow[] {
  const rows: GitNameStatusRow[] = [];
  let index = 0;
  while (index < records.length) {
    const status = records[index];
    const pathCount = RENAME_OR_COPY.test(status) ? 2 : 1;
    const paths = records.slice(index + 1, index + 1 + pathCount);
    if (status === "" || paths.length < pathCount) {
      throw new Error(
        `git output is not a \`--name-status -z\` listing at record ${index}: ${JSON.stringify(status)}`
      );
    }
    rows.push({ status, paths });
    index += 1 + pathCount;
  }
  return rows;
}

export type GitNulLogCommit = {
  readonly fields: readonly string[];
  readonly records: readonly string[];
};

export function gitNulLogFormat(placeholders: readonly string[]): string {
  return `--format=%x00${placeholders.join("%x00")}`;
}

export function splitGitNulLog(
  stdout: string,
  fieldCount: number
): GitNulLogCommit[] {
  const tokens = splitGitNulPaths(stdout);
  if (tokens.length > 0 && tokens[0] !== "") {
    throw new Error(
      `git log output does not open with the NUL of \`gitNulLogFormat\`: ${JSON.stringify(stdout.slice(0, 120))}`
    );
  }
  const commits: GitNulLogCommit[] = [];
  let index = 1;
  while (index < tokens.length) {
    const fields = tokens.slice(index, index + fieldCount);
    if (fields.length < fieldCount) {
      throw new Error(
        `git log output ended inside a commit's ${fieldCount} format fields`
      );
    }
    index += fieldCount;
    const records: string[] = [];
    if (tokens[index]?.startsWith("\n")) {
      records.push(tokens[index].slice(1));
      index += 1;
      while (index < tokens.length && tokens[index] !== "") {
        records.push(tokens[index]);
        index += 1;
      }
    }
    if (index < tokens.length && tokens[index] !== "") {
      throw new Error(
        `git log output has a record outside any commit: ${JSON.stringify(tokens[index])}`
      );
    }
    commits.push({ fields, records });
    index += 1;
  }
  return commits;
}

const RENAME_OR_COPY = /^[RC]/;
