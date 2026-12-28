import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "../../src/shared/constants.js";

// Runs the real popup.js against a minimal DOM stub and changes tabs and stats
// behind its back, the way an automatic unload does.

class FakeElement {
  constructor() {
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.value = "";
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, on = !classes.has(name)) => (on ? classes.add(name) : classes.delete(name)),
    };
  }
  appendChild() {}
  insertBefore() {}
  remove() {}
  setAttribute() {}
  getAttribute() {
    return null;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  addEventListener(type, fn) {
    this.listeners[type] ??= [];
    this.listeners[type].push(fn);
  }
}

let byId;
let root;
let tabs;
let stats;
const el = (id) => {
  byId[id] ??= new FakeElement();
  return byId[id];
};
const text = (id) => String(el(id).textContent);
const event = () => ({ addListener: vi.fn() });
const fire = (target, ...args) => {
  for (const [listener] of target.addListener.mock.calls) listener(...args);
};
const settle = () => vi.advanceTimersByTimeAsync(500);

async function openPage(search) {
  vi.stubGlobal("window", {
    location: { search },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  });
  await import("../../src/popup/popup.js");
  await settle();
}

function unload(id) {
  tabs.find((tab) => tab.id === id).discarded = true;
}

function recordStats() {
  stats = {
    totalTabsSuspended: stats.totalTabsSuspended + 1,
    totalTabsSuspendedToday: stats.totalTabsSuspendedToday + 1,
    memorySaved: stats.memorySaved + 150 * 1024 * 1024,
  };
  fire(chrome.storage.onChanged, { [STORAGE_KEYS.STATS]: { newValue: stats } }, "local");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  byId = {};
  root = new FakeElement();
  stats = { totalTabsSuspended: 5, totalTabsSuspendedToday: 1, memorySaved: 0 };
  tabs = [
    { id: 1, active: true },
    { id: 2, pinned: true },
    { id: 3, isProtected: true, protectionReason: "whitelist" },
    { id: 4, isProtected: true, protectionReason: "form" },
    { id: 5, isProtected: true, isSnoozed: true, protectionReason: "snooze" },
    { id: 6, isProtected: true, protectionReason: "whitelist", discarded: true },
    { id: 7, timeUntilUnload: 60_000 },
  ];
  vi.stubGlobal("document", {
    documentElement: root,
    body: new FakeElement(),
    getElementById: el,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () =>
      Object.assign(new FakeElement(), { content: { firstElementChild: new FakeElement() } }),
    addEventListener() {},
  });
  Object.assign(chrome.tabs, { onCreated: event(), onAttached: event() });
  chrome.windows.getCurrent = vi.fn(() => Promise.resolve({ id: 1 }));
  chrome.tabs.query.mockImplementation(({ active }) =>
    Promise.resolve(active ? [] : structuredClone(tabs)),
  );
  chrome.storage.local.get.mockImplementation((key) =>
    Promise.resolve(key === STORAGE_KEYS.STATS ? { stats } : {}),
  );
  chrome.runtime.sendMessage.mockImplementation(({ command }) =>
    Promise.resolve(
      { "get-tabs-with-status": structuredClone(tabs), "get-sessions": [], "get-stats": stats }[
        command
      ] ?? null,
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  chrome.tabs.query.mockImplementation(() => Promise.resolve([]));
  chrome.storage.local.get.mockImplementation(() => Promise.resolve({}));
  delete chrome.windows.getCurrent;
});

describe.each([
  ["popup", ""],
  ["side panel", "?sidepanel=1"],
])("%s", (_name, search) => {
  beforeEach(() => openPage(search));

  it("shows the number of tabs in the Protected filter as PROTECTED", () => {
    expect(text("filter-count-protected")).toBe("3");
    expect(text("stat-protected")).toBe("3");
  });

  it("updates the Stats card and the saved memory when an unload is recorded", async () => {
    expect(text("stat-today")).toBe("1");
    unload(7);
    recordStats();
    await settle();
    expect(text("stat-today")).toBe("2");
    expect(text("stat-all-time")).toBe("6");
    expect(text("stat-saved")).toBe("~150 MB");
    expect(text("stat-sleeping")).toBe("2");
  });
});

describe("side panel", () => {
  beforeEach(() => openPage("?sidepanel=1"));

  // With Track statistics off, the tab event is the only sign of an unload
  it("updates the sleeping number when a tab is unloaded without statistics", async () => {
    expect(text("stat-sleeping")).toBe("1");
    unload(7);
    fire(chrome.tabs.onUpdated, 7, { discarded: true });
    await settle();
    expect(text("stat-sleeping")).toBe("2");
  });

  it("updates the sleeping number when a sleeping tab is closed", async () => {
    tabs = tabs.filter((tab) => tab.id !== 6);
    fire(chrome.tabs.onRemoved, 6);
    await settle();
    expect(text("stat-sleeping")).toBe("0");
  });
});

it.each([
  ["?sidepanel=1", true],
  ["", false],
])("marks the page as a side panel for the stylesheet: %s", async (search, expected) => {
  await openPage(search);
  expect(root.classList.contains("side-panel")).toBe(expected);
});
