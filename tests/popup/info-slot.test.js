import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dismissChanges,
  INFO_ITEMS,
  INFO_SLOT_REST_MS,
  PROMO_PRODUCTS,
  pickInfoItem,
  pickPromo,
  promoUrl,
} from "../../src/popup/info-slot.js";

const NOW = 1_800_000_000_000;
const REVIEW_READY = { stats: { totalTabsSuspended: 10 } };
const pick = (state, options) => pickInfoItem(state, { now: NOW, ...options })?.id ?? null;
const itemById = (id) => INFO_ITEMS.find((item) => item.id === id);

// Every kind reachable by sweeping the random range, including its edges
function reachable(state, options) {
  const ids = [0, 0.2, 0.4, 0.6, 0.8, 0.999999].map((r) =>
    pick(state, { random: () => r, ...options }),
  );
  return [...new Set(ids)].sort();
}

describe("pickInfoItem", () => {
  it("splits the draw evenly when both items are eligible", () => {
    expect(pick(REVIEW_READY, { random: () => 0.4999 })).toBe("review");
    expect(pick(REVIEW_READY, { random: () => 0.5 })).toBe("promo");
  });

  it.each([
    ["no statistics yet", {}],
    ["9 unloaded tabs", { stats: { totalTabsSuspended: 9 } }],
    ["a review was left", { ...REVIEW_READY, reviewPromptCompleted: true }],
    ["the review prompt was dismissed twice", { ...REVIEW_READY, reviewPromptDismissCount: 2 }],
  ])("shows only the project card when %s", (_case, state) => {
    expect(reachable(state)).toEqual(["promo"]);
  });

  it("still asks for a review after one dismissal", () => {
    expect(reachable({ ...REVIEW_READY, reviewPromptDismissCount: 1 })).toEqual([
      "promo",
      "review",
    ]);
  });

  it("shows only the review prompt once the project card was closed", () => {
    expect(reachable({ ...REVIEW_READY, promoDismissed: true })).toEqual(["review"]);
  });

  it("shows nothing when no item is eligible", () => {
    expect(reachable({ promoDismissed: true })).toEqual([null]);
  });

  it("leaves the popup to a pending permission banner", () => {
    const pending = { ...REVIEW_READY, pendingHostPermBanner: ["protectFormTabs"] };
    expect(reachable(pending)).toEqual([null]);
    expect(reachable({ ...REVIEW_READY, pendingHostPermBanner: [] })).toEqual(["promo", "review"]);
  });

  it("rests until the stored time", () => {
    expect(reachable({ infoSlotRestUntil: NOW + 1 })).toEqual([null]);
    expect(reachable({ infoSlotRestUntil: NOW + INFO_SLOT_REST_MS })).toEqual([null]);
    expect(reachable({ infoSlotRestUntil: NOW })).toEqual(["promo"]);
  });

  it("does not rest longer than a full period after the clock was set back", () => {
    expect(reachable({ infoSlotRestUntil: NOW + INFO_SLOT_REST_MS + 1 })).toEqual(["promo"]);
  });

  it("draws from any list of items", () => {
    const items = [...INFO_ITEMS, { id: "news", isEligible: () => true }];
    expect(reachable(REVIEW_READY, { items })).toEqual(["news", "promo", "review"]);
  });
});

describe("dismissChanges", () => {
  const infoSlotRestUntil = NOW + INFO_SLOT_REST_MS;

  it("counts dismissals of the review prompt", () => {
    const review = itemById("review");
    expect(dismissChanges(review, {}, NOW)).toEqual({
      reviewPromptDismissCount: 1,
      infoSlotRestUntil,
    });
    expect(dismissChanges(review, { reviewPromptDismissCount: 1 }, NOW)).toEqual({
      reviewPromptDismissCount: 2,
      infoSlotRestUntil,
    });
  });

  it("closes the project card for good", () => {
    expect(dismissChanges(itemById("promo"), {}, NOW)).toEqual({
      promoDismissed: true,
      infoSlotRestUntil,
    });
  });
});

describe("the author's projects", () => {
  it("can all appear", () => {
    const names = [0, 0.4, 0.999999].map((r) => pickPromo(() => r).name);
    expect(names).toEqual(["GitHub Flex", "Termote", "Specpin"]);
  });

  it("link to their sites with the referral tag", () => {
    expect(PROMO_PRODUCTS.map(promoUrl)).toEqual([
      "https://github-flex.ohnice.app/?ref=tabrest",
      "https://termote.ohnice.app/?ref=tabrest",
      "https://specpin.ohnice.app/?ref=tabrest",
    ]);
  });

  // The keys are only used from script data, where no other test looks for them
  it.each(readdirSync("_locales"))("are described in %s", (locale) => {
    const messages = JSON.parse(readFileSync(`_locales/${locale}/messages.json`, "utf8"));
    for (const { descKey } of PROMO_PRODUCTS) {
      expect(messages[descKey]?.message, descKey).toBeTruthy();
    }
  });
});
