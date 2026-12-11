import ts from "typescript6";

export const COPY_MIN_TOKENS = 60;
export const COPY_SHINGLE = 5;
export const COPY_CONTAINMENT = 0.7;
export const COPIED_STORY_HELPER_RULE = "copied-story-helper";

const SHINGLE_SEPARATOR = "\u0001";

function isExported(statement) {
  return (
    ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
  );
}

function declarationName(statement, sourceFile) {
  if (ts.isFunctionDeclaration(statement)) {
    return statement.name?.text;
  }
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations
      .map((declaration) => declaration.name.getText(sourceFile))
      .join(", ");
  }
  return undefined;
}

function leafTokens(node, sourceFile, tokens) {
  const children = node.getChildren(sourceFile);
  if (children.length === 0) {
    const text = node.getText(sourceFile);
    if (text.length > 0) {
      tokens.push(text);
    }
    return;
  }
  for (const child of children) {
    leafTokens(child, sourceFile, tokens);
  }
}

export function storyHelperDeclarations(sourceFile) {
  const declarations = [];
  for (const statement of sourceFile.statements) {
    const name = isExported(statement)
      ? undefined
      : declarationName(statement, sourceFile);
    if (name === undefined || name === "meta") {
      continue;
    }
    const tokens = [];
    leafTokens(statement, sourceFile, tokens);
    if (tokens.length < COPY_MIN_TOKENS) {
      continue;
    }
    const shingles = new Set();
    for (let index = 0; index + COPY_SHINGLE <= tokens.length; index += 1) {
      shingles.add(
        tokens.slice(index, index + COPY_SHINGLE).join(SHINGLE_SEPARATOR)
      );
    }
    declarations.push({
      name,
      line:
        sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile))
          .line + 1,
      shingles,
    });
  }
  return declarations;
}

export function containment(left, right) {
  const [small, large] =
    left.size <= right.size ? [left, right] : [right, left];
  if (small.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const shingle of small) {
    if (large.has(shingle)) {
      shared += 1;
    }
  }
  return shared / small.size;
}

function bestMatches(files) {
  const all = files.flatMap((file) =>
    file.declarations.map((declaration) => ({ file, declaration }))
  );
  const best = new Map();
  const keep = (from, to, share) => {
    const current = best.get(from);
    if (current === undefined || share > current.share) {
      best.set(from, { other: to, share });
    }
  };
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const left = all[i];
      const right = all[j];
      if (left.file === right.file) {
        continue;
      }
      const share = containment(
        left.declaration.shingles,
        right.declaration.shingles
      );
      if (share >= COPY_CONTAINMENT) {
        keep(left, right, share);
        keep(right, left, share);
      }
    }
  }
  return best;
}

export function findCopiedStoryHelpers(files) {
  const prepared = files.map((file) => ({
    ...file,
    declarations: storyHelperDeclarations(file.sourceFile),
  }));
  const found = [];
  for (const [{ file, declaration }, { other, share }] of bestMatches(
    prepared
  )) {
    if (file.frozen) {
      continue;
    }
    found.push({
      rule: COPIED_STORY_HELPER_RULE,
      key: file.key,
      line: declaration.line,
      message: `\`${declaration.name}\` repeats \`${other.declaration.name}\` in ${other.file.key}:${other.declaration.line} (${Math.round(share * 100)}% of its ${COPY_SHINGLE}-token runs); ${remedyFor(other.file)} (ISS-13182)`,
    });
  }
  return found.sort((a, b) => a.key.localeCompare(b.key) || a.line - b.line);
}

function remedyFor(otherFile) {
  return otherFile.frozen
    ? "that file is frozen v1.0 (tagged `deprecated`) and stays as it is, so move this setup out of this story file into a non-story fixture module it imports"
    : "move the shared setup into one non-story fixture module that both story files import";
}
