import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "../../src/shared/constants.js";

// Runs the real popup.js against a DOM stub whose tab list holds real row objects,
// so a test can tell a row that was kept from one that was drawn again.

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
    Object.defineProperty(this, "className", {
      get: () => [...classes].join(" "),
      set: (names) => {
        classes.clear();
        for (const name of names.split(" ")) classes.add(name);
      },
    });
    Object.defineProperty(this.classList, 0, { get: () => [...classes][0] });
  }
  appendChild() {}
  setAttribute() {}
  getAttribute() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  closest() {
    return null;
  }
  addEventListener(type, fn) {
    this.listeners[type] ??= [];
    this.listeners[type].push(fn);
  }
  getBoundingClientRect() {
    return { top: 100, bottom: 200, left: 0, right: 300 };
  }
}

// Only a shown button on the page can take the focus, and leaving the page loses it
class Button extends FakeElement {
  constructor(tag, row) {
    super();
    this.row = row;
    this.className = tag.match(/class="([^"]*)"/)?.[1] ?? "";
    for (const [, name, value] of tag.matchAll(/data-([a-z]+)="([^"]*)"/g)) {
      this.dataset[name] = value;
    }
  }
  closest(selector) {
    return selector === ".tab-item" ? this.row : null;
  }
  focus(options) {
    if (!list.rows.includes(this.row)) return;
    if ("minutes" in this.dataset && !this.row.menuOpen) return;
    focused = this;
    focusCalls.push(options);
  }
}

class Row extends FakeElement {
  constructor(html) {
    super();
    this.html = html;
    this.buttons = (html.match(/<button[^>]*>/g) ?? []).map((tag) => new Button(tag, this));
    this.id = Number(html.match(/data-tab-id="(\d+)"/)?.[1]);
    if (html.includes('class="snooze-dropdown"')) {
      this.dropdown = new FakeElement();
      const menu = new FakeElement();
      const button = new FakeElement();
      button.getBoundingClientRect = () => this.buttonRect;
      this.dropdown.querySelector = (selector) => (selector === ".snooze-menu" ? menu : button);
    }
  }
  querySelector(selector) {
    if (selector === ".snooze-dropdown") return this.dropdown ?? null;
    if (selector === ".snooze-dropdown.open") return this.menuOpen ? this.dropdown : null;
    return null;
  }
  // The list shows 100 to 200: the first row is scrolled out above it
  get buttonRect() {
    const top = 80 + list.rows.indexOf(this) * 30;
    return { top, bottom: top + 20, left: 0, right: 300 };
  }
  get menuOpen() {
    return this.dropdown?.classList.contains("open") ?? false;
  }
  contains(element) {
    return this.buttons.includes(element);
  }
  querySelectorAll(selector) {
    return selector === "button" ? this.buttons : [];
  }
  get nextElementSibling() {
    return list.rows[list.rows.indexOf(this) + 1] ?? null;
  }
  remove() {
    if (this.contains(focused)) focused = null;
    list.rows = list.rows.filter((row) => row !== this);
  }
}

class TabList extends FakeElement {
  rows = [];
  get firstElementChild() {
    return this.rows[0] ?? null;
  }
  insertBefore(row, next) {
    row.remove();
    this.rows.splice(next ? this.rows.indexOf(next) : this.rows.length, 0, row);
  }
  set innerHTML(html) {
    this.rows = html
      .split(/(?=<div class="tab-item)/)
      .filter((part) => part.trim())
      .map((part) => new Row(part));
  }
}

let byId;
let list;
let tabs;
let focused;
let focusCalls;
const el = (id) => {
  byId[id] ??= new FakeElement();
  return byId[id];
};
const event = () => ({ addListener: vi.fn() });
const text = (id) => String(el(id).textContent);
const row = (id) => list.rows.find((r) => r.id === id);
const shownIds = () => list.rows.map((r) => r.id);
const settle = () => vi.advanceTimersByTimeAsync(500);
const statusReply = () => structuredClone(tabs);

// What Chrome reports when a tab changes, with the state the service worker returns after it
async function change(id, changeInfo, status = {}) {
  Object.assign(
    tabs.find((tab) => tab.id === id),
    changeInfo,
    status,
  );
  for (const [listener] of chrome.tabs.onUpdated.addListener.mock.calls) listener(id, changeInfo);
}

async function filterBy(filter) {
  const chip = Object.assign(new FakeElement(), { dataset: { filter } });
  for (const fn of el("tab-filters").listeners.click) fn({ target: { closest: () => chip } });
}

async function importPage(search) {
  vi.stubGlobal("window", {
    location: { search },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    innerHeight: 600,
  });
  await import("../../src/popup/popup.js");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  list = new TabList();
  byId = { "tab-list": list };
  focused = null;
  focusCalls = [];
  tabs = [
    { id: 1, title: "One", active: true },
    { id: 2, title: "Two", timeUntilUnload: null },
    { id: 3, title: "Three", timeUntilUnload: null },
    { id: 4, title: "Four", timeUntilUnload: null },
  ];
  vi.stubGlobal("document", {
    documentElement: new FakeElement(),
    body: new FakeElement(),
    get activeElement() {
      return focused;
    },
    getElementById: el,
    querySelector: (selector) =>
      selector === ".snooze-dropdown.open"
        ? (list.rows.find((r) => r.menuOpen)?.dropdown ?? null)
        : null,
    querySelectorAll: () => [],
    createElement: (tag) => {
      const element = new FakeElement();
      if (tag === "template") {
        Object.defineProperty(element, "innerHTML", {
          set: (html) => {
            element.content = { firstElementChild: new Row(html) };
          },
        });
      }
      return element;
    },
    addEventListener() {},
  });
  Object.assign(chrome.tabs, { onCreated: event(), onAttached: event() });
  chrome.windows.getCurrent = vi.fn(() => Promise.resolve({ id: 1 }));
  chrome.tabs.query.mockImplementation(({ active }) =>
    Promise.resolve(active ? [] : statusReply()),
  );
  chrome.runtime.sendMessage.mockImplementation(({ command }) =>
    Promise.resolve(
      { "get-tabs-with-status": statusReply(), "get-sessions": [] }[command] ?? null,
    ),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  chrome.tabs.query.mockImplementation(() => Promise.resolve([]));
  chrome.runtime.sendMessage.mockReset();
  chrome.storage.local.get.mockImplementation(() => Promise.resolve({}));
  delete chrome.windows.getCurrent;
});

describe.each([
  ["popup", ""],
  ["side panel", "?sidepanel=1"],
])("%s", (_name, search) => {
  describe("once loaded", () => {
    beforeEach(async () => {
      await importPage(search);
      await settle();
    });

    it("shows a tab as sleeping when it is unloaded in the background", async () => {
      await change(2, { discarded: true, status: "unloaded" });
      await settle();
      expect(row(2).html).toContain("badge-sleeping");
      expect(text("filter-count-sleeping")).toBe("1");
      expect(text("stat-sleeping")).toBe("1");
    });

    it.each([
      ["pinned", { pinned: true }, {}, { pinned: false }, {}],
      [
        "playing sound",
        { audible: true },
        { isProtected: true, protectionReason: "audio" },
        { audible: false },
        { isProtected: false, protectionReason: null },
      ],
    ])("follows a tab that starts and stops being %s", async (_what, on, onStatus, off, offStatus) => {
      await filterBy("protected");
      expect(text("stat-protected")).toBe("0");

      await change(3, on, onStatus);
      await settle();
      expect(text("stat-protected")).toBe("1");
      expect(text("filter-count-protected")).toBe("1");
      expect(shownIds()).toEqual([3]);

      await change(3, off, offStatus);
      await settle();
      expect(text("stat-protected")).toBe("0");
      expect(text("filter-count-protected")).toBe("0");
      expect(row(3)).toBeUndefined();
    });

    it("draws only the changed row again, so the others keep their place", async () => {
      const before = [...list.rows];
      await change(3, { title: "New title" });
      await settle();
      expect(shownIds()).toEqual([1, 2, 3, 4]);
      expect(list.rows.map((r, i) => r === before[i])).toEqual([true, true, false, true]);
      expect(row(3).html).toContain("New title");
    });

    it("draws a row again when only its site icon changes", async () => {
      const before = [...list.rows];
      await change(3, { favIconUrl: "https://three.test/icon.png" });
      await settle();
      expect(list.rows.map((r, i) => r === before[i])).toEqual([true, true, false, true]);
    });

    it("keeps an open snooze menu when another tab changes", async () => {
      row(2).dropdown.classList.add("open");
      await change(3, { title: "New title" });
      await settle();
      expect(row(2).menuOpen).toBe(true);
    });

    it("keeps an open snooze menu when its own tab changes", async () => {
      row(2).dropdown.classList.add("open");
      await change(2, { title: "New title" });
      await settle();
      expect(row(2).html).toContain("New title");
      expect(row(2).menuOpen).toBe(true);
    });

    it("keeps the menu open when pinning its tab moves the row out of view", async () => {
      row(2).dropdown.classList.add("open");
      const [one, two, ...rest] = tabs;
      tabs = [two, one, ...rest];
      await change(2, { pinned: true });
      await settle();
      expect(shownIds()).toEqual([2, 1, 3, 4]);
      expect(row(2).menuOpen).toBe(true);
    });

    const control = (id, what) =>
      row(id)?.buttons.find((b) =>
        ({
          "the snooze button": b.className === "tab-snooze-btn",
          "the unload button": b.className === "tab-unload-btn",
          "a menu option": b.dataset.minutes === "60" && !("domain" in b.dataset),
          "the site option": "domain" in b.dataset,
        })[what],
      );

    it.each(["the snooze button", "the unload button", "a menu option", "the site option"])(
      "keeps the focus on %s when its row is drawn again",
      async (what) => {
        if (what.endsWith("option")) row(2).dropdown.classList.add("open");
        const before = control(2, what);
        before.focus();
        expect(focused).toBe(before);
        focusCalls = [];
        await change(2, { title: "New title" });
        await settle();
        expect(focused).not.toBe(before);
        expect(focused).toBe(control(2, what));
        expect(focusCalls).toEqual([{ preventScroll: true }]);
      },
    );

    it("keeps the focus in a row that is only moved", async () => {
      const button = control(4, "the unload button");
      button.focus();
      focusCalls = [];
      tabs = [tabs[1], tabs[3], tabs[2], tabs[0]];
      await change(3, { title: "Three" });
      await settle();
      expect(shownIds()).toEqual([2, 4, 3, 1]);
      expect(focused).toBe(button);
      expect(focusCalls).toEqual([{ preventScroll: true }]);
    });

    it("leaves the focus alone when its row stays or it is outside the list", async () => {
      const button = control(2, "the unload button");
      button.focus();
      focusCalls = [];
      await change(3, { title: "New title" });
      await settle();
      expect(focused).toBe(button);
      focused = el("tab-search-input");
      await change(2, { title: "New title" });
      await settle();
      expect(focused).toBe(el("tab-search-input"));
      expect(focusCalls).toEqual([]);
    });

    it("does not focus something else when the control is gone", async () => {
      control(2, "the unload button").focus();
      focusCalls = [];
      await change(2, { discarded: true });
      await settle();
      expect(row(2).html).toContain("badge-sleeping");
      expect(focusCalls).toEqual([]);
    });

    it("follows opened, moved and closed tabs", async () => {
      const kept = row(3);
      tabs = [tabs[2], { id: 9, title: "Nine", timeUntilUnload: null }, tabs[0]];
      await change(3, { title: "Three" });
      await settle();
      expect(shownIds()).toEqual([3, 9, 1]);
      expect(row(3)).toBe(kept);
    });

    it("ignores a slow answer that is older than the one shown", async () => {
      let answerSlowly;
      chrome.runtime.sendMessage.mockImplementationOnce(
        () => new Promise((resolve) => (answerSlowly = resolve)),
      );
      await change(2, { title: "Older" });
      const older = statusReply();
      await settle();
      await change(2, { title: "Newer" });
      await settle();
      expect(row(2).html).toContain("Newer");
      answerSlowly(older);
      await settle();
      expect(row(2).html).toContain("Newer");
    });
  });

  it("does not miss a change made while the page is loading", async () => {
    let release;
    const loading = new Promise((resolve) => (release = resolve));
    chrome.storage.local.get.mockImplementation((key) =>
      key === STORAGE_KEYS.STATS ? loading.then(() => ({})) : Promise.resolve({}),
    );
    await importPage(search);
    await settle();
    await change(2, { discarded: true });
    await settle();
    expect(row(2).html).toContain("badge-sleeping");
    release();
    await settle();
  });
});
