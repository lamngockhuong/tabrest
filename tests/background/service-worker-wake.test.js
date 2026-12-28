import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALARM_NAMES, STORAGE_KEYS } from "../../src/shared/constants.js";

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

async function wakeWorker({ settings, activity }) {
  local = { [STORAGE_KEYS.TAB_ACTIVITY]: activity };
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
});
