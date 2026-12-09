import ts from "typescript6";
import { type ComponentMount, mountsIn, parseTsx } from "./jsx-mount-props";

export function gatedClaimProblem({
  gate,
  hostCode,
  moduleSpecifier,
  exportName,
  prop,
  suppliedOnAnyMount,
}: {
  gate: string;
  hostCode: string | undefined;
  moduleSpecifier: string;
  exportName: string;
  prop: string;
  suppliedOnAnyMount: ReadonlySet<string> | undefined;
}): string | undefined {
  if (hostCode === undefined || suppliedOnAnyMount === undefined) {
    return `is declared gated on "${gate}", but this check was given no host source to verify that against. A gated claim is only a claim; pass the host's code so the split can be read.`;
  }
  if (!suppliedOnAnyMount.has(prop)) {
    return `is declared gated on "${gate}", but NO mount in this module passes it, so nothing here is gated — the capability is simply absent. Pass it on the open branch, or classify it as the omission it is.`;
  }
  const source = parseTsx(hostCode);
  const deciding = decidingConditions({
    exportName,
    moduleSpecifier,
    prop,
    source,
  });
  if (deciding.length === 0) {
    return `is declared gated on "${gate}", but no conditional in this module chooses between a mount that passes it and one that does not, so the check cannot see what decides it. Express the split as one conditional over the mounts, or classify the capability without a gate.`;
  }
  if (deciding.some((condition) => !conditionReads(condition, gate, source))) {
    return `is declared gated on "${gate}", which is not read by the condition that actually decides whether this capability is passed. Name the gate that condition reads, or classify the capability as supplied now that nothing withholds it.`;
  }
  return undefined;
}

function conditionReads(
  condition: ts.Node,
  gate: string,
  source: ts.SourceFile,
  seen: Set<string> = new Set()
): boolean {
  const names = identifiersIn(condition);
  if (names.has(gate)) {
    return true;
  }
  for (const name of names) {
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const initializer = initializerOf(source, name);
    if (initializer && conditionReads(initializer, gate, source, seen)) {
      return true;
    }
  }
  return false;
}

function identifiersIn(node: ts.Node): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (child: ts.Node) => {
    if (ts.isIdentifier(child)) {
      names.add(child.text);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return names;
}

function initializerOf(
  source: ts.SourceFile,
  name: string
): ts.Expression | undefined {
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer
    ) {
      found.push(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return found.length === 1 ? found[0] : undefined;
}

function decidingConditions({
  exportName,
  moduleSpecifier,
  prop,
  source,
}: {
  exportName: string;
  moduleSpecifier: string;
  prop: string;
  source: ts.SourceFile;
}): readonly ts.Expression[] {
  const mounts = mountsIn(source, moduleSpecifier, exportName);
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    const branches = branchesOf(node);
    if (branches && splitsOn(branches, mounts, prop)) {
      found.push(branches.condition);
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return found;
}

type Branches = {
  readonly condition: ts.Expression;
  readonly whenTrue: ts.Node;
  readonly whenFalse: ts.Node | undefined;
};

function branchesOf(node: ts.Node): Branches | undefined {
  if (ts.isConditionalExpression(node)) {
    return {
      condition: node.condition,
      whenFalse: node.whenFalse,
      whenTrue: node.whenTrue,
    };
  }
  if (ts.isIfStatement(node)) {
    return {
      condition: node.expression,
      whenFalse: node.elseStatement,
      whenTrue: node.thenStatement,
    };
  }
  return undefined;
}

function splitsOn(
  branches: Branches,
  mounts: readonly ComponentMount[],
  prop: string
): boolean {
  const { whenFalse, whenTrue } = branches;
  if (!whenFalse) {
    return false;
  }
  const inTrue = mountsWithin(mounts, whenTrue);
  const inFalse = mountsWithin(mounts, whenFalse);
  const passes = (side: readonly ComponentMount[]) =>
    side.some((mount) => mount.props.has(prop));
  const withholds = (side: readonly ComponentMount[]) =>
    side.some((mount) => !mount.props.has(prop));
  return (
    (passes(inTrue) && withholds(inFalse)) ||
    (passes(inFalse) && withholds(inTrue))
  );
}

function mountsWithin(
  mounts: readonly ComponentMount[],
  container: ts.Node
): readonly ComponentMount[] {
  return mounts.filter(
    (mount) =>
      mount.node.getStart() >= container.getStart() &&
      mount.node.getEnd() <= container.getEnd()
  );
}

export function moduleReferencesIdentifier(
  code: string,
  name: string
): boolean {
  return identifiersIn(parseTsx(code)).has(name);
}
