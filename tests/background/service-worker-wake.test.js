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
    activate: (tabId) => lastListener(chrome.tabs.onActivated)({ tabId }),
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

    // The next event reads again and keeps the update made in the meantime
    worker.activate(1);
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
