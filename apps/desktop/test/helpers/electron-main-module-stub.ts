import electronModuleStub from "./electron-module-stub.js";

export const app = electronModuleStub.app;
export const ipcMain = electronModuleStub.ipcMain;
export const Menu = electronModuleStub.Menu;
export const shell = electronModuleStub.shell;

export default { app, ipcMain, Menu, shell };
