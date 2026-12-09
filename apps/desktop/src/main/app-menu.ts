import { Menu, type MenuItemConstructorOptions } from "electron";

export type ApplicationMenuDeps = {
  appName: string;
  platform: NodeJS.Platform;
  showWindow: () => void;
  checkForUpdates: () => void;
};

export function buildApplicationMenuTemplate(
  deps: ApplicationMenuDeps
): MenuItemConstructorOptions[] {
  const checkForUpdatesItem: MenuItemConstructorOptions = {
    label: "Check for updates",
    click: () => {
      deps.showWindow();
      deps.checkForUpdates();
    },
  };
  if (deps.platform === "darwin") {
    return [
      {
        label: deps.appName,
        submenu: [
          { role: "about" },
          checkForUpdatesItem,
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "fileMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ];
  }
  return [
    {
      role: "fileMenu",
      submenu: [checkForUpdatesItem, { type: "separator" }, { role: "quit" }],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
}

export function installApplicationMenu(deps: ApplicationMenuDeps): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(buildApplicationMenuTemplate(deps))
  );
}
