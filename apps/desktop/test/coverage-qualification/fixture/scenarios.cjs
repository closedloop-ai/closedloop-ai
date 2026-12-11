"use strict";

const children = require("./children.cjs");

const INDEX = "index.html";
const LATE_FIRST_LOAD_MS = 3000;
const OTHER = "other.html";

function reload(ctx, wc) {
  return ctx.navigateAndWait(wc, () => wc.reload());
}

async function mainWindow(ctx, options = {}, role = "main") {
  const win = ctx.makeWindow(role, options);
  await ctx.load(win, ctx.appUrl(INDEX));
  await ctx.waitWitness(win.webContents.id, "entryMain");
  return win;
}

function commonSteps(ctx, win) {
  const wc = win.webContents;
  return {
    wcReload: () => reload(ctx, wc),
    wcReloadNoWait: () => {
      wc.reload();
    },
    locationReload: () =>
      ctx.navigateAndWait(wc, () =>
        wc.executeJavaScript("location.reload(); 1")
      ),
    waitCommits: (n) => ctx.waitCommits(wc.id, n),
    waitLoaded: async (n) => {
      await ctx.waitCommits(wc.id, n);
      await wc.executeJavaScript(
        "new Promise((r) => document.readyState === 'complete' ? r(1) : addEventListener('load', () => r(1)))"
      );
    },
    callOnDemand: () => wc.executeJavaScript("onDemand(); 1"),
    waitAcked: () => ctx.waitLogLine((e) => e.ev === "acked" && e.wc === wc.id),
  };
}

async function reloads(ctx, wc, n) {
  for (let i = 0; i < n; i += 1) {
    await reload(ctx, wc);
  }
}

const scenarios = {
  async basic(ctx) {
    const win = await mainWindow(ctx);
    return commonSteps(ctx, win);
  },

  async detach(ctx) {
    const win = await mainWindow(ctx);
    win.webContents.debugger.detach();
    await ctx.navigateAndWait(win.webContents, () =>
      ctx.load(win, ctx.appUrl(OTHER))
    );
    return commonSteps(ctx, win);
  },

  async closeSurvives(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    let quitting = false;
    ctx.app.on("before-quit", () => {
      quitting = true;
    });
    win.on("close", (event) => {
      if (!quitting) {
        event.preventDefault();
        ctx.record({ k: "close_prevented", wc: wc.id });
      }
    });
    await wc.executeJavaScript("beforeAbort(); 1");
    await ctx.waitWitness(wc.id, "beforeAbort");
    win.close();
    await ctx.waitLogLine((e) => e.ev === "close" && e.wc === wc.id);
    await wc.executeJavaScript("afterAbort(); 1");
    await ctx.waitWitness(wc.id, "afterAbort");
    return commonSteps(ctx, win);
  },

  async earlyClose(ctx) {
    const win = await mainWindow(ctx);
    for (const [role, appPattern] of [
      ["app-pattern", true],
      ["plain-close", false],
    ]) {
      const second = ctx.makeWindow(role);
      if (appPattern) {
        ctx.closeLikeTheApp(second);
      }
      await ctx.load(second, ctx.appUrl(INDEX));
      await ctx.waitWitness(second.webContents.id, "entryMain");
      const destroyed = ctx.once(second.webContents, "destroyed");
      second.close();
      await destroyed;
    }
    return commonSteps(ctx, win);
  },

  async navLoadUrl(ctx) {
    const win = await mainWindow(ctx);
    await ctx.navigateAndWait(win.webContents, () =>
      ctx.load(win, ctx.appUrl(OTHER))
    );
    await ctx.waitWitness(win.webContents.id, "otherPage");
    return commonSteps(ctx, win);
  },

  async navAssign(ctx) {
    const target = ctx.appUrl(OTHER);
    const win = await mainWindow(ctx, { allowNavigation: [target] });
    const wc = win.webContents;
    await ctx.navigateAndWait(wc, () =>
      wc.executeJavaScript(`location.assign(${JSON.stringify(target)}); 1`)
    );
    await ctx.waitWitness(wc.id, "otherPage");
    return commonSteps(ctx, win);
  },

  async reloadEarlyApp(ctx) {
    const win = ctx.makeWindow("main");
    const wc = win.webContents;
    wc.once("did-navigate", () => wc.reload());
    ctx.startLoad(win, ctx.appUrl(INDEX));
    await ctx.waitCommits(wc.id, 2);
    await ctx.waitWitness(wc.id, "entryMain");
    return commonSteps(ctx, win);
  },

  reloadEarlyTest(ctx) {
    const win = ctx.makeWindow("main");
    ctx.startLoad(win, ctx.appUrl(INDEX));
    return commonSteps(ctx, win);
  },

  async recreate(ctx) {
    const first = await mainWindow(ctx);
    const destroyed = ctx.once(first.webContents, "destroyed");
    first.destroy();
    await destroyed;
    const second = ctx.makeWindow("recreated");
    await ctx.load(second, ctx.appUrl(INDEX));
    await ctx.waitWitness(second.webContents.id, "entryMain");
    return commonSteps(ctx, second);
  },

  async crash(ctx) {
    const win = await mainWindow(ctx);
    const gone = ctx.once(win.webContents, "render-process-gone");
    win.webContents.forcefullyCrashRenderer();
    await gone;
    return commonSteps(ctx, win);
  },

  async tail(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    ctx.tailIpc();
    await wc.executeJavaScript("startTail(); 1");
    await ctx.waitWitness(wc.id, "onTailReply");
    let held = false;
    ctx.app.on("before-quit", (event) => {
      if (held) {
        return;
      }
      held = true;
      event.preventDefault();
      const quitAt = performance.timeOrigin + performance.now();
      const ranAfter = (name) => (e) =>
        e.k === "w" && e.wc === wc.id && e.name === name && e.t > quitAt;
      Promise.all([
        ctx.waitFor(ranAfter("tailTick")),
        ctx.waitFor(ranAfter("onTailReply")),
      ]).then(() => ctx.app.quit());
    });
    return commonSteps(ctx, win);
  },

  async outsideBetween(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    await reload(ctx, wc);
    await ctx.navigateAndWait(wc, () => ctx.load(win, "about:blank"));
    await ctx.navigateAndWait(wc, () => ctx.load(win, ctx.appUrl(INDEX)));
    await ctx.waitWitness(wc.id, "entryMain");
    return commonSteps(ctx, win);
  },

  async outsideBlankLive(ctx) {
    const win = await mainWindow(ctx);
    await ctx.navigateAndWait(win.webContents, () =>
      ctx.load(win, "about:blank")
    );
    return commonSteps(ctx, win);
  },

  async outsideFirst(ctx) {
    const win = ctx.makeWindow("main");
    await ctx.navigateAndWait(win.webContents, () =>
      ctx.load(win, ctx.fileUrl(`${ctx.HERE}/outside.html`))
    );
    return commonSteps(ctx, win);
  },

  async outsideScript(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    await ctx.navigateAndWait(wc, () =>
      ctx.load(win, ctx.fileUrl(`${ctx.RENDERER}/outside-script.html`))
    );
    await ctx.waitWitness(wc.id, "outsideDep");
    return commonSteps(ctx, win);
  },

  async unloadTail(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    await ctx.navigateAndWait(wc, () =>
      wc.executeJavaScript("armReloadTail(); 1")
    );
    await ctx.waitWitness(wc.id, "entryMain");
    return commonSteps(ctx, win);
  },

  async abortedNavigation(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    const after = ctx.waitWitness(wc.id, "afterAbort");
    await wc.executeJavaScript("tryAbortedNavigation(); 1");
    await after;
    return commonSteps(ctx, win);
  },

  async openChild(ctx) {
    const mode = process.env.COVERAGE_QUALIFICATION_OPEN ?? "page";
    const childUrl =
      mode === "blank" ? "about:blank" : ctx.appUrl("child.html");
    const win = await mainWindow(ctx, { allowOpen: [childUrl] });
    const wc = win.webContents;
    const created = ctx.once(ctx.app, "browser-window-created");
    await wc.executeJavaScript(
      `globalThis.childRef = window.open(${JSON.stringify(childUrl)}); 1`
    );
    const [, child] = await created;
    ctx.record({ k: "window", role: "child", wc: child.webContents.id });
    if (mode === "page" || mode === "closes") {
      await ctx.waitWitness(child.webContents.id, "childMain");
    } else {
      await ctx.waitCommits(child.webContents.id, 1);
      await wc.executeJavaScript("childRef.eval('void 0'); 1");
    }
    if (mode === "closes") {
      const destroyed = ctx.once(child.webContents, "destroyed");
      await child.webContents.executeJavaScript("closeSelf(); 1");
      await destroyed;
    }
    await wc.executeJavaScript("onDemand(); 1");
    return commonSteps(ctx, win);
  },

  async iframe(ctx) {
    const mode = process.env.COVERAGE_QUALIFICATION_FRAME ?? "kept";
    const win = ctx.makeWindow("main");
    const done = ctx.waitWitness(win.webContents.id, "frameDone");
    await ctx.load(win, ctx.appUrl(`frame-host.html?mode=${mode}`));
    await done;
    return commonSteps(ctx, win);
  },

  async lateFirstLoad(ctx) {
    const win = ctx.makeWindow("main");
    const wc = win.webContents;
    setTimeout(() => ctx.startLoad(win, ctx.appUrl(INDEX)), LATE_FIRST_LOAD_MS);
    await ctx.waitCommits(wc.id, 1);
    await ctx.waitWitness(wc.id, "entryMain", 0);
    return commonSteps(ctx, win);
  },

  async supersededNavigation(ctx) {
    const win = ctx.makeWindow("main");
    const first = ctx.load(win, ctx.appUrl(OTHER));
    const second = ctx.load(win, ctx.appUrl(INDEX));
    await Promise.all([first, second]);
    await ctx.waitWitness(win.webContents.id, "entryMain");
    return commonSteps(ctx, win);
  },

  async processes(ctx) {
    const win = await mainWindow(ctx);
    await children.runAll(ctx);
    return commonSteps(ctx, win);
  },

  async unlistedCode(ctx) {
    const win = await mainWindow(ctx);
    await children.runUnlisted(ctx);
    return commonSteps(ctx, win);
  },

  async droppedChunk(ctx) {
    const win = ctx.makeWindow("main");
    await ctx.load(win, ctx.appUrl("dropped.html"));
    await ctx.waitWitness(win.webContents.id, "assetsChunk");
    return commonSteps(ctx, win);
  },

  async navigationDuringTake(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    await reloads(ctx, wc, 30);
    const crossSite = process.env.COVERAGE_QUALIFICATION_SWAP !== "same-site";
    const target = crossSite
      ? "app2://other/index.html"
      : ctx.appUrl(`${INDEX}?after-take`);
    const flush = globalThis.__desktopE2eCoverageFlush;
    if (typeof flush === "function") {
      globalThis.__desktopE2eCoverageFlush = (plannedMs) => {
        const result = flush(plannedMs);
        ctx.record({ k: "navigation_during_take", url: target });
        ctx.startLoad(win, target);
        return result;
      };
    }
    return commonSteps(ctx, win);
  },

  async crossSite(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    await ctx.navigateAndWait(wc, () =>
      ctx.load(win, "app2://other/index.html")
    );
    await ctx.navigateAndWait(wc, () =>
      ctx.load(win, ctx.appUrl(`${INDEX}?back`))
    );
    await ctx.waitWitness(wc.id, "entryMain");
    return commonSteps(ctx, win);
  },

  async crashReload(ctx) {
    const win = await mainWindow(ctx);
    const wc = win.webContents;
    const gone = ctx.once(wc, "render-process-gone");
    wc.forcefullyCrashRenderer();
    await gone;
    await reload(ctx, wc);
    await ctx.waitWitness(wc.id, "entryMain");
    return commonSteps(ctx, win);
  },

  async neverLoaded(ctx) {
    const win = await mainWindow(ctx);
    ctx.makeWindow("never-loaded");
    return commonSteps(ctx, win);
  },

  async noFlush(ctx) {
    const win = await mainWindow(ctx);
    await reload(ctx, win.webContents);
    await mainWindow(ctx, {}, "second");
    return commonSteps(ctx, win);
  },

  async retained(ctx) {
    const win = await mainWindow(ctx);
    await reloads(ctx, win.webContents, 30);
    return commonSteps(ctx, win);
  },
};

module.exports = scenarios;
