import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALARM_NAMES,
  FORM_MODIFIED_KEY,
  SCROLL_POSITIONS_KEY,
  SNOOZE_KEY,
  STORAGE_KEYS,
} from "../../src/shared/constants.js";

// Chrome stops an idle service worker and starts it again for the next event,
// without firing onStartup or onInstalled. These tests import the real
// service-worker.js with empty module state and fire only the waking event.

const MINUTE = 60 * 1000;
const POPUP = { id: "test", url: "chrome-extension://test/src/popup/popup.html" };

const baseSettings = {
  unloadDelayMinutes: 0,
  memoryThresholdPercent: 0,
  perTabJsHeapThresholdMB: 0,
  minTabsBeforeAutoDiscard: 0,
  powerMode: "normal",
  onlyDiscardWhenIdle: false,
  skipWhenOffline: false,
  protectFormTabs: false,
  showSuspendWarning: false,
  autoUnloadOnStartup: false,
  whitelist: [],
  blacklist: [],
};

let tabs;
let local;

// Backs a storage area mock with a plain object
function backStorage(area, data) {
  area.get.mockImplementation((keys) => {
    const names =
      typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(data);
    return Promise.resolve(
      structuredClone(Object.fromEntries(names.filter((k) => k in data).map((k) => [k, data[k]]))),
    );
  });
  area.set.mockImplementation((items) => {
    Object.assign(data, structuredClone(items));
    return Promise.resolve();
  });
}

const lastListener = (event) => event.addListener.mock.calls.at(-1)[0];

async function wakeWorker({ settings, activity = {}, stored = {} }) {
  local = { [STORAGE_KEYS.TAB_ACTIVITY]: activity, ...structuredClone(stored) };
  backStorage(chrome.storage.local, local);
  backStorage(chrome.storage.session, {});
  backStorage(chrome.storage.sync, {
    [STORAGE_KEYS.SETTINGS]: { ...baseSettings, ...settings },
  });
  vi.resetModules();
  await import("../../src/background/service-worker.js");
  return {
    // discardTab waits for the favicon to settle, so run the timers too
    alarm: async (name) => {
      const handled = lastListener(chrome.alarms.onAlarm)({ name });
      await vi.advanceTimersByTimeAsync(5000);
      await handled;
    },
    activate: (tabId, windowId = 1) => {
      for (const tab of tabs) if (tab.windowId === windowId) tab.active = tab.id === tabId;
      lastListener(chrome.tabs.onActivated)({ tabId, windowId });
    },
    update: (tabId, changeInfo) =>
      lastListener(chrome.tabs.onUpdated)(
        tabId,
        changeInfo,
        tabs.find((t) => t.id === tabId),
      ),
    close: (tabId) => lastListener(chrome.tabs.onRemoved)(tabId),
    // Chrome reports the new id first and does not fire onRemoved for the old one
    replace: (newId, oldId) => {
      const tab = tabs.find((t) => t.id === oldId);
      if (tab) Object.assign(tab, { id: newId, discarded: true });
      for (const [listener] of chrome.tabs.onReplaced.addListener.mock.calls) {
        listener(newId, oldId);
      }
    },
    startup: async () => {
      const handled = lastListener(chrome.runtime.onStartup)();
      await vi.advanceTimersByTimeAsync(5000);
      await handled;
    },
    send: (message) =>
      new Promise((resolve) => {
        lastListener(chrome.runtime.onMessage)(message, POPUP, resolve);
      }),
  };
}

const discardedIds = () => chrome.tabs.discard.mock.calls.map(([id]) => id);
const savedActivity = () => local[STORAGE_KEYS.TAB_ACTIVITY];

describe("service worker woken without onStartup/onInstalled", () => {
  let now;

  beforeEach(() => {
    vi.useFakeTimers();
    now = Date.now();

    const listener = () => ({ addListener: vi.fn() });
    chrome.action.onClicked = listener();
    chrome.action.setBadgeText = vi.fn();
    chrome.action.setPopup = vi.fn();
    chrome.action.setBadgeBackgroundColor = vi.fn();
    chrome.runtime.onStartup = listener();
    chrome.runtime.onInstalled = listener();
    chrome.contextMenus = { onClicked: listener() };
    chrome.commands = { onCommand: listener() };

    tabs = [1, 2, 3, 4].map((id) => ({
      id,
      windowId: 1,
      url: `https://site${id}.example/`,
      title: `Tab ${id}`,
      active: id === 1,
      discarded: false,
      status: "complete",
    }));
    chrome.tabs.query.mockImplementation(() => Promise.resolve(tabs));
    chrome.tabs.get.mockImplementation((id) => {
      const tab = tabs.find((t) => t.id === id);
      return tab ? Promise.resolve(tab) : Promise.reject(new Error("No tab"));
    });
    chrome.tabs.discard.mockImplementation((id) => {
      const tab = tabs.find((t) => t.id === id);
      tab.discarded = true;
      return Promise.resolve(tab);
    });
    chrome.system.memory.getInfo.mockResolvedValue({ capacity: 100, availableCapacity: 13 });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("timer alarm unloads tabs past the delay and keeps recent ones", async () => {
    const worker = await wakeWorker({
      settings: { unloadDelayMinutes: 5, powerMode: "battery-saver" },
      activity: { 1: now, 2: now - 4 * MINUTE, 3: now - 3 * MINUTE, 4: now - MINUTE },
    });

    await worker.alarm(ALARM_NAMES.TAB_CHECK);

    expect(discardedIds()).toEqual([2, 3]);
  });

  it("timer alarm unloads a blacklisted tab before the delay", async () => {
    const worker = await wakeWorker({
      settings: { unloadDelayMinutes: 60, blacklist: ["site3.example"] },
      activity: { 1: now, 2: now - MINUTE, 3: now - MINUTE, 4: now - MINUTE },
    });

    await worker.alarm(ALARM_NAMES.TAB_CHECK);

    expect(discardedIds()).toEqual([3]);
  });

  it("memory alarm unloads tabs over the RAM threshold, oldest first", async () => {
    const worker = await wakeWorker({
      settings: { memoryThresholdPercent: 60 },
      activity: { 1: now, 2: now - MINUTE, 3: now - 3 * MINUTE, 4: now - 2 * MINUTE },
    });

    await worker.alarm(ALARM_NAMES.MEMORY_CHECK);

    expect(discardedIds()).toEqual([3, 4, 2]);
  });

  it("a tab event that wakes the worker keeps the saved times of the other tabs", async () => {
    const worker = await wakeWorker({
      settings: { unloadDelayMinutes: 30 },
      activity: { 1: now - 9 * MINUTE, 2: now - 8 * MINUTE, 3: now - 7 * MINUTE },
    });

    worker.activate(2);
    worker.close(3);
    await vi.advanceTimersByTimeAsync(1100);

    expect(savedActivity()).toEqual({ 1: now - 9 * MINUTE, 2: now });
  });

  it("does not overwrite the saved times when they cannot be read", async () => {
    const activity = { 1: now - 9 * MINUTE, 2: now - 8 * MINUTE };
    const worker = await wakeWorker({ settings: { unloadDelayMinutes: 30 }, activity });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const readStorage = chrome.storage.local.get.getMockImplementation();
    chrome.storage.local.get.mockImplementation(() => Promise.reject(new Error("read failed")));

    worker.activate(2);
    await vi.advanceTimersByTimeAsync(1100);
    expect(savedActivity()).toEqual(activity);
    chrome.storage.local.get.mockImplementation(readStorage);

    // The next event, in another window, reads again and keeps the earlier update
    worker.activate(1, 2);
    await vi.advanceTimersByTimeAsync(1100);
    expect(savedActivity()).toEqual({ 1: now + 1100, 2: now });
  });

  it("popup shows the remaining time from the saved activity", async () => {
    const worker = await wakeWorker({
      settings: { unloadDelayMinutes: 30 },
      activity: { 1: now, 2: now - 10 * MINUTE },
    });

    const result = await worker.send({ command: "get-tabs-with-status" });

    expect(result.find((t) => t.id === 2).timeUntilUnload).toBe(20 * MINUTE);
  });

  it.each([
    ["battery-saver", 2.5],
    ["normal", 5],
    ["performance", 10],
  ])("popup countdown matches the real delay in %s mode", async (powerMode, minutes) => {
    const worker = await wakeWorker({
      settings: { unloadDelayMinutes: 5, powerMode },
      activity: { 1: now, 2: now },
    });
    const result = await worker.send({ command: "get-tabs-with-status" });
    const left = result.find((t) => t.id === 2).timeUntilUnload;
    expect(left).toBe(minutes * MINUTE);

    vi.setSystemTime(now + left - 1000);
    await worker.alarm(ALARM_NAMES.TAB_CHECK);
    expect(discardedIds()).not.toContain(2);
    vi.setSystemTime(now + left + 1000);
    await worker.alarm(ALARM_NAMES.TAB_CHECK);
    expect(discardedIds()).toContain(2);
  });

  describe("inactivity counts from leaving a tab", () => {
    const settings = { unloadDelayMinutes: 5 };
    const wait = (ms) => vi.advanceTimersByTimeAsync(ms);

    // Tab 1 is open since startup and has been read for 10 minutes
    async function readTab1(options = {}) {
      const worker = await wakeWorker({ settings, ...options });
      await worker.startup();
      await wait(10 * MINUTE);
      return worker;
    }

    // Chrome stops the worker: only storage is left when the next event wakes it
    async function restartWorker(options = {}) {
      const time = Date.now();
      vi.clearAllTimers(); // Also sets the fake clock back
      vi.setSystemTime(time);
      chrome.tabs.onReplaced.addListener.mockClear();
      return wakeWorker({ settings, activity: savedActivity(), stored: local, ...options });
    }

    async function unloadedByTimer(worker) {
      chrome.tabs.discard.mockClear();
      await worker.alarm(ALARM_NAMES.TAB_CHECK);
      return discardedIds();
    }

    for (const restarted of [false, true]) {
      it(`keeps a tab read for longer than the delay, ${restarted ? "the switch wakes the worker" : "worker running"}`, async () => {
        let worker = await readTab1();
        if (restarted) worker = await restartWorker();

        worker.activate(2);
        await wait(MINUTE);
        expect(await unloadedByTimer(worker)).toEqual([3, 4]);

        await wait(4 * MINUTE);
        expect(await unloadedByTimer(worker)).toEqual([1]);
      });
    }

    it("the RAM check takes the tab left last after the ones unused for longer", async () => {
      const ram = { ...settings, memoryThresholdPercent: 60 };
      const activity = { 1: now - 9 * MINUTE, 3: now - 8 * MINUTE, 4: now - 7 * MINUTE };
      let worker = await readTab1({ settings: ram, activity });
      worker = await restartWorker({ settings: ram });

      worker.activate(2);
      await worker.alarm(ALARM_NAMES.MEMORY_CHECK);

      expect(discardedIds()).toEqual([3, 4, 1]);
    });

    it("the popup countdown starts at the full delay when the tab is left", async () => {
      await readTab1();
      const worker = await restartWorker();

      worker.activate(2);
      await wait(2 * MINUTE);

      const result = await worker.send({ command: "get-tabs-with-status" });
      expect(result.find((t) => t.id === 1).timeUntilUnload).toBe(3 * MINUTE);
    });

    it("tracks the open tab of each window separately", async () => {
      Object.assign(tabs[2], { windowId: 2, active: true });
      Object.assign(tabs[3], { windowId: 2 });
      await readTab1();
      let worker = await restartWorker();

      worker.activate(4, 2);
      await wait(2 * MINUTE);
      worker = await restartWorker();
      worker.activate(2, 1);
      await wait(1100);

      const start = now + 5000; // startup() runs the timers for 5 seconds
      expect(savedActivity()[3]).toBe(start + 10 * MINUTE);
      expect(savedActivity()[1]).toBe(start + 12 * MINUTE);
    });

    it("counts from the move when the open tab goes to another window in the background", async () => {
      Object.assign(tabs[2], { windowId: 2, active: true });
      await readTab1();
      const worker = await restartWorker();

      Object.assign(tabs[0], { windowId: 2, active: false });
      for (const [listener] of chrome.tabs.onDetached.addListener.mock.calls) {
        listener(1, { oldWindowId: 1, oldPosition: 0 });
      }
      await wait(MINUTE);

      expect(await unloadedByTimer(worker)).not.toContain(1);
    });

    for (const order of ["activate first", "close first"]) {
      it(`closing the open tab leaves no entry and tracks the next one, ${order}`, async () => {
        await readTab1();
        let worker = await restartWorker();

        tabs.shift();
        if (order === "close first") worker.close(1);
        worker.activate(2);
        if (order === "activate first") worker.close(1);
        await wait(1100);
        expect(savedActivity()).not.toHaveProperty("1");

        await wait(10 * MINUTE);
        worker = await restartWorker();
        worker.activate(3);
        await wait(MINUTE);
        expect(await unloadedByTimer(worker)).toEqual([4]);
      });
    }

    it("follows the open tab when Chrome changes its id", async () => {
      await readTab1();
      let worker = await restartWorker();
      worker.replace(10, 1);
      tabs[0].discarded = false;
      await wait(10 * MINUTE);

      worker = await restartWorker();
      worker.activate(2);
      await wait(MINUTE);

      expect(await unloadedByTimer(worker)).toEqual([3, 4]);
    });

    it("a page loading in the background does not restart the time", async () => {
      const worker = await readTab1();

      worker.update(3, { status: "loading", url: "https://site3.example/next" });
      worker.update(3, { status: "complete" });
      await wait(MINUTE);

      expect(await unloadedByTimer(worker)).toContain(3);
    });

    // Chrome reports discarded: false only when an unloaded tab loads again
    for (const restarted of [false, true]) {
      it(`an unloaded tab reloaded in the background gets the full delay, ${restarted ? "the reload wakes the worker" : "worker running"}`, async () => {
        let worker = await readTab1();
        tabs[2].discarded = true;
        if (restarted) worker = await restartWorker();

        tabs[2].discarded = false;
        worker.update(3, { discarded: false, status: "loading" });
        worker.update(3, { status: "loading", url: "https://site3.example/" });
        worker.update(3, { status: "complete" });
        const result = await worker.send({ command: "get-tabs-with-status" });
        expect(result.find((t) => t.id === 3).timeUntilUnload).toBe(5 * MINUTE);
        expect(await unloadedByTimer(worker)).toEqual([2, 4]);

        // The page reloading itself afterwards does not keep it in memory
        await wait(4 * MINUTE);
        worker.update(3, { status: "loading" });
        worker.update(3, { status: "complete" });
        await wait(MINUTE);
        expect(await unloadedByTimer(worker)).toEqual([3]);
      });
    }

    // After a browser restart Chrome leaves tabs unloaded without discarding them,
    // and reports only the loading status when one of them loads
    it("a restored tab that was never loaded counts from its first load", async () => {
      tabs[2].status = "unloaded";
      await readTab1();
      const worker = await restartWorker();
      const countdown = async () =>
        (await worker.send({ command: "get-tabs-with-status" })).find((t) => t.id === 3)
          .timeUntilUnload;
      expect(await countdown()).toBeNull();

      worker.update(3, { status: "loading", url: "https://site3.example/" });
      tabs[2].status = "complete";
      worker.update(3, { status: "complete" });
      expect(await countdown()).toBe(5 * MINUTE);
      expect(await unloadedByTimer(worker)).toEqual([2, 4]);

      await wait(5 * MINUTE);
      expect(await unloadedByTimer(worker)).toEqual([3]);
    });

    it("never-loaded tabs do not count toward the minimum number of inactive tabs", async () => {
      tabs[2].status = "unloaded";
      const worker = await readTab1({ settings: { ...settings, minTabsBeforeAutoDiscard: 2 } });

      expect(await unloadedByTimer(worker)).toEqual([]);
    });

    it("an old time saved for a never-loaded tab is dropped at startup", async () => {
      tabs[2].status = "unloaded";
      const worker = await readTab1({ activity: { 3: now - 60 * MINUTE } });

      tabs[2].status = "complete";
      worker.update(3, { status: "complete" });

      expect(await unloadedByTimer(worker)).toEqual([2, 4]);
    });

    it("a tab opened in the background and never visited counts from opening", async () => {
      const worker = await readTab1();
      tabs.push({ ...tabs[1], id: 5, active: false });

      worker.update(5, { status: "complete" });
      await wait(4 * MINUTE);
      worker.update(5, { status: "complete" });
      expect(await unloadedByTimer(worker)).not.toContain(5);

      await wait(MINUTE);
      expect(await unloadedByTimer(worker)).toContain(5);
    });

    it("a tab left while the RAM check is running goes to the end of its order", async () => {
      const at = (minutes) => now - minutes * MINUTE;
      tabs.push({ ...tabs[1], id: 5 });
      const worker = await wakeWorker({
        settings: { memoryThresholdPercent: 60 },
        activity: { 1: at(10), 2: at(20), 3: at(8), 4: at(7), 5: at(6) },
        stored: { [STORAGE_KEYS.ACTIVE_TABS]: { 1: 1 } },
      });
      const discard = chrome.tabs.discard.getMockImplementation();
      chrome.tabs.discard.mockImplementationOnce((id) => {
        worker.activate(5);
        return discard(id);
      });

      await worker.alarm(ALARM_NAMES.MEMORY_CHECK);

      expect(discardedIds()).toEqual([2, 3, 4]);
    });

    it("moving a background tab to another window does not restart its time", async () => {
      await readTab1();
      const worker = await restartWorker();

      for (const [listener] of chrome.tabs.onDetached.addListener.mock.calls) {
        listener(3, { oldWindowId: 1, oldPosition: 2 });
      }

      expect(await unloadedByTimer(worker)).toContain(3);
    });

    it("a tab left while a check is running is not unloaded by that check", async () => {
      const worker = await readTab1({ settings });
      const discard = chrome.tabs.discard.getMockImplementation();
      // The user visits tab 4 and goes back while tab 2 is being unloaded
      chrome.tabs.discard.mockImplementationOnce((id) => {
        worker.activate(4);
        worker.activate(1);
        return discard(id);
      });

      expect(await unloadedByTimer(worker)).toEqual([2, 3]);
    });
  });

  // Unloading a tab can give it a new id (chrome.tabs.onReplaced)
  describe("when unloading gives a tab a new id", () => {
    const settle = () => vi.advanceTimersByTimeAsync(1100);
    const position = (id) => ({ x: 0, y: 500, url: `https://site${id}.example/`, savedAt: 1 });

    it("keeps the tab snoozed", async () => {
      const until = now + 60 * MINUTE;
      const worker = await wakeWorker({
        stored: { [SNOOZE_KEY]: { tabs: { 2: { until } }, domains: {} } },
      });

      worker.replace(20, 2);
      await settle();

      expect(local[SNOOZE_KEY].tabs).toEqual({ 20: { until } });
      const result = await worker.send({ command: "get-tabs-with-status" });
      expect(result.find((t) => t.id === 20).isSnoozed).toBe(true);
    });

    it("keeps every snooze when many tabs are replaced at once", async () => {
      const until = now + 60 * MINUTE;
      const worker = await wakeWorker({
        stored: {
          [SNOOZE_KEY]: { tabs: { 2: { until }, 3: { until }, 4: { until: -1 } }, domains: {} },
        },
      });

      worker.replace(20, 2);
      worker.replace(30, 3);
      worker.replace(40, 4);
      await settle();

      expect(local[SNOOZE_KEY].tabs).toEqual({
        20: { until },
        30: { until },
        40: { until: -1 },
      });
    });

    it("moves the saved activity time when the event itself woke the worker", async () => {
      const worker = await wakeWorker({
        activity: { 1: now - MINUTE, 2: now - 8 * MINUTE },
      });

      worker.replace(20, 2);
      await settle();

      expect(savedActivity()).toEqual({ 1: now - MINUTE, 20: now - 8 * MINUTE });
    });

    it("follows a tab replaced twice, then forgets it when it closes", async () => {
      const activity = { 1: now - MINUTE, 2: now - 8 * MINUTE };
      const worker = await wakeWorker({ activity });

      worker.replace(20, 2);
      worker.replace(21, 20);
      await settle();
      expect(savedActivity()).toEqual({ 1: now - MINUTE, 21: now - 8 * MINUTE });

      worker.close(21);
      await settle();
      expect(savedActivity()).toEqual({ 1: now - MINUTE });
    });

    it("keeps the moved data when the old id is also reported as removed", async () => {
      const until = now + 60 * MINUTE;
      const worker = await wakeWorker({
        activity: { 2: now - 8 * MINUTE },
        stored: {
          [SNOOZE_KEY]: { tabs: { 2: { until } }, domains: {} },
          [SCROLL_POSITIONS_KEY]: { 2: position(2) },
        },
      });

      worker.replace(20, 2);
      worker.close(2);
      await settle();

      expect(savedActivity()).toEqual({ 20: now - 8 * MINUTE });
      expect(local[SNOOZE_KEY].tabs).toEqual({ 20: { until } });
      expect(local[SCROLL_POSITIONS_KEY]).toEqual({ 20: position(2) });
    });

    it("startup cleanup keeps data moved while it was running", async () => {
      const worker = await wakeWorker({
        activity: { 1: now, 2: now - 8 * MINUTE },
        stored: { [SCROLL_POSITIONS_KEY]: { 2: position(2) } },
      });
      // Chrome answers the first query, then replaces the tab
      chrome.tabs.query.mockImplementationOnce(() => {
        const before = structuredClone(tabs);
        return Promise.resolve(before).then((result) => {
          worker.replace(20, 2);
          return result;
        });
      });

      await worker.startup();
      await settle();

      expect(savedActivity()[20]).toBe(now - 8 * MINUTE);
      expect(savedActivity()[2]).toBeUndefined();
      expect(local[SCROLL_POSITIONS_KEY]).toEqual({ 20: position(2) });
    });

    it("drops the form flag, which belongs to the destroyed document", async () => {
      const worker = await wakeWorker({ stored: { [FORM_MODIFIED_KEY]: { 2: "doc", 3: "doc3" } } });

      worker.replace(20, 2);
      await settle();

      expect(local[FORM_MODIFIED_KEY]).toEqual({ 3: "doc3" });
    });
  });

  describe("leftover scroll positions", () => {
    it("startup removes entries of tabs that are gone, with their URLs", async () => {
      const kept = { x: 0, y: 5, url: "https://site2.example/", savedAt: 1 };
      const worker = await wakeWorker({
        stored: {
          [SCROLL_POSITIONS_KEY]: {
            2: kept,
            3: { ...kept, url: "https://elsewhere.example/" },
            77: { ...kept, url: "https://gone.example/private" },
          },
        },
      });

      await worker.startup();

      expect(local[SCROLL_POSITIONS_KEY]).toEqual({ 2: kept });
    });

    it("the periodic cleanup removes the entry of a tab that shows another URL", async () => {
      const worker = await wakeWorker({
        stored: {
          [SCROLL_POSITIONS_KEY]: { 2: { x: 0, y: 5, url: "https://old.example/", savedAt: 1 } },
        },
      });

      await worker.alarm(ALARM_NAMES.SNOOZE_CLEANUP);

      expect(local[SCROLL_POSITIONS_KEY]).toEqual({});
    });

    it("closing a tab removes its entry", async () => {
      const worker = await wakeWorker({
        stored: {
          [SCROLL_POSITIONS_KEY]: { 2: { x: 0, y: 5, url: "https://site2.example/", savedAt: 1 } },
        },
      });

      worker.close(2);
      await vi.advanceTimersByTimeAsync(1100);

      expect(local[SCROLL_POSITIONS_KEY]).toEqual({});
    });
  });
});
