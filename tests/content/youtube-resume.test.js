import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real content script against a minimal page, because the behavior
// under test is what happens while a slow video is still loading.

const SOURCE = readFileSync(
  new URL("../../src/content/youtube-tracker.js", import.meta.url),
  "utf8",
);

const flush = () => vi.advanceTimersByTimeAsync(0);

function openWatchPage({ video = { readyState: 0, currentTime: 0 }, saved } = {}) {
  const listeners = {};
  const page = {
    video,
    // What the service worker holds: handed over once, like the real store
    stored: saved,
    seekedTo: undefined,
    fire(type, event = {}) {
      for (const fn of [...(listeners[type] || [])]) fn({ type, isTrusted: true, ...event });
      return flush();
    },
    loadMetadata() {
      page.video.readyState = 1;
      page.video.ownListeners?.loadedmetadata?.();
      return page.fire("loadedmetadata", { target: page.video });
    },
  };
  const location = { href: "https://www.youtube.com/watch?v=first", search: "?v=first" };
  page.location = location;

  const watched = (element) =>
    element && {
      get readyState() {
        return element.readyState;
      },
      set currentTime(seconds) {
        page.seekedTo = seconds;
      },
      addEventListener(type, fn) {
        element.ownListeners = { [type]: fn };
      },
      removeEventListener() {
        element.ownListeners = {};
      },
    };
  const window = { location, addEventListener: vi.fn() };
  const document = {
    readyState: "interactive",
    body: {},
    querySelector: () => watched(page.video),
    addEventListener(type, fn) {
      listeners[type] = [...(listeners[type] || []), fn];
    },
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] || []).filter((other) => other !== fn);
    },
  };
  class MutationObserver {
    observe() {}
    disconnect() {}
  }
  const runtime = {
    id: "ext",
    onMessage: { addListener: vi.fn() },
    sendMessage: vi.fn(async (message) => {
      if (message.action !== "takeYouTubeTimestamp") return undefined;
      const playback = page.stored ?? null;
      page.stored = null;
      return { playback };
    }),
  };
  page.sendMessage = runtime.sendMessage;
  page.listenerCount = () => Object.values(listeners).flat().length;
  new Function("window", "document", "chrome", "MutationObserver", SOURCE)(
    window,
    document,
    { runtime },
    MutationObserver,
  );
  return page;
}

describe("YouTube resume on a slow page", () => {
  const saved = { timestamp: 200, duration: 634 };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("seeks at once when the video is already loaded", async () => {
    const page = openWatchPage({ video: { readyState: 4 }, saved });
    await flush();
    expect(page.seekedTo).toBe(200);
    expect(page.stored).toBeNull();
    expect(page.listenerCount()).toBe(0);
  });

  it("seeks a video that takes a minute to load", async () => {
    const page = openWatchPage({ saved });
    await vi.advanceTimersByTimeAsync(60_000);
    await page.loadMetadata();
    expect(page.seekedTo).toBe(200);
    expect(page.stored).toBeNull();
  });

  it("seeks a video whose element appears late", async () => {
    const page = openWatchPage({ video: null, saved });
    await vi.advanceTimersByTimeAsync(20_000);
    page.video = { readyState: 0 };
    await page.loadMetadata();
    expect(page.seekedTo).toBe(200);
  });

  it("leaves the position stored while the video has not loaded", async () => {
    const page = openWatchPage({ saved });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(page.sendMessage).not.toHaveBeenCalled();
    expect(page.stored).toEqual(saved);
  });

  it("does not seek near the end of the video", async () => {
    const page = openWatchPage({ saved: { timestamp: 610, duration: 634 } });
    await page.loadMetadata();
    expect(page.seekedTo).toBeUndefined();
  });

  it("leaves another video alone and keeps the position of the first", async () => {
    const page = openWatchPage({ saved });
    page.location.search = "?v=second";
    await page.loadMetadata();
    page.location.search = "?v=first";
    await page.loadMetadata();
    expect(page.seekedTo).toBeUndefined();
    expect(page.stored).toEqual(saved);
  });

  const element = (...matching) => ({
    closest: (selector) => (matching.some((m) => selector.includes(m)) ? {} : null),
  });
  const link = (href) => ({ closest: (selector) => (selector === "a[href]" ? { href } : null) });
  const chapter = link("https://www.youtube.com/watch?v=first&t=90s");
  const otherVideo = link("https://www.youtube.com/watch?v=second&t=90s");

  it.each([
    ["seeks", (page) => page.fire("keydown", { key: "5", target: element() })],
    [
      "opens another video",
      (page) => {
        page.location.search = "?v=second";
      },
    ],
  ])("does not seek when the user %s before the answer arrives", async (_name, act) => {
    const page = openWatchPage({ saved });
    let answer;
    page.sendMessage.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await page.loadMetadata();
    await act(page);
    answer({ playback: saved });
    await flush();
    expect(page.seekedTo).toBeUndefined();
  });

  it.each([
    ["the progress bar", "pointerdown", { button: 0, target: element(".ytp-progress-bar") }],
    ["a time link", "pointerdown", { button: 0, target: chapter }],
    ["an arrow key", "keydown", { key: "ArrowRight", target: element() }],
    ["a number key", "keydown", { key: "5", target: element() }],
  ])("does not pull the user back after they used %s", async (_name, type, event) => {
    const page = openWatchPage({ saved });
    await page.fire(type, event);
    await page.loadMetadata();
    expect(page.seekedTo).toBeUndefined();
    // The user chose another place, so the old one must not return next time
    expect(page.stored).toBeNull();
  });

  it.each([
    ["a click elsewhere", "pointerdown", { button: 0, target: element() }],
    ["a time link opened with the middle button", "pointerdown", { button: 1, target: chapter }],
    [
      "a time link opened in a new tab",
      "pointerdown",
      { button: 0, metaKey: true, target: chapter },
    ],
    ["a time link to another video", "pointerdown", { button: 0, target: otherVideo }],
    ["typing in the search box", "keydown", { key: "5", target: element("input") }],
    ["a browser shortcut", "keydown", { key: "ArrowLeft", altKey: true, target: element() }],
    ["the play key", "keydown", { key: "k", target: element() }],
    ["a key press made by the page", "keydown", { key: "5", isTrusted: false, target: element() }],
  ])("still seeks after %s", async (_name, type, event) => {
    const page = openWatchPage({ saved });
    await page.fire(type, event);
    await page.loadMetadata();
    expect(page.seekedTo).toBe(200);
  });
});
