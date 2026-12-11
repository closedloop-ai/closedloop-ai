import ts from "typescript6";

export const DeclaredShape = {
  Function: "function",
  StringValues: "stringValues",
  Unverifiable: "unverifiable",
} as const;
export type DeclaredShape = (typeof DeclaredShape)[keyof typeof DeclaredShape];

export type DeclaredExport = {
  name: string;
  shape: DeclaredShape;
  restatesValues: boolean;
  literals: readonly string[];
};

export type RuntimeExport = {
  name: string;
  values: readonly string[] | null;
  isFunction: boolean;
  description: string;
};

const CONTRACT =
  "The `.mjs` runtime module is the one owned source for these values. Its `.d.mts` sibling may name an export and leave its contents unrestated (`readonly string[]`), but any value the declaration DOES spell out must equal the runtime value exactly. Remedy: delete the restated literals from the declaration, or update them to match the runtime module. Exemption: none — a declaration that describes a module that does not exist is never correct.";

export function parseDeclaredExports(
  source: string,
  fileName: string
): DeclaredExport[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const localAliases = collectLocalTypeAliases(sourceFile);
  const declared: DeclaredExport[] = [];
  for (const statement of sourceFile.statements) {
    if (!isExported(statement)) {
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      declared.push({
        name: statement.name.text,
        shape: DeclaredShape.Function,
        restatesValues: false,
        literals: [],
      });
      continue;
    }
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) {
        continue;
      }
      const shape = classifyDeclaredShape(declaration.type, localAliases);
      const literals =
        shape === DeclaredShape.Function
          ? []
          : collectStringLiterals(declaration.type, localAliases);
      declared.push({
        name: declaration.name.text,
        shape,
        restatesValues: literals.length > 0,
        literals,
      });
    }
  }
  return declared;
}

export function findDeclarationParityProblems(
  declared: readonly DeclaredExport[],
  runtime: readonly RuntimeExport[]
): string[] {
  if (declared.length === 0) {
    throw new Error(
      `No exported value declarations were parsed from the declaration file, so parity could not be evaluated and this fails closed rather than reporting agreement. ${CONTRACT}`
    );
  }
  const problems: string[] = [];
  const declaredByName = new Map(declared.map((entry) => [entry.name, entry]));
  const runtimeByName = new Map(runtime.map((entry) => [entry.name, entry]));

  for (const entry of runtime) {
    if (!declaredByName.has(entry.name)) {
      problems.push(
        `Runtime module exports "${entry.name}" but the declaration file does not declare it, so every consumer of that export fails to typecheck. ${CONTRACT}`
      );
    }
  }
  for (const entry of declared) {
    const runtimeEntry = runtimeByName.get(entry.name);
    if (!runtimeEntry) {
      problems.push(
        `Declaration file declares "${entry.name}" but the runtime module does not export it, so consumers typecheck against a value that is undefined at runtime. ${CONTRACT}`
      );
      continue;
    }
    problems.push(...compareDeclaredToRuntime(entry, runtimeEntry));
  }
  return problems;
}

function compareDeclaredToRuntime(
  entry: DeclaredExport,
  runtimeEntry: RuntimeExport
): string[] {
  if (entry.shape === DeclaredShape.Function) {
    if (runtimeEntry.isFunction) {
      return [];
    }
    return [
      `Declaration of "${entry.name}" declares a function but the runtime export is ${runtimeEntry.description}, so consumers typecheck against a callable the module does not export. ${CONTRACT}`,
    ];
  }
  if (entry.shape === DeclaredShape.Unverifiable) {
    return [
      `Declaration of "${entry.name}" uses a type this comparator cannot check any runtime value against, so parity cannot be verified and fails closed rather than reporting agreement. Declare the export with a string-valued or function type, or teach this comparator the type. ${CONTRACT}`,
    ];
  }
  if (runtimeEntry.values === null) {
    return [
      `Declaration of "${entry.name}" declares string values but the runtime export is ${runtimeEntry.description}, so the declared contract cannot be verified and consumers typecheck against a shape the module does not have. ${CONTRACT}`,
    ];
  }
  if (!entry.restatesValues) {
    return [];
  }
  if (sameOrderedValues(entry.literals, runtimeEntry.values)) {
    return [];
  }
  return [
    `Declaration of "${entry.name}" restates ${JSON.stringify(entry.literals)} but the runtime module exports ${JSON.stringify(runtimeEntry.values)}. ${CONTRACT}`,
  ];
}

export function toRuntimeExport(name: string, value: unknown): RuntimeExport {
  if (typeof value === "function") {
    return { name, values: null, isFunction: true, description: "a function" };
  }
  if (typeof value === "string") {
    return {
      name,
      values: [value],
      isFunction: false,
      description: "a string",
    };
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return {
      name,
      values: [...value],
      isFunction: false,
      description: "an array of strings",
    };
  }
  return {
    name,
    values: null,
    isFunction: false,
    description: describeRuntimeValue(value),
  };
}

function isExported(statement: ts.Statement): boolean {
  return Boolean(
    ts.canHaveModifiers(statement) &&
      ts
        .getModifiers(statement)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function collectLocalTypeAliases(
  sourceFile: ts.SourceFile
): ReadonlyMap<string, ts.TypeNode> {
  const aliases = new Map<string, ts.TypeNode>();
  for (const statement of sourceFile.statements) {
    if (ts.isTypeAliasDeclaration(statement)) {
      aliases.set(statement.name.text, statement.type);
    }
  }
  return aliases;
}

function collectStringLiterals(
  type: ts.TypeNode | undefined,
  localAliases: ReadonlyMap<string, ts.TypeNode>,
  visited: ReadonlySet<string> = new Set()
): string[] {
  if (!type) {
    return [];
  }
  const literals: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      literals.push(node.text);
      return;
    }
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      const aliasName = node.typeName.text;
      const alias = localAliases.get(aliasName);
      if (alias && !visited.has(aliasName)) {
        literals.push(
          ...collectStringLiterals(
            alias,
            localAliases,
            new Set([...visited, aliasName])
          )
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(type);
  return literals;
}

function sameOrderedValues(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

const ARRAY_TYPE_REFERENCE_NAMES = new Set(["Array", "ReadonlyArray"]);

function classifyDeclaredShape(
  type: ts.TypeNode | undefined,
  localAliases: ReadonlyMap<string, ts.TypeNode>
): DeclaredShape {
  if (type && ts.isFunctionTypeNode(type)) {
    return DeclaredShape.Function;
  }
  if (isStringValuedType(type, localAliases, new Set())) {
    return DeclaredShape.StringValues;
  }
  return DeclaredShape.Unverifiable;
}

function isStringValuedType(
  type: ts.TypeNode | undefined,
  localAliases: ReadonlyMap<string, ts.TypeNode>,
  visited: ReadonlySet<string>
): boolean {
  if (!type) {
    return false;
  }
  if (ts.isLiteralTypeNode(type)) {
    return ts.isStringLiteralLike(type.literal);
  }
  if (type.kind === ts.SyntaxKind.StringKeyword) {
    return true;
  }
  if (
    ts.isParenthesizedTypeNode(type) ||
    ts.isRestTypeNode(type) ||
    ts.isOptionalTypeNode(type) ||
    ts.isNamedTupleMember(type)
  ) {
    return isStringValuedType(type.type, localAliases, visited);
  }
  if (ts.isTypeOperatorNode(type)) {
    return (
      type.operator === ts.SyntaxKind.ReadonlyKeyword &&
      isStringValuedType(type.type, localAliases, visited)
    );
  }
  if (ts.isArrayTypeNode(type)) {
    return isStringValuedType(type.elementType, localAliases, visited);
  }
  if (ts.isTupleTypeNode(type)) {
    return type.elements.every((member) =>
      isStringValuedType(member, localAliases, visited)
    );
  }
  if (ts.isUnionTypeNode(type)) {
    return type.types.every((member) =>
      isStringValuedType(member, localAliases, visited)
    );
  }
  if (ts.isTypeReferenceNode(type)) {
    return isStringValuedTypeReference(type, localAliases, visited);
  }
  return false;
}

function isStringValuedTypeReference(
  type: ts.TypeReferenceNode,
  localAliases: ReadonlyMap<string, ts.TypeNode>,
  visited: ReadonlySet<string>
): boolean {
  if (!ts.isIdentifier(type.typeName)) {
    return false;
  }
  const aliasName = type.typeName.text;
  const alias = localAliases.get(aliasName);
  if (alias) {
    return (
      !visited.has(aliasName) &&
      isStringValuedType(alias, localAliases, new Set([...visited, aliasName]))
    );
  }
  const [elementType] = type.typeArguments ?? [];
  if (ARRAY_TYPE_REFERENCE_NAMES.has(aliasName) && elementType) {
    return isStringValuedType(elementType, localAliases, visited);
  }
  return false;
}

function describeRuntimeValue(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    const offending = value.find((item) => typeof item !== "string");
    return `an array containing a non-string entry (${typeof offending})`;
  }
  return `a value of type "${typeof value}"`;
}
