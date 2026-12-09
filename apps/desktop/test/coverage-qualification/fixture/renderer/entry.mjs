import { dep } from "./dep.mjs";

function entryMain() {
  globalThis.w("entryMain");
  return dep();
}

entryMain();
