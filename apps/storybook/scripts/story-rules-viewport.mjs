import ts from "typescript6";
import { isWrapper, lineOf, unwrap } from "./story-rules-scan.mjs";

export const UNREGISTERED_VIEWPORT_RULE = "unregistered-viewport";
export const BUILT_IN_VIEWPORTS = ["mobile1", "mobile2", "tablet", "desktop"];
export const PREVIEW_CONFIG_PATH = "apps/storybook/.storybook/preview.tsx";

const GLOBALS_KEYS = new Set(["globals", "initialGlobals"]);
const PARAMETERS_KEY = "parameters";
const VIEWPORT_KEY = "viewport";
const OPTIONS_KEY = "options";
const REQUEST_KEY_UNDER = new Map([
  ["value", GLOBALS_KEYS],
  ["defaultViewport", new Set([PARAMETERS_KEY])],
]);

function constDeclarations(sourceFile, visitor) {
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isVarConst(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer
    ) {
      visitor(node.name.text, unwrap(node.initializer));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function localStringConsts(sourceFile) {
  const consts = new Map();
  constDeclarations(sourceFile, (name, init) => {
    if (ts.isStringLiteralLike(init)) {
      consts.set(name, init.text);
    }
  });
  return consts;
}

function stringValue(expression, consts) {
  const node = unwrap(expression);
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  if (ts.isIdentifier(node)) {
    return consts.get(node.text);
  }
  return undefined;
}

function keyText(name, consts) {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
    return name.text;
  }
  if (ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name)) {
    return stringValue(name.expression, consts);
  }
  return undefined;
}

function propertyAssignments(sourceFile, visitor) {
  const visit = (node) => {
    if (ts.isPropertyAssignment(node)) {
      visitor(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function scanContext(sourceFile) {
  const consts = localStringConsts(sourceFile);
  const namedAsValue = new Map();
  propertyAssignments(sourceFile, (property) => {
    const value = unwrap(property.initializer);
    if (ts.isIdentifier(value)) {
      namedAsValue.set(value.text, [
        ...(namedAsValue.get(value.text) ?? []),
        property,
      ]);
    }
  });
  return { consts, namedAsValue };
}

function holdersOf(object, context) {
  let holder = object.parent;
  while (holder && isWrapper(holder)) {
    holder = holder.parent;
  }
  let properties = [];
  if (holder && ts.isPropertyAssignment(holder)) {
    properties = [holder];
  } else if (
    holder &&
    ts.isVariableDeclaration(holder) &&
    ts.isVarConst(holder) &&
    ts.isIdentifier(holder.name)
  ) {
    properties = context.namedAsValue.get(holder.name.text) ?? [];
  }
  return properties.map((property) => ({
    key: keyText(property.name, context.consts),
    container: property.parent,
  }));
}

function isUnderViewport(property, outerKeys, context) {
  const viewportObject = property.parent;
  if (!ts.isObjectLiteralExpression(viewportObject)) {
    return false;
  }
  return holdersOf(viewportObject, context).some(
    ({ key, container }) =>
      key === VIEWPORT_KEY &&
      ts.isObjectLiteralExpression(container) &&
      holdersOf(container, context).some((outer) => outerKeys.has(outer.key))
  );
}

export function registeredViewportNames(sourceFile) {
  const context = scanContext(sourceFile);
  const names = new Set();
  propertyAssignments(sourceFile, (property) => {
    if (
      keyText(property.name, context.consts) !== OPTIONS_KEY ||
      !isUnderViewport(property, new Set([PARAMETERS_KEY]), context)
    ) {
      return;
    }
    const options = unwrap(property.initializer);
    if (!ts.isObjectLiteralExpression(options)) {
      return;
    }
    for (const option of options.properties) {
      const name = option.name && keyText(option.name, context.consts);
      if (name !== undefined) {
        names.add(name);
      }
    }
  });
  return names;
}

export function viewportRequests(sourceFile) {
  const context = scanContext(sourceFile);
  const requests = [];
  propertyAssignments(sourceFile, (property) => {
    const key = keyText(property.name, context.consts);
    const outerKeys = REQUEST_KEY_UNDER.get(key);
    if (!(outerKeys && isUnderViewport(property, outerKeys, context))) {
      return;
    }
    const name = stringValue(property.initializer, context.consts);
    if (name !== undefined && name !== "") {
      requests.push({ name, line: lineOf(sourceFile, property) });
    }
  });
  return requests;
}

export function findUnregisteredViewports(
  sourceFile,
  { relativePath, previewNames = new Set() }
) {
  const allowed = new Set([
    ...BUILT_IN_VIEWPORTS,
    ...previewNames,
    ...registeredViewportNames(sourceFile),
  ]);
  return viewportRequests(sourceFile)
    .filter((request) => !allowed.has(request.name))
    .map((request) => ({
      rule: UNREGISTERED_VIEWPORT_RULE,
      key: `${relativePath}#${request.name}`,
      line: request.line,
      message: `\`${relativePath}\` requests viewport \`${request.name}\`, which no \`parameters.viewport.options\` registers, so @storybook/addon-vitest silently falls back to its default viewport and the story's play runs at a different width from the state it claims to cover; use a built-in (${BUILT_IN_VIEWPORTS.join(", ")}) or register \`${request.name}\` in \`parameters.viewport.options\` in this file or in ${PREVIEW_CONFIG_PATH}`,
    }));
}
