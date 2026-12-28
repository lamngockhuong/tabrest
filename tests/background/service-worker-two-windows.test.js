import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "../../src/shared/constants.js";

// Runs the real service-worker.js with two windows open. Chrome's guess for
// "current window" in the worker is GUESSED, while the user acts in OWN: the
// state seen after Chrome restores several windows on restart.

const GUESSED = 1;
const OWN = 2;
const POPUP = { id: "test", url: "chrome-extension://test/src/popup/popup.html" };

let tabs;
let local;
let sync;
let listeners;

function backStorage(area, read) {
  area.get.mockImplementation((keys) => {
    const data = read();
    const names =
      typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(data);
    return Promise.resolve(
      structuredClone(Object.fromEntries(names.filter((k) => k in data).map((k) => [k, data[k]]))),
    );
  });
  area.set.mockImplementation((items) => {
    Object.assign(read(), structuredClone(items));
    return Promise.resolve();
  });
}

// Four tabs per window (11-14 and 21-24). The third is active and the fourth
// is a duplicate of the first.
const windowTabs = (windowId) =>
  [1, 2, 3, 4].map((n, index) => ({
    id: windowId * 10 + n,
    windowId,
    index,
    url: `https://w${windowId}-site${n === 4 ? 1 : n}.example/`,
    title: `Window ${windowId} tab ${n}`,
    active: n === 3,
    pinned: false,
    discarded: false,
    status: "complete",
  }));

beforeAll(async () => {
  const listener = () => ({ addListener: vi.fn() });
  chrome.action.onClicked = listener();
  chrome.action.setPopup = vi.fn();
  chrome.action.setBadgeText = vi.fn();
  chrome.action.setBadgeBackgroundColor = vi.fn();
  chrome.runtime.onStartup = listener();
  chrome.runtime.onInstalled = listener();
  chrome.contextMenus = { onClicked: listener() };
  chrome.commands = { onCommand: listener() };

  await import("../../src/background/service-worker.js");
  // Kept here because beforeEach clears the mocks
  const last = (event) => event.addListener.mock.calls.at(-1)[0];
  listeners = {
    icon: last(chrome.action.onClicked),
    menu: last(chrome.contextMenus.onClicked),
    shortcut: last(chrome.commands.onCommand),
    message: last(chrome.runtime.onMessage),
    storage: chrome.storage.onChanged.addListener.mock.calls.map(([fn]) => fn),
  };
});

beforeEach(() => {
  tabs = [...windowTabs(GUESSED), ...windowTabs(OWN)];
  local = {};
  setSettings({});
  backStorage(chrome.storage.local, () => local);
  backStorage(chrome.storage.session, () => ({}));
  backStorage(chrome.storage.sync, () => sync);

  chrome.tabs.query.mockImplementation(({ currentWindow, windowId, active }) =>
    Promise.resolve(
      tabs.filter(
        (t) =>
          (!currentWindow || t.windowId === GUESSED) &&
          (windowId === undefined || t.windowId === windowId) &&
          (active === undefined || t.active === active),
      ),
    ),
  );
  chrome.tabs.get.mockImplementation((id) => Promise.resolve(tabs.find((t) => t.id === id)));
  chrome.tabs.update.mockImplementation((id) => {
    const target = tabs.find((t) => t.id === id);
    for (const t of tabs) if (t.windowId === target.windowId) t.active = t === target;
    return Promise.resolve(target);
  });
});

function setSettings(patch) {
  sync = {
    [STORAGE_KEYS.SETTINGS]: {
      protectFormTabs: false,
      showFaviconIndicator: false,
      whitelist: [],
      ...patch,
    },
  };
  // Drop the settings cached by storage.js
  for (const fn of listeners.storage) fn({ [STORAGE_KEYS.SETTINGS]: {} }, "sync");
}

const discardedIds = () => chrome.tabs.discard.mock.calls.map(([id]) => id);
const activeTab = (windowId) => tabs.find((t) => t.windowId === windowId && t.active);
function expectUntouched(before) {
  expect(chrome.tabs.update).not.toHaveBeenCalled();
  expect(chrome.tabs.discard).not.toHaveBeenCalled();
  expect(tabs).toEqual(before);
}
const send = (message) =>
  new Promise((resolve) => {
    listeners.message(message, POPUP, resolve);
  });

describe("popup commands act on the window id the popup sends", () => {
  it("lists only that window's tabs", async () => {
    const list = await send({ command: "get-tabs-with-status", windowId: OWN });
    expect(list.map((t) => t.id)).toEqual([21, 22, 23, 24]);
  });

  it.each([
    ["unload-current", [23]],
    ["unload-others", [21, 22, 24]],
    ["unload-right", [24]],
    ["unload-left", [21, 22]],
  ])("%s discards only that window's tabs", async (command, expected) => {
    await send({ command, windowId: OWN });
    expect(discardedIds()).toEqual(expected);
    expect(activeTab(GUESSED).id).toBe(13);
  });

  it("unload-current reports success", async () => {
    await expect(send({ command: "unload-current", windowId: OWN })).resolves.toEqual({
      unloaded: true,
    });
  });

  it("unload-current keeps a protected tab open and returns the reason", async () => {
    activeTab(OWN).pinned = true;
    const before = structuredClone(tabs);
    await expect(send({ command: "unload-current", windowId: OWN })).resolves.toEqual({
      unloaded: false,
      reason: "pinned",
      title: "Window 2 tab 3",
    });
    expectUntouched(before);
    expect(chrome.notifications.create).not.toHaveBeenCalled();
  });

  it("close-duplicates closes only that window's duplicates", async () => {
    await expect(send({ command: "close-duplicates", windowId: OWN })).resolves.toEqual({
      closed: 1,
    });
    expect(chrome.tabs.remove).toHaveBeenCalledExactlyOnceWith([24]);
  });

  it("save-session saves only that window's tabs", async () => {
    const { session } = await send({ command: "save-session", name: "Mine", windowId: OWN });
    expect(session.tabs).toHaveLength(4);
    expect(session.tabs.every((t) => t.url.startsWith("https://w2-"))).toBe(true);
  });
});

describe("shortcuts, menus and the toolbar icon act on the event's window", () => {
  const commands = [
    ["unload-current", [23]],
    ["unload-others", [21, 22, 24]],
    ["unload-right", [24]],
    ["unload-left", [21, 22]],
  ];

  it.each(commands)("shortcut %s", async (command, expected) => {
    await listeners.shortcut(command, activeTab(OWN));
    expect(discardedIds()).toEqual(expected);
  });

  it.each([
    ["unload-tab", [23]],
    ...commands.slice(1),
    ["action-unload-current", [23]],
    ["action-unload-others", [21, 22, 24]],
  ])("menu item %s", async (menuItemId, expected) => {
    await listeners.menu({ menuItemId }, activeTab(OWN));
    expect(discardedIds()).toEqual(expected);
  });

  it("menu item action-never-unload-site whitelists the site of that window", async () => {
    await listeners.menu({ menuItemId: "action-never-unload-site" }, activeTab(OWN));
    expect(sync[STORAGE_KEYS.SETTINGS].whitelist).toEqual(["w2-site3.example"]);
  });

  it.each([
    ["discard-current", [23]],
    ["discard-others", [21, 22, 24]],
  ])("toolbar icon %s", async (toolbarClickAction, expected) => {
    setSettings({ toolbarClickAction });
    await listeners.icon(activeTab(OWN));
    expect(discardedIds()).toEqual(expected);
  });

  it.each([
    ["shortcut", () => listeners.shortcut("unload-current", activeTab(OWN))],
    ["page menu", () => listeners.menu({ menuItemId: "unload-tab" }, activeTab(OWN))],
    ["icon menu", () => listeners.menu({ menuItemId: "action-unload-current" }, activeTab(OWN))],
    ["toolbar icon", () => listeners.icon(activeTab(OWN))],
  ])("%s keeps a protected tab open and notifies about it", async (_name, unloadCurrent) => {
    setSettings({ toolbarClickAction: "discard-current" });
    activeTab(OWN).pinned = true;
    const before = structuredClone(tabs);
    await unloadCurrent();
    expectUntouched(before);
    expect(chrome.i18n.getMessage).toHaveBeenCalledWith("cannotUnloadPinned", undefined);
    expect(chrome.notifications.create).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.objectContaining({ message: "Window 2 tab 3" }),
    );
  });

  it("shortcut ignores protection of the other window's tab", async () => {
    activeTab(GUESSED).pinned = true;
    await listeners.shortcut("unload-current", activeTab(OWN));
    expect(discardedIds()).toEqual([23]);
    expect(chrome.notifications.create).not.toHaveBeenCalled();
  });

  it("falls back to Chrome's current window when the event has no tab", async () => {
    await listeners.shortcut("unload-others", undefined);
    expect(discardedIds()).toEqual([11, 12, 14]);
  });
});
