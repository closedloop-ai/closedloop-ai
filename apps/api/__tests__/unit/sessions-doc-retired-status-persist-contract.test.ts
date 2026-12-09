import { readFileSync } from "node:fs";
import path from "node:path";
import {
  normalizeSessionStatus,
  RECOGNIZED_SESSION_STATUS_VALUES,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const sessionsDocPath = path.join(
  repoRoot,
  "apps/web/content/docs/mechanisms/sessions.mdx"
);
const sessionsDoc = readFileSync(sessionsDocPath, "utf8");

const PRODUCER_FOLDED_SPELLINGS = RECOGNIZED_SESSION_STATUS_VALUES.filter(
  (status) => normalizeSessionStatus(status) !== status
);

const RETIRED_SPELLINGS = [
  "running",
  "failed",
  "completed",
  "abandoned",
  "waiting",
];

const RETIRED_PARAGRAPH_LEAD = "were retired.";
const SENTENCE_BOUNDARY = /(?<=\.)\s+|;\s+/;
const STORAGE_CLAIM = /verbatim|persists it/i;
const NARROWED_CLAIM = /fold|(?:any|every) other/i;
const AFFIRMATIVE_FOLD_VERB = /\bfolds\b/i;
const CLAUSE_BREAK = /[:,;—–]/;
const CLAUSE_NEGATOR = /\b(?:not|never|no|nor|neither|rather)\b/i;
const INGEST_MENTION = /ingest/i;

const retiredParagraphs = sessionsDoc
  .split("\n")
  .filter(
    (line) =>
      line.includes(RETIRED_PARAGRAPH_LEAD) &&
      ["completed", "abandoned"].every((status) =>
        line.includes(`\`${status}\``)
      )
  );
const retiredParagraph = retiredParagraphs.join("\n");
const sentences = retiredParagraph.split(SENTENCE_BOUNDARY);

describe("sessions.mdx retired-status persistence contract (ISS-6037)", () => {
  it("has exactly one paragraph owning the retired pair", () => {
    expect(retiredParagraphs).toHaveLength(1);
  });

  it("ISS-10364: no RECOGNIZED spelling is rewritten any more — the fold is the identity on the lifecycle set", () => {
    expect(PRODUCER_FOLDED_SPELLINGS).toEqual([]);
  });

  it("does not publish a fold for a spelling the build no longer folds", () => {
    for (const sentence of sentences) {
      for (const status of RETIRED_SPELLINGS) {
        for (const target of Object.values(SESSION_STATUS)) {
          if (!statesIngestFold(sentence, status, target)) {
            continue;
          }
          expect(
            normalizeSessionStatus(status),
            `sessions.mdx states an ingest fold \`${status}\` -> \`${target}\`, which this build does not perform: "${sentence.trim()}"`
          ).toBe(target);
        }
      }
    }
  });

  it("states the ingest fold onto the value the SSOT resolves each spelling to", () => {
    for (const status of PRODUCER_FOLDED_SPELLINGS) {
      const target = normalizeSessionStatus(status);
      const statesFold = sentences.some((sentence) =>
        statesIngestFold(sentence, status, target)
      );
      expect(statesFold).toBe(true);
    }
  });

  it("narrows every verbatim-storage claim off the folded pair", () => {
    const storageClaims = sentences.filter((sentence) =>
      STORAGE_CLAIM.test(sentence)
    );
    expect(storageClaims.length).toBeGreaterThan(0);
    for (const claim of storageClaims) {
      expect(claim).toMatch(NARROWED_CLAIM);
    }
  });
});

function statesIngestFold(
  sentence: string,
  status: string,
  target: string
): boolean {
  if (!INGEST_MENTION.test(sentence)) {
    return false;
  }
  const verb = AFFIRMATIVE_FOLD_VERB.exec(sentence);
  if (!verb) {
    return false;
  }
  const leadIn = sentence.slice(0, verb.index).split(CLAUSE_BREAK).at(-1) ?? "";
  if (CLAUSE_NEGATOR.test(leadIn)) {
    return false;
  }
  const clause = sentence.slice(verb.index);
  return clause.includes(`\`${status}\``) && clause.includes(`\`${target}\``);
}
