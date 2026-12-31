import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/shared/i18n.js", () => ({
  t: (key, args = []) => [key, ...args].join(":"),
}));

vi.mock("../../src/pages/onboarding/pin-watcher.js", () => ({
  getPinStatus: () => Promise.resolve(null),
  watchUntilPinned: vi.fn(),
}));

import { renderDone } from "../../src/pages/onboarding/render-done.js";

function createNode(text = "") {
  const node = {
    text,
    children: [],
    appendChild(child) {
      node.children.push(child);
    },
    setAttribute() {},
    addEventListener() {},
  };
  return node;
}

const textOf = (node) => node.text + node.children.map(textOf).join(" ");

describe("onboarding summary", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => createNode(), createTextNode: createNode });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [["youtube.com", "example.com"], 2],
    [["example.com"], 1],
    [["youtube.com", "meet.google.com"], 2],
    [[], 0],
    [undefined, 0],
  ])("counts every whitelisted site in %j", (whitelist, count) => {
    const body = createNode();
    renderDone(body, { unloadDelayMinutes: 30, powerMode: "normal", whitelist });
    expect(textOf(body)).toContain(`obDoneSummaryWhitelistN:${count} `);
  });
});
