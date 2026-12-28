import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALARM_NAMES, HEAP_INJECT_ATTEMPTS_KEY, STORAGE_KEYS } from "../../src/shared/constants.js";

// Tabs where the heap reporter cannot run must not keep the per-tab JS heap limit
// from reaching the tabs after them. These tests run the real service worker.

const MAX_INJECTIONS_PER_CHECK = 5;
const HEAVY_MB = 150;
const SETTINGS = {
  memoryThresholdPercent: 0,
  perTabJsHeapThresholdMB: 100,
  unloadDelayMinutes: 0,
  autoUnloadOnStartup: false,
  protectFormTabs: false,
  showSuspendWarning: false,
  skipWhenOffline: false,
};

let tabs;
let measurable; // IDs of the tabs whose page accepts the script
let session;

const lastListener = (event) => event.addListener.mock.calls.at(-1)[0];
// Unloading a tab runs inline functions in it, which are not heap reporter injections
const isReporter = ({ files }) => files?.includes("src/content/form-checker.js") ?? false;
const injectedIds = () =>
  chrome.scripting.executeScript.mock.calls
    .filter(([injection]) => isReporter(injection))
    .map(([{ target }]) => target.tabId);
const discardedIds = () => chrome.tabs.discard.mock.calls.map(([id]) => id);

function openTabs(failingCount) {
  tabs = Array.from({ length: failingCount + 1 }, (_, i) => ({
    id: i + 1,
    windowId: 1,
    url: `http://site${i + 1}.example/`,
    title: `Tab ${i + 1}`,
    active: false,
    discarded: false,
    status: "complete",
  }));
  const heavyId = failingCount + 1;
  measurable = new Set([heavyId]);
  return heavyId;
}

async function startWorker() {
  vi.resetModules();
  await import("../../src/background/service-worker.js");
}

// One alarm. Returns the IDs of the tabs the script was injected into.
async function runCheck() {
  const before = injectedIds().length;
  const handled = lastListener(chrome.alarms.onAlarm)({ name: ALARM_NAMES.MEMORY_CHECK });
  await vi.advanceTimersByTimeAsync(30000);
  await handled;
  return injectedIds().slice(before);
}

async function loadPage(tabId) {
  const tab = tabs.find((t) => t.id === tabId);
  const onUpdated = lastListener(chrome.tabs.onUpdated);
  onUpdated(tabId, { status: "loading", url: tab.url }, tab);
  onUpdated(tabId, { status: "complete" }, tab);
  await vi.advanceTimersByTimeAsync(0);
}

describe("order of the per-tab heap check", () => {
  beforeEach(() => {
    vi.useFakeTimers();

    const listener = () => ({ addListener: vi.fn() });
    chrome.action.onClicked = listener();
    chrome.action.setBadgeText = vi.fn();
    chrome.action.setPopup = vi.fn();
    chrome.action.setBadgeBackgroundColor = vi.fn();
    chrome.runtime.onStartup = listener();
    chrome.runtime.onInstalled = listener();
    chrome.contextMenus = { onClicked: listener() };
    chrome.commands = { onCommand: listener() };

    chrome.storage.sync.get.mockImplementation(() =>
      Promise.resolve({ [STORAGE_KEYS.SETTINGS]: { ...SETTINGS } }),
    );
    session = {};
    chrome.storage.session.get.mockImplementation(() => Promise.resolve(structuredClone(session)));
    chrome.storage.session.set.mockImplementation((items) => {
      Object.assign(session, structuredClone(items));
      return Promise.resolve();
    });

    chrome.tabs.query.mockImplementation(() => Promise.resolve(tabs.map((t) => ({ ...t }))));
    chrome.tabs.get.mockImplementation((id) => Promise.resolve(tabs.find((t) => t.id === id)));
    chrome.tabs.discard.mockImplementation((id) => {
      const tab = tabs.find((t) => t.id === id);
      tab.discarded = true;
      return Promise.resolve(tab);
    });
    // The script reports the heap as soon as it runs
    chrome.scripting.executeScript.mockImplementation((injection) => {
      if (!isReporter(injection)) return Promise.resolve([]);
      const { tabId } = injection.target;
      if (!measurable.has(tabId)) return Promise.reject(new Error("Frame is showing error page"));
      const sender = { id: "test", tab: { id: tabId }, frameId: 0, url: "http://site.example/" };
      lastListener(chrome.runtime.onMessage)(
        { action: "reportTabMemory", heapMB: HEAVY_MB },
        sender,
        vi.fn(),
      );
      return Promise.resolve([]);
    });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    chrome.scripting.executeScript.mockImplementation(() => Promise.resolve([]));
    chrome.storage.session.get.mockImplementation(() => Promise.resolve({}));
    chrome.storage.session.set.mockImplementation(() => Promise.resolve());
  });

  it.each([6, 40])("reaches a heavy tab behind %i tabs that cannot be measured", async (count) => {
    const heavyId = openTabs(count);
    await startWorker();

    // One pass over all tabs, plus the check that acts on the report
    const checks = Math.ceil(tabs.length / MAX_INJECTIONS_PER_CHECK) + 1;
    for (let i = 0; i < checks; i++) {
      expect((await runCheck()).length).toBeLessThanOrEqual(MAX_INJECTIONS_PER_CHECK);
    }

    expect(discardedIds()).toEqual([heavyId]);
  });

  it("tries a tab again after it goes to another page, once every tab had a turn", async () => {
    openTabs(40);
    await startWorker();
    await runCheck(); // tabs 1-5 fail

    tabs[2].url = "http://working.example/";
    measurable.add(3);
    await loadPage(3);
    // Tabs not tried yet come first, so finish the pass over the other 36
    for (let i = 0; i < 7; i++) expect(await runCheck()).not.toContain(3);
    expect(await runCheck()).toContain(3);
    await runCheck();

    expect(discardedIds()).toContain(3);
  });

  it("tries a tab that went to another page before tabs that failed on the same page", async () => {
    openTabs(40);
    await startWorker();
    for (let i = 0; i < 9; i++) await runCheck(); // every tab tried once

    // Tried most recently of the failing tabs, so it would be last in turn
    measurable.add(40);
    await loadPage(40);

    expect(await runCheck()).toContain(40);
  });

  it("tries a tab again after a check that ran while its new page was loading", async () => {
    openTabs(40);
    await startWorker();
    for (let i = 0; i < 9; i++) await runCheck(); // every tab tried once

    const onUpdated = lastListener(chrome.tabs.onUpdated);
    onUpdated(40, { status: "loading" }, tabs[39]);
    expect(await runCheck()).toContain(40); // still reaches the old page, so it fails
    measurable.add(40);
    onUpdated(40, { status: "complete" }, tabs[39]);

    expect(await runCheck()).toContain(40);
  });

  it("keeps a tab whose heap dropped while an earlier tab was unloading", async () => {
    openTabs(1);
    measurable = new Set([1, 2]);
    await startWorker();
    await runCheck(); // both report a heap over the limit

    const discard = chrome.tabs.discard.getMockImplementation();
    chrome.tabs.discard.mockImplementation((id) => {
      const sender = { id: "test", tab: { id: 2 }, frameId: 0, url: "http://site2.example/" };
      const report = { action: "reportTabMemory", heapMB: 20 };
      lastListener(chrome.runtime.onMessage)(report, sender, vi.fn());
      return discard(id);
    });
    await runCheck();

    expect(discardedIds()).toEqual([1]);
  });

  it("is not held up by failing tabs that keep reloading", async () => {
    const heavyId = openTabs(12);
    await startWorker();

    for (let i = 0; i < 4; i++) {
      await runCheck();
      for (let id = 1; id <= 12; id++) await loadPage(id);
    }

    expect(discardedIds()).toEqual([heavyId]);
  });

  it("tries failing tabs again in turn while they stay on the same page", async () => {
    openTabs(12);
    await startWorker();
    for (let i = 0; i < 3; i++) await runCheck();

    measurable.add(8); // e.g. site access was missing the first time
    for (let i = 0; i < 4; i++) await runCheck();

    expect(discardedIds()).toContain(8);
  });

  it("continues where it stopped when Chrome restarts the worker", async () => {
    const heavyId = openTabs(12);

    for (let i = 0; i < 4; i++) {
      await startWorker();
      await runCheck();
    }

    expect(injectedIds()).toContain(heavyId);
  });

  it("forgets tabs that were closed", async () => {
    openTabs(12);
    await startWorker();
    await runCheck();
    tabs = tabs.slice(5);
    await runCheck();

    expect(Object.keys(session[HEAP_INJECT_ATTEMPTS_KEY]).map(Number)).toEqual([6, 7, 8, 9, 10]);
  });
});
