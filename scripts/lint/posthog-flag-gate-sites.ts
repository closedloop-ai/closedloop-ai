import ts from "typescript6";
import {
  lineOf,
  type ModuleFacts,
  resolveModulePath,
  stripAssertions,
} from "./posthog-flag-module-index";
import {
  isServerGateName,
  optionsPropertyValue,
  SERVER_FLAG_OPTIONS_EVALUATORS,
  serverGateCalleeName,
  serverGateOptionsProperty,
  staticMethodName,
} from "./posthog-flag-server-sites";

export const FLAG_CONSUMER_HOOKS: ReadonlySet<string> = new Set([
  "useFeatureFlag",
  "useFeatureFlagEnabled",
  "useFeatureFlagEnabledOptional",
  "useFeatureFlagFreshValue",
  "useFeatureFlagGate",
  "useFeatureFlagGateOptional",
  "useFeatureFlagOverride",
  "useFeatureFlagProductionValue",
  "useFeatureFlagResolved",
]);

export const FLAG_GATE_COMPONENTS: ReadonlySet<string> = new Set([
  "FeatureFlagged",
  "FeatureFlagRouteGate",
]);

export const FLAG_GATE_PROP = "flag";

export const FLAG_REGISTRY_PROPERTIES: ReadonlySet<string> = new Set([
  "featureFlag",
]);

export const FlagKeyOrigin = {
  Declaration: "declaration",
  WebGate: "web-gate",
  ServerGate: "server-gate",
} as const;
export type FlagKeyOrigin = (typeof FlagKeyOrigin)[keyof typeof FlagKeyOrigin];

export type GateSite = {
  readonly siteName: string;
  readonly line: number;
  readonly expression: ts.Expression;
  readonly origin: FlagKeyOrigin;
};

export type GateSiteFailure = {
  readonly siteName: string;
  readonly line: number;
  readonly reason: string;
};

export type ForwardingWrappers = ReadonlyMap<string, ForwardedKey>;

export type WrapperIndex = ReadonlyMap<string, ForwardingWrappers>;

export type GateSiteScan = {
  readonly sites: readonly GateSite[];
  readonly failures: readonly GateSiteFailure[];
};

export function collectForwardingWrappers(
  facts: ModuleFacts
): ForwardingWrappers {
  const wrappers = new Map<string, ForwardedKey>();
  for (const statement of facts.source.statements) {
    for (const candidate of wrapperCandidates(statement)) {
      const forwarded = forwardedParameterIndex(facts, candidate.fn);
      if (forwarded !== undefined) {
        wrappers.set(candidate.name, forwarded);
      }
    }
  }
  return wrappers;
}

export function collectGateSites(
  facts: ModuleFacts,
  known: ReadonlySet<string>,
  wrappers: WrapperIndex
): GateSiteScan {
  const sites: GateSite[] = [];
  const failures: GateSiteFailure[] = [];
  const env: SiteEnv = { facts, known, wrappers, sites, failures };

  walkScoped(facts, facts.source, moduleScope(facts), (node, scope) => {
    collectAt(env, node, scope);
  });

  return { sites, failures };
}

type Scope = {
  readonly parameters: ReadonlySet<string>;
  readonly locals: ReadonlySet<string>;
  readonly aliases: ScopeAliases;
};

type SiteEnv = {
  readonly facts: ModuleFacts;
  readonly known: ReadonlySet<string>;
  readonly wrappers: WrapperIndex;
  readonly sites: GateSite[];
  readonly failures: GateSiteFailure[];
};

type WrapperCandidate = {
  readonly name: string;
  readonly fn: ts.SignatureDeclarationBase;
};

function collectAt(env: SiteEnv, node: ts.Node, scope: Scope): void {
  const found = gateArgument(env, scope, node);
  if (found === undefined) {
    return;
  }
  if (found.kind === "unreadable") {
    env.failures.push(found.failure);
    return;
  }
  const root = rootIdentifier(stripAssertions(found.site.expression));
  if (root !== undefined && scope.parameters.has(root)) {
    return;
  }
  if (root !== undefined && scope.locals.has(root)) {
    env.failures.push({
      siteName: found.site.siteName,
      line: found.site.line,
      reason: `"${root}" is bound by a declaration inside this function, so the module-level constant of that name is NOT what this gate ships. Pass the key directly, or give the local a name that cannot shadow one`,
    });
    return;
  }
  env.sites.push(found.site);
}

type FoundSite =
  | { readonly kind: "site"; readonly site: GateSite }
  | { readonly kind: "unreadable"; readonly failure: GateSiteFailure };

function gateArgument(
  env: SiteEnv,
  scope: Scope,
  node: ts.Node
): FoundSite | undefined {
  if (ts.isCallExpression(node)) {
    return callArgument(env, scope, node);
  }
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    return gatePropArgument(env, scope, node);
  }
  return ts.isPropertyAssignment(node)
    ? registryFieldArgument(env, node)
    : undefined;
}

function callArgument(
  env: SiteEnv,
  scope: Scope,
  node: ts.CallExpression
): FoundSite | undefined {
  const found = keyArgumentOf(env, scope, node);
  if (found === undefined) {
    return undefined;
  }
  const callee = node.expression.getText(env.facts.source);
  return site(
    env,
    node,
    `${callee}(${found.argument.getText(env.facts.source)})`,
    found.argument,
    found.origin
  );
}

function keyArgumentOf(
  env: SiteEnv,
  scope: Scope,
  node: ts.CallExpression
): { argument: ts.Expression; origin: FlagKeyOrigin } | undefined {
  const server = serverGateCalleeName(
    node,
    (local) => resolveBinding(env, scope, local).name
  );
  if (server !== undefined) {
    const argument = node.arguments.at(0);
    return argument && { argument, origin: FlagKeyOrigin.ServerGate };
  }
  const optionsProperty = serverGateOptionsProperty(
    node,
    (local) => resolveBinding(env, scope, local).name
  );
  if (optionsProperty !== undefined) {
    const argument = node.arguments.at(0);
    if (argument === undefined) {
      return undefined;
    }
    const key = ts.isObjectLiteralExpression(argument)
      ? optionsPropertyValue(argument, optionsProperty)
      : undefined;
    return { argument: key ?? argument, origin: FlagKeyOrigin.ServerGate };
  }
  if (!ts.isIdentifier(node.expression)) {
    return undefined;
  }
  const forwarded = keyArgumentIndex(
    env,
    resolveBinding(env, scope, node.expression.text)
  );
  const argument =
    forwarded === undefined ? undefined : node.arguments.at(forwarded.index);
  return forwarded && argument && { argument, origin: forwarded.origin };
}

function keyArgumentIndex(
  env: SiteEnv,
  binding: ResolvedBinding
): ForwardedKey | undefined {
  if (FLAG_CONSUMER_HOOKS.has(binding.name)) {
    return { index: 0, origin: FlagKeyOrigin.WebGate };
  }
  const file = binding.file;
  return file === undefined
    ? undefined
    : env.wrappers.get(file)?.get(binding.name);
}

function gatePropArgument(
  env: SiteEnv,
  scope: Scope,
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement
): FoundSite | undefined {
  const tag = node.tagName.getText(env.facts.source);
  if (!(ts.isIdentifier(node.tagName) && isGateComponent(env, scope, tag))) {
    return undefined;
  }
  for (const attribute of node.attributes.properties) {
    if (!isGateFlagAttribute(env, attribute)) {
      continue;
    }
    const expression =
      attribute.initializer && jsxAttributeExpression(attribute.initializer);
    if (expression !== undefined) {
      return site(
        env,
        node,
        `<${tag} ${FLAG_GATE_PROP}={${expression.getText(env.facts.source)}}>`,
        expression,
        FlagKeyOrigin.WebGate
      );
    }
  }
  return node.attributes.properties.some((property) =>
    ts.isJsxSpreadAttribute(property)
  )
    ? {
        kind: "unreadable",
        failure: {
          siteName: `<${tag} {...}>`,
          line: lineOf(env.facts.source, node),
          reason: `the ${FLAG_GATE_PROP} prop arrives through a JSX spread, so the key it ships cannot be read here. Write ${FLAG_GATE_PROP}= explicitly`,
        },
      }
    : undefined;
}

function isGateComponent(env: SiteEnv, scope: Scope, tag: string): boolean {
  return FLAG_GATE_COMPONENTS.has(resolveBinding(env, scope, tag).name);
}

function isGateFlagAttribute(
  env: SiteEnv,
  attribute: ts.JsxAttributeLike
): attribute is ts.JsxAttribute {
  return (
    ts.isJsxAttribute(attribute) &&
    attribute.name.getText(env.facts.source) === FLAG_GATE_PROP
  );
}

function registryFieldArgument(
  env: SiteEnv,
  node: ts.PropertyAssignment
): FoundSite | undefined {
  const name = ts.isComputedPropertyName(node.name)
    ? undefined
    : node.name.getText(env.facts.source).replace(QUOTE_WRAPPER, "$1");
  if (name === undefined || !FLAG_REGISTRY_PROPERTIES.has(name)) {
    return undefined;
  }
  return site(
    env,
    node,
    `${name}: ${node.initializer.getText(env.facts.source)}`,
    node.initializer,
    FlagKeyOrigin.WebGate
  );
}

function site(
  env: SiteEnv,
  node: ts.Node,
  siteName: string,
  expression: ts.Expression,
  origin: FlagKeyOrigin
): FoundSite {
  return {
    kind: "site",
    site: {
      siteName,
      line: lineOf(env.facts.source, node),
      expression,
      origin,
    },
  };
}

function jsxAttributeExpression(
  initializer: ts.JsxAttributeValue
): ts.Expression | undefined {
  if (ts.isStringLiteral(initializer)) {
    return initializer;
  }
  return ts.isJsxExpression(initializer) ? initializer.expression : undefined;
}

type ResolvedBinding = {
  readonly file: string | undefined;
  readonly name: string;
};

function resolveBinding(
  env: SiteEnv,
  scope: Scope,
  local: string
): ResolvedBinding {
  const binding = scope.aliases.has(local)
    ? undefined
    : env.facts.imports.get(local);
  if (binding !== undefined) {
    return {
      file: resolveModulePath(
        env.known,
        env.facts.file,
        binding.moduleSpecifier
      ),
      name: binding.imported,
    };
  }
  return {
    file: env.facts.file,
    name: boundGateName(env.facts, scope.aliases, local),
  };
}

function* wrapperCandidates(
  statement: ts.Statement
): Generator<WrapperCandidate> {
  if (ts.isFunctionDeclaration(statement) && statement.name) {
    yield { name: statement.name.text, fn: statement };
    return;
  }
  if (!ts.isVariableStatement(statement)) {
    return;
  }
  for (const declaration of statement.declarationList.declarations) {
    const initializer =
      declaration.initializer && stripAssertions(declaration.initializer);
    if (
      ts.isIdentifier(declaration.name) &&
      initializer !== undefined &&
      (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
    ) {
      yield { name: declaration.name.text, fn: initializer };
    }
  }
}

function forwardedParameterIndex(
  facts: ModuleFacts,
  fn: ts.SignatureDeclarationBase
): ForwardedKey | undefined {
  const positions = new Map<string, number>();
  fn.parameters.forEach((parameter, position) => {
    if (ts.isIdentifier(parameter.name)) {
      positions.set(parameter.name.text, position);
    }
  });
  if (positions.size === 0) {
    return undefined;
  }

  let found: ForwardedKey | undefined;
  walkScoped(facts, fn, moduleScope(facts), (node, scope) => {
    if (found !== undefined || !ts.isCallExpression(node)) {
      return;
    }
    const origin = forwardingTargetOrigin(facts, scope, node);
    if (origin === undefined) {
      return;
    }
    const argument = node.arguments.at(0);
    const index =
      argument && ts.isIdentifier(argument)
        ? positions.get(argument.text)
        : undefined;
    found = index === undefined ? undefined : { index, origin };
  });
  return found;
}

function forwardingTargetOrigin(
  facts: ModuleFacts,
  scope: Scope,
  node: ts.CallExpression
): FlagKeyOrigin | undefined {
  const method = staticMethodName(node);
  if (method !== undefined) {
    return isServerGateName(method) ? FlagKeyOrigin.ServerGate : undefined;
  }
  if (!ts.isIdentifier(node.expression)) {
    return undefined;
  }
  const callee = boundGateName(facts, scope.aliases, node.expression.text);
  if (FLAG_CONSUMER_HOOKS.has(callee)) {
    return FlagKeyOrigin.WebGate;
  }
  return isServerGateName(callee) ? FlagKeyOrigin.ServerGate : undefined;
}

function rootIdentifier(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  return ts.isPropertyAccessExpression(node)
    ? rootIdentifier(stripAssertions(node.expression))
    : undefined;
}

function walkScoped(
  facts: ModuleFacts,
  node: ts.Node,
  scope: Scope,
  callback: (node: ts.Node, scope: Scope) => void
): void {
  const inner = ts.isFunctionLike(node)
    ? withBindings(facts, node, scope)
    : scope;
  callback(node, inner);
  node.forEachChild((child) => {
    walkScoped(facts, child, inner, callback);
  });
}

function withBindings(
  facts: ModuleFacts,
  node: ts.SignatureDeclarationBase,
  scope: Scope
): Scope {
  const parameters = new Set(scope.parameters);
  for (const parameter of node.parameters) {
    for (const name of bindingNames(parameter.name)) {
      parameters.add(name);
    }
  }
  const locals = new Set(scope.locals);
  forEachDescendant(node, (child) => {
    if (!ts.isVariableDeclaration(child)) {
      return;
    }
    for (const name of bindingNames(child.name)) {
      locals.add(name);
    }
  });
  return {
    parameters,
    locals,
    aliases: scopeAliases(facts, node, scope.aliases),
  };
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) {
    return [name.text];
  }
  return name.elements.flatMap((element) =>
    ts.isBindingElement(element) ? bindingNames(element.name) : []
  );
}

function forEachDescendant(
  node: ts.Node,
  callback: (node: ts.Node) => void
): void {
  node.forEachChild((child) => {
    callback(child);
    forEachDescendant(child, callback);
  });
}

type ScopeAliases = ReadonlyMap<string, string | undefined>;

type ScopeBinding = {
  readonly name: string;
  readonly initializer?: ts.Expression;
  readonly gate?: string;
};

function moduleScope(facts: ModuleFacts): Scope {
  const cached = MODULE_SCOPE_CACHE.get(facts);
  if (cached !== undefined) {
    return cached;
  }
  const scope: Scope = {
    parameters: EMPTY_SCOPE.parameters,
    locals: EMPTY_SCOPE.locals,
    aliases: scopeAliases(facts, facts.source, EMPTY_SCOPE.aliases),
  };
  MODULE_SCOPE_CACHE.set(facts, scope);
  return scope;
}

function scopeAliases(
  facts: ModuleFacts,
  container: ts.Node,
  inherited: ScopeAliases
): ScopeAliases {
  const bindings = ownBindings(container);
  if (bindings.length === 0) {
    return inherited;
  }
  const aliases = new Map(inherited);
  for (const binding of bindings) {
    aliases.set(binding.name, undefined);
  }
  resolveToFixedPoint(facts, aliases, bindings);
  return aliases;
}

function resolveToFixedPoint(
  facts: ModuleFacts,
  aliases: Map<string, string | undefined>,
  bindings: readonly ScopeBinding[]
): void {
  let resolvedOne = true;
  while (resolvedOne) {
    resolvedOne = false;
    for (const binding of bindings) {
      if (aliases.get(binding.name) !== undefined) {
        continue;
      }
      const gate = gateBoundBy(facts, aliases, binding);
      if (gate !== undefined) {
        aliases.set(binding.name, gate);
        resolvedOne = true;
      }
    }
  }
}

function gateBoundBy(
  facts: ModuleFacts,
  aliases: ScopeAliases,
  binding: ScopeBinding
): string | undefined {
  if (binding.gate !== undefined) {
    return binding.gate;
  }
  return binding.initializer === undefined
    ? undefined
    : gateNameOf(facts, aliases, binding.initializer);
}

function ownBindings(container: ts.Node): readonly ScopeBinding[] {
  const bindings: ScopeBinding[] = [];
  if (ts.isFunctionLike(container)) {
    for (const parameter of container.parameters) {
      for (const name of bindingNames(parameter.name)) {
        bindings.push({ name });
      }
    }
  }
  forEachOwnScopeDescendant(container, (node) => {
    collectBindingsOf(bindings, node);
  });
  return bindings;
}

function collectBindingsOf(bindings: ScopeBinding[], node: ts.Node): void {
  if (ts.isFunctionDeclaration(node) && node.name !== undefined) {
    bindings.push({ name: node.name.text });
    return;
  }
  if (!ts.isVariableDeclaration(node)) {
    return;
  }
  if (ts.isIdentifier(node.name)) {
    bindings.push({ name: node.name.text, initializer: node.initializer });
    return;
  }
  if (ts.isObjectBindingPattern(node.name)) {
    collectDestructuredBindings(bindings, node.name);
    return;
  }
  for (const name of bindingNames(node.name)) {
    bindings.push({ name });
  }
}

function collectDestructuredBindings(
  bindings: ScopeBinding[],
  pattern: ts.ObjectBindingPattern
): void {
  for (const element of pattern.elements) {
    if (ts.isIdentifier(element.name)) {
      const source = bindingSourceProperty(element) ?? element.name.text;
      bindings.push({
        name: element.name.text,
        gate: isKnownGateName(source) ? source : undefined,
      });
      continue;
    }
    for (const name of bindingNames(element.name)) {
      bindings.push({ name });
    }
  }
}

function bindingSourceProperty(element: ts.BindingElement): string | undefined {
  const property = element.propertyName;
  if (property === undefined) {
    return undefined;
  }
  if (ts.isComputedPropertyName(property)) {
    return ts.isStringLiteralLike(property.expression)
      ? property.expression.text
      : undefined;
  }
  return ts.isIdentifier(property) || ts.isStringLiteralLike(property)
    ? property.text
    : undefined;
}

function boundGateName(
  facts: ModuleFacts,
  aliases: ScopeAliases,
  local: string
): string {
  if (aliases.has(local)) {
    return aliases.get(local) ?? local;
  }
  return facts.imports.get(local)?.imported ?? local;
}

function forEachOwnScopeDescendant(
  node: ts.Node,
  callback: (node: ts.Node) => void
): void {
  node.forEachChild((child) => {
    callback(child);
    if (!ts.isFunctionLike(child)) {
      forEachOwnScopeDescendant(child, callback);
    }
  });
}

function gateNameOf(
  facts: ModuleFacts,
  aliases: ScopeAliases,
  expression: ts.Expression
): string | undefined {
  const node = stripAssertions(expression);
  if (ts.isIdentifier(node)) {
    const name = boundGateName(facts, aliases, node.text);
    return isKnownGateName(name) ? name : undefined;
  }
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    const name = staticPropertyName(node);
    return name !== undefined && isKnownGateName(name) ? name : undefined;
  }
  if (ts.isBinaryExpression(node) && isFallbackOperator(node.operatorToken)) {
    return (
      gateNameOf(facts, aliases, node.left) ??
      gateNameOf(facts, aliases, node.right)
    );
  }
  if (ts.isConditionalExpression(node)) {
    return (
      gateNameOf(facts, aliases, node.whenTrue) ??
      gateNameOf(facts, aliases, node.whenFalse)
    );
  }
  return undefined;
}

function isFallbackOperator(token: ts.BinaryOperatorToken): boolean {
  return (
    token.kind === ts.SyntaxKind.QuestionQuestionToken ||
    token.kind === ts.SyntaxKind.BarBarToken
  );
}

function staticPropertyName(
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression
): string | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text;
  }
  return ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text
    : undefined;
}

function isKnownGateName(name: string): boolean {
  return (
    isServerGateName(name) ||
    FLAG_CONSUMER_HOOKS.has(name) ||
    FLAG_GATE_COMPONENTS.has(name) ||
    SERVER_FLAG_OPTIONS_EVALUATORS.has(name)
  );
}

const MODULE_SCOPE_CACHE = new WeakMap<ModuleFacts, Scope>();
const EMPTY_SCOPE: Scope = {
  parameters: new Set(),
  locals: new Set(),
  aliases: new Map(),
};
const QUOTE_WRAPPER = /^["'`](.*)["'`]$/;

type ForwardedKey = {
  readonly index: number;
  readonly origin: FlagKeyOrigin;
};
