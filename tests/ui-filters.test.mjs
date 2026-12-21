import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MIN_RANKED_KCAL,
  applyBunlessEstimate,
  createDefaultState,
  filterAndRankItems,
  getActiveCategories,
  isTinyItem,
  sanitizeState,
} from "../src/ranking.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const menuPath = path.resolve(__dirname, "..", "public", "data", "menu.json");
const dataset = JSON.parse(fs.readFileSync(menuPath, "utf-8"));
const chainMap = Object.fromEntries(dataset.chains.map((c) => [c.id, c]));

const TOMATINHO = "Tomatinho (McLanche Feliz)";

function expectedCount(state) {
  const selected = new Set(state.selectedChains);
  const categories = getActiveCategories(state);
  return dataset.items.filter((raw) => {
    if (!selected.has(raw.chain) || !categories.has(raw.category)) return false;
    const item = state.bunlessEstimate ? applyBunlessEstimate(raw) : raw;
    return state.includeTinyItems || !isTinyItem(item);
  }).length;
}

test("MIN_RANKED_KCAL is 50 and missing or zero calories count as tiny", () => {
  assert.equal(MIN_RANKED_KCAL, 50);
  assert.equal(isTinyItem({ calories: 49.9 }), true);
  assert.equal(isTinyItem({ calories: 50 }), false);
  assert.equal(isTinyItem({ calories: 0 }), true);
  assert.equal(isTinyItem({ calories: null }), true);
  assert.equal(isTinyItem({}), true);
});

test("default state hides items under 50 kcal from the ranking", () => {
  const state = createDefaultState(dataset.chains);
  assert.equal(state.includeTinyItems, false);

  const ranked = filterAndRankItems(dataset.items, state, chainMap);
  assert.ok(ranked.length > 0);
  for (const item of ranked) {
    assert.ok(
      Number(item.calories) >= MIN_RANKED_KCAL,
      `${item.name} (${item.calories} kcal) should be hidden by default`
    );
    assert.notEqual(item.protein_per_100_kcal, null);
  }
  assert.ok(!ranked.some((i) => i.name === TOMATINHO), "Tomatinho should be hidden by default");
  assert.equal(ranked.length, expectedCount(state));
});

test("includeTinyItems brings items under 50 kcal back, Tomatinho included", () => {
  const off = createDefaultState(dataset.chains);
  const on = { ...off, includeTinyItems: true };
  const rankedOff = filterAndRankItems(dataset.items, off, chainMap);
  const rankedOn = filterAndRankItems(dataset.items, on, chainMap);

  const tinyInDefaultCategories = dataset.items.filter(
    (i) => getActiveCategories(off).has(i.category) && isTinyItem(i)
  ).length;
  assert.ok(tinyInDefaultCategories > 0, "dataset should have tiny items in default categories");
  assert.equal(rankedOn.length, rankedOff.length + tinyInDefaultCategories);
  assert.equal(rankedOn.length, expectedCount(on));

  const tomatinho = rankedOn.find((i) => i.name === TOMATINHO);
  assert.ok(tomatinho, "Tomatinho should be back when includeTinyItems is on");
  assert.ok(tomatinho.calories < MIN_RANKED_KCAL);
});

test("tiny filter uses bunless-adjusted calories", () => {
  // 180 kcal McDonald's burger: 145 kcal reference bun leaves 35 kcal once bunless.
  const burger = {
    id: "test-burger",
    chain: "mcdonalds",
    name: "Hamburger de teste",
    category: "principal",
    section: "Sanduíches de Carne Bovina",
    serving: "1 unidade",
    calories: 180,
    protein_g: 10,
  };
  assert.ok(applyBunlessEstimate(burger).calories < MIN_RANKED_KCAL);

  const base = { ...createDefaultState(dataset.chains), search: "hamburger de teste" };
  assert.equal(filterAndRankItems([burger], base, chainMap).length, 1);
  assert.equal(filterAndRankItems([burger], { ...base, bunlessEstimate: true }, chainMap).length, 0);
  const shown = filterAndRankItems(
    [burger],
    { ...base, bunlessEstimate: true, includeTinyItems: true },
    chainMap
  );
  assert.equal(shown.length, 1);
  assert.equal(shown[0].is_bunless_estimate, true);

  // Same invariant across the real dataset in bunless mode.
  const bunless = { ...createDefaultState(dataset.chains), bunlessEstimate: true };
  const ranked = filterAndRankItems(dataset.items, bunless, chainMap);
  assert.equal(ranked.length, expectedCount(bunless));
  for (const item of ranked) {
    assert.ok(Number(item.calories) >= MIN_RANKED_KCAL, `${item.name} should be hidden in bunless mode`);
  }
});

test("sanitizeState validates includeTinyItems as a boolean", () => {
  assert.equal(sanitizeState({ includeTinyItems: true }, dataset.chains).includeTinyItems, true);
  assert.equal(sanitizeState({ includeTinyItems: false }, dataset.chains).includeTinyItems, false);
  assert.equal(sanitizeState({ includeTinyItems: "true" }, dataset.chains).includeTinyItems, false);
  assert.equal(sanitizeState({ includeTinyItems: 1 }, dataset.chains).includeTinyItems, false);
  assert.equal(sanitizeState({}, dataset.chains).includeTinyItems, false);
  assert.equal(sanitizeState(null, dataset.chains).includeTinyItems, false);
});
