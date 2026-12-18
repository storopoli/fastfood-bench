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
