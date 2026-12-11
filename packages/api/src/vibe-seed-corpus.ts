import {
  VIBE_SEED_SESSION_TOPICS,
  type VibeSeedPullRequestTopic,
} from "./vibe-seed-corpus-topics.ts";

export const VIBE_SEED_MACHINE_NAME = "acme-macbook-pro";

export const VIBE_SEED_SIGNED_IN_LOGIN = "acme-dev";

export const VIBE_SEED_CORPUS_LOGINS: Readonly<Record<string, string>> = {
  "kerensa.whitlock": VIBE_SEED_SIGNED_IN_LOGIN,
  "kerensa-whitlock": VIBE_SEED_SIGNED_IN_LOGIN,
  whitlockk: VIBE_SEED_SIGNED_IN_LOGIN,
  testuser2: VIBE_SEED_SIGNED_IN_LOGIN,
  kaitoc: VIBE_SEED_SIGNED_IN_LOGIN,
  testuser1: "dreyes",
  "closedloop-agent": "tlindqvist",
  testuser6: "tlindqvist",
  testuser5: "sadeyemi",
  testuser4: "dreyes",
  "<user>": "gracechen",
  testuser: "priyaraman",
  testuser3: "priyaraman",
  "daveth.oakhurst": "priyaraman",
};

export const VIBE_SEED_CORPUS_HOMES: Readonly<Record<string, string>> = {
  "/home/testuser2": "dreyes",
};

export const VIBE_SEED_UNHOMED_LOGIN = "tlindqvist";

export const VIBE_SEED_CORPUS_NAMED_TEAMMATE = {
  firstName: "Tomas",
  lastName: "Lindqvist",
  githubUsername: VIBE_SEED_UNHOMED_LOGIN,
} as const;

const CORPUS_NAMED_PERSON = "Kerensa Whitlock";
const NAMED_TEAMMATE = `${VIBE_SEED_CORPUS_NAMED_TEAMMATE.firstName} ${VIBE_SEED_CORPUS_NAMED_TEAMMATE.lastName}`;

export const VIBE_SEED_SESSION_TITLES: ReadonlyMap<string, string> = new Map(
  VIBE_SEED_SESSION_TOPICS.map((session) => [session.sessionId, session.title])
);

export const VIBE_SEED_BRANCH_NAMES: ReadonlyMap<string, string> = new Map(
  VIBE_SEED_SESSION_TOPICS.flatMap((session) =>
    session.branches.map((topic) => [topic.corpusBranch, topic.branch])
  )
);

const PULL_REQUEST_TOPICS: ReadonlyMap<string, VibeSeedPullRequestTopic> =
  new Map(
    VIBE_SEED_SESSION_TOPICS.flatMap((session) =>
      session.branches.flatMap((topic) =>
        topic.pullRequest === null ? [] : [[topic.branch, topic.pullRequest]]
      )
    )
  );

export function vibeSeedPullRequestTopic(
  branchName: string
): VibeSeedPullRequestTopic | undefined {
  return PULL_REQUEST_TOPICS.get(branchName);
}

const LITERAL_REWRITES: readonly (readonly [string | RegExp, string])[] = [
  ["closedloop-ai/closedloop-ai", "acme-co/acme-web"],
  ["closedloop-ai/claude-plugins", "acme-co/agent-toolkit"],
  ["closedloop-ai/closedloop-electron", "acme-co/acme-desktop"],
  ["example-org/infrastructure", "acme-co/infra-live"],
  ["closedloop-ai/claude-code-expert-training", "acme-co/onboarding-guides"],
  [
    /(\/(?:Users|home)\/[^\s"'\\]*?\/)closedloop-ai(?=[/"'\\\s]|$)/g,
    "$1acme-web",
  ],
  ["closedloop-ai/", "acme-co/"],
  ["stage.example", "acmeco-stage.example"],
  ["closedloop.ai", "acmeco.example"],
  ["closedloop-ai", "acme-web"],
  ["closedloop-electron", "acme-desktop"],
  ["claude-plugins", "agent-toolkit"],
  ["example-infrastructure", "infra-live"],
  ["Daveth Oakhurst", "Priya Raman"],
  ["lemoncrow", "toolkit"],
  ["Add test coverage for testing-tina findings", "Add missing unit tests"],
  [" per CLAUDE.md convention", " per the style guide"],
  [" (emergent)", ""],
];

const NAMED_PERSON_HANDLE =
  /Kerensa Whitlock(\s*[(,]\s*)(?:kerensa[.-]whitlock|whitlockk)\b/g;
const HOME_DIRECTORY =
  /\/(Users|home)\/(testuser\d?|kerensa\.whitlock|daveth\.oakhurst|<user>)(?=[/"'\\<\s:]|$)/g;
const CORPUS_LOGIN_WORD =
  /(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))(testuser\d?|kaitoc|kerensa[.-]whitlock|whitlockk|daveth\.oakhurst|closedloop-agent)\b/g;
const UPPER_TICKET_SLUG =
  /(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))(?:FEA|ISS|PLN|PRD|PRO)-(\d+)\b/g;
const LOWER_TICKET_SLUG =
  /(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))(?:fea|iss|pln|prd|pro)-(\d+)\b/g;
const DO_NOT_MERGE_MARKERS: readonly (readonly [RegExp, string])[] = [
  [/\s*[\u2014\u2013-]+\s*DO NOT MERGE\b/g, ""],
  [/\s*\(DO NOT MERGE\)/g, ""],
  [/\[DO NOT MERGE\]\s*/g, ""],
  [/DO NOT MERGE:?\s*/g, ""],
];
const PRODUCT_WORDS: readonly (readonly [RegExp, string])[] = [
  [/ClosedLoop|Closedloop/g, "Acme"],
  [/CLOSEDLOOP/g, "ACME"],
  [/SYMPHONY/g, "ACME"],
  [/closedloop/g, "acme"],
  [/Symphony/g, "Acme"],
  [/symphony/g, "acme"],
];

export function rewriteVibeCorpusText(text: string): string {
  let rewritten = text;
  for (const [from, to] of VIBE_SEED_BRANCH_NAMES) {
    rewritten = rewritten.replaceAll(from, to);
  }
  rewritten = rewritten.replace(
    NAMED_PERSON_HANDLE,
    `${NAMED_TEAMMATE}$1${VIBE_SEED_CORPUS_NAMED_TEAMMATE.githubUsername}`
  );
  rewritten = rewritten.replaceAll(CORPUS_NAMED_PERSON, NAMED_TEAMMATE);
  for (const [from, to] of LITERAL_REWRITES) {
    rewritten = rewritten.replaceAll(from, to);
  }
  for (const [pattern, to] of DO_NOT_MERGE_MARKERS) {
    rewritten = rewritten.replace(pattern, to);
  }
  rewritten = rewritten
    .replace(
      HOME_DIRECTORY,
      (_match, root: string, login: string) =>
        `/${root}/${
          VIBE_SEED_CORPUS_HOMES[`/${root}/${login}`] ??
          VIBE_SEED_CORPUS_LOGINS[login] ??
          VIBE_SEED_UNHOMED_LOGIN
        }`
    )
    .replace(
      CORPUS_LOGIN_WORD,
      (login: string) =>
        VIBE_SEED_CORPUS_LOGINS[login] ?? VIBE_SEED_UNHOMED_LOGIN
    )
    .replace(UPPER_TICKET_SLUG, "ACME-$1")
    .replace(LOWER_TICKET_SLUG, "acme-$1");
  for (const [pattern, to] of PRODUCT_WORDS) {
    rewritten = rewritten.replace(pattern, to);
  }
  return rewritten;
}

const REWRITTEN_HOME = /^\/(?:Users|home)\/([^/]+)/;
const ACME_HANDLES: ReadonlySet<string> = new Set([
  ...Object.values(VIBE_SEED_CORPUS_LOGINS),
  ...Object.values(VIBE_SEED_CORPUS_HOMES),
]);

export function vibeCorpusSessionOwner(cwd: string | null): string {
  const home = cwd === null ? undefined : REWRITTEN_HOME.exec(cwd)?.[1];
  return home !== undefined && ACME_HANDLES.has(home)
    ? home
    : VIBE_SEED_UNHOMED_LOGIN;
}

const ACME_REPOSITORY_DIR = /(?:^|\/)(acme-web|agent-toolkit)(?:\/|$)/;

export const VIBE_SEED_REPOSITORIES: ReadonlySet<string> = new Set([
  "acme-co/acme-web",
  "acme-co/agent-toolkit",
]);

export function vibeCorpusRepositoryForCwd(cwd: string | null): string | null {
  const dir = cwd === null ? undefined : ACME_REPOSITORY_DIR.exec(cwd)?.[1];
  return dir === undefined ? null : `acme-co/${dir}`;
}
