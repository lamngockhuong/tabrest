import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/popup/popup.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

// Rules outside @media that apply to an element matching `matches`, in cascade order.
// Specificity here only needs classes, attributes and pseudo-classes.
function computed(property, matches) {
  const topLevel = css.replace(/@[\w-]+[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  const rules = [...topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
    selectors.split(",").map((selector) => ({ selector: selector.trim(), body })),
  );
  const weight = (selector) => (selector.match(/\.|\[|:/g) ?? []).length;
  return rules
    .filter(({ selector }) => matches.includes(selector))
    .map((rule, order) => ({ ...rule, order }))
    .sort((a, b) => weight(a.selector) - weight(b.selector) || a.order - b.order)
    .map(({ body }) => body.match(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`))?.[1].trim())
    .filter(Boolean)
    .at(-1);
}

it("the selected filter chip stands out from the others in the dark theme", () => {
  const other = [".filter-chip", '[data-theme="dark"] .filter-chip'];
  const active = [...other, ".filter-chip.active", '[data-theme="dark"] .filter-chip.active'];
  const hovered = [
    ...active,
    ".filter-chip:hover",
    '[data-theme="dark"] .filter-chip:hover',
    '[data-theme="dark"] .filter-chip.active:hover',
  ];
  expect(computed("background", active)).toBe("var(--primary)");
  expect(computed("background", hovered)).toBe("var(--primary)");
  expect(computed("background", other)).not.toBe("var(--primary)");
});

it("the side panel body follows the panel width whatever its height", () => {
  expect(computed("width", ["body"])).toBe("350px");
  expect(computed("width", ["body", ".side-panel body"])).toBe("auto");
});

it("the info slot stays pinned below the dialog, the pause menu and the toast", () => {
  expect(computed("position", [".info-slot"])).toBe("sticky");
  const level = (selector) => Number(computed("z-index", [selector]));
  for (const above of [".modal", ".pause-menu", ".toast"]) {
    expect(level(above), above).toBeGreaterThan(level(".info-slot"));
  }
});
