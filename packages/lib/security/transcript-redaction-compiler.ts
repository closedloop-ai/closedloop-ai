export type Program = {
  entry: number;
  order: number[];
  states: State[];
  captures: number;
  anchors: string[];
  screens: (readonly [regex: RegExp, width: number])[];
  ignoreCase: boolean;
};

export type State =
  | { kind: "accept" }
  | { kind: "char"; matches: (code: number) => boolean; next: number }
  | { kind: "word" | "end"; next: number }
  | { kind: "capture"; slot: number; next: number }
  | { kind: "split"; first: number; second: number }
  | { kind: "ahead"; check: number; next: number };

type Expr =
  | { kind: "char"; source: string; literal?: string }
  | { kind: "word" | "end" }
  | { kind: "seq" | "alt"; nodes: Expr[] }
  | { kind: "group"; index: number; node: Expr }
  | { kind: "ahead"; node: Expr }
  | { kind: "repeat"; node: Expr; min: number; max: number; lazy: boolean };

export function compileTranscriptPattern(regex: RegExp): Program {
  if ([...regex.flags].some((flag) => flag !== "g" && flag !== "i")) {
    throw unsupported();
  }
  const parser = new RegexParser(regex.source);
  const node = parser.parse();
  if (!consumes(node)) {
    throw unsupported();
  }
  const compiler = new Compiler(regex.ignoreCase);
  const entry = compiler.emit(node, compiler.add({ kind: "accept" }));
  return {
    entry,
    order: compiler.order(),
    states: compiler.states,
    captures: parser.captures,
    anchors: requiredAnchors(node),
    screens: buildScreens(node, regex.ignoreCase ? "i" : ""),
    ignoreCase: regex.ignoreCase,
  };
}

const DIGIT = /^[0-9]$/;
const REPEAT_LIMIT = 64;
const INFINITY = Number.POSITIVE_INFINITY;

class RegexParser {
  private at = 0;
  captures = 0;

  private readonly source: string;

  constructor(source: string) {
    this.source = source;
  }

  parse(): Expr {
    const node = this.choice();
    if (this.at !== this.source.length) {
      throw unsupported();
    }
    return node;
  }

  private choice(): Expr {
    const nodes = [this.sequence()];
    while (this.take("|")) {
      nodes.push(this.sequence());
    }
    return { kind: "alt", nodes };
  }

  private sequence(): Expr {
    const nodes: Expr[] = [];
    while (
      this.at < this.source.length &&
      !")|".includes(this.source[this.at])
    ) {
      nodes.push(this.term());
    }
    return { kind: "seq", nodes };
  }

  private term(): Expr {
    const node = this.atom();
    const range = this.range();
    if (!range) {
      return node;
    }
    if (!consumes(node) || (range.max > 1 && hasCapture(node))) {
      throw unsupported();
    }
    return { kind: "repeat", node, ...range, lazy: this.take("?") };
  }

  private atom(): Expr {
    const start = this.at;
    const char = this.source[this.at++];
    if (char === "(") {
      return this.group();
    }
    if (char === "$") {
      return { kind: "end" };
    }
    if (char === "[") {
      this.closeClass();
      return { kind: "char", source: this.source.slice(start, this.at) };
    }
    if (char === "\\") {
      return this.escape(start);
    }
    if ("^*?+{}]".includes(char)) {
      throw unsupported();
    }
    return char === "."
      ? { kind: "char", source: char }
      : {
          kind: "char",
          source: char,
          literal: char,
        };
  }

  private group(): Expr {
    if (this.take("?:")) {
      return this.closeGroup();
    }
    if (this.take("?=")) {
      const before = this.captures;
      const node = this.closeGroup();
      if (before !== this.captures) {
        throw unsupported();
      }
      return { kind: "ahead", node };
    }
    if (this.source[this.at] === "?") {
      throw unsupported();
    }
    const index = this.captures++;
    return { kind: "group", index, node: this.closeGroup() };
  }

  private closeGroup(): Expr {
    const node = this.choice();
    if (!this.take(")")) {
      throw unsupported();
    }
    return node;
  }

  private closeClass(): void {
    while (this.at < this.source.length) {
      const char = this.source[this.at++];
      if (char === "]") {
        return;
      }
      if (char === "\\") {
        this.at++;
      }
    }
    throw unsupported();
  }

  private escape(start: number): Expr {
    const char = this.source[this.at++];
    if (char === "b") {
      return { kind: "word" };
    }
    if (char === undefined || !"sSnrtwWdD\\/.[(){}?*+|$^-]".includes(char)) {
      throw unsupported();
    }
    const source = this.source.slice(start, this.at);
    return "\\/.[(){}?*+|$^-]".includes(char)
      ? { kind: "char", source, literal: char }
      : { kind: "char", source };
  }

  private range(): { min: number; max: number } | undefined {
    if (this.take("*")) {
      return { min: 0, max: INFINITY };
    }
    if (this.take("+")) {
      return { min: 1, max: INFINITY };
    }
    if (this.take("?")) {
      return { min: 0, max: 1 };
    }
    if (!this.take("{")) {
      return undefined;
    }
    const min = this.count();
    let max = min;
    if (this.take(",")) {
      max = this.source[this.at] === "}" ? INFINITY : this.count();
    }
    if (!(this.take("}") && min <= max)) {
      throw unsupported();
    }
    return { min, max };
  }

  private count(): number {
    const start = this.at;
    while (this.at < this.source.length && DIGIT.test(this.source[this.at])) {
      this.at++;
    }
    const count = Number(this.source.slice(start, this.at));
    if (this.at === start || count > REPEAT_LIMIT) {
      throw unsupported();
    }
    return count;
  }

  private take(token: string): boolean {
    if (!this.source.startsWith(token, this.at)) {
      return false;
    }
    this.at += token.length;
    return true;
  }
}

class Compiler {
  readonly states: State[] = [];

  private readonly ignoreCase: boolean;

  constructor(ignoreCase: boolean) {
    this.ignoreCase = ignoreCase;
  }

  add(state: State): number {
    return this.states.push(state) - 1;
  }

  emit(expr: Expr, next: number): number {
    switch (expr.kind) {
      case "seq":
        return expr.nodes.reduceRight(
          (tail, child) => this.emit(child, tail),
          next
        );
      case "alt":
        return expr.nodes
          .map((child) => this.emit(child, next))
          .reduceRight((second, first) =>
            this.add({ kind: "split", first, second })
          );
      case "word":
      case "end":
        return this.add({ kind: expr.kind, next });
      case "char":
        return this.add({
          kind: "char",
          matches: this.character(expr.source),
          next,
        });
      case "ahead": {
        const check = this.emit(expr.node, this.add({ kind: "accept" }));
        return this.add({ kind: "ahead", check, next });
      }
      case "group": {
        const slot = expr.index * 2;
        const close = this.add({ kind: "capture", slot: slot + 1, next });
        return this.add({
          kind: "capture",
          slot,
          next: this.emit(expr.node, close),
        });
      }
      case "repeat":
        return this.repeat(expr, next);
      default:
        return unreachable(expr);
    }
  }

  order(): number[] {
    const ordered: number[] = [];
    const seen = new Set<number>();
    const visiting = new Set<number>();
    const visit = (index: number): void => {
      if (seen.has(index)) {
        return;
      }
      if (visiting.has(index)) {
        throw unsupported();
      }
      visiting.add(index);
      for (const target of epsilonTargets(this.states[index])) {
        visit(target);
      }
      visiting.delete(index);
      seen.add(index);
      ordered.push(index);
    };
    for (const index of this.states.keys()) {
      visit(index);
    }
    return ordered;
  }

  private character(source: string): (code: number) => boolean {
    const regex = new RegExp(`^(?:${source})$`, this.ignoreCase ? "i" : "");
    const ascii = new Uint8Array(128);
    for (let code = 0; code < ascii.length; code++) {
      ascii[code] = Number(regex.test(String.fromCharCode(code)));
    }
    return (code) =>
      code < ascii.length
        ? ascii[code] === 1
        : regex.test(String.fromCharCode(code));
  }

  private repeat(
    expr: Extract<Expr, { kind: "repeat" }>,
    next: number
  ): number {
    let head = next;
    if (expr.max === INFINITY) {
      head = this.add(split(next, next, expr.lazy));
      this.states[head] = split(this.emit(expr.node, head), next, expr.lazy);
    } else {
      for (let i = expr.min; i < expr.max; i++) {
        head = this.add(split(this.emit(expr.node, head), next, expr.lazy));
      }
    }
    for (let i = 0; i < expr.min; i++) {
      head = this.emit(expr.node, head);
    }
    return head;
  }
}

function split(body: number, next: number, lazy: boolean): State {
  return lazy
    ? { kind: "split", first: next, second: body }
    : { kind: "split", first: body, second: next };
}

function epsilonTargets(state: State): number[] {
  switch (state.kind) {
    case "split":
      return [state.first, state.second];
    case "ahead":
      return [state.check, state.next];
    case "word":
    case "end":
    case "capture":
      return [state.next];
    case "accept":
    case "char":
      return [];
    default:
      return unreachable(state);
  }
}

function consumes(node: Expr): boolean {
  switch (node.kind) {
    case "char":
      return true;
    case "seq":
      return node.nodes.some(consumes);
    case "alt":
      return node.nodes.every(consumes);
    case "group":
      return consumes(node.node);
    case "repeat":
      return node.min > 0 && consumes(node.node);
    case "ahead":
    case "word":
    case "end":
      return false;
    default:
      return unreachable(node);
  }
}

function hasCapture(node: Expr): boolean {
  switch (node.kind) {
    case "group":
      return true;
    case "seq":
    case "alt":
      return node.nodes.some(hasCapture);
    case "repeat":
    case "ahead":
      return hasCapture(node.node);
    default:
      return false;
  }
}

function requiredAnchors(node: Expr): string[] {
  switch (node.kind) {
    case "char":
      return node.literal === undefined ? [] : [node.literal];
    case "group":
    case "ahead":
      return requiredAnchors(node.node);
    case "repeat":
      return node.min > 0 ? requiredAnchors(node.node) : [];
    case "seq":
      return sequenceAnchors(node.nodes);
    case "alt": {
      const branches = node.nodes.map(requiredAnchors);
      return branches.every((anchors) => anchors.length > 0)
        ? branches.flat()
        : [];
    }
    default:
      return [];
  }
}

function sequenceAnchors(nodes: Expr[]): string[] {
  let best: string[] = [];
  let run = "";
  for (const node of nodes) {
    if (node.kind === "char" && node.literal !== undefined) {
      run += node.literal;
      best = strongerAnchors(best, [run]);
    } else {
      run = "";
      best = strongerAnchors(best, requiredAnchors(node));
    }
  }
  return best;
}

function strongerAnchors(left: string[], right: string[]): string[] {
  const score = (anchors: string[]) =>
    anchors.length === 0
      ? 0
      : Math.min(...anchors.map((anchor) => anchor.length));
  return score(left) >= score(right) ? left : right;
}

type Screen = { source: string; width: number; hasLiteral: boolean };

function buildScreens(node: Expr, flags: string): Program["screens"] {
  const screens: Screen[] = [];
  collectScreens(node, screens);
  return screens.map(({ source, width }) => [new RegExp(source, flags), width]);
}

function collectScreens(node: Expr, screens: Screen[]): void {
  if (node.kind === "group") {
    collectScreens(node.node, screens);
  } else if (node.kind === "alt" && node.nodes.length === 1) {
    collectScreens(node.nodes[0], screens);
  } else if (node.kind === "seq") {
    const empty = { source: "", width: 0, hasLiteral: false };
    let run: Screen = empty;
    for (const term of node.nodes) {
      const next = screenTerm(term);
      run = {
        source: run.source + next.source,
        width: run.width + next.width,
        hasLiteral: run.hasLiteral || next.hasLiteral,
      };
      if (
        term.kind === "repeat" ||
        next.width === 0 ||
        run.width >= REPEAT_LIMIT
      ) {
        if (run.hasLiteral) {
          screens.push(run);
        }
        run = empty;
      }
    }
    if (run.hasLiteral) {
      screens.push(run);
    }
  }
}

function screenTerm(node: Expr): Screen {
  if (node.kind === "char") {
    return {
      source: node.source,
      width: 1,
      hasLiteral: node.literal !== undefined,
    };
  }
  if (node.kind === "repeat" && node.node.kind === "char" && node.min > 0) {
    return {
      source: `(?:${node.node.source}){${node.min}}`,
      width: node.min,
      hasLiteral: node.node.literal !== undefined,
    };
  }
  return { source: "", width: 0, hasLiteral: false };
}

function unsupported(): Error {
  return new Error("Unsupported transcript redaction expression");
}

function unreachable(_value: never): never {
  throw unsupported();
}
