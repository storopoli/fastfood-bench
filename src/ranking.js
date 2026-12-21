/**
 * Pure ranking, filtering, search, formatting, and state persistence helpers
 * for fastfood-bench. Zero DOM dependencies so it runs in both browser and Node tests.
 */

export const STORAGE_KEY = "fastfood-bench:v1:state";
export const THEME_STORAGE_KEY = "fastfood-bench:v1:theme";

/**
 * Resolve active theme ("light" or "dark") from saved preference and OS default.
 */
export function resolveTheme(saved, prefersDark = false) {
  if (saved === "dark" || saved === "light") return saved;
  return prefersDark ? "dark" : "light";
}

export function toggleThemeValue(current) {
  return current === "dark" ? "light" : "dark";
}

/**
 * Items under this many kcal are hidden from the ranking by default: labels round
 * protein to whole grams, so tiny items (a 6 kcal tomato with "1 g") get noisy ratios.
 */
export const MIN_RANKED_KCAL = 50;

/**
 * True when an item falls under MIN_RANKED_KCAL. Missing or zero calories count as tiny.
 * Pass the bunless-adjusted item when that estimate is active.
 */
export function isTinyItem(item) {
  const cal = Number(item?.calories);
  return !Number.isFinite(cal) || cal < MIN_RANKED_KCAL;
}

export const DEFAULT_INCLUDED_CATEGORIES = ["principal", "acompanhamento"];

export const SORT_OPTIONS = [
  { id: "ratio_desc", label: "Proteína / 100 kcal (maior)" },
  { id: "protein_desc", label: "Proteína total (maior)" },
  { id: "calories_asc", label: "Calorias (menor)" },
  { id: "calories_desc", label: "Calorias (maior)" },
  { id: "name_asc", label: "Nome (A a Z)" },
];

export const MIN_PROTEIN_OPTIONS = [
  { value: 0, label: "Qualquer" },
  { value: 10, label: "≥ 10 g" },
  { value: 20, label: "≥ 20 g" },
  { value: 30, label: "≥ 30 g" },
];

/**
 * Reference bread deductions for the opt-in "Sem pão (estimativa)" toggle.
 * - Burger bun: 50 g standard Brazilian hamburger bun (TBCA/USP reference).
 * - Subway: official Subway Brazil Pão Italiano Branco from menu.json (85 g / 15 cm).
 */
export const BUN_ESTIMATE_REFS = {
  burger: { grams: 50, calories: 145, protein_g: 4.8, label: "pão de 50 g, TBCA" },
  subway15: { grams: 85, calories: 254, protein_g: 11, label: "Pão Italiano 15 cm do Subway" },
  subway30: { grams: 170, calories: 508, protein_g: 22, label: "Pão Italiano 30 cm do Subway" },
};

/**
 * Parse an ANVISA unit fraction from a per-100 g item note (e.g. "3/7 unidade").
 * Returns { num, den, multiplier, wholeGrams } or null.
 */
export function parseUnitFraction(note) {
  if (!note || typeof note !== "string") return null;
  const m = note.match(/(\d+)\s*\/\s*(\d+)\s*unidade/i);
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  const multiplier = den / num;
  return {
    num,
    den,
    label: `${num}/${den} unidade`,
    multiplier,
    wholeGrams: Math.round(100 * multiplier),
  };
}

/**
 * Return the reference bun deduction for an eligible sandwich, or null.
 * - Whole-unit burgers (McDonald's, Burger King, Giraffas, Habib's Genius): TBCA 50 g bun.
 * - Bob's Sanduíches (per 100 g with ANVISA unit fraction): extrapolate 1 whole unit, then deduct TBCA 50 g bun.
 * - Subway assembled subs: official Subway Brazil Pão Italiano Branco (15 cm or 30 cm).
 */
export function getBunDeduction(item) {
  if (!item || item.category !== "principal") return null;
  const ch = item.chain;
  const sec = normalizeText(item.section);
  const name = normalizeText(item.name);
  const serving = normalizeText(item.serving);

  if (ch === "bobs") {
    if (sec === "sanduiches" && (serving.startsWith("100 g") || serving.startsWith("100g"))) {
      const frac = parseUnitFraction(item.note);
      if (frac && frac.wholeGrams > 80) {
        return { ...BUN_ESTIMATE_REFS.burger, unitFraction: frac };
      }
    }
    return null;
  }

  if (serving.startsWith("100 g") || serving.startsWith("100g")) {
    return null;
  }

  if (ch === "mcdonalds") {
    if (
      sec === "sanduiches de carne bovina" ||
      sec === "familia tasty" ||
      sec === "sanduiches de frango"
    ) {
      return BUN_ESTIMATE_REFS.burger;
    }
    if (sec === "mequi 1000" && name.includes("supermc")) {
      return BUN_ESTIMATE_REFS.burger;
    }
    if (sec === "mclanche feliz" && (name.includes("hamburger") || name.includes("cheeseburger"))) {
      return BUN_ESTIMATE_REFS.burger;
    }
    if (sec === "cafe da manha" && (name.includes("burger") || name.includes("egg cheese bacon"))) {
      return BUN_ESTIMATE_REFS.burger;
    }
    return null;
  }

  if (ch === "burger-king") {
    if (name.includes("salada")) return null;
    if (
      sec === "sanduiches de carne" ||
      sec === "sanduiches whopper®" ||
      sec === "sanduiches whopper" ||
      sec === "sanduiches de frango" ||
      sec === "produtos sazonais" ||
      sec === "veggies"
    ) {
      return BUN_ESTIMATE_REFS.burger;
    }
    return null;
  }

  if (ch === "giraffas") {
    if (sec === "burger e chicken" || sec === "do tamanho da sua fome") {
      return BUN_ESTIMATE_REFS.burger;
    }
    if (sec === "vegetariano" && name.includes("croc")) {
      return BUN_ESTIMATE_REFS.burger;
    }
    return null;
  }

  if (ch === "habibs") {
    if (sec === "sanduiches" && name.includes("genius")) {
      return BUN_ESTIMATE_REFS.burger;
    }
    return null;
  }

  if (ch === "subway") {
    if (name.includes("salada")) return null;
    return name.includes("30 cm") ? BUN_ESTIMATE_REFS.subway30 : BUN_ESTIMATE_REFS.subway15;
  }

  return null;
}

/**
 * Return an estimated bunless copy of an eligible sandwich item (never mutates input).
 */
export function applyBunlessEstimate(item) {
  const spec = getBunDeduction(item);
  if (!spec) return item;
  const mult = spec.unitFraction ? spec.unitFraction.multiplier : 1;
  const baseCalories = Number(item.calories) * mult;
  const baseProtein = Number(item.protein_g) * mult;
  const newCalories = Math.round((baseCalories - spec.calories) * 10) / 10;
  const newProtein = Math.round((baseProtein - spec.protein_g) * 10) / 10;
  if (!Number.isFinite(newCalories) || newCalories <= 0 || !Number.isFinite(newProtein) || newProtein < 0) {
    return item;
  }
  // Weighed servings lose the bun's grams too; "Por porção" has no weight to adjust.
  const servingGrams = Number(String(item.serving).match(/^(\d+)\s*g\b/)?.[1]);
  let adjustedServing = item.serving;
  if (spec.unitFraction) {
    adjustedServing = `~${Math.max(1, spec.unitFraction.wholeGrams - spec.grams)} g (1 un.)`;
  } else if (servingGrams > spec.grams) {
    adjustedServing = `~${servingGrams - spec.grams} g`;
  }
  return {
    ...item,
    serving: adjustedServing,
    calories: newCalories,
    protein_g: newProtein,
    official_serving: item.serving,
    official_calories: item.calories,
    official_protein_g: item.protein_g,
    is_bunless_estimate: true,
    bun_deduction: spec,
  };
}

/**
 * Remove diacritics and lowercase for Brazilian Portuguese search.
 */
export function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Compute grams of protein per 100 kcal. Returns null if calories <= 0 or missing.
 */
export function proteinPer100Kcal(item) {
  const cal = Number(item?.calories);
  const prot = Number(item?.protein_g);
  if (!Number.isFinite(cal) || !Number.isFinite(prot) || cal <= 0) {
    return null;
  }
  return Math.round((prot / cal) * 10000) / 100;
}

/**
 * Percentage of calories coming from protein (4 kcal per gram of protein).
 * Capped at 100% in case of label rounding.
 */
export function proteinCalorieShare(item) {
  const ratio = proteinPer100Kcal(item);
  if (ratio === null) return 0;
  return Math.min(100, Math.round(ratio * 4));
}

/**
 * Create default UI state given dataset chains.
 */
export function createDefaultState(chains) {
  return {
    selectedChains: chains.map((c) => c.id),
    includeDrinks: false,
    includeSauces: false,
    includeDesserts: false,
    includeIngredients: false,
    includeSides: true,
    includeMains: true,
    bunlessEstimate: false,
    includeTinyItems: false,
    sortBy: "ratio_desc",
    minProtein: 0,
    search: "",
  };
}

/**
 * Validate and merge a saved localStorage state with known chain IDs.
 */
export function sanitizeState(saved, chains) {
  const defaults = createDefaultState(chains);
  if (!saved || typeof saved !== "object") {
    return defaults;
  }
  const validChainIds = new Set(chains.map((c) => c.id));
  const selectedChains = Array.isArray(saved.selectedChains)
    ? saved.selectedChains.filter((id) => validChainIds.has(id))
    : defaults.selectedChains;

  const validSorts = new Set(SORT_OPTIONS.map((o) => o.id));
  const validMinProt = new Set(MIN_PROTEIN_OPTIONS.map((o) => o.value));

  return {
    selectedChains,
    includeMains: typeof saved.includeMains === "boolean" ? saved.includeMains : defaults.includeMains,
    includeSides: typeof saved.includeSides === "boolean" ? saved.includeSides : defaults.includeSides,
    includeDrinks: typeof saved.includeDrinks === "boolean" ? saved.includeDrinks : defaults.includeDrinks,
    includeSauces: typeof saved.includeSauces === "boolean" ? saved.includeSauces : defaults.includeSauces,
    includeDesserts: typeof saved.includeDesserts === "boolean" ? saved.includeDesserts : defaults.includeDesserts,
    includeIngredients:
      typeof saved.includeIngredients === "boolean" ? saved.includeIngredients : defaults.includeIngredients,
    bunlessEstimate:
      typeof saved.bunlessEstimate === "boolean" ? saved.bunlessEstimate : defaults.bunlessEstimate,
    includeTinyItems:
      typeof saved.includeTinyItems === "boolean" ? saved.includeTinyItems : defaults.includeTinyItems,
    sortBy: validSorts.has(saved.sortBy) ? saved.sortBy : defaults.sortBy,
    minProtein: validMinProt.has(Number(saved.minProtein)) ? Number(saved.minProtein) : defaults.minProtein,
    search: typeof saved.search === "string" ? saved.search : "",
  };
}

/**
 * Build active category set from UI state toggles.
 */
export function getActiveCategories(state) {
  const active = new Set();
  if (state.includeMains) active.add("principal");
  if (state.includeSides) active.add("acompanhamento");
  if (state.includeDrinks) active.add("bebida");
  if (state.includeSauces) active.add("molho");
  if (state.includeDesserts) active.add("sobremesa");
  if (state.includeIngredients) active.add("ingrediente");
  return active;
}

/**
 * Filter and sort menu items according to the active UI state.
 */
export function filterAndRankItems(items, state, chainMap = {}) {
  const selected = new Set(state.selectedChains);
  const categories = getActiveCategories(state);
  const query = normalizeText(state.search);
  const queryTokens = query ? query.split(/\s+/).filter(Boolean) : [];
  const minProt = Number(state.minProtein) || 0;

  const filtered = [];
  for (const rawItem of items) {
    if (!selected.has(rawItem.chain)) continue;
    if (!categories.has(rawItem.category)) continue;

    const item = state.bunlessEstimate ? applyBunlessEstimate(rawItem) : rawItem;
    if (!state.includeTinyItems && isTinyItem(item)) continue;
    if ((Number(item.protein_g) || 0) < minProt) continue;

    if (queryTokens.length > 0) {
      const chainName = chainMap[item.chain]?.name ?? item.chain;
      const haystack = normalizeText(
        `${item.name} ${item.section ?? ""} ${item.note ?? ""} ${chainName}`
      );
      if (!queryTokens.every((tok) => haystack.includes(tok))) continue;
    }

    const ratio = proteinPer100Kcal(item);
    filtered.push({
      ...item,
      protein_per_100_kcal: ratio,
      protein_cal_share: proteinCalorieShare(item),
    });
  }

  const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });

  filtered.sort((a, b) => {
    switch (state.sortBy) {
      case "protein_desc": {
        const diff = (b.protein_g ?? -1) - (a.protein_g ?? -1);
        if (diff !== 0) return diff;
        return (b.protein_per_100_kcal ?? -1) - (a.protein_per_100_kcal ?? -1);
      }
      case "calories_asc": {
        const diff = (a.calories ?? Infinity) - (b.calories ?? Infinity);
        if (diff !== 0) return diff;
        return (b.protein_g ?? -1) - (a.protein_g ?? -1);
      }
      case "calories_desc": {
        const diff = (b.calories ?? -1) - (a.calories ?? -1);
        if (diff !== 0) return diff;
        return (b.protein_g ?? -1) - (a.protein_g ?? -1);
      }
      case "name_asc":
        return collator.compare(a.name, b.name);
      case "ratio_desc":
      default: {
        const aNull = a.protein_per_100_kcal === null;
        const bNull = b.protein_per_100_kcal === null;
        if (aNull !== bNull) return aNull ? 1 : -1;
        const diff = (b.protein_per_100_kcal ?? -1) - (a.protein_per_100_kcal ?? -1);
        if (diff !== 0) return diff;
        const protDiff = (b.protein_g ?? -1) - (a.protein_g ?? -1);
        if (protDiff !== 0) return protDiff;
        return collator.compare(a.name, b.name);
      }
    }
  });

  return filtered;
}

const fmtInt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const fmtDec1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 1 });
const fmtDec2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatKcal(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "-";
  const n = Number(v);
  return Number.isInteger(n) ? fmtInt.format(n) : fmtDec1.format(n);
}

export function formatGrams(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "-";
  return `${fmtDec1.format(Number(v))} g`;
}

export function formatRatio(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "-";
  return fmtDec2.format(Number(v));
}

export function formatIsoDatePtBr(iso) {
  if (!iso || typeof iso !== "string") return "-";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}
