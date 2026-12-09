import { isAbsolute, normalize, resolve } from "node:path";

export const ArtifactKind = {
  Issue: "issue",
  Document: "document",
  Branch: "branch",
  PullRequest: "pr",
  Commit: "commit",
} as const;
export type ArtifactKind = (typeof ArtifactKind)[keyof typeof ArtifactKind];

export type Artifact = { id: string; kind: ArtifactKind; repo?: string };

export type Terms = {
  artifacts: Artifact[];
  names: string[];
  paths: string[];
};

export function artifactKey(artifact: Artifact): string {
  return JSON.stringify([artifact.kind, artifact.repo, artifact.id]);
}

export function terms(text: string, cwd?: string): Terms {
  const artifacts = new Map<string, Artifact>();
  const paths = new Set<string>();
  const names = new Set<string>();
  for (const match of text.matchAll(artifactPattern)) {
    const artifact = referenceFromMatch(match);
    artifacts.set(artifactKey(artifact), artifact);
  }
  for (const match of text.matchAll(pathPattern)) {
    const path = stablePath(match[0], cwd);
    if (path) {
      paths.add(path);
    }
  }
  for (const match of text.matchAll(namePattern)) {
    names.add(match[0]);
  }
  return {
    artifacts: [...artifacts.values()],
    names: [...names],
    paths: [...paths],
  };
}

export function directObjectNames(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(actionLine)) {
    const object = match[1]?.split(actionAdjunct, 1)[0];
    if (object && !negativeObject.test(object)) {
      for (const name of object.matchAll(namePattern)) {
        names.add(name[0]);
      }
    }
  }
  return [...names];
}

export function stablePath(path: string, cwd?: string): string | undefined {
  const value = unquote(path);
  if (isAbsolute(value)) {
    return normalize(value);
  }
  if (
    cwd &&
    isAbsolute(cwd) &&
    value &&
    !value.startsWith("-") &&
    !value.startsWith("~")
  ) {
    return resolve(cwd, value);
  }
}

export function artifactSlug(slug: string): Artifact | undefined {
  if (!slugTest.test(slug)) {
    return;
  }
  const id = slug.toUpperCase();
  return {
    id,
    kind: issuePrefix.test(id) ? ArtifactKind.Issue : ArtifactKind.Document,
  };
}

export function affirmativeAssignment(
  text: string,
  refs: readonly Artifact[]
): Artifact | undefined {
  const [target] = refs;
  const head = text.slice(0, 4000);
  if (refs.length !== 1 || !target || negation.test(head)) {
    return;
  }
  const targetKey = artifactKey(target);
  for (const clause of head.split(taskBoundary)) {
    if (assignment.test(clause)) {
      for (const ref of clause.matchAll(artifactPattern)) {
        if (artifactKey(referenceFromMatch(ref)) === targetKey) {
          return target;
        }
      }
    }
  }
}

export function unquote(value: string): string {
  return value.replace(leadingQuote, "").replace(trailingQuote, "");
}

function referenceFromMatch(match: RegExpMatchArray): Artifact {
  const repo = match.groups?.repo;
  const number = match.groups?.pr ?? match.groups?.hashPr;
  if (repo && number) {
    return {
      id: number,
      kind: ArtifactKind.PullRequest,
      repo: repo.toLowerCase(),
    };
  }
  const id = (match.groups?.slug ?? match[0]).toUpperCase();
  return {
    id,
    kind: issuePrefix.test(id) ? ArtifactKind.Issue : ArtifactKind.Document,
  };
}

const artifactPattern =
  /(?<![\w.-])(?:https?:\/\/github\.com\/)?(?<repo>[\w.-]+\/[\w.-]+)(?:\/pull\/(?<pr>\d+)|#(?<hashPr>\d+))\b|\b(?<slug>(?:ISS|FEA|PRD|PLN|FND|ADR|REQ|PRO|PLAN)-\d+)\b/gi;
const slugTest = /^(?:ISS|FEA|PRD|PLN|FND|ADR|REQ|PRO|PLAN)-\d+$/i;
const issuePrefix = /^(?:ISS|FEA)-/;
const pathPattern =
  /(?<![\w:/@.-])(?:\/(?!\/)|\.\.?\/)?(?:[\w.@-]+\/)*[\w.@-]+\.(?:tsx?|jsx?|mts|mjs|cjs|mdx?|jsonl?|ya?ml|toml|css|scss|py|rs|sql|html|sh)\b/g;
const namePattern =
  /\b(?:[a-z]+[A-Z][\w]*|[A-Z][a-z]+[A-Z][\w]*|[A-Z]{2,}_[A-Z][\w]*)\b/g;
const assignment =
  /\b(?:implement|review|fix|investigate|work on|handle|take|own|continue|resume|edit|update|complete|address|reproduce|audit|ship|prepare|draft|build|deliver|document|plan|verify|monitor|check|summarize)\b/i;
const taskBoundary = /[.!?;](?=\s|$)|\r?\n/;
const negation =
  /\b(?:don['’]t|do not|skip|ignore|leave|exclude|unrelated to|out of scope)\s+[^\n.!?;]{0,80}\b(?:ISS|FEA|PRD|PLN|FND|ADR|REQ|PRO)-\d+\b/i;
const leadingQuote = /^['"`]/;
const trailingQuote = /['"`]$/;
const actionLine =
  /^[ \t]*(?:[-*][ \t]+)?(?:use|print|place|engrave|reserve|label|name|add|insert|apply|display|set|suggest)[ \t]+([^.;\r\n]+)/gim;
const actionAdjunct =
  /\s+(?:on|in|at|for|to|with|as|instead|when|before|after)\b/i;
const negativeObject = /\b(?:not|never|without|exclude)\b/i;

export function isDocument({ kind }: Artifact): boolean {
  return kind === ArtifactKind.Document || kind === ArtifactKind.Issue;
}
