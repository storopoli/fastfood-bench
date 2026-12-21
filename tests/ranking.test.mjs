import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyBunlessEstimate,
  createDefaultState,
  filterAndRankItems,
  formatIsoDatePtBr,
  formatRatio,
  getBunDeduction,
  normalizeText,
  proteinPer100Kcal,
  resolveTheme,
  sanitizeState,
  toggleThemeValue,
} from "../src/ranking.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const menuPath = path.resolve(__dirname, "..", "public", "data", "menu.json");
const dataset = JSON.parse(fs.readFileSync(menuPath, "utf-8"));
const chainMap = Object.fromEntries(dataset.chains.map((c) => [c.id, c]));

test("menu.json contains all 6 v1 chains with verified items and provenance metadata", () => {
  const ids = dataset.chains.map((c) => c.id);
  assert.deepEqual(ids, ["mcdonalds", "habibs", "burger-king", "bobs", "subway", "giraffas"]);
  for (const chain of dataset.chains) {
    assert.ok(chain.source_url.startsWith("https://"), `${chain.id} should have https source_url`);
    assert.match(chain.checked_at, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(chain.item_count > 0, `${chain.id} should have verified items`);
  }
  const bigMac = dataset.items.find((i) => i.chain === "mcdonalds" && i.name === "Big Mac");
  assert.ok(bigMac, "McDonald's Big Mac should be present");
  assert.equal(bigMac.calories, 524);
  assert.equal(bigMac.protein_g, 26);
  assert.equal(bigMac.serving, "Por porção");
  assert.ok(bigMac.image_url && bigMac.image_url.startsWith("https://"), "Big Mac should have official image_url");

  for (const item of dataset.items) {
    assert.ok(
      item.image_url === null || (typeof item.image_url === "string" && item.image_url.startsWith("https://")),
      `invalid image_url on ${item.id}: ${item.image_url}`
    );
  }
  assert.equal(dataset.items.filter((i) => i.chain === "mcdonalds" && i.image_url).length, 167);
  assert.equal(dataset.items.filter((i) => i.chain === "bobs" && i.image_url).length, 77);
  assert.ok(dataset.items.filter((i) => i.chain === "giraffas" && i.image_url).length >= 60);
  assert.ok(dataset.items.filter((i) => i.chain === "burger-king" && i.image_url).length >= 50);
  assert.ok(dataset.items.filter((i) => i.chain === "habibs" && i.image_url).length >= 50);
  assert.ok(dataset.items.filter((i) => i.chain === "subway" && i.image_url).length >= 20);
});

test("default state excludes drinks, sauces, desserts, and ingredients", () => {
  const state = createDefaultState(dataset.chains);
  const ranked = filterAndRankItems(dataset.items, state, chainMap);
  assert.ok(ranked.length > 0);
  for (const item of ranked) {
    assert.ok(
      item.category === "principal" || item.category === "acompanhamento",
      `unexpected category in default view: ${item.category}`
    );
  }
  // Sorted descending by protein_per_100_kcal
  for (let i = 1; i < ranked.length; i++) {
    const prev = ranked[i - 1].protein_per_100_kcal;
    const curr = ranked[i].protein_per_100_kcal;
    if (prev !== null && curr !== null) {
      assert.ok(prev >= curr, `ranking out of order at index ${i}: ${prev} < ${curr}`);
    }
  }
});

test("toggling chains dynamically re-ranks leaderboard", () => {
  const stateAll = createDefaultState(dataset.chains);
  const topAll = filterAndRankItems(dataset.items, stateAll, chainMap)[0];
  assert.equal(topAll.chain, "giraffas");

  const stateOnlyBkBobs = { ...stateAll, selectedChains: ["burger-king", "bobs"] };
  const rankedBkBobs = filterAndRankItems(dataset.items, stateOnlyBkBobs, chainMap);
  assert.ok(rankedBkBobs.length > 0);
  assert.ok(rankedBkBobs.every((i) => i.chain === "burger-king" || i.chain === "bobs"));
  assert.equal(rankedBkBobs[0].chain, "bobs");
  assert.equal(rankedBkBobs[0].name, "Tiras de Frango");

  const stateOnlyBk = { ...stateAll, selectedChains: ["burger-king"] };
  const rankedBk = filterAndRankItems(dataset.items, stateOnlyBk, chainMap);
  assert.equal(rankedBk[0].chain, "burger-king");
  assert.equal(rankedBk[0].name, "Chicken Bacon Catupiry®");
});

test("toggles for drinks, sauces, desserts, and ingredients add those categories", () => {
  const base = createDefaultState(dataset.chains);
  const baseLen = filterAndRankItems(dataset.items, base, chainMap).length;

  const withDrinks = filterAndRankItems(dataset.items, { ...base, includeDrinks: true }, chainMap);
  assert.ok(withDrinks.length > baseLen);
  assert.ok(withDrinks.some((i) => i.category === "bebida"));

  const withIngredients = filterAndRankItems(
    dataset.items,
    { ...base, selectedChains: ["subway"], includeIngredients: true },
    chainMap
  );
  assert.ok(withIngredients.some((i) => i.category === "ingrediente"));
});

test("accent-insensitive multi-token search works for Brazilian Portuguese terms", () => {
  const state = { ...createDefaultState(dataset.chains), search: "file frango" };
  const ranked = filterAndRankItems(dataset.items, state, chainMap);
  assert.ok(ranked.length > 0);
  assert.ok(ranked.some((i) => i.name === "Filé de Frango Grelhado"));

  const stateFile = { ...createDefaultState(dataset.chains), search: "tilapia" };
  const tilapia = filterAndRankItems(dataset.items, stateFile, chainMap);
  assert.ok(tilapia.length > 0);
  assert.ok(tilapia.every((i) => normalizeText(i.name).includes("tilapia")));
});

test("sanitizeState handles corrupt localStorage values gracefully", () => {
  const cleaned = sanitizeState(
    {
      selectedChains: ["burger-king", "unknown-chain"],
      includeDrinks: true,
      sortBy: "invalid_sort",
      minProtein: 999,
    },
    dataset.chains
  );
  assert.deepEqual(cleaned.selectedChains, ["burger-king"]);
  assert.equal(cleaned.includeDrinks, true);
  assert.equal(cleaned.sortBy, "ratio_desc");
  assert.equal(cleaned.minProtein, 0);
});

test("numeric & date formatting and ratio math", () => {
  assert.equal(proteinPer100Kcal({ calories: 201, protein_g: 34 }), 16.92);
  assert.equal(proteinPer100Kcal({ calories: 0, protein_g: 0 }), null);
  assert.equal(formatRatio(17.24), "17,24");
  assert.equal(formatIsoDatePtBr("2026-12-18"), "18/12/2026");
});

test("theme resolution respects saved preference and OS fallback", () => {
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme(null, true), "dark");
  assert.equal(resolveTheme(null, false), "light");
  assert.equal(resolveTheme("invalid", true), "dark");
  assert.equal(toggleThemeValue("light"), "dark");
  assert.equal(toggleThemeValue("dark"), "light");
});

test("bunless estimate adjusts eligible whole sandwiches without mutating menu.json or per-100g items", () => {
  const base = createDefaultState(dataset.chains);
  assert.equal(base.bunlessEstimate, false);

  const ranked = filterAndRankItems(dataset.items, { ...base, bunlessEstimate: true }, chainMap);

  // Subway 15 cm uses official Pão Italiano Branco (-254 kcal, -11 g prot)
  const sub15 = ranked.find((i) => i.chain === "subway" && i.name === "Frango Desfiado em Dobro sem Queijo");
  assert.ok(sub15 && sub15.is_bunless_estimate);
  assert.equal(sub15.calories, 170);
  assert.equal(sub15.protein_g, 28);
  assert.equal(sub15.official_calories, 424);
  // Weighed servings lose the bread's 85 g; unweighed ones ("Por porção") stay as-is
  assert.equal(sub15.official_serving, "312 g");
  assert.equal(sub15.serving, "~227 g");

  // McDonald's Big Mac uses TBCA 50 g reference bun (-145 kcal, -4.8 g prot)
  const bigMac = ranked.find((i) => i.chain === "mcdonalds" && i.name === "Big Mac");
  assert.ok(bigMac && bigMac.is_bunless_estimate);
  assert.equal(bigMac.calories, 379);
  assert.equal(bigMac.protein_g, 21.2);
  assert.equal(bigMac.serving, "Por porção");

  // Original dataset item remains untouched
  const rawBigMac = dataset.items.find((i) => i.chain === "mcdonalds" && i.name === "Big Mac");
  assert.equal(rawBigMac.calories, 524);
  assert.equal(rawBigMac.protein_g, 26);

  // Bob's sandwiches extrapolate from ANVISA unit fraction (e.g. Big Bob: 100 g = 3/7 un -> ~233 g) then deduct TBCA 50 g bun
  const bobsBigBob = ranked.find((i) => i.chain === "bobs" && i.name === "Big Bob");
  assert.ok(bobsBigBob && bobsBigBob.is_bunless_estimate);
  assert.equal(bobsBigBob.official_calories, 258);
  assert.equal(bobsBigBob.calories, 457);
  assert.equal(bobsBigBob.protein_g, 20.9);
  assert.equal(bobsBigBob.serving, "~183 g (1 un.)");

  // Non-sandwiches (Subway salad, Habib's Beirute per 100 g) are never modified
  const subSalad = ranked.find((i) => i.chain === "subway" && i.name === "Salada de Frango Desfiado");
  assert.ok(subSalad && !subSalad.is_bunless_estimate);
  const habibsBeirute = ranked.find((i) => i.chain === "habibs" && i.name === "Beirute Super Burger");
  assert.ok(habibsBeirute && !habibsBeirute.is_bunless_estimate);

  // Sanity: every estimated item has positive calories and non-negative protein (93 + 20 Bob's = 113)
  const estItems = ranked.filter((i) => i.is_bunless_estimate);
  assert.equal(estItems.length, 113);
  for (const item of estItems) {
    assert.ok(item.calories > 0 && item.protein_g >= 0);
  }
  assert.equal(getBunDeduction(subSalad), null);
  assert.equal(applyBunlessEstimate(subSalad), subSalad);

  // sanitizeState preserves bunlessEstimate boolean
  assert.equal(sanitizeState({ bunlessEstimate: true }, dataset.chains).bunlessEstimate, true);
});
