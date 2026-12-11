import { readFileSync } from "node:fs";
import path from "node:path";
import { loadCsf } from "storybook/internal/csf-tools";
import {
  storybookDefaultStoryName,
  storybookSharedStateOrder,
  storybookStateOrderRoots,
  storybookStateSynonyms,
} from "../story-group-order.ts";
import { metaTitleRegex } from "./sync-component-catalog.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");

export const stateOrderExemptTitles = new Map([]);

export function sharedStateRank(name) {
  const matches = (word) => name === word || name.startsWith(`${word} `);
  const direct = storybookSharedStateOrder.findIndex(matches);
  if (direct >= 0) {
    return direct;
  }
  const synonym = Object.keys(storybookStateSynonyms).find(matches);
  return synonym
    ? storybookSharedStateOrder.indexOf(storybookStateSynonyms[synonym])
    : -1;
}

export function expectedStateOrder(names) {
  if (names.length === 0) {
    return [];
  }
  const named = names.indexOf(storybookDefaultStoryName);
  const leadIndex = named >= 0 ? named : 0;
  const lead = [names[leadIndex]];
  const rest = names.filter((_, index) => index !== leadIndex);
  const states = rest
    .map((name, index) => ({ name, index, rank: sharedStateRank(name) }))
    .filter((story) => story.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((story) => story.name);
  const others = rest.filter((name) => sharedStateRank(name) < 0);
  return [...lead, ...states, ...others];
}

export function storyNamesInFile(filePath) {
  const source = readFileSync(filePath, "utf8");
  const csf = loadCsf(source, {
    fileName: filePath,
    makeTitle: (title) => title,
  }).parse();
  return csf.stories.map((story) => story.name);
}

export function storyFileTitle(filePath) {
  return readFileSync(filePath, "utf8").match(metaTitleRegex)?.[1];
}

export function checkStateOrder(files, exemptTitles = stateOrderExemptTitles) {
  const errors = [];
  let checked = 0;
  for (const filePath of files) {
    const title = storyFileTitle(filePath);
    if (
      !(
        title &&
        storybookStateOrderRoots.some((root) => title.startsWith(`${root}/`))
      )
    ) {
      continue;
    }
    const names = storyNamesInFile(filePath);
    const expected = expectedStateOrder(names);
    const inOrder = expected.join("\n") === names.join("\n");
    if (exemptTitles.has(title)) {
      if (inOrder) {
        errors.push(
          `"${title}" is exempt from the state order (${exemptTitles.get(title)}) but its stories are already in order: exemption no longer needed, delete it from stateOrderExemptTitles (apps/storybook/scripts/story-state-order.mjs).`
        );
      }
      continue;
    }
    checked += 1;
    if (!inOrder) {
      errors.push(
        `Story order in "${title}" (${path.relative(repoRoot, filePath)}) breaks the state order (Default, then ${storybookSharedStateOrder.join(", ")}, then page-specific states, then variants; TAXONOMY.md, "The page tree"). Reorder the story exports to:\n  ${expected.join(" | ")}\nfound:\n  ${names.join(" | ")}`
      );
    }
  }
  return { checked, errors };
}
