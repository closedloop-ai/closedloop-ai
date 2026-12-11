export function hideNativeDragImage(dataTransfer: DataTransfer): void {
  if (!dataTransfer.setDragImage) {
    return;
  }
  const blankImage = globalThis.document.createElement("canvas");
  blankImage.width = 1;
  blankImage.height = 1;
  blankImage.setAttribute("aria-hidden", "true");
  blankImage.style.cssText =
    "position:fixed;left:-10px;top:-10px;pointer-events:none";
  globalThis.document.body.append(blankImage);
  dataTransfer.setDragImage(blankImage, 0, 0);
  setTimeout(() => blankImage.remove(), 0);
}
