import {
  type ResizableContainerWidthStub,
  stubContainerWidthPx as stubContainerWidthPxImpl,
  stubResizableContainerWidthPx as stubResizableContainerWidthPxImpl,
} from "../../../typescript-config/vitest-container-width-stub";

export function stubContainerWidthPx(widthPx: number): () => void {
  return stubContainerWidthPxImpl(widthPx);
}

export function stubResizableContainerWidthPx(
  initialWidthPx: number
): ResizableContainerWidthStub {
  return stubResizableContainerWidthPxImpl(initialWidthPx);
}
