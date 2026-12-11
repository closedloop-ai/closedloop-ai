import ts from "typescript6";
import { spreadPropNames } from "./jsx-spread-props";
import { localNamesFor } from "./renders-imported-component";

export function propsPassedToImported(
  code: string,
  moduleSpecifier: string,
  exportName: string
): ReadonlySet<string> {
  const [first, ...rest] = mountPropSets(code, moduleSpecifier, exportName).map(
    (mount) => mount.props
  );
  const shared = new Set(first);
  for (const mount of rest) {
    for (const name of shared) {
      if (!mount.has(name)) {
        shared.delete(name);
      }
    }
  }
  return shared;
}

export function propsPassedOnAnyMount(
  code: string,
  moduleSpecifier: string,
  exportName: string
): ReadonlySet<string> {
  const union = new Set<string>();
  for (const mount of mountPropSets(code, moduleSpecifier, exportName)) {
    for (const name of mount.props) {
      union.add(name);
    }
  }
  return union;
}

export type ComponentMount = {
  readonly node: ts.JsxSelfClosingElement | ts.JsxOpeningElement;
  readonly props: ReadonlySet<string>;
};

export function mountPropSets(
  code: string,
  moduleSpecifier: string,
  exportName: string
): readonly ComponentMount[] {
  return mountsIn(parseTsx(code), moduleSpecifier, exportName);
}

export function mountsIn(
  source: ts.SourceFile,
  moduleSpecifier: string,
  exportName: string
): readonly ComponentMount[] {
  const locals = localNamesFor(source, moduleSpecifier, exportName);
  const mounts: ComponentMount[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      locals.has(node.tagName.getText(source))
    ) {
      const props = new Set<string>();
      collectAttributes(node, source, exportName, props);
      mounts.push({ node, props });
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  if (mounts.length === 0) {
    throw new Error(
      `surface-capability-parity: the host never renders "${exportName}" from "${moduleSpecifier}" — the check has nothing to compare.`
    );
  }
  return mounts;
}

export function parseTsx(code: string, fileName = "host.tsx"): ts.SourceFile {
  return ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
}

function collectAttributes(
  node: ts.JsxSelfClosingElement | ts.JsxOpeningElement,
  source: ts.SourceFile,
  exportName: string,
  names: Set<string>
): void {
  const describeHost = () => `the host's <${exportName}> mount`;
  for (const attribute of node.attributes.properties) {
    if (ts.isJsxSpreadAttribute(attribute)) {
      for (const name of spreadPropNames(
        attribute.expression,
        source,
        describeHost
      )) {
        names.add(name);
      }
      continue;
    }
    names.add(attribute.name.getText(source));
  }
}
