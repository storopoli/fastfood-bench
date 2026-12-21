#!/usr/bin/env node
/**
 * Minimal zero-dependency static preview server for dist/.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "..", "dist");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

if (!fs.existsSync(distDir)) {
  console.error("dist/ não encontrado. Rode `npm run build` antes de `npm run preview`.");
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const urlPath = new URL(req.url || "/", `http://${host}:${port}`).pathname;
  let rel;
  try {
    rel = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad request");
    return;
  }
  const resolved = path.resolve(distDir, "." + rel);

  // Compare against distDir plus a separator so a sibling like dist-old/ can't match.
  if (resolved !== distDir && !resolved.startsWith(distDir + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let target = resolved;
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }

  if (!fs.existsSync(target)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const headers = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-cache",
  };
  if (ext === ".json") {
    headers["Access-Control-Allow-Origin"] = "*";
  }

  res.writeHead(200, headers);
  fs.createReadStream(target).pipe(res);
});

server.listen(port, host, () => {
  console.log(`fastfood-bench preview disponível em http://${host}:${port}`);
});
