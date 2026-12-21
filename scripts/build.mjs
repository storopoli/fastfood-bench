#!/usr/bin/env node
/**
 * Static build script for fastfood-bench.
 * Validates public/data/menu.json and assembles the static site into dist/.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcDir = path.join(rootDir, "src");
const publicDir = path.join(rootDir, "public");
const distDir = path.join(rootDir, "dist");
const menuPath = path.join(publicDir, "data", "menu.json");

const REQUIRED_CHAINS = ["mcdonalds", "habibs", "burger-king", "bobs", "subway", "giraffas"];
const VALID_CATEGORIES = new Set(["principal", "acompanhamento", "bebida", "molho", "sobremesa", "ingrediente"]);

function validateDataset(data) {
  if (!data || typeof data !== "object") throw new Error("menu.json must be an object");
  if (!Array.isArray(data.chains) || !Array.isArray(data.items)) {
    throw new Error("menu.json must contain chains[] and items[]");
  }

  const chainIds = new Set(data.chains.map((c) => c.id));
  for (const req of REQUIRED_CHAINS) {
    if (!chainIds.has(req)) throw new Error(`Missing required chain in menu.json: ${req}`);
  }
  for (const chain of data.chains) {
    if (!chain.source_url || !chain.checked_at) {
      throw new Error(`Chain ${chain.id} is missing source_url or checked_at`);
    }
  }

  const seenIds = new Set();
  const counts = {};
  for (const item of data.items) {
    if (!item.id || seenIds.has(item.id)) {
      throw new Error(`Duplicate or missing item id: ${item.id}`);
    }
    seenIds.add(item.id);

    if (!chainIds.has(item.chain)) {
      throw new Error(`Item ${item.id} references unknown chain ${item.chain}`);
    }
    if (!VALID_CATEGORIES.has(item.category)) {
      throw new Error(`Item ${item.id} has invalid category ${item.category}`);
    }
    if (typeof item.calories !== "number" || !Number.isFinite(item.calories) || item.calories < 0) {
      throw new Error(`Item ${item.id} has invalid calories: ${item.calories}`);
    }
    if (typeof item.protein_g !== "number" || !Number.isFinite(item.protein_g) || item.protein_g < 0) {
      throw new Error(`Item ${item.id} has invalid protein_g: ${item.protein_g}`);
    }
    const expectedRatio =
      item.calories > 0 ? Math.round((item.protein_g / item.calories) * 10000) / 100 : null;
    if (item.protein_per_100_kcal !== expectedRatio) {
      throw new Error(
        `Item ${item.id} ratio mismatch: got ${item.protein_per_100_kcal}, expected ${expectedRatio}`
      );
    }
    if (
      item.image_url !== null &&
      item.image_url !== undefined &&
      (typeof item.image_url !== "string" || !item.image_url.startsWith("https://"))
    ) {
      throw new Error(`Item ${item.id} has invalid image_url: ${item.image_url}`);
    }
    counts[item.chain] = (counts[item.chain] || 0) + 1;
  }

  if (data.item_count !== data.items.length) {
    throw new Error(`item_count (${data.item_count}) !== items.length (${data.items.length})`);
  }
  for (const chain of data.chains) {
    const actual = counts[chain.id] || 0;
    if (chain.item_count !== actual) {
      throw new Error(`Chain ${chain.id} item_count (${chain.item_count}) !== actual (${actual})`);
    }
  }
}

const ALCOHOL_RE = /caipirinha|cacha[cç]a|vodka|cerveja|chopp/i;

/**
 * Non-fatal sanity checks. These catch parser slips (values read from the wrong
 * column, rows copied from a neighbour) that the strict checks above can't see.
 * They warn instead of failing because fixing them needs the source PDFs.
 */
function plausibilityWarnings(data) {
  const warnings = [];
  const fingerprints = new Map();
  for (const item of data.items) {
    const { calories: kcal, protein_g: p, carbs_g: c, fat_g: f } = item;
    if (![p, c, f].every((v) => typeof v === "number")) continue;

    // Atwater: 4 kcal/g protein and carbs, 9 kcal/g fat. Alcohol (7 kcal/g) isn't listed, so skip drinks with it.
    const estimate = 4 * p + 4 * c + 9 * f;
    if (!ALCOHOL_RE.test(item.name) && Math.abs(estimate - kcal) > Math.max(50, 0.4 * Math.max(estimate, kcal))) {
      warnings.push(`${item.id}: ${kcal} kcal declared, macros add up to ~${Math.round(estimate)} kcal`);
    }

    const grams = Number(String(item.serving).match(/^(\d+)\s*g\b/)?.[1]);
    if (grams && p + c + f > grams * 1.02) {
      warnings.push(`${item.id}: ${Math.round(p + c + f)} g of macros in a ${grams} g serving`);
    }

    if (kcal > 0) {
      const key = [item.chain, kcal, p, c, f].join("|");
      const twin = fingerprints.get(key);
      // Flavours often share a label, but the same numbers at two portion sizes can't both be right.
      if (twin && twin.serving !== item.serving) {
        warnings.push(`${item.id} (${item.serving}): same kcal and macros as ${twin.id} (${twin.serving})`);
      }
      fingerprints.set(key, item);
    }
  }
  return warnings;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) {
      copyDir(src, dst);
    } else {
      fs.copyFileSync(src, dst);
    }
  }
}

const rawJson = fs.readFileSync(menuPath, "utf-8");
const data = JSON.parse(rawJson);
validateDataset(data);

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

copyDir(srcDir, distDir);
copyDir(publicDir, distDir);

const sizeKb = (Buffer.byteLength(rawJson, "utf-8") / 1024).toFixed(1);
console.log(`fastfood-bench built to ${path.relative(rootDir, distDir)}/`);
console.log(`Validated menu.json: ${data.items.length} items across ${data.chains.length} chains (${sizeKb} KB)`);

const warnings = plausibilityWarnings(data);
if (warnings.length > 0) {
  console.warn(`\n${warnings.length} item(s) look implausible. Check them against the source tables:`);
  for (const w of warnings) console.warn(`  - ${w}`);
}
