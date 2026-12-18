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

let dataset = null;
let chainMap = {};
let state = null;
let visibleLimit = PAGE_SIZE;

const els = {
  promoSummary: document.getElementById("promo-summary"),
  heroRank: document.getElementById("hero-rank"),
  heroChain: document.getElementById("hero-chain"),
  heroName: document.getElementById("hero-name"),
  heroMeta: document.getElementById("hero-meta"),
  heroRatio: document.getElementById("hero-ratio"),
  heroBar: document.getElementById("hero-bar"),
  heroShare: document.getElementById("hero-share"),
  heroNote: document.getElementById("hero-note"),
  chainGrid: document.getElementById("chain-grid"),
  blockedBanner: document.getElementById("blocked-banner"),
  blockedBannerText: document.getElementById("blocked-banner-text"),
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
  btnSelectAvailable: document.getElementById("btn-select-available"),
  btnClearChains: document.getElementById("btn-clear-chains"),
  btnResetFilters: document.getElementById("btn-reset-filters"),
  btnEmptyRecover: document.getElementById("btn-empty-recover"),
  btnCopyCurl: document.getElementById("btn-copy-curl"),
  curlSnippet: document.getElementById("curl-snippet"),
  apiStats: document.getElementById("api-stats"),
  sourcesGrid: document.getElementById("sources-grid"),
  themeToggle: document.getElementById("theme-toggle"),
};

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

  document.querySelectorAll(".toggle-chip[data-toggle]").forEach((btn) => {
    const key = btn.dataset.toggle;
    btn.setAttribute("aria-pressed", String(Boolean(state[key])));
  });
}

function renderChains() {
  const selected = new Set(state.selectedChains);

  els.chainGrid.innerHTML = dataset.chains
    .map((c) => {
      const isSelected = selected.has(c.id);
      const isBlocked = c.item_count === 0;
      const metaText = isBlocked
        ? "0 itens · bloqueado"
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

  // Show notice when selected chains include any chain with 0 verified items
  const blockedSelected = dataset.chains.filter((c) => selected.has(c.id) && c.item_count === 0);
  if (blockedSelected.length > 0) {
    const names = blockedSelected.map((c) => c.name).join(" e ");
    els.blockedBannerText.textContent = `${names} ${
      blockedSelected.length > 1 ? "estão marcados, mas ainda estão" : "está marcado, mas ainda está"
    } sem itens porque o site oficial bloqueou a coleta (WAF). `;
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
  // Always highlight the best protein/100 kcal item within current selection
  const best = ranked.find((item) => item.protein_per_100_kcal !== null);
  if (!best) {
    els.heroRank.textContent = "Nenhum item nos filtros atuais";
    els.heroChain.innerHTML = "";
    els.heroName.textContent = "Marque ao menos uma rede com dados";
    els.heroMeta.textContent = "Ative uma das redes com cardápio carregado abaixo.";
    els.heroRatio.textContent = "-";
    els.heroBar.style.width = "0%";
    els.heroShare.textContent = "";
    els.heroNote.hidden = true;
    return;
  }

  // If sorted differently, show true #1 by protein/100kcal in spotlight
  const byRatio = [...ranked]
    .filter((i) => i.protein_per_100_kcal !== null)
    .sort((a, b) => b.protein_per_100_kcal - a.protein_per_100_kcal || b.protein_g - a.protein_g);
  const top = byRatio[0];
  const barPct = Math.min(100, Math.round((top.protein_per_100_kcal / 25) * 100));

  els.heroRank.textContent = `Nº 1 de ${ranked.length} ${ranked.length === 1 ? "item filtrado" : "itens filtrados"}`;
  els.heroChain.innerHTML = renderChainBadge(top.chain);
  els.heroName.textContent = top.name;
  els.heroMeta.textContent = `${top.serving} · ${formatKcal(top.calories)} kcal · ${formatGrams(top.protein_g)} de proteína`;
  els.heroRatio.textContent = formatRatio(top.protein_per_100_kcal);
  els.heroBar.style.width = `${barPct}%`;
  els.heroShare.textContent = `≈ ${top.protein_cal_share}% das calorias vêm de proteína (teto teórico: 25 g / 100 kcal)`;

  if (top.note) {
    els.heroNote.textContent = `Obs.: ${top.note}`;
    els.heroNote.hidden = false;
  } else {
    els.heroNote.hidden = true;
  }
}

function renderTable(ranked) {
  const activeChainsWithData = dataset.chains.filter(
    (c) => state.selectedChains.includes(c.id) && c.item_count > 0
  ).length;

  els.resultsSummary.textContent =
    ranked.length > 0
      ? `Mostrando ${Math.min(visibleLimit, ranked.length)} de ${ranked.length} ${
          ranked.length === 1 ? "item" : "itens"
        } em ${activeChainsWithData} ${activeChainsWithData === 1 ? "rede com dados" : "redes com dados"}.`
      : "0 itens correspondem à seleção atual.";

  if (ranked.length === 0) {
    els.tableWrap.hidden = true;
    els.moreRow.hidden = true;
    els.emptyState.hidden = false;

    if (state.selectedChains.length === 0) {
      els.emptyTitle.textContent = "Nenhuma rede selecionada";
      els.emptyDesc.textContent = "Marque pelo menos uma rede acima para ver o ranking de proteína por caloria.";
    } else if (activeChainsWithData === 0) {
      els.emptyTitle.textContent = "Redes selecionadas ainda sem itens";
      els.emptyDesc.textContent =
        "Essas redes ainda estão sem dados por bloqueio de WAF na coleta. Ative outra rede acima ou veja a seção Fontes.";
    } else {
      els.emptyTitle.textContent = "Nenhum item encontrado";
      els.emptyDesc.textContent =
        "Limpe a busca, diminua a proteína mínima ou ligue outra categoria.";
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

      return `
        <tr class="${isTop ? "is-top-rank" : ""}">
          <td class="col-rank">#${rank}</td>
          <td class="col-chain">${renderChainBadge(item.chain)}</td>
          <td class="col-item">
            <div class="item-title">${escapeHtml(item.name)}</div>
            <div class="item-sub">
              <span class="item-tag">${escapeHtml(catLabel)}</span>
              ${showSection ? `<span>${escapeHtml(item.section)}</span>` : ""}
              ${item.note ? `<span class="item-note">· ${escapeHtml(item.note)}</span>` : ""}
            </div>
          </td>
          <td class="col-serving">${escapeHtml(item.serving)}</td>
          <td class="col-num col-cal">${formatKcal(item.calories)} kcal</td>
          <td class="col-num col-prot val-strong">${formatGrams(item.protein_g)}</td>
          <td class="col-ratio">
            <div class="ratio-cell">
              <div>
                <span class="ratio-val">${ratio !== null ? `${formatRatio(ratio)} g` : "-"}</span>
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
    els.btnMore.textContent = `Mostrar mais ${nextBatch} (restam ${remaining})`;
    els.btnShowAll.textContent = `Mostrar todos (${ranked.length})`;
  } else {
    els.moreRow.hidden = true;
  }
}

function renderSourcesAndApi() {
  const chainsWithData = dataset.chains.filter((c) => c.item_count > 0).length;
  els.promoSummary.textContent = `${dataset.item_count} itens verificados em ${chainsWithData} de ${dataset.chains.length} redes · Atualizado em ${formatIsoDatePtBr(
    dataset.generated_at
  )}`;

  const origin = window.location.origin === "null" ? "https://protein.storopoli.com" : window.location.origin;
  const jsonUrl = `${origin}/data/menu.json`;
  els.curlSnippet.textContent = `curl -s ${jsonUrl} | jq '.items[:5]'`;

  els.apiStats.innerHTML = `
    <span class="stat-pill"><strong>${dataset.item_count}</strong> itens totais</span>
    <span class="stat-pill"><strong>${dataset.chains.length}</strong> redes cadastradas</span>
    <span class="stat-pill">Atualizado em <strong>${escapeHtml(formatIsoDatePtBr(dataset.generated_at))}</strong></span>
  `;

  const statusLabels = {
    ok: { text: "Completo", cls: "status-ok" },
    partial: { text: "Parcial", cls: "status-partial" },
    blocked: { text: "Bloqueado (WAF)", cls: "status-blocked" },
  };

  els.sourcesGrid.innerHTML = dataset.chains
    .map((c) => {
      const st = statusLabels[c.status] ?? { text: c.status, cls: "status-partial" };
      return `
        <article class="source-card">
          <div class="source-card-head">
            ${renderChainBadge(c.id)}
            <span class="status-badge ${st.cls}">${escapeHtml(st.text)}</span>
          </div>
          <div class="source-kv">
            <div><strong>Itens verificados:</strong> ${c.item_count}</div>
            <div><strong>Data do documento:</strong> ${escapeHtml(c.source_date ?? "Não obtida")}</div>
            <div><strong>Verificado em:</strong> ${escapeHtml(formatIsoDatePtBr(c.checked_at))}</div>
            <div>
              <strong>Fonte oficial:</strong>
              <a href="${escapeHtml(c.source_url)}" target="_blank" rel="noopener">${escapeHtml(c.source_url)}</a>
            </div>
          </div>
          ${c.status_note ? `<p class="source-note">${escapeHtml(c.status_note)}</p>` : ""}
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
  const ranked = filterAndRankItems(dataset.items, state, chainMap);
  renderSpotlight(ranked);
  renderTable(ranked);
}

function bindEvents() {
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

  els.btnSelectAvailable.addEventListener("click", () => {
    state.selectedChains = dataset.chains.filter((c) => c.item_count > 0).map((c) => c.id);
    visibleLimit = PAGE_SIZE;
    update();
  });

  els.btnClearChains.addEventListener("click", () => {
    state.selectedChains = [];
    visibleLimit = PAGE_SIZE;
    update();
  });

  document.querySelectorAll(".toggle-chip[data-toggle]").forEach((btn) => {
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
      els.btnCopyCurl.textContent = "Selecione o texto ao lado";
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
    els.promoSummary.textContent = "Erro ao carregar menu.json";
    els.heroName.textContent = "Não foi possível carregar os dados";
    els.heroMeta.textContent = `Detalhes: ${err.message}`;
    els.emptyState.hidden = false;
    els.tableWrap.hidden = true;
  }
}

init();
