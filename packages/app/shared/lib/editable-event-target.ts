export const APP_UNDO_IGNORE_ATTRIBUTE = "data-app-undo-ignore";

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isTypableInput(element: Element): boolean {
  if (element.tagName !== "INPUT") {
    return false;
  }
  const type = element.getAttribute("type")?.toLowerCase() ?? "text";
  return !NON_TEXT_INPUT_TYPES.has(type);
}

const EDITABLE_HOST_SELECTOR = "input, textarea, select, [contenteditable]";

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.closest(`[${APP_UNDO_IGNORE_ATTRIBUTE}]`)) {
    return true;
  }
  let candidate = target.closest(EDITABLE_HOST_SELECTOR);
  while (candidate) {
    if (ownsNativeUndo(candidate)) {
      return true;
    }
    candidate =
      candidate.parentElement?.closest(EDITABLE_HOST_SELECTOR) ?? null;
  }
  return false;
}

const NON_EDITABLE_CONTENTEDITABLE_VALUE = "false";

function ownsNativeUndo(element: Element): boolean {
  if (element.tagName === "TEXTAREA" || element.tagName === "SELECT") {
    return true;
  }
  if (isTypableInput(element)) {
    return true;
  }
  const contentEditable = element.getAttribute("contenteditable");
  if (contentEditable !== null) {
    return contentEditable.toLowerCase() !== NON_EDITABLE_CONTENTEDITABLE_VALUE;
  }
  return element instanceof HTMLElement && element.isContentEditable;
}
