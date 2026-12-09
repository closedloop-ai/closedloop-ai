import ts from "typescript6";

export const ZOD_DATE_CALLEE = /^z\.(coerce\.)?date$/;
export const ZOD_STRING_CALLEE = /^z\.string$/;
const ZOD_NAMESPACE = "z";
const DATE_TYPE = "Date";

export type ScalarKind = "date" | "string";

export type PendingAttribution = {
  name: string;
  ownerKey: string;
};

export type ZodScalar = { kind: ScalarKind } | { alias: string };

export function scalarKindOfType(type: ts.TypeNode): ScalarKind | undefined {
  const members = scalarMembers(type);
  if (members.length > 1 || members[0] !== type) {
    const kinds = members.map(scalarKindOfType);
    if (kinds.includes("date")) {
      return "date";
    }
    return kinds.includes("string") ? "string" : undefined;
  }
  if (ts.isTypeReferenceNode(type)) {
    return type.typeName.getText() === DATE_TYPE ? "date" : undefined;
  }
  if (type.kind === ts.SyntaxKind.StringKeyword) {
    return "string";
  }
  if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) {
    return "string";
  }
  return undefined;
}

export function scalarAliasName(type: ts.TypeNode): string | undefined {
  const members = scalarMembers(type);
  if (members.length > 1 || members[0] !== type) {
    for (const member of members) {
      const name = scalarAliasName(member);
      if (name) {
        return name;
      }
    }
    return undefined;
  }
  if (
    ts.isTypeReferenceNode(type) &&
    !type.typeArguments &&
    ts.isIdentifier(type.typeName) &&
    type.typeName.text !== DATE_TYPE
  ) {
    return type.typeName.text;
  }
  return undefined;
}

export function classifyZodScalar(
  expression: ts.Expression
): ZodScalar | undefined {
  if (ts.isIdentifier(expression)) {
    return expression.text === ZOD_NAMESPACE
      ? undefined
      : { alias: expression.text };
  }
  if (ts.isCallExpression(expression)) {
    const callee = expression.expression.getText();
    if (ZOD_DATE_CALLEE.test(callee)) {
      return { kind: "date" };
    }
    if (ZOD_STRING_CALLEE.test(callee)) {
      return { kind: "string" };
    }
    return classifyZodScalar(expression.expression);
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return classifyZodScalar(expression.expression);
  }
  return undefined;
}

function isNullish(type: ts.TypeNode): boolean {
  if (type.kind === ts.SyntaxKind.UndefinedKeyword) {
    return true;
  }
  return (
    ts.isLiteralTypeNode(type) &&
    type.literal.kind === ts.SyntaxKind.NullKeyword
  );
}

function scalarMembers(type: ts.TypeNode): readonly ts.TypeNode[] {
  if (ts.isParenthesizedTypeNode(type)) {
    return scalarMembers(type.type);
  }
  if (ts.isUnionTypeNode(type)) {
    return type.types.filter((member) => !isNullish(member));
  }
  return [type];
}
