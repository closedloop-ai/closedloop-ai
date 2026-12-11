import { app, dialog } from "electron";
import { createCrashDialogPresenter } from "./crash-dialog-presenter.js";

export const showNativeErrorBox = createCrashDialogPresenter({
  argv: process.argv,
  isPackaged: app.isPackaged,
  showErrorBox: (title, body) => dialog.showErrorBox(title, body),
  writeStderr: (text) => {
    process.stderr.write(text);
  },
});
