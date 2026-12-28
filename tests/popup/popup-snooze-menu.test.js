import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real popup.js against a small DOM stub with fixed rectangles. The
// tab list is a scroll container, so a menu placed inside it gets cut off; the
// behavior under test is that the menu is placed against the viewport instead.

const VIEW = { width: 350, height: 500 };
const MENU = { width: 90, height: 123 };
const BUTTON_HEIGHT = 23;

class FakeElement {
  constructor() {
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.value = "";
    const classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, on = !classes.has(n)) => (on ? classes.add(n) : classes.delete(n)),
    };
  }
  appendChild() {}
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
  addEventListener(type, fn, options) {
    this.listeners[type] ??= [];
    this.listeners[type].push({ fn, capture: options === true || options?.capture === true });
  }
  fire(type, event = {}) {
    return Promise.all((this.listeners[type] ?? []).map(({ fn }) => fn(event)));
  }
}

const rect = (top, height, left = 0, width = VIEW.width) => ({
  top,
  bottom: top + height,
  left,
  right: left + width,
  width,
  height,
});

let byId;
let doc;
let win;
let list;
let button;
let menu;
let dropdown;
let buttonTop;
let listRect;

const isOpen = () => dropdown.classList.contains("open");
const pressSnooze = () => {
  const matches = { ".tab-item": {}, ".tab-snooze-btn": button, ".snooze-dropdown": dropdown };
  const target = { closest: (selector) => matches[selector] ?? null };
  return list.fire("click", { target, stopPropagation() {} });
};

beforeEach(async () => {
  vi.resetModules();
  byId = {};
  const el = (id) => {
    byId[id] ??= new FakeElement();
    return byId[id];
  };

  button = new FakeElement();
  menu = new FakeElement();
  dropdown = new FakeElement();
  list = el("tab-list");
  button.closest = () => dropdown;
  button.getBoundingClientRect = () => rect(buttonTop, BUTTON_HEIGHT, 225, 22);
  // Like display: none, a closed menu has no size.
  Object.defineProperties(menu, {
    offsetWidth: { get: () => (isOpen() ? MENU.width : 0) },
    offsetHeight: { get: () => (isOpen() ? MENU.height : 0) },
  });
  dropdown.querySelector = (selector) => (selector === ".snooze-menu" ? menu : button);
  list.getBoundingClientRect = () => listRect;

  doc = Object.assign(new FakeElement(), {
    documentElement: new FakeElement(),
    body: new FakeElement(),
    getElementById: el,
    querySelector: (s) => (s === ".snooze-dropdown.open" && isOpen() ? dropdown : null),
    querySelectorAll: (s) => (s === ".snooze-dropdown.open" && isOpen() ? [dropdown] : []),
    createElement: () => new FakeElement(),
  });
  win = Object.assign(new FakeElement(), {
    location: { search: "?sidepanel=1" },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    innerWidth: VIEW.width,
    innerHeight: VIEW.height,
  });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
  chrome.windows.getCurrent = vi.fn(() => Promise.resolve({ id: 1 }));
  const event = () => ({ addListener: vi.fn() });
  chrome.tabs.onCreated = event();
  chrome.tabs.onAttached = event();
  chrome.tabGroups = {
    query: vi.fn(() => Promise.resolve([])),
    onCreated: event(),
    onUpdated: event(),
    onRemoved: event(),
  };

  await import("../../src/popup/popup.js");
  await vi.waitFor(() => expect(chrome.tabGroups.onCreated.addListener).toHaveBeenCalled());
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete chrome.windows.getCurrent;
  delete chrome.tabGroups;
});

function expectWholeMenuBesideButton() {
  const top = Number.parseFloat(menu.style.top);
  const left = Number.parseFloat(menu.style.left);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top + MENU.height).toBeLessThanOrEqual(VIEW.height);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left + MENU.width).toBeLessThanOrEqual(VIEW.width);
  const coversButton = top < buttonTop + BUTTON_HEIGHT && top + MENU.height > buttonTop;
  expect(coversButton).toBe(false);
}

describe("snooze menu placement", () => {
  it.each([
    ["the first row", 260, rect(250, 200)],
    ["a middle row", 340, rect(250, 200)],
    ["the last row", 420, rect(250, 200)],
    ["the only row of a short list", 260, rect(250, 44)],
    ["the only row, at the bottom of the page", 470, rect(456, 44)],
  ])("shows the whole menu for %s", async (_name, top, bounds) => {
    buttonTop = top;
    listRect = bounds;
    await pressSnooze();
    expect(isOpen()).toBe(true);
    expectWholeMenuBesideButton();
  });

  it("keeps the whole menu on screen when neither side has room", async () => {
    win.innerHeight = 160;
    buttonTop = 60;
    listRect = rect(40, 100);
    await pressSnooze();
    const top = Number.parseFloat(menu.style.top);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + MENU.height).toBeLessThanOrEqual(160);
  });

  it("is positioned against the viewport, which the list cannot clip", () => {
    const css = readFileSync(new URL("../../src/popup/popup.css", import.meta.url), "utf8");
    const positions = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
      .filter(([, selectors]) => /(^|,)\s*\.snooze-menu\s*(,|$)/.test(selectors.split("*/").pop()))
      .map(([, , body]) => body.match(/position:\s*(\w+)/)?.[1])
      .filter(Boolean);
    expect(positions.at(-1)).toBe("fixed");
  });
});

describe("open snooze menu", () => {
  beforeEach(async () => {
    buttonTop = 340;
    listRect = rect(250, 200);
    await pressSnooze();
  });

  it.each([
    ["the list or page scrolls", () => doc],
    ["the page is resized", () => win],
  ])("follows its button when %s", async (_name, source) => {
    buttonTop = 300;
    await source().fire(source() === win ? "resize" : "scroll");
    expect(isOpen()).toBe(true);
    expect(Number.parseFloat(menu.style.top)).toBe(300 + BUTTON_HEIGHT);
  });

  it("follows its button when the tab group section above the list appears", async () => {
    buttonTop = 300;
    const [onGroupCreated] = chrome.tabGroups.onCreated.addListener.mock.calls[0];
    onGroupCreated();
    await vi.waitFor(() =>
      expect(Number.parseFloat(menu.style.top)).toBe(300 + BUTTON_HEIGHT),
    );
  });

  it("listens for scrolling in the capture phase, because scroll does not bubble", () => {
    expect(doc.listeners.scroll?.some((l) => l.capture)).toBe(true);
  });

  it("closes when its button scrolls out of the list", async () => {
    buttonTop = 200;
    await doc.fire("scroll");
    expect(isOpen()).toBe(false);
  });

  it("closes on an outside click even if the clicked control stops propagation", async () => {
    const captured = doc.listeners.click.filter((l) => l.capture);
    for (const { fn } of captured) fn({ target: { closest: () => null } });
    expect(isOpen()).toBe(false);
  });
});
