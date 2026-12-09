/**
 * Opens the context menu whose trigger holds `element` at a viewport point, by
 * raising the same `contextmenu` event a right click there would. Used where
 * no right click happens: the keyboard menu keys and a touch long-press.
 */
export function openContextMenuAt(
  element: Element,
  clientX: number,
  clientY: number
) {
  element.dispatchEvent(
    new globalThis.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
    })
  );
}
