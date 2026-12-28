import { beforeEach, describe, expect, it, vi } from "vitest";
import { STORAGE_KEYS } from "../../src/shared/constants.js";

// Fires every Unload Current entry point of the real service-worker.js on a
// protected active tab: it must stay active and loaded, with the reason shown.

const POPUP = { id: "test", url: "chrome-extension://test/src/popup/popup.html" };

const PROTECTIONS = [
  ["pinned", { pinned: true }, {}, "cannotUnloadPinned"],
  ["whitelist", {}, { whitelist: ["site1.example"] }, "cannotUnloadWhitelist"],
  ["audio", { audible: true }, {}, "cannotUnloadAudio"],
  ["form", {}, { protectFormTabs: true }, "cannotUnloadForm"],
];

const lastListener = (event) => event.addListener.mock.calls.at(-1)[0];

const ENTRY_POINTS = {
  shortcut: () => lastListener(chrome.commands.onCommand)("unload-current"),
  "page menu": (tab) =>
    lastListener(chrome.contextMenus.onClicked)({ menuItemId: "unload-tab" }, tab),
  "toolbar menu": (tab) =>
    lastListener(chrome.contextMenus.onClicked)({ menuItemId: "action-unload-current" }, tab),
  "toolbar click": (tab) => lastListener(chrome.action.onClicked)(tab),
};

let tabs;

async function loadWorker(tabProps = {}, settings = {}) {
  Object.assign(tabs[0], tabProps);
  const stored = {
    protectFormTabs: false,
    showFaviconIndicator: false,
    toolbarClickAction: "discard-current",
    ...settings,
  };
  chrome.storage.sync.get.mockResolvedValue({ [STORAGE_KEYS.SETTINGS]: stored });
  vi.resetModules();
  await import("../../src/background/service-worker.js");
}

describe("Unload Current entry points", () => {
  beforeEach(() => {
    const listener = () => ({ addListener: vi.fn() });
    chrome.action.onClicked = listener();
    chrome.action.setBadgeText = vi.fn();
    chrome.action.setBadgeBackgroundColor = vi.fn();
    chrome.runtime.onStartup = listener();
    chrome.runtime.onInstalled = listener();
    chrome.contextMenus = { onClicked: listener() };
    chrome.commands = { onCommand: listener() };
    chrome.i18n.getMessage.mockImplementation((key) => key);

    tabs = [1, 2].map((id) => ({
      id,
      url: `https://site${id}.example/`,
      title: `Tab ${id}`,
      active: id === 1,
      discarded: false,
      status: "complete",
    }));
    chrome.tabs.query.mockImplementation(() => Promise.resolve(tabs));
    chrome.tabs.get.mockImplementation((id) => Promise.resolve(tabs.find((t) => t.id === id)));
    chrome.tabs.update.mockImplementation((id) => {
      for (const tab of tabs) tab.active = tab.id === id;
      return Promise.resolve();
    });
    chrome.tabs.discard.mockResolvedValue({});
    chrome.tabs.sendMessage.mockImplementation((_id, { action }) =>
      Promise.resolve(action === "checkFormData" ? { hasFormData: true } : {}),
    );
  });

  describe.each(Object.entries(ENTRY_POINTS))("%s", (_name, trigger) => {
    it.each(PROTECTIONS)("keeps a %s tab and notifies", async (_r, tabProps, settings, key) => {
      await loadWorker(tabProps, settings);

      await trigger(tabs[0]);

      expect(chrome.tabs.update).not.toHaveBeenCalled();
      expect(chrome.tabs.discard).not.toHaveBeenCalled();
      expect(chrome.notifications.create).toHaveBeenCalledExactlyOnceWith(
        expect.any(String),
        expect.objectContaining({ title: key, message: "Tab 1" }),
      );
    });

    it("unloads an unprotected tab without a notification", async () => {
      await loadWorker();

      await trigger(tabs[0]);

      expect(chrome.tabs.update).toHaveBeenCalledExactlyOnceWith(2, { active: true });
      expect(chrome.tabs.discard).toHaveBeenCalledExactlyOnceWith(1);
      expect(chrome.notifications.create).not.toHaveBeenCalled();
    });
  });

  it.each(PROTECTIONS)(
    "popup gets the %s reason, no notification",
    async (reason, tabProps, settings) => {
      await loadWorker(tabProps, settings);

      const result = await new Promise((resolve) => {
        lastListener(chrome.runtime.onMessage)({ command: "unload-current" }, POPUP, resolve);
      });

      expect(result).toEqual({ unloaded: false, reason, title: "Tab 1" });
      expect(chrome.tabs.update).not.toHaveBeenCalled();
      expect(chrome.notifications.create).not.toHaveBeenCalled();
    },
  );

  describe("when only the check after the tab switch finds form data", () => {
    const SIDE_PANEL = { ...POPUP, url: `${POPUP.url}?sidepanel=1` };

    beforeEach(async () => {
      let checks = 0;
      chrome.tabs.sendMessage.mockImplementation((_id, { action }) =>
        Promise.resolve(action === "checkFormData" ? { hasFormData: ++checks > 1 } : {}),
      );
      await loadWorker({}, { protectFormTabs: true });
    });

    const send = (sender) =>
      new Promise((resolve) => {
        lastListener(chrome.runtime.onMessage)({ command: "unload-current" }, sender, resolve);
      });

    it("the shortcut returns to the tab and notifies", async () => {
      await ENTRY_POINTS.shortcut();
      expect(tabs[0].active).toBe(true);
      expect(chrome.notifications.create).toHaveBeenCalledTimes(1);
    });

    // Chrome closes the popup on a tab switch, so its toast cannot be seen
    it.each([
      ["popup notifies", POPUP, 1],
      ["side panel stays open and shows its own toast", SIDE_PANEL, 0],
    ])("the %s", async (_name, sender, notifications) => {
      expect(await send(sender)).toMatchObject({ unloaded: false, reason: "form" });
      expect(tabs[0].active).toBe(true);
      expect(chrome.tabs.discard).not.toHaveBeenCalled();
      expect(chrome.notifications.create).toHaveBeenCalledTimes(notifications);
    });
  });
});
