import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALARM_NAMES, STORAGE_KEYS } from "../../src/shared/constants.js";

// One alarm drives both the RAM threshold and the per-tab JS heap limit. These
// tests run the real service worker and keep track of the alarms that exist.

const CONTENT_SCRIPT = { id: "test", tab: { id: 2 }, frameId: 0, url: "https://site2.example/" };
const OFF = { memoryThresholdPercent: 0, perTabJsHeapThresholdMB: 0 };
const RAM_ONLY = { memoryThresholdPercent: 60, perTabJsHeapThresholdMB: 0 };
const HEAP_ONLY = { memoryThresholdPercent: 0, perTabJsHeapThresholdMB: 100 };
const BOTH = { memoryThresholdPercent: 60, perTabJsHeapThresholdMB: 100 };

let alarms;
let stored;

const lastListener = (event) => event.addListener.mock.calls.at(-1)[0];
const memoryAlarm = () => alarms.get(ALARM_NAMES.MEMORY_CHECK);
const discardedIds = () => chrome.tabs.discard.mock.calls.map(([id]) => id);

async function startBrowser(settings) {
  stored = {
    unloadDelayMinutes: 0,
    autoUnloadOnStartup: false,
    minTabsBeforeAutoDiscard: 0,
    protectFormTabs: false,
    showSuspendWarning: false,
    skipWhenOffline: false,
    ...settings,
  };
  vi.resetModules();
  await import("../../src/background/service-worker.js");
  await lastListener(chrome.runtime.onStartup)();
}

// Chrome tells every listener about a change saved by the popup or options page
async function changeSettings(settings) {
  const oldValue = stored;
  stored = { ...stored, ...settings };
  const changes = { [STORAGE_KEYS.SETTINGS]: { oldValue, newValue: stored } };
  await Promise.all(
    chrome.storage.onChanged.addListener.mock.calls.map(([listener]) => listener(changes, "sync")),
  );
}

describe("memory check alarm", () => {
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

    alarms = new Map();
    chrome.alarms.create.mockImplementation((name, info) => {
      alarms.set(name, info);
    });
    chrome.alarms.clear.mockImplementation((name) => Promise.resolve(alarms.delete(name)));
    chrome.storage.sync.get.mockImplementation(() =>
      Promise.resolve({ [STORAGE_KEYS.SETTINGS]: structuredClone(stored) }),
    );

    const tabs = [1, 2, 3].map((id) => ({
      id,
      windowId: 1,
      url: `https://site${id}.example/`,
      title: `Tab ${id}`,
      active: id === 1,
      discarded: false,
      status: "complete",
    }));
    chrome.tabs.query.mockResolvedValue(tabs);
    chrome.tabs.get.mockImplementation((id) => Promise.resolve(tabs.find((t) => t.id === id)));
    chrome.tabs.discard.mockImplementation((id) => Promise.resolve(tabs.find((t) => t.id === id)));
    // RAM is nearly full, so any enabled RAM threshold is exceeded
    chrome.system.memory.getInfo.mockResolvedValue({ capacity: 100, availableCapacity: 1 });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it.each([
    ["only the RAM threshold is on", RAM_ONLY],
    ["only the heap limit is on", HEAP_ONLY],
    ["both are on", BOTH],
  ])("exists after startup when %s", async (_name, settings) => {
    await startBrowser(settings);
    expect(memoryAlarm()).toEqual({ periodInMinutes: 0.5 });
  });

  it("does not exist after startup when both are off", async () => {
    await startBrowser(OFF);
    expect(memoryAlarm()).toBeUndefined();
  });

  it.each([
    ["heap limit turned on", OFF, HEAP_ONLY, true],
    ["heap limit turned off", HEAP_ONLY, OFF, false],
    ["RAM threshold turned off, heap limit still on", BOTH, HEAP_ONLY, true],
    ["heap limit turned off, RAM threshold still on", BOTH, RAM_ONLY, true],
    ["RAM threshold turned on", OFF, RAM_ONLY, true],
    ["RAM threshold turned off", RAM_ONLY, OFF, false],
  ])("follows a change while running: %s", async (_name, before, after, exists) => {
    await startBrowser(before);
    await changeSettings(after);
    expect(memoryAlarm() !== undefined).toBe(exists);
  });

  it("with the RAM threshold off, unloads only the tab over the heap limit", async () => {
    await startBrowser(HEAP_ONLY);
    lastListener(chrome.runtime.onMessage)(
      { action: "reportTabMemory", heapMB: 150 },
      CONTENT_SCRIPT,
      vi.fn(),
    );

    // Chrome fires the alarm only if it exists
    if (memoryAlarm()) {
      const handled = lastListener(chrome.alarms.onAlarm)({ name: ALARM_NAMES.MEMORY_CHECK });
      await vi.advanceTimersByTimeAsync(5000); // discardTab waits for the favicon to settle
      await handled;
    }

    expect(discardedIds()).toEqual([2]);
  });
});
