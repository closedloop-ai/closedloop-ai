/**
 * The Inbox side view can open a session, whose trace scrolls to its anchored
 * turn with `Element.scrollTo`, which jsdom (the story sweep) does not
 * implement. Fill the gap only where it is missing, so a real browser is
 * untouched, and remove it after the story. Shared by the Inbox stories.
 */
export function fillScrollToGap() {
  if (typeof Element === "undefined") {
    return;
  }
  // Typed as optional: jsdom's prototype can lack what the DOM types promise.
  const prototype: Partial<Pick<Element, "scrollTo">> = Element.prototype;
  if (prototype.scrollTo) {
    return;
  }
  Element.prototype.scrollTo = function scrollTo() {
    // jsdom has no layout to scroll.
  };
  return () => {
    Reflect.deleteProperty(Element.prototype, "scrollTo");
  };
}
