import assert from "node:assert/strict";
import type { ConstructorDeclaration, Node } from "typescript6";
import {
  forEachChild,
  isBinaryExpression,
  isClassDeclaration,
  isConstructorDeclaration,
  isExpressionStatement,
} from "typescript6";
import { test } from "vitest";
import {
  appHostAccessor,
  mainModuleAccessor,
} from "./desktop-app-host-ast-helpers.js";
import {
  calleeArgument,
  callReceiver,
  constructorArgument,
  functionReturnCall,
  initializerCall,
  propertyInitializer,
} from "./desktop-services-ast-helpers.js";
import { parseAppModule } from "./support/app-module-ast.js";

const IPC_REGISTRATION = "ipc/desktop-ipc-registration.ts";
const SEAM = "checkForStampedUpdates";
const CHECK_ACCESSOR = "checkForUpdates";
const MENU_INSTALL = "installApplicationMenu";
const HOST_CHECK_ACCESSOR = "checkForUpdatesNow";
const SHOW_ACCESSOR = "showWindow";
const NAVIGATION_READY_ACCESSOR = "onRendererNavigationReady";
const DESKTOP_WINDOW = "DesktopWindow";
const RESEND_UPDATE_STATE = "notifyPackagedUpdateStatus";
const LANE_CHECK = "checkNow";
const MENU_NOTICE = "showMenuUpToDateNotice";
const NOTICE = "showUpToDateNotice";
const UP_TO_DATE = "onUpToDate";

test("the renderer's update IPC checks through the stamping seam", () => {
  const initializer = mainModuleAccessor(IPC_REGISTRATION, CHECK_ACCESSOR);

  assert.ok(initializer, `${IPC_REGISTRATION} declares no ${CHECK_ACCESSOR}`);
  const call = initializerCall(initializer);
  assert.equal(
    call?.callee,
    SEAM,
    "the renderer's Check for updates calls the updater singleton directly, so its check carries whatever the last scheduled check stamped"
  );
  assert.equal(call?.deferred, true);
});

test("the id the IPC seam is handed is the updater's, not the transcript lane's", () => {
  const initializer = appHostAccessor("getAuthenticatedComputeTargetId");

  assert.ok(initializer, "app.ts supplies the IPC bag no updater target");
  assert.equal(
    initializerCall(initializer)?.callee,
    "updaterComputeTargetId",
    "the IPC bag's updater target is resolved from some other accessor, so the renderer's check can stamp a different ring than the poll beside it"
  );
});

test("the app menu's Check for updates runs the update lane's on-demand check (ISS-14765)", () => {
  const menuDeps = calleeArgument(MENU_INSTALL);
  assert.ok(menuDeps, `desktop-services.ts makes no ${MENU_INSTALL} call`);
  const menuCheck = propertyInitializer(menuDeps, CHECK_ACCESSOR);
  assert.ok(menuCheck, "the application menu is handed no update check");
  assert.deepEqual(
    initializerCall(menuCheck),
    {
      deferred: true,
      callee: HOST_CHECK_ACCESSOR,
      argumentNames: [MENU_NOTICE],
    },
    "the menu's Check for updates is not the services host's on-demand check, handed the menu's up-to-date dialog"
  );

  const hostCheck = appHostAccessor(HOST_CHECK_ACCESSOR);
  assert.ok(
    hostCheck,
    `app.ts supplies the services host no ${HOST_CHECK_ACCESSOR}`
  );
  assert.deepEqual(
    initializerCall(hostCheck),
    { deferred: true, callee: LANE_CHECK, argumentNames: [UP_TO_DATE] },
    "the host's on-demand check does not run the update lane's checkNow with the menu's callback, so the menu can check outside the stamping seam"
  );
});

test("the app menu shows the main window through the window owner's show (ISS-14765)", () => {
  const menuDeps = calleeArgument(MENU_INSTALL);
  assert.ok(menuDeps, `desktop-services.ts makes no ${MENU_INSTALL} call`);
  const show = propertyInitializer(menuDeps, SHOW_ACCESSOR);
  assert.ok(
    show,
    "the application menu is handed no window show, so a check started with the window closed reports to a banner nobody can see"
  );
  assert.deepEqual(initializerCall(show), {
    deferred: true,
    callee: "show",
    argumentNames: [],
  });
  assert.equal(
    callReceiver(show),
    "desktopWindow",
    "the menu's window show is not the composition root's DesktopWindow"
  );
});

test("the window hands a navigation-ready renderer to the services host (ISS-14765)", () => {
  const windowOptions = constructorArgument(DESKTOP_WINDOW);
  assert.ok(
    windowOptions,
    `desktop-services.ts constructs no ${DESKTOP_WINDOW}`
  );
  const navigationReady = propertyInitializer(
    windowOptions,
    NAVIGATION_READY_ACCESSOR
  );
  assert.ok(
    navigationReady,
    `the ${DESKTOP_WINDOW} is handed no ${NAVIGATION_READY_ACCESSOR}, so a window the menu recreates is never re-sent the update state`
  );
  assert.deepEqual(initializerCall(navigationReady), {
    deferred: true,
    callee: NAVIGATION_READY_ACCESSOR,
    argumentNames: [],
  });
  assert.equal(
    callReceiver(navigationReady),
    "host",
    "the window's navigation-ready callback does not reach the services host"
  );
});

test("the host re-sends the packaged update state when a renderer is navigation-ready (ISS-14765)", () => {
  const navigationReady = appHostAccessor(NAVIGATION_READY_ACCESSOR);
  assert.ok(
    navigationReady,
    `app.ts supplies the services host no ${NAVIGATION_READY_ACCESSOR}`
  );
  assert.deepEqual(
    initializerCall(navigationReady),
    { deferred: true, callee: RESEND_UPDATE_STATE, argumentNames: [] },
    "a window the menu recreates is not re-sent the update state, so a found or failed check that reported before it was listening never reaches its banner"
  );
});

test("the menu's up-to-date dialog is the notice over Electron's dialog and version (ISS-14765)", () => {
  const notice = functionReturnCall(MENU_NOTICE);
  assert.equal(
    notice && initializerCall(notice)?.callee,
    NOTICE,
    `desktop-services.ts ${MENU_NOTICE} does not return ${NOTICE}`
  );
  const noticeDeps = calleeArgument(NOTICE);
  assert.ok(noticeDeps, `${NOTICE} is handed no deps`);
  const show = propertyInitializer(noticeDeps, "showMessageBox");
  const version = propertyInitializer(noticeDeps, "getVersion");
  assert.ok(show && version, "the notice is missing its dialog or version");
  assert.deepEqual(initializerCall(show), {
    deferred: true,
    callee: "showMessageBox",
    argumentNames: ["options"],
  });
  assert.deepEqual(initializerCall(version), {
    deferred: true,
    callee: "getVersion",
    argumentNames: [],
  });
  assert.equal(callReceiver(show), "dialog", "the dialog is not Electron's");
  assert.equal(callReceiver(version), "app", "the version is not the app's");
});

test("the constructor installs the update lane before it wires the IPC that can check", () => {
  const callees = constructorStatementCallees();
  const install = callees.indexOf("installDesktopUpdateLane");
  const ipc = callees.indexOf("registerIpcHandlers");

  assert.ok(
    install >= 0,
    "the DesktopApplication constructor installs no update lane"
  );
  assert.ok(
    ipc >= 0,
    "the DesktopApplication constructor registers no IPC handlers"
  );
  assert.ok(
    install < ipc,
    "the renderer's check IPC is wired before the update state machine, so an update it finds before boot reaches no listener"
  );
});

function constructorStatementCallees(): string[] {
  const source = parseAppModule();
  let ctor: ConstructorDeclaration | undefined;
  const visit = (node: Node): void => {
    if (isClassDeclaration(node) && node.name?.text === "DesktopApplication") {
      ctor = node.members.find(isConstructorDeclaration);
      return;
    }
    forEachChild(node, visit);
  };
  forEachChild(source, visit);
  const callees: string[] = [];
  for (const statement of ctor?.body?.statements ?? []) {
    if (!isExpressionStatement(statement)) {
      continue;
    }
    const { expression } = statement;
    const call = initializerCall(
      isBinaryExpression(expression) ? expression.right : expression
    );
    if (call) {
      callees.push(call.callee);
    }
  }
  return callees;
}
