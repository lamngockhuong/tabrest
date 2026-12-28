import { beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_DEFAULTS, STORAGE_KEYS } from "../../src/shared/constants.js";

// Runs the real options.js against a minimal DOM stub, because the behavior
// under test is how the open page and extension storage interact over time.

class FakeElement {
  constructor() {
    this.listeners = {};
    this.children = [];
    this.dataset = {};
    this.value = "";
    this.checked = false;
    this.hidden = false;
    this.textContent = "";
    this.classes = new Set();
    this.classList = {
      add: (c) => this.classes.add(c),
      remove: (c) => this.classes.delete(c),
      toggle: (c, on) => (on ? this.classes.add(c) : this.classes.delete(c)),
    };
  }
  set innerHTML(_html) {
    this.children = [];
  }
  appendChild(child) {
    this.children.push(child);
  }
  setAttribute() {}
  getAttribute() {
    return null;
  }
  addEventListener(type, fn) {
    this.listeners[type] ??= [];
    this.listeners[type].push(fn);
  }
  fire(type) {
    return Promise.all((this.listeners[type] ?? []).map((fn) => fn({ preventDefault() {} })));
  }
}

let byId;
let radios;
let stored;
let storageListeners;

const el = (id) => {
  byId[id] ??= new FakeElement();
  return byId[id];
};
const settle = () => vi.advanceTimersByTimeAsync(20);
const settings = () => stored[STORAGE_KEYS.SETTINGS];
const shownDomains = (id) =>
  el(id)
    .children.filter((row) => row.className === "domain-item")
    .map((row) => row.children[0].textContent);

function writeSettings(next) {
  const oldValue = stored[STORAGE_KEYS.SETTINGS];
  const newValue = structuredClone(next);
  if (JSON.stringify(oldValue) === JSON.stringify(newValue)) return;
  stored[STORAGE_KEYS.SETTINGS] = newValue;
  setTimeout(() => {
    for (const fn of storageListeners) {
      fn({ [STORAGE_KEYS.SETTINGS]: { oldValue, newValue: structuredClone(newValue) } }, "sync");
    }
  }, 1);
}

// Another surface (popup, service worker, synced device) changes some settings.
async function changeElsewhere(patch) {
  writeSettings({ ...settings(), ...patch });
  await settle();
}

// Same, but Chrome has not delivered storage.onChanged to this page yet.
function changeElsewhereJustNow(patch) {
  stored[STORAGE_KEYS.SETTINGS] = { ...settings(), ...patch };
}

async function toggle(id, checked) {
  el(id).checked = checked;
  await el(id).fire("change");
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  byId = {};
  storageListeners = [];
  radios = ["battery-saver", "normal", "performance"].map((value) =>
    Object.assign(new FakeElement(), { value }),
  );
  stored = {
    [STORAGE_KEYS.SETTINGS]: {
      ...structuredClone(SETTINGS_DEFAULTS),
      whitelist: ["a.com"],
      blacklist: ["bad.com"],
    },
  };

  chrome.storage.onChanged.addListener.mockImplementation((fn) => storageListeners.push(fn));
  chrome.storage.sync.get.mockImplementation(async () => structuredClone(stored));
  chrome.storage.sync.set.mockImplementation(async (items) => {
    writeSettings(items[STORAGE_KEYS.SETTINGS]);
  });
  chrome.storage.local.get.mockImplementation(async () => ({ tabrest_theme: "light" }));

  vi.stubGlobal("document", {
    documentElement: new FakeElement(),
    getElementById: el,
    createElement: () => new FakeElement(),
    querySelectorAll: (selector) => (selector.includes("power-mode") ? radios : []),
  });
  vi.stubGlobal("confirm", () => true);

  await import("../../src/options/options.js");
  await settle();

  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

describe("options page left open while settings change elsewhere", () => {
  it("keeps a site whitelisted from the popup when another setting is changed", async () => {
    await changeElsewhere({ whitelist: ["a.com", "popup.com"] });

    await toggle("show-badge", false);

    expect(settings().showBadgeCount).toBe(false);
    expect(settings().whitelist).toEqual(["a.com", "popup.com"]);
  });

  it.each([
    ["select", () => el("threshold"), "80", "change", { memoryThresholdPercent: 80 }],
    ["text field", () => el("discarded-prefix"), "zz", "input", { discardedPrefix: "zz" }],
    ["DSN field", () => el("custom-sentry-dsn"), "", "input", { customSentryDsn: "" }],
  ])("keeps outside changes when saving from a %s", async (_n, get, value, event, saved) => {
    await changeElsewhere({ unloadDelayMinutes: 120, whitelist: ["popup.com"] });

    get().value = value;
    await get().fire(event);
    await vi.advanceTimersByTimeAsync(500);

    expect(settings()).toMatchObject({
      ...saved,
      unloadDelayMinutes: 120,
      whitelist: ["popup.com"],
    });
  });

  it("keeps outside changes when saving the power mode", async () => {
    await changeElsewhere({ whitelist: ["popup.com"] });
    for (const radio of radios) radio.checked = radio.value === "performance";
    await radios[2].fire("change");
    expect(settings()).toMatchObject({ powerMode: "performance", whitelist: ["popup.com"] });
  });

  it("keeps outside changes when a host-permission toggle is saved", async () => {
    await changeElsewhere({ whitelist: ["popup.com"] });
    await toggle("protect-form", false);
    expect(settings()).toMatchObject({ protectFormTabs: false, whitelist: ["popup.com"] });
  });

  it("saves the toggle the user chose even if settings change during the permission prompt", async () => {
    await changeElsewhere({ protectFormTabs: false });
    let answer;
    chrome.permissions.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const saving = toggle("protect-form", true);
    await changeElsewhere({ whitelist: ["popup.com"] });
    answer(true);
    await saving;
    await settle();

    expect(settings()).toMatchObject({ protectFormTabs: true, whitelist: ["popup.com"] });
    expect(el("protect-form").checked).toBe(true);
  });

  it("adds and removes domains on top of the latest list", async () => {
    await changeElsewhere({ whitelist: ["a.com", "popup.com"] });

    el("new-whitelist").value = "new.com";
    await el("add-whitelist").fire("click");
    await settle();
    expect(settings().whitelist).toEqual(["a.com", "popup.com", "new.com"]);

    const row = el("whitelist-container").children.find(
      (r) => r.children[0].textContent === "a.com",
    );
    await row.children[1].fire("click");
    expect(settings().whitelist).toEqual(["popup.com", "new.com"]);
  });

  it("rejects a domain that was put in the opposite list elsewhere", async () => {
    await changeElsewhere({ whitelist: ["a.com", "popup.com"] });
    el("new-blacklist").value = "popup.com";
    await el("add-blacklist").fire("click");
    expect(settings().blacklist).toEqual(["bad.com"]);
  });

  it("imports domains on top of the latest list", async () => {
    await changeElsewhere({ whitelist: ["a.com", "popup.com"] });
    vi.stubGlobal("prompt", () =>
      JSON.stringify({ version: 1, type: "whitelist", entries: ["popup.com", "b.com", "bad.com"] }),
    );
    await el("import-whitelist").fire("click");
    expect(settings().whitelist).toEqual(["a.com", "popup.com", "b.com"]);
  });

  it("keeps a change made elsewhere just before its event arrives", async () => {
    changeElsewhereJustNow({ whitelist: ["a.com", "popup.com"] });

    await toggle("show-badge", false);

    expect(settings()).toMatchObject({
      showBadgeCount: false,
      whitelist: ["a.com", "popup.com"],
    });
  });

  it("keeps the host permission a setting turned on elsewhere just now needs", async () => {
    await changeElsewhere({
      protectFormTabs: true,
      showDiscardedPrefix: false,
      showFaviconIndicator: false,
    });
    changeElsewhereJustNow({ showFaviconIndicator: true });

    await toggle("protect-form", false);

    expect(chrome.permissions.remove).not.toHaveBeenCalled();
    expect(settings()).toMatchObject({ protectFormTabs: false, showFaviconIndicator: true });
  });

  it("shows the new values without a reload", async () => {
    await changeElsewhere({
      whitelist: ["a.com", "popup.com"],
      blacklist: [],
      unloadDelayMinutes: 120,
      showBadgeCount: false,
      powerMode: "performance",
      showSuspendWarning: false,
      discardedPrefix: "zz",
    });

    expect(shownDomains("whitelist-container")).toEqual(["a.com", "popup.com"]);
    expect(shownDomains("blacklist-container")).toEqual([]);
    expect(el("timer").value).toBe(120);
    expect(el("show-badge").checked).toBe(false);
    expect(radios.map((r) => r.checked)).toEqual([false, false, true]);
    expect(el("suspend-warning-delay-container").classes.has("hidden")).toBe(true);
    expect(el("discarded-prefix").value).toBe("zz");
  });

  it("does not discard text the user is still typing", async () => {
    el("custom-sentry-dsn").value = "https://half-typed";
    await el("custom-sentry-dsn").fire("input");
    el("discarded-prefix").value = "ab";
    await el("discarded-prefix").fire("input");

    await changeElsewhere({ whitelist: ["popup.com"] });
    expect(el("custom-sentry-dsn").value).toBe("https://half-typed");
    expect(el("discarded-prefix").value).toBe("ab");

    await vi.advanceTimersByTimeAsync(500);
    expect(settings()).toMatchObject({ discardedPrefix: "ab", whitelist: ["popup.com"] });
  });

  it("keeps both of two changes made in quick succession", async () => {
    await Promise.all([toggle("show-badge", false), toggle("protect-audio", false)]);
    await settle();

    expect(settings()).toMatchObject({ showBadgeCount: false, protectAudioTabs: false });
    expect(el("show-badge").checked).toBe(false);
    expect(el("protect-audio").checked).toBe(false);
  });

  it("resets every setting to its default", async () => {
    await changeElsewhere({ whitelist: ["popup.com"], unloadDelayMinutes: 120 });
    await el("reset-settings").fire("click");
    expect(settings()).toEqual(SETTINGS_DEFAULTS);
    expect(shownDomains("whitelist-container")).toEqual(SETTINGS_DEFAULTS.whitelist);
  });
});
