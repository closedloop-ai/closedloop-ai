import ts from "typescript6";
import { previewReasons } from "./story-rules-preview.mjs";

export const StoryRule = {
  NoopHandler: "no-op-handler",
  NonLiteralOptions: "non-literal-options",
  PreviewOutsideLabs: "preview-outside-labs",
  LocalComponentCopy: "local-component-copy",
  CatalogOnlyComponent: "catalog-only-component",
};

const LABS_SEGMENT = "Labs";
const PREVIEW_ARTIFACT_PAGES = ["Artifacts/Documents", "Artifacts/Issues"];
const PREVIEW_TAG = "preview";
const COPY_NAME_PREFIX = /^(Frozen|Legacy|Old|Copy|Local)(?=[A-Z])/;

export function parseSource(fileName, text) {
  return ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
}

export function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

function isUndefinedExpression(expression) {
  if (ts.isIdentifier(expression)) {
    return expression.text === "undefined";
  }
  return (
    ts.isVoidExpression(expression) &&
    ts.isNumericLiteral(expression.expression)
  );
}

const HANDLER_NAME = /^(?:on|handle|toggle|set|clear)[A-Z]|Handlers?$/;

function handlerSlotName(node) {
  const parent = node.parent;
  if (
    ts.isJsxExpression(parent) &&
    ts.isJsxAttribute(parent.parent) &&
    ts.isIdentifier(parent.parent.name)
  ) {
    return parent.parent.name.text;
  }
  if (ts.isPropertyAssignment(parent) && parent.initializer === node) {
    return propertyName(parent);
  }
  return undefined;
}

export function findNoopHandlers(sourceFile) {
  const found = [];
  const visit = (node) => {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      const { body } = node;
      const isNoop = ts.isBlock(body)
        ? body.statements.length === 0
        : isUndefinedExpression(body);
      const slot = isNoop ? handlerSlotName(node) : undefined;
      if (slot !== undefined && HANDLER_NAME.test(slot)) {
        found.push({
          rule: StoryRule.NoopHandler,
          line: lineOf(sourceFile, node),
          message: `\`${slot}\` is a handler that does nothing; wire a real state change (apps/storybook/AGENTS.md, "Table cell contract")`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function isLiteralElement(element) {
  return (
    ts.isStringLiteralLike(element) ||
    ts.isNumericLiteral(element) ||
    element.kind === ts.SyntaxKind.TrueKeyword ||
    element.kind === ts.SyntaxKind.FalseKeyword ||
    element.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(element) && element.text === "undefined") ||
    (ts.isPrefixUnaryExpression(element) &&
      ts.isNumericLiteral(element.operand))
  );
}

function propertyName(property) {
  const { name } = property;
  return name && (ts.isIdentifier(name) || ts.isStringLiteral(name))
    ? name.text
    : undefined;
}

function propertyKey(property) {
  if (!ts.isPropertyAssignment(property)) {
    return undefined;
  }
  const { name } = property;
  return ts.isIdentifier(name) || ts.isStringLiteral(name)
    ? name.text
    : undefined;
}

export function findNonLiteralOptions(sourceFile) {
  const found = [];
  const checkArgType = (argType) => {
    if (!ts.isObjectLiteralExpression(argType.initializer)) {
      return;
    }
    for (const entry of argType.initializer.properties) {
      if (propertyKey(entry) !== "options") {
        continue;
      }
      const value = entry.initializer;
      if (
        !(
          ts.isArrayLiteralExpression(value) &&
          value.elements.every(isLiteralElement)
        )
      ) {
        found.push({
          rule: StoryRule.NonLiteralOptions,
          line: lineOf(sourceFile, entry),
          message:
            'an argType `options` list that is not an array of literals; write the values out (apps/storybook/AGENTS.md, "Controls on every story")',
        });
      }
    }
  };
  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      propertyKey(node) === "argTypes" &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const argType of node.initializer.properties) {
        if (ts.isPropertyAssignment(argType)) {
          checkArgType(argType);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function tagsOf(object) {
  const tags = object.properties.find((p) => propertyKey(p) === "tags");
  if (!(tags && ts.isPropertyAssignment(tags))) {
    return [];
  }
  const value = tags.initializer;
  return ts.isArrayLiteralExpression(value)
    ? value.elements.filter(ts.isStringLiteralLike)
    : [];
}

export function isWrapper(node) {
  return (
    ts.isSatisfiesExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isParenthesizedExpression(node)
  );
}

export function unwrap(expression) {
  let current = expression;
  while (isWrapper(current)) {
    current = current.expression;
  }
  return current;
}

function topLevelObjects(sourceFile) {
  const objects = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer && unwrap(declaration.initializer);
      if (
        ts.isIdentifier(declaration.name) &&
        init &&
        ts.isObjectLiteralExpression(init)
      ) {
        objects.set(declaration.name.text, init);
      }
    }
  }
  return objects;
}

function metaObject(sourceFile, objects) {
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expression = unwrap(statement.expression);
      if (ts.isIdentifier(expression)) {
        return objects.get(expression.text);
      }
      return ts.isObjectLiteralExpression(expression) ? expression : undefined;
    }
  }
  return undefined;
}

function titleOf(meta) {
  const title = meta.properties.find((p) => propertyKey(p) === "title");
  return title && ts.isPropertyAssignment(title)
    ? title.initializer.text
    : undefined;
}

export function isFrozenStoryFile(sourceFile) {
  const objects = topLevelObjects(sourceFile);
  const meta = metaObject(sourceFile, objects);
  return (
    meta !== undefined && tagsOf(meta).some((tag) => tag.text === "deprecated")
  );
}

/**
 * `preview` belongs to the Labs pages, the Documents and Issues pages under
 * Artifacts until they are approved, and any story whose surface is reachable
 * only behind a flag that is off in production (TAXONOMY.md, "Lifecycle";
 * Daveth Oakhurst's ruling, 2026-10-27, ISS-13182). Elsewhere the file must say
 * which flag with a `// Preview: <flag key> is off in production` comment
 * naming a key in `flagKeys` (story-rules-preview.mjs). Every reason naming
 * an unknown key is reported; the tags are reported only when no reason
 * names a known one. Read from the meta and from every top-level story object.
 */
export function findPreviewOutsideLabs(sourceFile, flagKeys = new Set()) {
  const objects = topLevelObjects(sourceFile);
  const meta = metaObject(sourceFile, objects);
  const title = meta ? titleOf(meta) : undefined;
  if (
    title === undefined ||
    title.split("/").includes(LABS_SEGMENT) ||
    PREVIEW_ARTIFACT_PAGES.some((page) => title.includes(`/${page}/`))
  ) {
    return [];
  }
  const tags = [...objects.values()].flatMap((object) =>
    tagsOf(object).filter((tag) => tag.text === PREVIEW_TAG)
  );
  if (tags.length === 0) {
    return [];
  }
  const reasons = previewReasons(sourceFile);
  const unknown = reasons.filter((reason) => !flagKeys.has(reason.key));
  const found = unknown.map((reason) => ({
    rule: StoryRule.PreviewOutsideLabs,
    line: reason.line,
    message: `the \`Preview:\` reason names \`${reason.key}\`, which is not a PostHog flag key the web surfaces ship (scanFlagKeys, scripts/lint/posthog-flag-registration-scan.ts); name the flag key that keeps this surface off in production`,
  }));
  if (reasons.length > unknown.length) {
    return found;
  }
  for (const tag of tags) {
    found.push({
      rule: StoryRule.PreviewOutsideLabs,
      line: lineOf(sourceFile, tag),
      message: `the \`preview\` tag on a story titled "${title}", outside Labs and the Documents and Issues pages, with no \`// Preview: <flag key> is off in production\` comment naming the flag that keeps its surface off (TAXONOMY.md, "Lifecycle"; ISS-13182)`,
    });
  }
  return found;
}

function importedNames(sourceFile) {
  const names = new Set();
  for (const statement of sourceFile.statements) {
    const bindings =
      ts.isImportDeclaration(statement) &&
      statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.add((element.propertyName ?? element.name).text);
      }
    }
  }
  return names;
}

const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;
const LOWERCASE_LETTER = /[a-z]/;

function isComponentName(name) {
  return COMPONENT_NAME.test(name) && LOWERCASE_LETTER.test(name);
}

export function definedComponentNames(sourceFile, { exportedOnly }) {
  const names = [];
  for (const statement of sourceFile.statements) {
    const exported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    );
    if (exportedOnly && !exported) {
      continue;
    }
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      names.push({ name: statement.name.text, node: statement });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const init = declaration.initializer && unwrap(declaration.initializer);
        if (
          ts.isIdentifier(declaration.name) &&
          init &&
          (ts.isArrowFunction(init) || ts.isCallExpression(init))
        ) {
          names.push({ name: declaration.name.text, node: declaration });
        }
      }
    }
  }
  return names.filter(({ name }) => isComponentName(name));
}

export function findLocalComponentCopies(sourceFile, liveNames) {
  const imported = importedNames(sourceFile);
  const found = [];
  for (const { name, node } of definedComponentNames(sourceFile, {
    exportedOnly: false,
  })) {
    const liveName = name.replace(COPY_NAME_PREFIX, "");
    if (liveNames.has(liveName) && !imported.has(liveName)) {
      found.push({
        rule: StoryRule.LocalComponentCopy,
        line: lineOf(sourceFile, node),
        message: `\`${name}\` re-defines the live component \`${liveName}\` in a story file without importing it; render the live component instead (TAXONOMY.md, "Real components, not copies")`,
      });
    }
  }
  return found;
}
