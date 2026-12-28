import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real popup.js against a minimal DOM stub, because the behavior under
// test is which window id the page puts in the messages it sends.

const OWN = 2;

class FakeElement {
  constructor() {
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.value = "";
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  appendChild() {}
  setAttribute() {}
  getAttribute() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  addEventListener(type, fn) {
    this.listeners[type] ??= [];
    this.listeners[type].push(fn);
  }
  click() {
    return Promise.all((this.listeners.click ?? []).map((fn) => fn({ stopPropagation() {} })));
  }
}

let byId;
const el = (id) => {
  byId[id] ??= new FakeElement();
  return byId[id];
};
const sent = (command) =>
  chrome.runtime.sendMessage.mock.calls.map(([m]) => m).filter((m) => m.command === command);

async function openPage(search) {
  vi.stubGlobal("window", {
    location: { search },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    close: vi.fn(),
  });
  await import("../../src/popup/popup.js");
  await vi.waitFor(() => expect(el("unload-others").listeners.click).toBeDefined());
}

beforeEach(() => {
  vi.resetModules();
  byId = {};
  vi.stubGlobal("document", {
    documentElement: new FakeElement(),
    body: new FakeElement(),
    getElementById: el,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => new FakeElement(),
    addEventListener() {},
  });
  const event = () => ({ addListener: vi.fn() });
  chrome.tabs.onCreated = event();
  chrome.tabs.onAttached = event();
  chrome.tabs.onDetached = event();
  chrome.windows.getCurrent = vi.fn(() => Promise.resolve({ id: OWN }));
  chrome.sidePanel = { open: vi.fn(() => Promise.resolve()) };
  chrome.runtime.sendMessage.mockImplementation(({ command }) =>
    Promise.resolve(
      {
        "get-tabs-with-status": [],
        "get-sessions": [],
        "save-session": { success: true },
        "restore-session": { success: true, count: 1 },
      }[command] ?? null,
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete chrome.sidePanel;
  delete chrome.windows.getCurrent;
});

describe.each([
  ["popup", ""],
  ["side panel", "?sidepanel=1"],
])("%s sends its own window id", (_name, search) => {
  beforeEach(() => openPage(search));

  it("when it loads the tab list", () => {
    expect(sent("get-tabs-with-status")).toEqual([
      { command: "get-tabs-with-status", windowId: OWN },
    ]);
  });

  it.each([
    ["unload-current", "unload-current"],
    ["unload-others", "unload-others"],
    ["unload-right", "unload-right"],
    ["unload-left", "unload-left"],
    ["close-duplicates", "close-duplicates"],
    ["btn-save-session", "save-session"],
  ])("when #%s is clicked", async (buttonId, command) => {
    await el(buttonId).click();
    expect(sent(command)).toEqual([expect.objectContaining({ command, windowId: OWN })]);
  });

  it("when a session is restored", async () => {
    const button = { dataset: { id: "s1" } };
    const target = { closest: (selector) => (selector === ".session-restore" ? button : null) };
    await Promise.all(el("session-list").listeners.click.map((fn) => fn({ target })));
    expect(sent("restore-session")).toEqual([
      { command: "restore-session", id: "s1", mode: "open", windowId: OWN },
    ]);
  });
});

it.each([
  [{ unloaded: true }, "tabUnloaded"],
  [{ unloaded: false, reason: "pinned", title: "Tab" }, "cannotUnloadPinned"],
])("shows the toast for the unload-current result %o", async (result, key) => {
  await openPage("");
  chrome.runtime.sendMessage.mockImplementation(({ command }) =>
    Promise.resolve(command === "unload-current" ? result : null),
  );
  chrome.i18n.getMessage.mockImplementation((k) => k);
  await el("unload-current").click();
  expect(el("toast").textContent).toBe(key);
  chrome.i18n.getMessage.mockImplementation(() => "");
});

it("opens the side panel in the popup's own window", async () => {
  await openPage("");
  await el("side-panel-btn").click();
  expect(chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: OWN });
});
