import { within } from "storybook/test";

export function getByRoleInOwnParent(
  container: HTMLElement,
  role: string,
  name: string
): HTMLElement {
  const matches = matchInOwnParents(container, role, name);
  if (matches.length === 1) {
    return matches[0];
  }
  return within(container).getByRole(role, { name });
}

export function queryByRoleInOwnParent(
  container: HTMLElement,
  role: string,
  name: string
): HTMLElement | null {
  const matches = matchInOwnParents(container, role, name);
  if (matches.length <= 1) {
    return matches[0] ?? null;
  }
  return within(container).queryByRole(role, { name });
}

function matchInOwnParents(
  container: HTMLElement,
  role: string,
  name: string
): HTMLElement[] {
  const wanted = squash(name);
  const matches = new Set<HTMLElement>();
  for (const candidate of within(container).queryAllByRole(role, {
    hidden: true,
  })) {
    if (!mayBeNamed(candidate, wanted)) {
      continue;
    }
    const scope = within(candidate.parentElement ?? container);
    for (const match of scope.queryAllByRole(role, { name })) {
      matches.add(match);
    }
  }
  return [...matches];
}

function mayBeNamed(element: HTMLElement, wanted: string): boolean {
  if (
    element.matches(NAMED_ELSEWHERE) ||
    element.querySelector(NAMED_ELSEWHERE) !== null ||
    element.closest("label") !== null ||
    isLabelTarget(element)
  ) {
    return true;
  }
  return canJoin(wanted, namePieces(element).map(squash));
}

function namePieces(node: Node): string[] {
  if (node.nodeType === TEXT_NODE) {
    return [node.textContent ?? ""];
  }
  const attributes =
    node.nodeType === ELEMENT_NODE
      ? NAME_ATTRIBUTES.map(
          (attribute) => (node as Element).getAttribute(attribute) ?? ""
        )
      : [];
  return [...attributes, ...Array.from(node.childNodes).flatMap(namePieces)];
}

function canJoin(wanted: string, pieces: string[]): boolean {
  const reached = new Set([0]);
  for (const piece of pieces) {
    if (piece === "") {
      continue;
    }
    for (const start of [...reached]) {
      if (wanted.startsWith(piece, start)) {
        reached.add(start + piece.length);
      }
    }
  }
  return reached.has(wanted.length);
}

function isLabelTarget(element: HTMLElement): boolean {
  const targets = new Set(
    labelsInTree(element)
      .map((label) => label.htmlFor)
      .filter((id) => id !== "")
  );
  return (
    targets.size > 0 &&
    [element, ...element.querySelectorAll("[id]")].some((node) =>
      targets.has(node.id)
    )
  );
}

function labelsInTree(element: HTMLElement): HTMLLabelElement[] {
  const root = element.getRootNode();
  if (!("querySelectorAll" in root)) {
    return [];
  }
  const labels = Array.from((root as ParentNode).querySelectorAll("label"));
  return root.nodeName === "LABEL"
    ? [root as HTMLLabelElement, ...labels]
    : labels;
}

function squash(text: string): string {
  return text.replace(WHITESPACE, "");
}

const WHITESPACE = /\s+/g;

const ELEMENT_NODE = 1;

const TEXT_NODE = 3;

const NAME_ATTRIBUTES = [
  "aria-label",
  "alt",
  "title",
  "value",
  "placeholder",
  "label",
  "aria-valuetext",
  "aria-valuenow",
];

const NAMED_ELSEWHERE =
  "[aria-labelledby], [aria-owns], input, select, textarea, slot";
