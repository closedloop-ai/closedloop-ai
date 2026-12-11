import ts from "typescript6";
import { z } from "zod";
import { receiptFeatures } from "./ledger-scope.ts";

type Scalar = string | number | boolean | null;
type Value = Scalar | typeof Unknown | ToolValue | Value[] | Map<string, Value>;
type Scope = Map<string, Value>;
type WrapperCall = {
  name: string;
  args: Record<string, Scalar>;
  index: number;
};
type EmittedSource = {
  index: number;
  path: readonly (string | number)[];
  responsePath: readonly string[];
};
type WrapperAnalysis = {
  calls: WrapperCall[];
  emissions: (number | undefined)[];
  emittedSources: EmittedSource[][];
  opaque: boolean;
};

class ToolValue {
  readonly index: number;
  readonly path: readonly string[];

  constructor(index: number, path: readonly string[] = []) {
    this.index = index;
    this.path = path;
  }
}

export function analyzeWrapper(source: string): WrapperAnalysis {
  const tree = parseWrapper(source);
  if (!(tree && parsedSource.safeParse(tree).success)) {
    return { calls: [], emissions: [], emittedSources: [], opaque: true };
  }
  const analyzer = new WrapperAnalyzer();
  analyzer.statements(tree.statements, new Map());
  return analyzer.finish();
}

type LiteralShell = {
  name: "exec_command" | "write_stdin";
  args: Record<string, Scalar>;
  echoPrefix?: string;
  raw?: { exitEcho: boolean; objectEcho: boolean };
};

export function literalShellWrapper(source: string): LiteralShell | undefined {
  const tree = parseWrapper(source);
  if (!(tree && parsedSource.safeParse(tree).success)) {
    return;
  }
  const [binding, print, ...tail] = tree.statements;
  if (
    !(binding && print && tail.length <= 2 && ts.isVariableStatement(binding))
  ) {
    return;
  }
  const declarations = binding.declarationList;
  const [decl, other] = declarations.declarations;
  if (
    !decl ||
    other ||
    binding.modifiers?.length ||
    !(
      isConst(declarations) ||
      declarations.getFirstToken()?.kind === ts.SyntaxKind.LetKeyword
    ) ||
    !ts.isIdentifier(decl.name) ||
    reserved.has(decl.name.text) ||
    !decl.initializer ||
    !ts.isAwaitExpression(decl.initializer)
  ) {
    return;
  }
  const whole = printsWholeResult(print, decl.name.text);
  const raw = !whole && printsOutput(print, decl.name.text);
  if (!(whole || raw)) {
    return;
  }
  const call = directCall(decl.initializer.expression);
  const method = call && methodName(call.expression);
  const [input] = call?.arguments ?? [];
  if (
    method?.owner !== "tools" ||
    (method.name !== "exec_command" && method.name !== "write_stdin") ||
    !input ||
    !ts.isObjectLiteralExpression(input)
  ) {
    return;
  }
  const args = objectLiteral(input, (value) =>
    value ? literal(value, new Map()) : Unknown
  );
  if (!(args instanceof Map)) {
    return;
  }
  const echoed = tailEcho(tail, decl.name.text, raw);
  if (!echoed) {
    return;
  }
  const { echoPrefix, exitEcho = false, objectEcho = false } = echoed;
  const fields = scalarFields(args);
  return fields
    ? {
        name: method.name,
        args: fields,
        echoPrefix,
        ...(raw && { raw: { exitEcho, objectEcho } }),
      }
    : undefined;
}

function tailEcho(
  tail: ts.Statement[],
  binding: string,
  raw: boolean
): ReturnType<typeof wrapperEcho> {
  const [first, echo] = tail.length === 2 ? tail : [undefined, tail[0]];
  if (
    first &&
    !(receiptFeatures.exitOnlyEcho && raw && sessionGuard(first, binding))
  ) {
    return;
  }
  return echo ? wrapperEcho(echo, binding, raw, Boolean(first)) : {};
}

function scalarFields(
  args: Map<string, Value>
): Record<string, Scalar> | undefined {
  const entries: [string, Scalar][] = [];
  for (const [key, value] of args) {
    if (!scalar(value)) {
      return;
    }
    entries.push([key, value]);
  }
  return Object.fromEntries(entries);
}

function directCall(node: ts.Node): ts.CallExpression | undefined {
  if (
    ts.isCallExpression(node) &&
    !node.questionDotToken &&
    !node.typeArguments &&
    node.arguments.length === 1
  ) {
    return node;
  }
}

function printsWholeResult(node: ts.Statement, binding: string): boolean {
  const value = printArgument(node);
  const cast = value && directCall(value);
  const method = cast && methodName(cast.expression);
  const emitted =
    cast && method?.owner === "JSON" && method.name === "stringify"
      ? cast.arguments[0]
      : value;
  return Boolean(
    emitted && ts.isIdentifier(emitted) && emitted.text === binding
  );
}

function wrapperEcho(
  echo: ts.Statement,
  binding: string,
  raw: boolean,
  guarded: boolean
):
  | { echoPrefix?: string; exitEcho?: boolean; objectEcho?: boolean }
  | undefined {
  if (raw && receiptFeatures.exitOnlyEcho && exitOnlyEcho(echo, binding)) {
    return { exitEcho: true };
  }
  if (guarded) {
    return;
  }
  if (raw && exitSessionEcho(echo, binding)) {
    return { exitEcho: true };
  }
  if (raw && objectSessionEcho(echo, binding)) {
    return { objectEcho: true };
  }
  const echoPrefix = sessionEchoPrefix(echo, binding);
  return echoPrefix === undefined ? undefined : { echoPrefix };
}

function printsOutput(node: ts.Statement, binding: string): boolean {
  const value = printArgument(node);
  return Boolean(value && resultField(value, binding, "output"));
}

function exitSessionEcho(node: ts.Statement, binding: string): boolean {
  const print = printArgument(node);
  if (!(print && ts.isTemplateExpression(print))) {
    return false;
  }
  const [exit, session, extra] = print.templateSpans;
  const fallback = session?.expression;
  return Boolean(
    exit &&
      session &&
      !extra &&
      print.head.text === "exit=" &&
      resultField(exit.expression, binding, "exit_code") &&
      exit.literal.text === " session=" &&
      session.literal.text === "" &&
      fallback &&
      ts.isBinaryExpression(fallback) &&
      fallback.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      sessionAccess(fallback.left, binding) &&
      ts.isStringLiteral(fallback.right) &&
      fallback.right.text === ""
  );
}

function objectSessionEcho(node: ts.Statement, binding: string): boolean {
  if (
    !(
      ts.isIfStatement(node) &&
      !node.elseStatement &&
      sessionAccess(node.expression, binding)
    )
  ) {
    return false;
  }
  const print = printArgument(node.thenStatement);
  const [only, extra] =
    print && ts.isObjectLiteralExpression(print) ? print.properties : [];
  return Boolean(
    only &&
      !extra &&
      ts.isPropertyAssignment(only) &&
      ts.isIdentifier(only.name) &&
      only.name.text === "session_id" &&
      sessionAccess(only.initializer, binding)
  );
}

function resultField(
  node: ts.Expression,
  binding: string,
  field: string
): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    !node.questionDotToken &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === binding &&
    node.name.text === field
  );
}

function printArgument(node: ts.Statement): ts.Expression | undefined {
  const print = ts.isExpressionStatement(node) && directCall(node.expression);
  if (
    print &&
    ts.isIdentifier(print.expression) &&
    print.expression.text === "text"
  ) {
    return print.arguments[0];
  }
}

function sessionEchoPrefix(
  node: ts.Statement,
  binding: string
): string | undefined {
  if (
    !(
      ts.isIfStatement(node) &&
      !node.elseStatement &&
      sessionAccess(node.expression, binding)
    )
  ) {
    return;
  }
  const print = printArgument(node.thenStatement);
  if (!(print && ts.isTemplateExpression(print))) {
    return;
  }
  const [value, extra] = print.templateSpans;
  if (
    value &&
    !extra &&
    sessionAccess(value.expression, binding) &&
    value.literal.text === "" &&
    safeEchoPrefix.test(print.head.text)
  ) {
    return print.head.text;
  }
}

function exitOnlyEcho(node: ts.Statement, binding: string): boolean {
  const print = printArgument(node);
  const [exit, extra] =
    print && ts.isTemplateExpression(print) ? print.templateSpans : [];
  return Boolean(
    print &&
      ts.isTemplateExpression(print) &&
      exit &&
      !extra &&
      print.head.text === "exit=" &&
      exit.literal.text === "" &&
      resultField(exit.expression, binding, "exit_code")
  );
}

function sessionGuard(node: ts.Statement, binding: string): boolean {
  if (
    !ts.isIfStatement(node) ||
    node.elseStatement ||
    !sessionAccess(node.expression, binding)
  ) {
    return false;
  }
  const print = printArgument(node.thenStatement);
  const [session, extra] =
    print && ts.isTemplateExpression(print) ? print.templateSpans : [];
  return Boolean(
    print &&
      ts.isTemplateExpression(print) &&
      session &&
      !extra &&
      print.head.text === "session=" &&
      session.literal.text === "" &&
      sessionAccess(session.expression, binding)
  );
}

function sessionAccess(node: ts.Expression, binding: string): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    !node.questionDotToken &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === binding &&
    node.name.text === "session_id"
  );
}

export function literalShellCommands(source: string): string[] | undefined {
  const tree = parseWrapper(source);
  if (!(tree && parsedSource.safeParse(tree).success)) {
    return;
  }
  const commands: string[] = [];
  let literal = true;
  const visit = (node: ts.Node): void => {
    if (!literal) {
      return;
    }
    const method = ts.isCallExpression(node)
      ? toolMethod(node.expression)
      : undefined;
    if (method === "exec_command" || method === "write_stdin") {
      const command = ts.isCallExpression(node)
        ? dispatchedCommand(node, method)
        : undefined;
      if (command === undefined) {
        literal = false;
        return;
      }
      if (command) {
        commands.push(command);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return literal ? commands : undefined;
}

function toolMethod(node: ts.Expression): string | undefined {
  return ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "tools"
    ? node.name.text
    : undefined;
}

function dispatchedCommand(
  call: ts.CallExpression,
  method: string
): string | undefined {
  const [options, extra] = call.arguments;
  if (!options || extra || !ts.isObjectLiteralExpression(options)) {
    return;
  }
  const key = method === "exec_command" ? ["cmd", "command"] : ["chars"];
  const values = options.properties.flatMap((property) =>
    ts.isPropertyAssignment(property) &&
    (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
    key.includes(property.name.text)
      ? [property.initializer]
      : []
  );
  const [value, other] = values;
  if (
    !value ||
    other ||
    !(ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
  ) {
    return;
  }
  return method === "write_stdin" && value.text !== "" ? undefined : value.text;
}

function parseWrapper(source: string): ts.SourceFile | undefined {
  try {
    return ts.createSourceFile(
      "wrapper.js",
      source,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.JS
    );
  } catch {
    return undefined;
  }
}

class WrapperAnalyzer {
  private readonly calls: WrapperCall[] = [];
  private readonly prints: Value[] = [];
  private opaque = false;
  private operations = 0;
  private blocks = 0;

  finish(): WrapperAnalysis {
    const emittedSources = this.prints.map((value) => [...provenance(value)]);
    return {
      calls: this.calls,
      emissions: emittedSources.map(outputIndex),
      emittedSources,
      opaque: this.opaque,
    };
  }

  statements(statements: readonly ts.Statement[], scope: Scope): void {
    this.blocks += 1;
    if (this.blocks > 80) {
      this.opaque = true;
      return;
    }
    for (const stmt of statements) {
      if (ts.isExpressionStatement(stmt)) {
        this.evaluateStatement(stmt, scope);
      } else if (
        ts.isVariableStatement(stmt) &&
        isConst(stmt.declarationList)
      ) {
        for (const decl of stmt.declarationList.declarations) {
          this.declare(decl, scope);
        }
      } else if (ts.isForOfStatement(stmt)) {
        this.iterate(stmt, scope);
      } else {
        this.opaque = true;
      }
    }
  }

  private evaluateStatement(stmt: ts.ExpressionStatement, scope: Scope): void {
    if (this.value(stmt.expression, scope) === Unknown) {
      this.opaque = true;
    }
  }

  private declare(decl: ts.VariableDeclaration, scope: Scope): void {
    if (
      !ts.isIdentifier(decl.name) ||
      reserved.has(decl.name.text) ||
      scope.has(decl.name.text)
    ) {
      this.opaque = true;
      return;
    }
    const value = this.value(decl.initializer, scope);
    if (value === Unknown) {
      this.opaque = true;
    }
    scope.set(decl.name.text, value);
  }

  private iterate(stmt: ts.ForOfStatement, scope: Scope): void {
    if (
      !(
        ts.isVariableDeclarationList(stmt.initializer) &&
        isConst(stmt.initializer)
      ) ||
      stmt.initializer.declarations.length !== 1 ||
      stmt.awaitModifier
    ) {
      this.opaque = true;
      return;
    }
    const sequence = this.value(stmt.expression, scope);
    if (!Array.isArray(sequence) || sequence.length > maxItems) {
      this.opaque = true;
      return;
    }
    const name = stmt.initializer.declarations[0]?.name;
    if (!name) {
      return;
    }
    const body = ts.isBlock(stmt.statement)
      ? stmt.statement.statements
      : [stmt.statement];
    for (const item of sequence) {
      const frame = new Map(scope);
      if (ts.isIdentifier(name) && !reserved.has(name.text)) {
        frame.set(name.text, item);
      } else if (!bindTuple(frame, name, item)) {
        this.opaque = true;
        continue;
      }
      this.statements(body, frame);
    }
  }

  private value(
    node: ts.Expression | undefined,
    scope: Scope,
    depth = 0
  ): Value {
    this.operations += 1;
    if (!node || this.operations > 4000 || depth > 30) {
      return Unknown;
    }
    const get = (child?: ts.Expression) => this.value(child, scope, depth + 1);
    const atomic = literal(node, scope);
    if (atomic !== Unknown) {
      return atomic;
    }
    if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node)) {
      return get(node.expression);
    }
    if (ts.isTemplateExpression(node)) {
      return template(node, get);
    }
    if (ts.isBinaryExpression(node)) {
      return addition(node, get);
    }
    if (ts.isObjectLiteralExpression(node)) {
      return objectLiteral(node, get);
    }
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.length <= maxItems
        ? node.elements.map(get)
        : Unknown;
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      return property(node, get);
    }
    if (ts.isCallExpression(node) && !node.questionDotToken) {
      return this.invoke(node, scope, depth, get);
    }
    return Unknown;
  }

  private invoke(
    node: ts.CallExpression,
    scope: Scope,
    depth: number,
    get: GetValue
  ): Value {
    const { expression: callee, arguments: args } = node;
    const method = methodName(callee);
    if (method?.owner === "tools") {
      return this.dispatch(
        method.name,
        args.length === 1 ? get(args[0]) : Unknown
      );
    }
    if (
      method?.owner === "Promise" &&
      arraysOfPromises.has(method.name) &&
      args.length === 1
    ) {
      return get(args[0]);
    }
    if (
      method?.owner === "JSON" &&
      method.name === "stringify" &&
      args.length
    ) {
      return get(args[0]);
    }
    if (method && method.name === "entries" && args.length === 0) {
      const array = get(method.receiver);
      return Array.isArray(array)
        ? array.map((value, index) => [index, value])
        : Unknown;
    }
    const [first] = args;
    if (
      method &&
      arrayCallbacks.has(method.name) &&
      args.length === 1 &&
      first
    ) {
      return this.callback(method, first, scope, depth, get);
    }
    const values = args.map(get);
    if (
      ts.isIdentifier(callee) &&
      callee.text === "text" &&
      values.length === 1
    ) {
      this.prints.push(values[0] ?? Unknown);
      return null;
    }
    this.opaque = true;
    return Unknown;
  }

  private dispatch(name: string, input: Value): ToolValue {
    const args: Record<string, Scalar> = {};
    if (input instanceof Map) {
      for (const key of toolFields) {
        const value = input.get(key);
        if (scalar(value)) {
          args[key] = value;
        }
      }
    } else if (typeof input === "string") {
      args.patch = input;
    }
    const index = this.calls.length;
    this.calls.push({ name, args, index });
    return new ToolValue(index);
  }

  private callback(
    method: Method,
    arrow: ts.Expression,
    scope: Scope,
    depth: number,
    get: GetValue
  ): Value {
    const input = get(method.receiver);
    if (
      !(ts.isArrowFunction(arrow) && Array.isArray(input)) ||
      input.length > maxItems ||
      arrow.parameters.length > 2
    ) {
      return Unknown;
    }
    const names = arrow.parameters.map(({ name }) =>
      ts.isIdentifier(name) && !reserved.has(name.text) ? name.text : undefined
    );
    if (names.includes(undefined)) {
      return Unknown;
    }
    const values = input.map((value, index) => {
      const frame = new Map(scope);
      for (const [i, name] of names.entries()) {
        if (name) {
          frame.set(name, i === 0 ? value : index);
        }
      }
      if (ts.isBlock(arrow.body)) {
        this.statements(arrow.body.statements, frame);
        return Unknown;
      }
      return this.value(arrow.body, frame, depth + 1);
    });
    return method.name === "forEach" ? null : values;
  }
}

type GetValue = (node?: ts.Expression) => Value;
type Method = { owner?: string; name: string; receiver: ts.Expression };

function isConst(declarations: ts.VariableDeclarationList): boolean {
  return declarations.getFirstToken()?.kind === ts.SyntaxKind.ConstKeyword;
}

function bindTuple(scope: Scope, name: ts.BindingName, item: Value): boolean {
  if (
    !(ts.isArrayBindingPattern(name) && Array.isArray(item)) ||
    name.elements.length > item.length
  ) {
    return false;
  }
  for (const [i, binding] of name.elements.entries()) {
    if (
      !(ts.isBindingElement(binding) && ts.isIdentifier(binding.name)) ||
      reserved.has(binding.name.text) ||
      binding.initializer ||
      binding.dotDotDotToken
    ) {
      return false;
    }
    scope.set(binding.name.text, item[i] ?? Unknown);
  }
  return true;
}

function literal(node: ts.Expression, scope: Scope): Value {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (ts.isIdentifier(node)) {
    return scope.has(node.text) ? (scope.get(node.text) ?? null) : Unknown;
  }
  switch (node.kind) {
    case ts.SyntaxKind.TrueKeyword:
      return true;
    case ts.SyntaxKind.FalseKeyword:
      return false;
    case ts.SyntaxKind.NullKeyword:
      return null;
    default:
      return Unknown;
  }
}

function template(node: ts.TemplateExpression, get: GetValue): Value {
  let text = node.head.text;
  for (const part of node.templateSpans) {
    const value = get(part.expression);
    if (!scalar(value)) {
      return Unknown;
    }
    text += String(value) + part.literal.text;
  }
  return text;
}

function addition(node: ts.BinaryExpression, get: GetValue): Value {
  if (node.operatorToken.kind !== ts.SyntaxKind.PlusToken) {
    return Unknown;
  }
  const left = get(node.left);
  const right = get(node.right);
  if (!(scalar(left) && scalar(right))) {
    return Unknown;
  }
  return typeof left === "string" || typeof right === "string"
    ? String(left) + String(right)
    : Number(left) + Number(right);
}

function objectLiteral(node: ts.ObjectLiteralExpression, get: GetValue): Value {
  const fields = new Map<string, Value>();
  for (const field of node.properties) {
    const item = objectField(field, get);
    if (!item || fields.has(item[0])) {
      return Unknown;
    }
    fields.set(...item);
  }
  return fields;
}

function objectField(
  field: ts.ObjectLiteralElementLike,
  get: GetValue
): [string, Value] | undefined {
  if (
    ts.isShorthandPropertyAssignment(field) &&
    !field.objectAssignmentInitializer
  ) {
    return [field.name.text, get(field.name)];
  }
  if (
    ts.isPropertyAssignment(field) &&
    (ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))
  ) {
    return [field.name.text, get(field.initializer)];
  }
}

function property(
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  get: GetValue
): Value {
  if (node.questionDotToken) {
    return Unknown;
  }
  const parent = get(node.expression);
  const key = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : get(node.argumentExpression);
  if (
    parent instanceof ToolValue &&
    typeof key === "string" &&
    resultFields.has(key)
  ) {
    return new ToolValue(parent.index, [...parent.path, key]);
  }
  if (parent instanceof Map && typeof key === "string") {
    return parent.has(key) ? (parent.get(key) ?? null) : Unknown;
  }
  if (Array.isArray(parent)) {
    const index =
      typeof key === "string" && arrayIndex.test(key) ? Number(key) : key;
    if (
      typeof index === "number" &&
      Number.isSafeInteger(index) &&
      index >= 0 &&
      index < parent.length
    ) {
      return parent[index] ?? Unknown;
    }
  }
  return Unknown;
}

function methodName(node: ts.Expression): Method | undefined {
  if (
    !(
      ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
    ) ||
    node.questionDotToken
  ) {
    return;
  }
  const receiver = node.expression;
  const owner = ts.isIdentifier(receiver) ? receiver.text : undefined;
  const argument = ts.isElementAccessExpression(node)
    ? node.argumentExpression
    : node.name;
  if (
    ts.isStringLiteral(argument) ||
    (ts.isPropertyAccessExpression(node) && ts.isIdentifier(argument))
  ) {
    return { owner, name: argument.text, receiver };
  }
}

function* provenance(
  value: Value,
  path: readonly (string | number)[] = []
): Generator<EmittedSource> {
  if (path.length > 12) {
    return;
  }
  if (value instanceof ToolValue) {
    yield { index: value.index, path, responsePath: value.path };
  } else if (Array.isArray(value) || value instanceof Map) {
    for (const [key, nested] of value.entries()) {
      yield* provenance(nested, [...path, key]);
    }
  }
}

function outputIndex(proof: readonly EmittedSource[]): number | undefined {
  const ids = new Set(proof.map(({ index }) => index));
  if (ids.size === 1) {
    return proof.find(({ responsePath }) =>
      responsePath.every((field) => field === "value" || field === "output")
    )?.index;
  }
}

function scalar(value: Value | undefined): value is Scalar {
  return (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  );
}

const parsedSource = z.object({ parseDiagnostics: z.tuple([]) });
const Unknown = Symbol("unknown");
const maxItems = 24;
const reserved = new Set(["tools", "text", "Promise", "JSON"]);
const safeEchoPrefix = /^[a-zA-Z0-9_ :=]{0,64}$/;
const arrayCallbacks = new Set(["map", "forEach"]);
const arraysOfPromises = new Set(["all", "allSettled"]);
const resultFields = new Set([
  "output",
  "exit_code",
  "session_id",
  "value",
  "status",
]);
const toolFields = [
  "cmd",
  "workdir",
  "session_id",
  "chars",
  "patch",
  "id",
  "slug",
  "documentId",
  "document_id",
  "objective",
  "status",
  "description",
  "title",
];
const arrayIndex = /^\d+$/;
