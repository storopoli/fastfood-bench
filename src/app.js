import {
  MIN_PROTEIN_OPTIONS,
  SORT_OPTIONS,
  STORAGE_KEY,
  THEME_STORAGE_KEY,
  createDefaultState,
  filterAndRankItems,
  formatGrams,
  formatIsoDatePtBr,
  formatKcal,
  formatRatio,
  resolveTheme,
  sanitizeState,
  toggleThemeValue,
} from "./ranking.js";

const PAGE_SIZE = 40;

const CHAIN_MONOGRAMS = {
  mcdonalds: "MC",
  habibs: "HB",
  "burger-king": "BK",
  bobs: "BB",
  subway: "SW",
  giraffas: "GF",
};

let dataset = null;
let chainMap = {};
let state = null;
let visibleLimit = PAGE_SIZE;

const els = {
  datasetMeta: document.getElementById("dataset-meta"),
  heroRank: document.getElementById("hero-rank"),
  heroChain: document.getElementById("hero-chain"),
  heroThumb: document.getElementById("hero-thumb"),
  heroThumbImg: document.getElementById("hero-thumb-img"),
  heroName: document.getElementById("hero-name"),
  heroMeta: document.getElementById("hero-meta"),
  heroRatio: document.getElementById("hero-ratio"),
  heroBar: document.getElementById("hero-bar"),
  chainGrid: document.getElementById("chain-grid"),
  blockedBanner: document.getElementById("blocked-banner"),
  blockedBannerText: document.getElementById("blocked-banner-text"),
  bunlessBanner: document.getElementById("bunless-banner"),
  resultsSummary: document.getElementById("results-summary"),
  searchInput: document.getElementById("search-input"),
  sortSelect: document.getElementById("sort-select"),
  minProteinSelect: document.getElementById("min-protein-select"),
  emptyState: document.getElementById("empty-state"),
  emptyTitle: document.getElementById("empty-title"),
  emptyDesc: document.getElementById("empty-desc"),
  tableWrap: document.getElementById("table-wrap"),
  tbody: document.getElementById("rank-tbody"),
  moreRow: document.getElementById("more-row"),
  btnMore: document.getElementById("btn-more"),
  btnShowAll: document.getElementById("btn-show-all"),
  btnSelectAll: document.getElementById("btn-select-all"),
  btnClearChains: document.getElementById("btn-clear-chains"),
  btnResetFilters: document.getElementById("btn-reset-filters"),
  btnEmptyRecover: document.getElementById("btn-empty-recover"),
  btnCopyCurl: document.getElementById("btn-copy-curl"),
  curlSnippet: document.getElementById("curl-snippet"),
  sourcesGrid: document.getElementById("sources-grid"),
  themeToggle: document.getElementById("theme-toggle"),
  lightbox: document.getElementById("lightbox"),
  lightboxClose: document.getElementById("lightbox-close"),
  lightboxImg: document.getElementById("lightbox-img"),
  lightboxTitle: document.getElementById("lightbox-title"),
  lightboxSub: document.getElementById("lightbox-sub"),
};

let lastLightboxTrigger = null;

function openLightbox({ src, title, sub, trigger }) {
  if (!src || !els.lightbox) return;
  lastLightboxTrigger = trigger || document.activeElement;
  els.lightboxImg.src = src;
  els.lightboxImg.alt = title || "";
  els.lightboxTitle.textContent = title || "";
  els.lightboxSub.textContent = sub || "";
  els.lightbox.hidden = false;
  document.body.style.overflow = "hidden";
  els.lightboxClose.focus();
}

function closeLightbox() {
  if (!els.lightbox || els.lightbox.hidden) return;
  els.lightbox.hidden = true;
  els.lightboxImg.removeAttribute("src");
  document.body.style.overflow = "";
  if (lastLightboxTrigger && typeof lastLightboxTrigger.focus === "function") {
    lastLightboxTrigger.focus();
  }
  lastLightboxTrigger = null;
}

function applyTheme(theme, persist = false) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? "#0F1311" : "#0B6E4F");
  }
  if (els.themeToggle) {
    const nextLabel = theme === "dark" ? "Ativar modo claro" : "Ativar modo escuro";
    els.themeToggle.setAttribute("aria-label", nextLabel);
    els.themeToggle.setAttribute("title", nextLabel);
    els.themeToggle.setAttribute("aria-pressed", String(theme === "dark"));
  }
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage restrictions
    }
  }
}

function readSavedTheme() {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function initTheme() {
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  applyTheme(resolveTheme(readSavedTheme(), Boolean(media?.matches)), false);

  if (media && typeof media.addEventListener === "function") {
    media.addEventListener("change", (event) => {
      if (!readSavedTheme()) {
        applyTheme(resolveTheme(null, event.matches), false);
      }
    });
  }

  if (els.themeToggle) {
    els.themeToggle.addEventListener("click", () => {
      const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
      applyTheme(toggleThemeValue(current), true);
    });
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function loadState(chains) {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState(chains);
    return sanitizeState(JSON.parse(raw), chains);
  } catch {
    return createDefaultState(chains);
  }
}

function saveState() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function renderChainBadge(chainId) {
  const c = chainMap[chainId];
  if (!c) return escapeHtml(chainId);
  return `<span class="chain-badge" style="--chain-color:${escapeHtml(c.color)}"><span class="chain-badge-dot"></span>${escapeHtml(c.name)}</span>`;
}

function renderItemThumb(item) {
  const c = chainMap[item.chain];
  const color = c?.color ?? "#0B6E4F";
  const chainName = c?.name ?? item.chain;
  const mono = CHAIN_MONOGRAMS[item.chain] ?? item.chain.slice(0, 2).toUpperCase();
  if (item.image_url) {
    const estPrefix = item.is_bunless_estimate ? "~" : "";
    const sub = `${chainName} · ${item.serving} · ${estPrefix}${formatKcal(item.calories)} kcal · ${estPrefix}${formatGrams(item.protein_g)} prot`;
    return `
      <button
        type="button"
        class="item-thumb item-thumb-btn"
        style="--chain-color:${escapeHtml(color)}"
        data-mono="${escapeHtml(mono)}"
        data-lightbox-src="${escapeHtml(item.image_url)}"
        data-lightbox-title="${escapeHtml(item.name)}"
        data-lightbox-sub="${escapeHtml(sub)}"
        aria-label="Ampliar foto de ${escapeHtml(item.name)}"
        title="Ampliar foto"
      >
        <img
          class="item-thumb-img"
          src="${escapeHtml(item.image_url)}"
          alt=""
          width="44"
          height="44"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
        >
      </button>
    `;
  }
  return `<span class="item-thumb is-fallback" style="--chain-color:${escapeHtml(color)}" aria-hidden="true"><span class="item-thumb-mono">${escapeHtml(mono)}</span></span>`;
}

function compactItemNote(note) {
  if (!note) return "";
  if (note.startsWith("Valores oficiais por ")) return "";
  if (note === "Apenas a proteína (sem acompanhamentos)") return "Só a proteína";
  if (note === "Apenas a proteína da salada") return "Só a proteína";
  if (note === "Giraprato · apenas a proteína") return "Só a proteína";
  if (note === "Sanduíche calculado sem molho") return "Sem molho";
  if (note === "Produto sazonal") return "Sazonal";
  if (note === "Adicional individual") return "";
  if (note.includes("(Monte seu Sub)")) return "Monte seu Sub";
  if (note.includes("Méqui 1000")) return "Méqui 1000";
  if (note.length > 42) return `${note.slice(0, 39)}...`;
  return note;
}

function shortSourceDate(sourceDate) {
  if (!sourceDate) return "-";
  const isoDay = sourceDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDay) return `${isoDay[3]}/${isoDay[2]}/${isoDay[1]}`;
  const isoMonth = sourceDate.match(/^(\d{4})-(\d{2})/);
  if (isoMonth) return `${isoMonth[2]}/${isoMonth[1]}`;
  return sourceDate;
}

function shortSourceHost(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "");
    return u.pathname.toLowerCase().endsWith(".pdf") ? `${host} (PDF)` : host;
  } catch {
    return url;
  }
}

function populateSelects() {
  els.sortSelect.innerHTML = SORT_OPTIONS.map(
    (opt) => `<option value="${escapeHtml(opt.id)}">${escapeHtml(opt.label)}</option>`
  ).join("");

  els.minProteinSelect.innerHTML = MIN_PROTEIN_OPTIONS.map(
    (opt) => `<option value="${opt.value}">${escapeHtml(opt.label)}</option>`
  ).join("");
}

function syncControlsFromState() {
  els.searchInput.value = state.search;
  els.sortSelect.value = state.sortBy;
  els.minProteinSelect.value = String(state.minProtein);

  document.querySelectorAll("[data-toggle]").forEach((btn) => {
    const key = btn.dataset.toggle;
    const active = String(Boolean(state[key]));
    if (btn.getAttribute("role") === "switch") {
      btn.setAttribute("aria-checked", active);
    } else {
      btn.setAttribute("aria-pressed", active);
    }
  });
}

function renderChains() {
  const selected = new Set(state.selectedChains);

  els.chainGrid.innerHTML = dataset.chains
    .map((c) => {
      const isSelected = selected.has(c.id);
      const isBlocked = c.item_count === 0;
      const metaText = isBlocked
        ? "0 itens · WAF"
        : `${c.item_count} ${c.item_count === 1 ? "item" : "itens"}`;

      return `
        <button
          type="button"
          class="chain-card ${isBlocked ? "is-blocked" : ""}"
          data-chain-id="${escapeHtml(c.id)}"
          aria-pressed="${isSelected ? "true" : "false"}"
          style="--chain-color:${escapeHtml(c.color)}"
        >
          <span class="chain-card-top">
            <span class="chain-dot" aria-hidden="true"></span>
            <span class="chain-check" aria-hidden="true">${isSelected ? "✓" : ""}</span>
          </span>
          <span class="chain-card-name">${escapeHtml(c.name)}</span>
          <span class="chain-card-meta">${escapeHtml(metaText)}</span>
        </button>
      `;
    })
    .join("");

  const blockedSelected = dataset.chains.filter((c) => selected.has(c.id) && c.item_count === 0);
  if (blockedSelected.length > 0) {
    const names = blockedSelected.map((c) => c.name).join(" e ");
    els.blockedBannerText.textContent = `${names}: sem dados disponíveis (WAF). `;
    els.blockedBanner.hidden = false;
  } else {
    els.blockedBanner.hidden = true;
  }
}

function updateCategoryCounts() {
  const selected = new Set(state.selectedChains);
  const counts = {
    principal: 0,
    acompanhamento: 0,
    bebida: 0,
    molho: 0,
    sobremesa: 0,
    ingrediente: 0,
  };
  for (const item of dataset.items) {
    if (!selected.has(item.chain)) continue;
    if (Object.prototype.hasOwnProperty.call(counts, item.category)) {
      counts[item.category] += 1;
    }
  }
  document.querySelectorAll("[data-cat-count]").forEach((el) => {
    const cat = el.dataset.catCount;
    el.textContent = String(counts[cat] ?? 0);
  });
}

function renderSpotlight(ranked) {
  const best = ranked.find((item) => item.protein_per_100_kcal !== null);
  if (!best) {
    els.heroRank.textContent = "Sem itens";
    els.heroChain.innerHTML = "";
    els.heroThumb.hidden = true;
    els.heroThumbImg.removeAttribute("src");
    els.heroName.textContent = "Selecione uma rede";
    els.heroMeta.textContent = "";
    els.heroRatio.textContent = "-";
    els.heroBar.style.width = "0%";
    return;
  }

  const byRatio = [...ranked]
    .filter((i) => i.protein_per_100_kcal !== null)
    .sort((a, b) => b.protein_per_100_kcal - a.protein_per_100_kcal || b.protein_g - a.protein_g);
  const top = byRatio[0];
  const barPct = Math.min(100, Math.round((top.protein_per_100_kcal / 25) * 100));

  els.heroRank.textContent = top.is_bunless_estimate
    ? `Nº 1 · Sem pão (est.) · ${ranked.length} ${ranked.length === 1 ? "item" : "itens"}`
    : `Nº 1 · ${ranked.length} ${ranked.length === 1 ? "item" : "itens"}`;
  els.heroChain.innerHTML = renderChainBadge(top.chain);
  const estPrefix = top.is_bunless_estimate ? "~" : "";
  const heroChainName = chainMap[top.chain]?.name ?? top.chain;
  if (top.image_url) {
    els.heroThumbImg.src = top.image_url;
    els.heroThumb.dataset.lightboxSrc = top.image_url;
    els.heroThumb.dataset.lightboxTitle = top.name;
    els.heroThumb.dataset.lightboxSub = `${heroChainName} · ${top.serving} · ${estPrefix}${formatKcal(top.calories)} kcal · ${estPrefix}${formatGrams(top.protein_g)} prot`;
    els.heroThumb.setAttribute("aria-label", `Ampliar foto de ${top.name}`);
    els.heroThumb.hidden = false;
  } else {
    els.heroThumb.hidden = true;
    els.heroThumbImg.removeAttribute("src");
    delete els.heroThumb.dataset.lightboxSrc;
  }
  els.heroName.textContent = top.name;
  els.heroRatio.textContent = `${estPrefix}${formatRatio(top.protein_per_100_kcal)}`;
  els.heroBar.style.width = `${barPct}%`;
  els.heroMeta.textContent = `${top.serving} · ${estPrefix}${formatKcal(top.calories)} kcal · ${estPrefix}${formatGrams(top.protein_g)} prot · ${top.protein_cal_share}% kcal`;
}

function renderTable(ranked) {
  const activeChainsWithData = dataset.chains.filter(
    (c) => state.selectedChains.includes(c.id) && c.item_count > 0
  ).length;

  els.resultsSummary.textContent =
    ranked.length > 0
      ? `${Math.min(visibleLimit, ranked.length)} de ${ranked.length} ${
          ranked.length === 1 ? "item" : "itens"
        } · ${activeChainsWithData} ${activeChainsWithData === 1 ? "rede" : "redes"}`
      : "0 itens";

  if (ranked.length === 0) {
    els.tableWrap.hidden = true;
    els.moreRow.hidden = true;
    els.emptyState.hidden = false;

    if (state.selectedChains.length === 0) {
      els.emptyTitle.textContent = "Nenhuma rede selecionada";
      els.emptyDesc.textContent = "Marque uma ou mais redes acima.";
    } else if (activeChainsWithData === 0) {
      els.emptyTitle.textContent = "Sem itens nessas redes";
      els.emptyDesc.textContent = "Ative outra rede acima.";
    } else {
      els.emptyTitle.textContent = "Nenhum item encontrado";
      els.emptyDesc.textContent = "Ajuste a busca ou os filtros.";
    }
    return;
  }

  els.emptyState.hidden = true;
  els.tableWrap.hidden = false;

  const slice = ranked.slice(0, visibleLimit);
  const maxRatio = Math.max(
    1,
    ...ranked.map((item) => (item.protein_per_100_kcal !== null ? item.protein_per_100_kcal : 0))
  );

  els.tbody.innerHTML = slice
    .map((item, index) => {
      const rank = index + 1;
      const ratio = item.protein_per_100_kcal;
      const fillPct = ratio !== null ? Math.min(100, Math.round((ratio / maxRatio) * 100)) : 0;
      const isTop = rank === 1 && state.sortBy === "ratio_desc";
      const catLabel = dataset.categories[item.category]?.label ?? item.category;
      const showSection =
        item.section && item.section.trim().toLowerCase() !== catLabel.trim().toLowerCase();
      const shortNote = compactItemNote(item.note);
      const isEst = Boolean(item.is_bunless_estimate);
      const estPrefix = isEst ? "~" : "";
      const estTitle = isEst
        ? item.bun_deduction.unitFraction
          ? `Estimativa sem pão: extrapolado de 100 g (${item.bun_deduction.unitFraction.label}, ~${item.bun_deduction.unitFraction.wholeGrams} g/un.) menos ${formatKcal(item.bun_deduction.calories)} kcal e ${formatGrams(item.bun_deduction.protein_g)} (${item.bun_deduction.label}). Oficial: ${formatKcal(item.official_calories)} kcal, ${formatGrams(item.official_protein_g)} / ${item.official_serving}.`
          : `Estimativa sem pão: -${formatKcal(item.bun_deduction.calories)} kcal e -${formatGrams(item.bun_deduction.protein_g)} (${item.bun_deduction.label}). Oficial: ${formatKcal(item.official_calories)} kcal, ${formatGrams(item.official_protein_g)}.`
        : "";

      return `
        <tr class="${isTop ? "is-top-rank" : ""}">
          <td class="col-rank">#${rank}</td>
          <td class="col-chain">${renderChainBadge(item.chain)}</td>
          <td class="col-item">
            <div class="item-row">
              ${renderItemThumb(item)}
              <div class="item-text">
                <div class="item-title">${escapeHtml(item.name)}</div>
                <div class="item-sub">
                  ${isEst ? `<span class="est-badge" title="${escapeHtml(estTitle)}">Sem pão (est.)</span>` : ""}
                  <span class="item-tag">${escapeHtml(catLabel)}</span>
                  ${showSection ? `<span>${escapeHtml(item.section)}</span>` : ""}
                  ${
                    shortNote
                      ? `<span class="item-note" title="${escapeHtml(item.note)}">· ${escapeHtml(shortNote)}</span>`
                      : ""
                  }
                </div>
              </div>
            </div>
          </td>
          <td class="col-serving">${escapeHtml(item.serving)}</td>
          <td class="col-num col-cal" ${isEst ? `title="${escapeHtml(estTitle)}"` : ""}>${estPrefix}${formatKcal(item.calories)} kcal</td>
          <td class="col-num col-prot val-strong" ${isEst ? `title="${escapeHtml(estTitle)}"` : ""}>${estPrefix}${formatGrams(item.protein_g)}</td>
          <td class="col-ratio" ${isEst ? `title="${escapeHtml(estTitle)}"` : ""}>
            <div class="ratio-cell">
              <div>
                <span class="ratio-val">${ratio !== null ? `${estPrefix}${formatRatio(ratio)} g` : "-"}</span>
                ${ratio !== null ? `<span class="ratio-unit">/ 100 kcal</span>` : ""}
              </div>
              <div class="ratio-bar-track" aria-hidden="true">
                <div class="ratio-bar-fill" style="width:${fillPct}%"></div>
              </div>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  const remaining = ranked.length - slice.length;
  if (remaining > 0) {
    els.moreRow.hidden = false;
    const nextBatch = Math.min(PAGE_SIZE, remaining);
    els.btnMore.textContent = `Mais ${nextBatch} (${remaining} restantes)`;
    els.btnShowAll.textContent = `Todos (${ranked.length})`;
  } else {
    els.moreRow.hidden = true;
  }
}

function renderSourcesAndApi() {
  els.datasetMeta.textContent = `${dataset.item_count} itens · ${dataset.chains.length} redes · ${formatIsoDatePtBr(
    dataset.generated_at
  )}`;

  const origin = window.location.origin === "null" ? "https://protein.storopoli.com" : window.location.origin;
  const jsonUrl = `${origin}/data/menu.json`;
  els.curlSnippet.textContent = `curl -s ${jsonUrl} | jq '.items[:5]'`;

  els.sourcesGrid.innerHTML = dataset.chains
    .map((c) => {
      const dateShort = shortSourceDate(c.source_date);
      const hostLabel = shortSourceHost(c.source_url);
      const detailsHtml = c.status_note
        ? `<details class="source-details"><summary>Detalhes</summary><p>${escapeHtml(c.status_note)}</p></details>`
        : "";
      return `
        <article class="source-card">
          <div class="source-card-head">
            ${renderChainBadge(c.id)}
            <span class="source-count">${c.item_count} itens</span>
          </div>
          <div class="source-meta-line">
            <span title="${escapeHtml(c.source_date ?? "")}">${escapeHtml(dateShort)}</span>
            <a href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener">${escapeHtml(hostLabel)}</a>
          </div>
          ${detailsHtml}
        </article>
      `;
    })
    .join("");
}

function update() {
  saveState();
  renderChains();
  updateCategoryCounts();
  syncControlsFromState();
  if (els.bunlessBanner) {
    els.bunlessBanner.hidden = !state.bunlessEstimate;
  }
  const ranked = filterAndRankItems(dataset.items, state, chainMap);
  renderSpotlight(ranked);
  renderTable(ranked);
}

function bindEvents() {
  // Swap broken remote images cleanly to the chain monogram fallback
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img === els.heroThumbImg) {
        els.heroThumb.hidden = true;
        return;
      }
      if (img.classList.contains("item-thumb-img")) {
        const box = img.parentElement;
        if (!box) return;
        const mono = box.dataset.mono || "";
        box.classList.add("is-fallback");
        box.disabled = true;
        delete box.dataset.lightboxSrc;
        box.removeAttribute("title");
        box.setAttribute("aria-hidden", "true");
        box.innerHTML = `<span class="item-thumb-mono">${escapeHtml(mono)}</span>`;
      }
    },
    true
  );

  // Open lightbox when clicking any product photo thumbnail
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-lightbox-src]");
    if (!btn || btn.disabled) return;
    openLightbox({
      src: btn.dataset.lightboxSrc,
      title: btn.dataset.lightboxTitle,
      sub: btn.dataset.lightboxSub,
      trigger: btn,
    });
  });

  if (els.lightbox) {
    els.lightbox.addEventListener("click", (e) => {
      if (e.target === els.lightbox) {
        closeLightbox();
      }
    });
  }

  if (els.lightboxClose) {
    els.lightboxClose.addEventListener("click", closeLightbox);
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeLightbox();
    }
  });

  els.chainGrid.addEventListener("click", (e) => {
    const btn = e.target.closest(".chain-card[data-chain-id]");
    if (!btn) return;
    const id = btn.dataset.chainId;
    const set = new Set(state.selectedChains);
    if (set.has(id)) {
      set.delete(id);
    } else {
      set.add(id);
    }
    state.selectedChains = dataset.chains.map((c) => c.id).filter((cid) => set.has(cid));
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.btnSelectAll.addEventListener("click", () => {
    state.selectedChains = dataset.chains.map((c) => c.id);
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.btnClearChains.addEventListener("click", () => {
    state.selectedChains = [];
    visibleLimit = PAGE_SIZE;
    update();
  });

  document.querySelectorAll("[data-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.toggle;
      state[key] = !state[key];
      visibleLimit = PAGE_SIZE;
      update();
    });
  });

  els.searchInput.addEventListener("input", (e) => {
    state.search = e.target.value;
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.sortSelect.addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.minProteinSelect.addEventListener("change", (e) => {
    state.minProtein = Number(e.target.value) || 0;
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.btnResetFilters.addEventListener("click", () => {
    const currentChains = state.selectedChains;
    state = createDefaultState(dataset.chains);
    state.selectedChains = currentChains.length > 0 ? currentChains : state.selectedChains;
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.btnEmptyRecover.addEventListener("click", () => {
    state = createDefaultState(dataset.chains);
    state.selectedChains = dataset.chains.filter((c) => c.item_count > 0).map((c) => c.id);
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.btnMore.addEventListener("click", () => {
    visibleLimit += PAGE_SIZE;
    const ranked = filterAndRankItems(dataset.items, state, chainMap);
    renderTable(ranked);
  });

  els.btnShowAll.addEventListener("click", () => {
    visibleLimit = dataset.items.length;
    const ranked = filterAndRankItems(dataset.items, state, chainMap);
    renderTable(ranked);
  });

  els.btnCopyCurl.addEventListener("click", async () => {
    const text = els.curlSnippet.textContent;
    try {
      await navigator.clipboard.writeText(text);
      els.btnCopyCurl.textContent = "Copiado";
      setTimeout(() => {
        els.btnCopyCurl.textContent = "Copiar curl";
      }, 1800);
    } catch {
      els.btnCopyCurl.textContent = "Selecione ao lado";
    }
  });
}

async function init() {
  initTheme();
  populateSelects();
  try {
    const res = await fetch("./data/menu.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    dataset = await res.json();
    chainMap = Object.fromEntries(dataset.chains.map((c) => [c.id, c]));
    state = loadState(dataset.chains);
    renderSourcesAndApi();
    bindEvents();
    update();
  } catch (err) {
    els.datasetMeta.textContent = "Erro ao carregar menu.json";
    els.heroName.textContent = "Erro ao carregar dados";
    els.heroMeta.textContent = err.message;
    els.emptyState.hidden = false;
    els.tableWrap.hidden = true;
  }
}

init();
