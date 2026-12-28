import { beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_DEFAULTS, STORAGE_KEYS } from "../../src/shared/constants.js";

// Runs the real wizard against a minimal DOM stub, because the behavior under
// test is how an open step and extension storage interact over time.

class FakeElement {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (...names) => {
        for (const name of names) this.classes.delete(name);
      },
      toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)),
    };
  }
  get firstChild() {
    return this.children[0];
  }
  get isConnected() {
    return true;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((c) => c !== child);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  hasAttribute(name) {
    return name in this.attributes;
  }
  addEventListener() {}
  focus() {
    focused = this;
  }
  descendants() {
    return this.children.flatMap((c) => (c instanceof FakeElement ? [c, ...c.descendants()] : []));
  }
  querySelectorAll(selector) {
    if (selector.startsWith("#")) {
      return this.descendants().filter((e) => e.id === selector.slice(1));
    }
    const parts = /^input\[(\w+)="?([\w-]+)"?\]:checked$/.exec(selector);
    if (!parts) throw new Error(`unsupported selector: ${selector}`);
    const [, attribute, value] = parts;
    return this.descendants().filter(
      (e) => e.tag === "input" && e[attribute] === value && e.checked,
    );
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const STEP_IDS = ["welcome", "auto-unload", "whitelist", "power-mode", "notifications", "done"];

let stored;
let storageListeners;
let bodies;
let stage;
let focused;
let mountWizard;
let wizard;

const settings = () => stored[STORAGE_KEYS.SETTINGS];
const settle = () => vi.advanceTimersByTimeAsync(20);
const stepBody = () => bodies[wizard.state.stepIndex];
const input = (id) => stepBody().querySelector(`#${id}`);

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

// Another surface (popup, options, synced device) changes some settings.
async function changeElsewhere(patch) {
  writeSettings({ ...settings(), ...patch });
  await settle();
}

async function press(action) {
  const done = wizard.handleAction(action);
  await vi.advanceTimersByTimeAsync(300);
  await done;
}

async function openStep(id) {
  while (STEP_IDS[wizard.state.stepIndex] !== id) await press("skip");
}

function chooseRadio(id) {
  const chosen = input(id);
  for (const radio of stepBody().descendants()) {
    if (radio.type === "radio" && radio.name === chosen.name) radio.checked = radio === chosen;
  }
}

function mount({ reducedMotion = true, loadSettings } = {}) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: reducedMotion }), close() {} });
  bodies = STEP_IDS.map(() => new FakeElement());
  const sections = bodies.map((body, i) => {
    const section = new FakeElement("section");
    const heading = new FakeElement("h2");
    section.querySelector = (selector) => {
      if (selector === "h2") return heading;
      return i === 0 ? null : body; // the welcome step has no body slot
    };
    return section;
  });
  const root = new FakeElement();
  stage = new FakeElement();
  root.querySelector = (selector) => (selector === ".wizard-stage" ? stage : null);
  root.querySelectorAll = () => sections;
  wizard = mountWizard(root, { loadSettings });
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  storageListeners = [];
  stored = { [STORAGE_KEYS.SETTINGS]: structuredClone(SETTINGS_DEFAULTS) };

  chrome.storage.onChanged.addListener.mockImplementation((fn) => storageListeners.push(fn));
  chrome.storage.sync.get.mockImplementation(async () => structuredClone(stored));
  chrome.storage.sync.set.mockImplementation(async (items) => {
    writeSettings(items[STORAGE_KEYS.SETTINGS]);
  });
  vi.stubGlobal("document", {
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => text,
  });

  ({ mountWizard } = await import("../../src/pages/onboarding/wizard.js"));
  mount();
  await settle();

  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

describe("onboarding step left open while settings change elsewhere", () => {
  it.each([
    ["auto-unload", { unloadDelayMinutes: 120 }],
    ["whitelist", { whitelist: ["youtube.com", "meet.google.com", "github.com"] }],
    ["whitelist", { whitelist: ["popup.com"] }],
    ["power-mode", { powerMode: "performance" }],
    ["notifications", { notifyOnAutoUnload: true }],
  ])("keeps the outside change when Next is pressed on an untouched %s step", async (id, patch) => {
    await openStep(id);
    await changeElsewhere(patch);
    await press("next");
    expect(settings()).toEqual({ ...SETTINGS_DEFAULTS, ...patch });
  });

  it.each([
    ["auto-unload", () => chooseRadio("ob-auto-60"), { unloadDelayMinutes: 60 }],
    ["power-mode", () => chooseRadio("ob-pm-battery-saver"), { powerMode: "battery-saver" }],
    [
      "notifications",
      () => {
        input("ob-notif-toggle").checked = true;
      },
      { notifyOnAutoUnload: true },
    ],
  ])("saves the user's own choice on the %s step", async (id, choose, saved) => {
    await openStep(id);
    await changeElsewhere({ whitelist: ["popup.com"], showBadgeCount: false });
    choose();
    await press("next");
    expect(settings()).toEqual({
      ...SETTINGS_DEFAULTS,
      whitelist: ["popup.com"],
      showBadgeCount: false,
      ...saved,
    });
  });

  it("applies only the toggled suggestions on top of the latest whitelist", async () => {
    await openStep("whitelist");
    await changeElsewhere({
      whitelist: ["youtube.com", "meet.google.com", "github.com", "popup.com"],
    });
    input("ob-wl-figma.com").checked = true;
    input("ob-wl-youtube.com").checked = false;
    await press("next");
    expect(settings().whitelist).toEqual([
      "meet.google.com",
      "github.com",
      "popup.com",
      "figma.com",
    ]);
  });
});

describe("onboarding steps that only save the user's changes", () => {
  it("ends with the default settings when every step is passed with Next", async () => {
    for (let i = 0; i < STEP_IDS.length - 1; i++) await press("next");
    expect(STEP_IDS[wizard.state.stepIndex]).toBe("done");
    expect(settings()).toEqual(SETTINGS_DEFAULTS);
  });

  it("does not save one step's value as the next step's when Next is pressed quickly", async () => {
    mount({ reducedMotion: false });
    await openStep("power-mode");
    chooseRadio("ob-pm-battery-saver");
    const first = wizard.handleAction("next");
    await vi.advanceTimersByTimeAsync(50); // still sliding to the notifications step
    const second = wizard.handleAction("next");
    await vi.advanceTimersByTimeAsync(600);
    await Promise.all([first, second]);
    expect(settings()).toEqual({ ...SETTINGS_DEFAULTS, powerMode: "battery-saver" });
  });

  it("ignores a step whose settings finish loading after the user has left it", async () => {
    const loads = [];
    mount({
      loadSettings: () => new Promise((resolve) => loads.push(() => resolve(settings()))),
    });
    wizard.handleAction("next");
    await settle();
    wizard.handleAction("next");
    await settle();
    loads[1](); // whitelist, the open step
    await settle();
    loads[0](); // auto-unload, already left
    await settle();
    input("ob-wl-figma.com").checked = true;
    wizard.handleAction("next");
    await settle();
    expect(settings().whitelist).toEqual([...SETTINGS_DEFAULTS.whitelist, "figma.com"]);
  });

  it("keeps a choice when an earlier load of the same step finishes late", async () => {
    const loads = [];
    mount({
      loadSettings: () => new Promise((resolve) => loads.push(() => resolve(settings()))),
    });
    for (const action of ["next", "next", "back"]) {
      wizard.handleAction(action);
      await settle();
    }
    expect(loads).toHaveLength(3);
    loads[2](); // auto-unload, opened again with Back
    await settle();
    chooseRadio("ob-auto-60");
    input("ob-auto-60").focus();
    loads[0](); // auto-unload, from before Next and Back
    await settle();
    expect(focused).toBe(input("ob-auto-60"));
    expect(input("ob-auto-60").checked).toBe(true);
    wizard.handleAction("next");
    await settle();
    expect(settings().unloadDelayMinutes).toBe(60);
  });

  it("draws a step once when two quick presses lead to it", async () => {
    const loadSettings = vi.fn(async () => settings());
    mount({ reducedMotion: false, loadSettings });
    wizard.handleAction("next");
    await vi.advanceTimersByTimeAsync(150);
    wizard.handleAction("next");
    await vi.advanceTimersByTimeAsync(600);
    expect(STEP_IDS[wizard.state.stepIndex]).toBe("whitelist");
    expect(loadSettings).toHaveBeenCalledTimes(1);
    input("ob-wl-figma.com").checked = true;
    await press("next");
    expect(settings().whitelist).toContain("figma.com");
  });

  it("shows the step again after Next and Back within one slide", async () => {
    mount({ reducedMotion: false });
    await openStep("whitelist");
    wizard.handleAction("skip");
    await vi.advanceTimersByTimeAsync(100);
    wizard.handleAction("back");
    await vi.advanceTimersByTimeAsync(200);
    expect(stage.classes.size).toBe(2); // the newer slide is still running
    await vi.advanceTimersByTimeAsync(100);
    expect(stage.classes.size).toBe(0);
  });

  it.each([0, 5, 240])("keeps a %i-minute timer, which is not offered here", async (minutes) => {
    await changeElsewhere({ unloadDelayMinutes: minutes });
    await openStep("auto-unload");
    await press("next");
    expect(settings().unloadDelayMinutes).toBe(minutes);
  });

  it("sums up a disabled timer as disabled", async () => {
    await changeElsewhere({ unloadDelayMinutes: 0 });
    await openStep("done");
    const summary = stepBody()
      .descendants()
      .filter((e) => e.tag === "dd");
    expect(summary[0].children).toEqual(["disabled"]);
  });

  it("can replace a timer that is not offered here with any choice", async () => {
    await changeElsewhere({ unloadDelayMinutes: 5 });
    await openStep("auto-unload");
    expect(stepBody().querySelector('input[name="ob-auto-unload"]:checked')).toBeNull();
    chooseRadio("ob-auto-30");
    await press("next");
    expect(settings().unloadDelayMinutes).toBe(30);
  });
});
