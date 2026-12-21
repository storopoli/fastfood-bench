#!/usr/bin/env python3
"""
Gera public/data/menu.json a partir das tabelas nutricionais oficiais do Brasil.

Uso (a partir da raiz do repositório):
  uv run --with pdfplumber python3 scripts/build_menu.py \
    --mcdonalds-json /caminho/mcdonalds.json \
    --habibs-pdf /caminho/tb_nutri.pdf \
    --bk-pdf /caminho/bk.pdf \
    --subway-pdf /caminho/subway.pdf \
    --giraffas-pdf /caminho/giraffas.pdf \
    --bobs-ocr /caminho/bobs_ocr_raw.json \
    --bobs-photos /caminho/bobs_photos.json \
    --giraffas-catalog /caminho/giraffas_catalog.json \
    --extra-photos /caminho/photos_bk_subway_habibs.json \
    --out public/data/menu.json \
    [--date AAAA-MM-DD]

O script não baixa nada nem roda OCR: todas as entradas já devem estar no disco.
--date define generated_at e checked_at (padrão: a data de hoje). Para reproduzir
exatamente um menu.json já gerado, passe a data dele (ex.: --date 2026-12-18).
O JSON do Bob's (--bobs-ocr) é o texto bruto já extraído dos rótulos ANVISA em PNG.
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import unicodedata
import urllib.parse
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any

import pdfplumber

SOURCES = {
    "mcdonalds": {
        "id": "mcdonalds",
        "name": "McDonald's",
        "short": "McDonald's",
        "color": "#DA291C",
        "accent": "#FFC72C",
        "source_url": "https://www.mcdonalds.com.br/cardapio",
        "source_type": "api",
        "source_date": "2026-12-08 (última atualização na API oficial do Brasil; coletado em 2026-12-18)",
        "checked_at": None,  # filled in by main() from --date
        "status": "partial",
        "status_note": (
            "Coletado da API oficial do McDonald's Brasil (country=br). A tabela oficial mostra "
            "valores por porção sem peso em gramas. Três bebidas sem dados nutricionais completos "
            "na API (Coca-Cola 400ml, Coca-Cola Zero Açúcar 400ml e Água gaseificada) e os combos "
            "Méqui Box e McOferta (sem tabela nutricional própria) foram omitidos."
        ),
    },
    "habibs": {
        "id": "habibs",
        "name": "Habib's",
        "short": "Habib's",
        "color": "#C8102E",
        "accent": "#F3C623",
        "source_url": "https://www.habibs.com.br/storage/pdf/tb_nutri.pdf",
        "source_type": "pdf",
        "source_date": "2026-12 (tabela de dezembro de 2026; PDF atualizado em 2026-12-09)",
        "checked_at": None,  # filled in by main() from --date
        "status": "ok",
        "status_note": (
            "Tabela nutricional oficial completa do Habib's Brasil (dezembro de 2026, incluindo "
            "salgados, sanduíches, pratos, pizzas, pratos árabes, bebidas, cafés e tabela de "
            "sobremesas e sorvetes). Pratos, pizzas, beirutes e alguns doces são informados por 100 g, e "
            "caipirinhas, chás e vários milk-shakes por 100 ml, conforme o rótulo oficial ANVISA."
        ),
    },
    "burger-king": {
        "id": "burger-king",
        "name": "Burger King",
        "short": "Burger King",
        "color": "#D62300",
        "accent": "#F5EBDC",
        "source_url": "https://bk-media.burgerking.com.br/Tabela-Nutricional-Geral.pdf",
        "source_type": "pdf",
        "source_date": "2024-01 (tabela revisada em janeiro de 2024; PDF atualizado no servidor em 2026-07-29)",
        "checked_at": None,  # filled in by main() from --date
        "status": "ok",
        "status_note": "Tabela nutricional oficial completa do Burger King Brasil (PDF oficial).",
    },
    "bobs": {
        "id": "bobs",
        "name": "Bob's",
        "short": "Bob's",
        "color": "#D91A2A",
        "accent": "#FFD100",
        "source_url": "https://bobs.com.br/cardapio",
        "source_type": "web",
        "source_date": "2025-07 (data indicada em bobs.com.br; conferido em 2026-12-18)",
        "checked_at": None,  # filled in by main() from --date
        "status": "partial",
        "status_note": (
            "77 de 81 produtos do cardápio oficial em bobs.com.br têm tabela nutricional publicada. "
            "Quatro itens de café da manhã estão sem tabela no site (Cappuccino com Creme de Leite em Pó, "
            "Cappuccino com Nuts, Choco Bob's e Pão de Queijo com Nuts). "
            "Os sanduíches são informados por 100 g, seguindo o rótulo oficial ANVISA."
        ),
    },
    "subway": {
        "id": "subway",
        "name": "Subway",
        "short": "Subway",
        "color": "#008C15",
        "accent": "#FFC600",
        "source_url": "https://sbw-cms.zamp.com.br/Tabela_Nutricional_15_05_2026_a7b1fe9dee/Tabela_Nutricional_15_05_2026_a7b1fe9dee.pdf",
        "source_type": "pdf",
        "source_date": "2026-10-15 (tabela Enxoval Fixo 2026, publicada em 2026-05-15 e revisada em 2026-10-15)",
        "checked_at": None,  # filled in by main() from --date
        "status": "ok",
        "status_note": (
            "Tabela oficial da Zamp/Subway Brasil (Enxoval Fixo 2026). Inclui 4 subs/saladas montados "
            "e todos os ingredientes individuais (proteínas, pães, queijos, vegetais, molhos e acompanhamentos) "
            "para montar seu Sub."
        ),
    },
    "giraffas": {
        "id": "giraffas",
        "name": "Giraffas",
        "short": "Giraffas",
        "color": "#E65300",
        "accent": "#FFB81C",
        "source_url": "https://www.giraffas.com.br/documentos/Tabela_Nutricional_A3_26.pdf",
        "source_type": "pdf",
        "source_date": "2026-03 (tabela de março de 2026)",
        "checked_at": None,  # filled in by main() from --date
        "status": "ok",
        "status_note": (
            "Tabela nutricional oficial completa do Giraffas (março de 2026). Nos pratos principais, "
            "a tabela oficial informa apenas a porção de proteína (e molho/queijo quando indicado), "
            "sem os acompanhamentos escolhidos pelo cliente."
        ),
    },
}

CATEGORIES = {
    "principal": {"label": "Sanduíches e pratos", "default_included": True},
    "acompanhamento": {"label": "Acompanhamentos", "default_included": True},
    "bebida": {"label": "Bebidas", "default_included": False},
    "molho": {"label": "Molhos", "default_included": False},
    "sobremesa": {"label": "Sobremesas e shakes", "default_included": False},
    "ingrediente": {"label": "Adicionais e ingredientes", "default_included": False},
}


def slugify(text: str) -> str:
    norm = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    norm = re.sub(r"[^a-zA-Z0-9]+", "-", norm.lower()).strip("-")
    return norm or "item"


def parse_br_num(s: Any) -> float | None:
    if s is None:
        return None
    s = str(s).strip()
    if not s or s in ("*", "(**)", "-", "NA", "N/A"):
        return None
    s = re.sub(r"\s*\([^)]*\)", "", s).strip()
    s = s.rstrip("*").strip()
    s = re.sub(r"\s*(kcal|kJ|mg|ml|g)\b", "", s, flags=re.I).strip()
    if not s or s == "*":
        return None
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".")
    elif re.match(r"^\d{1,3}(\.\d{3})+$", s):
        s = s.replace(".", "")
    return float(s)


def clean_num(v: float | None) -> int | float | None:
    if v is None:
        return None
    r = round(v, 2)
    return int(r) if r == int(r) else r


def calc_ratio(protein_g: float | None, calories: float | None) -> float | None:
    if protein_g is None or calories is None or calories <= 0:
        return None
    val = (Decimal(str(protein_g)) / Decimal(str(calories))) * Decimal("100")
    return float(val.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def sanitize_image_url(url: Any) -> str | None:
    if not url or not isinstance(url, str):
        return None
    u = url.strip()
    if not u.startswith("https://"):
        return None
    parts = urllib.parse.urlsplit(u)
    clean_path = re.sub(r"/{2,}", "/", parts.path)
    quoted_path = urllib.parse.quote(clean_path, safe="/$:%-_.,~()!*'@+")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, quoted_path, parts.query, parts.fragment))


def norm_match_key(text: str | None) -> str:
    s = unicodedata.normalize("NFD", text or "")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.lower().replace("®", "").replace("™", "")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return " ".join(s.split())


def attach_bobs_photos(items: list[dict[str, Any]], photos_path: Path) -> int:
    raw = json.loads(photos_path.read_text(encoding="utf-8"))
    by_exact: dict[str, str] = {}
    by_norm: dict[str, str] = {}
    for name, url in raw.items():
        clean = sanitize_image_url(url)
        if not clean:
            continue
        decoded = html.unescape(name).strip()
        by_exact[decoded.lower()] = clean
        by_norm[norm_match_key(decoded)] = clean

    matched = 0
    for it in items:
        if it["chain"] != "bobs":
            continue
        url = by_exact.get(it["name"].strip().lower()) or by_norm.get(norm_match_key(it["name"]))
        if url:
            it["image_url"] = url
            matched += 1
    return matched


BK_PHOTO_ALIASES = {
    "chicken jr": "chicken junior",
    "cheddar": "cheddar jr",
    "bk chicken 4 unidades": "bk chicken",
    "bk chicken 6 unidades": "bk chicken",
    "bk chicken 10 unidades": "bk chicken",
    "batata frita pequena": "batata frita",
    "batata frita media": "batata frita",
    "batata frita grande": "batata frita",
    "bk balde de batatas": "balde de batata",
    "onion rings media": "onion rings",
    "onion rings grande": "onion rings",
    "maionese bk": "sache de maionese",
    "molho baconese": "sache de baconese",
    "molho sabor cheddar": "molhao sabor cheddar",
    "suco de laranja natural one": "suco natural one laranja",
    "suco de uva natural one": "suco natural one uva",
    "baldao de brownie": "balde de brownie",
    "baldao de ovomaltine": "balde crocante",
    "bk mix de ovomaltine": "bk mix crocante",
    "shake especial crocante": "shake crocante",
    "shake feito com nutella": "shake nutella",
    "casquinha com nutella": "casquinha recheada com nutella",
}

SUBWAY_PHOTO_ALIASES = {
    "presunto 2 fatias": "presunto",
    "salame 3 fatias": "salame",
    "pepperoni 3 fatias": "pepperoni",
    "frango empanado": "empanado de frango",
    "frango defumado com cream cheese": "frango defumado",
    "pao integral": "integral fonte de fibras",
    "pao 3 queijos": "3 queijos",
    "pao italiano branco": "italiano branco",
    "pao manteiga e alho": "manteiga e alho",
    "pao parmesao e oregano": "parmesao e oregano",
    "pao aveia e mel cobertura": "integral aveia e mel fonte de fibras",
    "batata rustica com ervas finas": "batata rustica",
    "cookie chocolate com gotas de chocolate": "cookie chocolate",
    "cookie gotas de chocolate": "cookie tradicional",
    "cookie recheado com brigadeiro": "cookie recheado",
}

HABIBS_PHOTO_ALIASES = {
    "kibe": "kibe frito",
    "minikibe com cremely": "minikibe cremely",
    "bib sfiha folhada de carne com vinagrete e molho de alho": "esfiha folhada de carne com vinagrete e molho de alho",
    "bib sfiha folhada de carne com cheddar e bacon": "esfiha folhada de carne com cheddar e bacon",
    "batata super cheddar e bacon": "batata super cheedar bacon",
    "batata frita 120 g": "batata grande 120g",
    "batata frita 100 g": "batata grande 120g",
    "batata frita 50 g": "batata grande 120g",
    "batata com molho de alho": "fritas com molho de alho",
    "file de frango a parmegiana com arroz e fritas": "file de frango a parmegiana com arroz",
    "carne de panela com arroz feijao e farofa": "carne de panela",
    "feijoada com arroz torresmo couve e farofa": "feijoada",
    "kafta": "kafta 4 unidades",
    "kafta com vinagrete com arroz batata e molho de alho": "kafta com arroz e fritas",
    "minipao sirio": "1 minipao sirio 40 g",
    "pastel de belem habib s": "pastel de belem",
    "minichurro de doce de leite": "minichurros de doce de leite",
    "esfiha folhada de m m s": "esfiha folhada de chocolate com m m s",
    "esfiha folhada feita de baton": "esfiha folhada feita com baton",
    "donuts recheado de doce de leite": "donuts com doce de leite",
    "donuts tradicional": "donuts classico",
    "milk shake cremosissimo de morango 300 ml": "milk shake de morango 300ml",
    "milk shake cremosissimo de morango 500 ml": "milk shake de morango 300ml",
    "milk shake soft morango 300 ml": "milk shake de morango 300ml",
    "milk shake cremosissimo chocolate": "milk shake de chocolate 300ml",
    "milk shake soft chocolate chocolatudo 300 ml": "milk shake de chocolate 300ml",
    "suco de laranja": "suco de laranja 300ml",
    "suco de abacaxi": "suco de abacaxi 300ml",
    "suco de limao": "suco de limao 300ml",
    "suco de maracuja": "suco de maracuja 300ml",
    "suco de morango": "suco de morango 300ml",
}


def attach_extra_photos(items: list[dict[str, Any]], photos_path: Path) -> dict[str, int]:
    raw = json.loads(photos_path.read_text(encoding="utf-8"))
    counts = {"burger-king": 0, "subway": 0, "habibs": 0}

    # Build lookup dicts per chain
    bk_map: dict[str, str] = {}
    for row in raw.get("burger-king") or []:
        url = sanitize_image_url(row.get("image_url"))
        if url:
            bk_map.setdefault(norm_match_key(row.get("name")), url)

    # For Subway, prefer ADICIONAIS/PAES/ACOMPANHAMENTOS over SANDUICHES when name collides (e.g. Presunto)
    sub_primary: dict[str, str] = {}
    sub_fallback: dict[str, str] = {}
    for row in raw.get("subway") or []:
        url = sanitize_image_url(row.get("image_url"))
        if not url:
            continue
        k = norm_match_key(row.get("name"))
        sec = norm_match_key(row.get("section"))
        if sec in ("adicionais", "paes", "acompanhamentos"):
            sub_primary.setdefault(k, url)
        else:
            sub_fallback.setdefault(k, url)

    hab_map: dict[str, str] = {}
    for row in raw.get("habibs") or []:
        sec = norm_match_key(row.get("section"))
        if sec in ("combos e promocoes", "kit habib s"):
            continue
        url = sanitize_image_url(row.get("image_url"))
        if url:
            hab_map.setdefault(norm_match_key(row.get("name")), url)

    for it in items:
        ch = it["chain"]
        n = norm_match_key(it["name"])
        url = None
        if ch == "burger-king":
            ak = BK_PHOTO_ALIASES.get(n, n)
            url = bk_map.get(ak)
        elif ch == "subway":
            ak = SUBWAY_PHOTO_ALIASES.get(n, n)
            url = sub_primary.get(ak) or sub_fallback.get(ak)
        elif ch == "habibs":
            ak = HABIBS_PHOTO_ALIASES.get(n, n)
            url = hab_map.get(ak)

        if url:
            it["image_url"] = url
            counts[ch] += 1

    return counts


GIRAFFAS_PHOTO_ALIASES = {
    "file de frango grelhado": "tradicional frango grill",
    "file de frango a milanesa": "tradicional frango a milanesa",
    "file de frango a parmegiana": "file de frango a parmegiana",
    "p1 peito de frango compactado": "brasil p1 frango compactado",
    "steak bovino": "brasil p7 steak compactado",
    "mega brutus": "megabrutus",
    "x bacon burger": "x bacon",
    "churrascos para 2": "churrasco pra 2",
    "churrasquito para 2": "churrasquito pra 2",
    "picanha familia": "picanha familia pra 3",
    "biffinho de quadril": "giraprato biffinho",
    "cubinhos de frango": "giraprato cubinhos de frango",
    "girabox polenta sassami empanado": "girabox",
    "girabox batata sassami empanado": "girabox",
    "girabox polenta mandioca": "girabox",
    "girabox batata mandioca": "girabox",
    "batata frita media": "fritas media 90g",
    "mandioca 8 unidades": "8 mandiocas fritas",
    "polenta 16 unidades": "16 polentas fritas",
    "maionese giraffas": "maionese giraffas 350g",
    "canoa 6 sassamis": "6 filezinhos de frango empanados",
    "estrogonofe de isca de frango": "estrogonofe de frango",
    "parmegiana steak vegetariano": "parmegiana vegetariana",
    "croc ovolactovegetariano": "croc vegetariano",
    "croc de frango": "croc simples",
    "duplo croc de frango": "croc duplo",
    "triplo croc de frango": "croc triplo",
    "petit gateau de chocolate": "petit gateau chocolate",
    "petit gateau de ovomaltine": "petit gateau crocante",
    "petit no copo chocolate": "petit gateau no copo chocolate",
    "milk shake chocolate": "milk shake chocolate 400 ml",
    "milk shake crocante": "milk shake crocante 400 ml",
    "milk shake morango": "milk shake morango 400 ml",
    "milk shake doce de leite": "milk shake doce de leite 400 ml",
    "sorvete baunilha casquinha": "casquinha baunilha",
    "sorvete chocolate casquinha": "casquinha chocolate",
    "sorvete misto casquinha": "casquinha mista",
    "coca cola": "coca cola refil",
    "coca cola zero": "coca cola zero refil",
    "fanta guarana": "fanta guarana refil",
    "fanta laranja": "fanta laranja refil",
    "fanta uva": "fanta uva refil",
    "guarana jesus": "guarana jesus refil",
    "sprite": "sprite refil",
}


def attach_giraffas_photos(items: list[dict[str, Any]], catalog_path: Path) -> int:
    raw = json.loads(catalog_path.read_text(encoding="utf-8"))
    cats = raw.get("data", {}).get("categorias") or []

    non_combo: dict[str, str] = {}
    combo_fallback: dict[str, str] = {}
    for c in cats:
        for p in c.get("produtos") or []:
            img = sanitize_image_url(p.get("imagem"))
            if not img:
                continue
            n = norm_match_key(p.get("nome"))
            if not n:
                continue
            target = combo_fallback if n.startswith("combo ") else non_combo
            keys = [n]
            for pref in ("combo ", "tradicional ", "brasil p1 ", "brasil p7 ", "brasil p12 ", "giraprato ", "giralanche "):
                if n.startswith(pref):
                    keys.append(n[len(pref):].strip())
            for k in list(keys):
                m = re.match(r"^(.*)\s+(duplo|triplo)$", k)
                if m:
                    keys.append(f"{m.group(2)} {m.group(1)}")
                m2 = re.match(r"^(.*)\s+simples$", k)
                if m2:
                    keys.append(m2.group(1))
            for k in keys:
                if k:
                    target.setdefault(k, img)

    matched = 0
    for it in items:
        if it["chain"] != "giraffas":
            continue
        n = norm_match_key(it["name"])
        sec = norm_match_key(it.get("section"))

        # Guard section-specific edge cases to avoid mismatches
        if n == "croc" and sec == "adicionais":
            continue
        if n == "file de tilapia" and sec == "saladas":
            continue

        url = None
        if n == "frango crocante":
            url = non_combo.get("tradicional coxxao de frango crocante") if sec == "tradicionais" else non_combo.get("frango crocante")
        elif n == "sassami empanado" and sec == "adicionais":
            url = non_combo.get("2 filezinhos de frango empanados")
        elif n in GIRAFFAS_PHOTO_ALIASES:
            ak = GIRAFFAS_PHOTO_ALIASES[n]
            url = non_combo.get(ak) or combo_fallback.get(ak)
        else:
            url = non_combo.get(n) or combo_fallback.get(n)

        if url:
            it["image_url"] = url
            matched += 1
    return matched


# ---------------------------------------------------------------------------
# 1. BURGER KING
# ---------------------------------------------------------------------------
def parse_burger_king(pdf_path: Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    with pdfplumber.open(pdf_path) as pdf:
        p = pdf.pages[0]
        section = ""
        for tb in p.extract_tables():
            for row in tb:
                cells = [re.sub(r"\s+", " ", c).strip() if c else "" for c in row]
                nonempty = [c for c in cells if c]
                if not nonempty:
                    continue
                if len(nonempty) >= 6 and "Porção" in nonempty[1]:
                    section = nonempty[0]
                    continue
                if len(nonempty) < 7:  # reads up to nonempty[6]
                    continue

                name = nonempty[0].replace("H20H", "H2OH")  # PDF types a zero for the O
                serving = nonempty[1]
                kcal = parse_br_num(nonempty[2])
                carbs = parse_br_num(nonempty[4])
                prot = parse_br_num(nonempty[5])
                fat = parse_br_num(nonempty[6])
                sodium = parse_br_num(nonempty[-1])

                # "*" em bebidas/molhos no PDF do BK indica quantidade não significativa (0)
                if prot is None and nonempty[5] == "*":
                    prot = 0.0
                if carbs is None and nonempty[4] == "*":
                    carbs = 0.0
                if fat is None and nonempty[6] == "*":
                    fat = 0.0
                if sodium is None and nonempty[-1] == "*":
                    sodium = 0.0

                # Pular linha duplicada de referência 100 g do Mega Stacker Cheddar 2.0
                # (a porção completa 416 g já está em SANDUÍCHES DE CARNE)
                if section == "PRODUTOS SAZONAIS" and name == "Mega Stacker Cheddar 2.0" and serving == "100 g":
                    continue

                sec_up = section.upper()
                note = None
                if sec_up in ("SANDUÍCHES WHOPPER®", "SANDUÍCHES DE CARNE", "SANDUÍCHES DE FRANGO", "VEGGIES"):
                    cat = "principal"
                elif sec_up == "ACOMPANHAMENTOS":
                    cat = "sobremesa" if "IOGURTE" in name.upper() else "acompanhamento"
                elif sec_up == "MOLHOS":
                    cat = "molho"
                elif sec_up in ("SHAKES", "SOBREMESAS"):
                    cat = "sobremesa"
                elif sec_up == "BEBIDAS":
                    cat = "bebida"
                elif sec_up == "PRODUTOS SAZONAIS":
                    note = "Produto sazonal"
                    up_n = name.upper()
                    if any(k in up_n for k in ("SHAKE", "MIX", "CASQUINHA")):
                        cat = "sobremesa"
                    elif "BATATA" in up_n:
                        cat = "acompanhamento"
                    else:
                        cat = "principal"
                        if serving == "100 g":
                            note = "Produto sazonal · valores por 100 g"
                else:
                    cat = "principal"

                items.append({
                    "chain": "burger-king",
                    "name": name,
                    "category": cat,
                    "section": title_section_pt(section),
                    "serving": serving,
                    "calories": clean_num(kcal),
                    "protein_g": clean_num(prot),
                    "carbs_g": clean_num(carbs),
                    "fat_g": clean_num(fat),
                    "sodium_mg": clean_num(sodium),
                    "protein_per_100_kcal": calc_ratio(prot, kcal),
                    "note": note,
                })
    return items


# ---------------------------------------------------------------------------
# 2. SUBWAY BRASIL
# ---------------------------------------------------------------------------
def parse_subway(pdf_path: Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    pat = re.compile(
        r"^\s*(.+?)\s{2,}"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*kcal)\s+"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*g)\s+"
        r"([\d,.]+\s*mg)\s+"
        r"([\d,.]+\s*mg)\s*$"
    )
    with pdfplumber.open(pdf_path) as pdf:
        p = pdf.pages[1]
        txt = p.crop((0, 0, 1145, p.height)).extract_text(layout=True)
        section = ""
        for line in txt.splitlines():
            s = line.strip()
            if not s or s.startswith("Tabela") or "iinndddd" in s:
                continue
            if "Porção" in s and "Valor energético" in s:
                section = re.split(r"\s{2,}", s)[0].strip()
                continue
            m = pat.match(line)
            if not m:
                continue

            name = m.group(1).strip()
            name = re.sub(r"(?<=[a-zA-ZÀ-ÿ])[12]$", "", name)
            serving = re.sub(r"(\d)(g)\b", r"\1 g", m.group(2).strip())
            kcal = parse_br_num(m.group(3))
            carbs = parse_br_num(m.group(4))
            prot = parse_br_num(m.group(5))
            fat = parse_br_num(m.group(6))
            sodium = parse_br_num(m.group(10))

            sec_up = section.upper()
            note = None
            if sec_up == "SUBS":
                cat = "principal"
            elif sec_up == "MOLHOS":
                cat = "molho"
                if name == "Molho Parmesão":
                    note = "Molho sabor parmesão"
            elif sec_up == "ACOMPANHAMENTOS":
                if "COOKIE" in name.upper():
                    cat = "sobremesa"
                else:
                    cat = "acompanhamento"
            elif sec_up == "PROTEÍNAS":
                cat = "ingrediente"
                note = "Porção individual de proteína (Monte seu Sub)"
            elif sec_up == "PÃES":
                cat = "ingrediente"
                name = f"Pão {name}" if not name.lower().startswith("pão") else name
                note = "Pão individual (Monte seu Sub)"
            elif sec_up == "LÁCTEOS":
                cat = "ingrediente"
                note = "Queijo/lácteo individual (Monte seu Sub)"
                if name == "Cheddar Cremoso":
                    # Footnote 2 of the PDF: "Cheddar Cremoso: molho sabor cheddar."
                    cat = "molho"
                    note = "Molho sabor cheddar (Monte seu Sub)"
            elif sec_up == "VEGETAIS":
                cat = "ingrediente"
                note = "Vegetal individual (Monte seu Sub)"
            elif sec_up == "CONDIMENTOS E EXTRAS":
                # Sal, orégano, azeite, vinagre, pimentas: seasonings, not sauces
                cat = "ingrediente"
                note = "Condimento/extra (Monte seu Sub)"
            else:
                cat = "ingrediente"

            items.append({
                "chain": "subway",
                "name": name,
                "category": cat,
                "section": title_section_pt(section),
                "serving": serving,
                "calories": clean_num(kcal),
                "protein_g": clean_num(prot),
                "carbs_g": clean_num(carbs),
                "fat_g": clean_num(fat),
                "sodium_mg": clean_num(sodium),
                "protein_per_100_kcal": calc_ratio(prot, kcal),
                "note": note,
            })
    return items


# ---------------------------------------------------------------------------
# 3. GIRAFFAS
# ---------------------------------------------------------------------------
GIRAFFAS_SECTIONS = [
    "ACOMPANHAMENTOS E MOLHOS",
    "MOLHOS À ESCOLHA DO CLIENTE",
    "ESTROGONOFE E PARMEGIANA",
    "DO TAMANHO DA SUA FOME",
    "PARA COMPARTILHAR",
    "BURGER E CHICKEN",
    "BRASILEIRINHO",
    "BRASILEIRÃO",
    "TRADICIONAIS",
    "VEGETARIANO",
    "CHURRASCOS",
    "HAPPY HOUR",
    "SOBREMESAS",
    "ADICIONAIS",
    "MILK-SHAKE",
    "GIRAPRATO",
    "SALADAS",
    "BEBIDAS",
    "BRASIL",
]

LOWER_PT_WORDS = {"de", "da", "do", "das", "dos", "e", "com", "sem", "à", "ao", "a", "no", "na", "para", "por", "em", "c/"}
UPPER_PT_WORDS = {"P1", "BK", "BBQ"}


def title_pt(text: str) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    # Fix known PDF typos from Giraffas InDesign export
    fixes = {
        "BIFFÃO ACEBOLAD0": "BIFFÃO ACEBOLADO",
        "LINQUIÇA ACEBOLADA": "LINGUIÇA ACEBOLADA",
        "DOCE D5E LEITE": "DOCE DE LEITE",
        "SASSAM À MILANESA": "SASSAMI À MILANESA",
        "4 SASAMI E 1 BATATA MÉDIA": "4 SASSAMIS E 1 BATATA MÉDIA",
        "6 SASAMIS": "6 SASSAMIS",
        "X - EGG": "X-EGG",
        "ALFACE+PÃO": "ALFACE + PÃO",
    }
    up = text.upper()
    for bad, good in fixes.items():
        if bad in up:
            up = up.replace(bad, good)
    words = up.split(" ")
    out = []
    for idx, w in enumerate(words):
        if not w:
            continue
        # Preserve hyphenated pieces cleanly
        parts = w.split("-")
        conv_parts = []
        for pi, part in enumerate(parts):
            raw_clean = part.strip("()\"'")
            if raw_clean in UPPER_PT_WORDS:
                conv_parts.append(part)
            elif raw_clean == "C/":
                conv_parts.append("com")
            elif raw_clean == "PÇ":
                conv_parts.append("porção")
            elif idx > 0 and pi == 0 and raw_clean.lower() in LOWER_PT_WORDS and not part.startswith("("):
                conv_parts.append(part.lower())
            else:
                # Capitalize first alphabetic char
                m = re.match(r"^([^A-ZÀ-Ýa-zà-ý]*)(.*)$", part)
                if m and m.group(2):
                    conv_parts.append(m.group(1) + m.group(2)[0].upper() + m.group(2)[1:].lower())
                else:
                    conv_parts.append(part.lower())
        out.append("-".join(conv_parts))
    res = " ".join(out)
    # Polish brand spellings
    res = res.replace("Coca-cola", "Coca-Cola").replace("Milk-shake", "Milk-Shake")
    res = res.replace("X-bacon", "X-Bacon").replace("X-salada", "X-Salada").replace("X-egg", "X-Egg")
    return res


def title_section_pt(sec: str) -> str:
    sec = re.sub(r"\s+", " ", sec).strip()
    if sec.upper() == "SUBS":
        return "Subs"
    if sec.upper() == "VEGGIES":
        return "Veggies"
    if sec.upper() == "SANDUÍCHES WHOPPER®":
        return "Sanduíches Whopper®"
    return title_pt(sec)


GIRAFFAS_DESC_PROPER = {"ovomaltine": "Ovomaltine", "petit gâteau": "Petit Gâteau", "giraprato": "Giraprato"}


def giraffas_desc(text: str) -> str:
    """Turn an uppercase Giraffas PDF description into a sentence-case note.

    "2 BIFES DE QUADRIL 85G CADA 2 LINGUIÇAS DE 60G CADA 1 COXA E SOBRECOXA DE 195G,"
    -> "2 bifes de quadril de 85 g cada, 2 linguiças de 60 g cada, 1 coxa e sobrecoxa de 195 g"
    """
    s = title_pt(text).lower()
    for low, proper in GIRAFFAS_DESC_PROPER.items():
        s = s.replace(low, proper)
    s = re.sub(r"(\d+(?:,\d+)?)\s*(g|ml)\b", r"\1 \2", s)
    # "picanha fatiada 150 g" -> "picanha fatiada de 150 g"
    s = re.sub(
        r"([a-zà-ÿ]+) (\d+(?:,\d+)? (?:g|ml)\b)",
        lambda m: m.group(0) if m.group(1) in ("de", "com", "e") else f"{m.group(1)} de {m.group(2)}",
        s,
    )
    # "cada" only makes sense for two or more pieces: "1 picanha de 220 g cada" -> "1 picanha de 220 g"
    s = re.sub(r"(?:^|(?<=, ))(1 [^,]*? \d+ g) cada\b", r"\1", s)
    # Comma between enumerated pieces: "... 60 g cada 1 coxa" -> "... 60 g cada, 1 coxa"
    s = re.sub(r"\b(g|cada) (\d+ )", r"\1, \2", s)
    s = re.sub(r"\s+,", ",", s).strip(" .,;")
    return s[:1].upper() + s[1:]


def extract_giraffas_name_and_serving(raw_name: str, section: str) -> tuple[str, str, str | None]:
    s = raw_name.strip()
    s = re.sub(r"^\*+\s*", "", s).strip()
    s = re.sub(r"\s+", " ", s)

    serving = None
    extra_desc = None

    # Keep Girabox flavor distinction in the name (Batata vs Polenta)
    if "GIRABOX" not in s.upper():
        m_comp = re.search(r"\(([^)]*\+[^)]*)\)", s)
        if m_comp:
            extra_desc = giraffas_desc(m_comp.group(1))
            s = (s[: m_comp.start()] + " " + s[m_comp.end() :]).strip()
            s = re.sub(r"\s+", " ", s)

    # 2. Extract serving weight/volume
    m_paren_wt = re.search(r"\((\d+(?:[.,]\d+)?\s*(?:g|ml))\)", s, flags=re.I)
    m_units_paren = re.search(r"\((\d+\s*UNIDADES?)\)", s, flags=re.I)
    m_unit = re.search(r"-\s*(1\s*UNIDADE|1\s*PORÇÃO)\b", s, flags=re.I)

    if m_paren_wt and section == "PARA COMPARTILHAR":
        wt_num = parse_br_num(re.sub(r"[a-zA-Z\s]+", "", m_paren_wt.group(1)))
        unit = "ml" if "ml" in m_paren_wt.group(1).lower() else "g"
        serving = f"{clean_num(wt_num)} {unit}"
        before = s[: m_paren_wt.start()].strip()
        after = s[m_paren_wt.end() :].strip()
        if after and len(after) > 12:
            extra_desc = giraffas_desc(after) if not extra_desc else f"{extra_desc} · {giraffas_desc(after)}"
            s = before
        else:
            s = (before + " " + after).strip()
    else:
        units_suffix = None
        if m_units_paren:
            units_suffix = m_units_paren.group(1).lower()
            s = (s[: m_units_paren.start()] + " " + s[m_units_paren.end() :]).strip()
        elif m_unit:
            s = (s[: m_unit.start()] + " " + s[m_unit.end() :]).strip()
        s = re.sub(r"\s+", " ", s)

        # Match the last weight/volume token in s (e.g., "80,00g", "400ML", "250g")
        wt_matches = list(re.finditer(r"\b(\d+(?:[.,]\d+)?)\s*(g|ml)\b", s, flags=re.I))
        if wt_matches:
            m_wt = wt_matches[-1]
            wt_num = parse_br_num(m_wt.group(1))
            unit = m_wt.group(2).lower()
            serving = f"{clean_num(wt_num)} {unit}"
            if units_suffix:
                serving = f"{serving} ({units_suffix})"
            s = (s[: m_wt.start()] + " " + s[m_wt.end() :]).strip()
        elif units_suffix:
            serving = units_suffix
        elif m_unit:
            serving = m_unit.group(1).lower()
        else:
            serving = "1 porção"

    s = re.sub(r"\s+", " ", s).strip(" -–,")
    # Prefix milk-shake flavor names with "Milk-Shake de ..."
    if section == "MILK-SHAKE":
        # DOCE DE LEITE shares its row with the BEBIDAS header in the PDF
        s = re.sub(r"\s+BEBIDAS$", "", s, flags=re.I)
    if section == "MILK-SHAKE" and not s.upper().startswith("MILK"):
        s = f"MILK-SHAKE {s}"
    if "GIRABOX" in s.upper() and s.startswith("("):
        m_g = re.match(r"^(\([^)]+\))\s+(GIRABOX.*)$", s, flags=re.I)
        if m_g:
            s = f"{m_g.group(2)} {m_g.group(1)}"
    name = title_pt(s)
    name = re.sub(r" porção Giraprato$", " (porção Giraprato)", name)
    # Use comma-decimal in serving display for Portuguese? Keep clean standard ("36,5 g")
    serving = re.sub(r"(\d)\.(\d)", r"\1,\2", serving)
    return name, serving, extra_desc


def parse_giraffas(pdf_path: Path) -> list[dict[str, Any]]:
    raw_items: list[dict[str, Any]] = []
    with pdfplumber.open(pdf_path) as pdf:
        for pi, p in enumerate(pdf.pages, 1):
            tbs = sorted(p.find_tables(), key=lambda t: t.bbox[0])
            for tb in tbs:
                x0, top, x1, bottom = tb.bbox
                crop = p.crop((max(0, x0 - 2), max(0, top - 2), min(p.width, x1 + 2), min(p.height, bottom + 2)))
                # Use table row bands AND also check inside each row for merged header + item
                # (like DOCE DE LEITE 400ML merged with MILK-SHAKE/BEBIDAS header on P2C2)
                section = ""
                for r_obj in tb.rows:
                    ry0, ry1 = r_obj.bbox[1], r_obj.bbox[3]
                    # Use vertical midpoint filter on words rather than expanding ry0 upward,
                    # so wrapped text from the row above never bleeds into the next row.
                    rcrop = p.crop((max(0, x0 - 2), max(0, ry0), min(p.width, x1 + 2), min(p.height, ry1)))
                    words = rcrop.extract_words(x_tolerance=1.5, y_tolerance=1.5)
                    words = [w for w in words if (w["top"] + w["bottom"]) / 2.0 >= ry0 and (w["top"] + w["bottom"]) / 2.0 <= ry1]
                    if not words:
                        continue
                    # Group words into y-lines (tight tolerance 2.3pt)
                    y_lines: list[list[dict[str, Any]]] = []
                    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
                        placed = False
                        for ln in y_lines:
                            if abs(w["top"] - ln[0]["top"]) <= 2.3:
                                ln.append(w)
                                placed = True
                                break
                        if not placed:
                            y_lines.append([w])

                    # Check if this row contains a section header (and whether it ALSO contains a data line!)
                    val_line = None
                    header_y = None
                    matched_sec = None
                    for ln in y_lines:
                        ln_sorted = sorted(ln, key=lambda w: w["x0"])
                        t = " ".join(w["text"] for w in ln_sorted)
                        if val_line is None and re.search(r"\d+[.,]\d+\s*/\s*\d+", t):
                            val_line = ln_sorted
                        for sec in GIRAFFAS_SECTIONS:
                            # Match whole section word so "BRASIL" doesn't collide with "BRASILEIRÃO"
                            if re.search(rf"(?<![A-ZÀ-Ý]){re.escape(sec)}(?![A-ZÀ-Ý])", t.upper()) and ("(K" in t or "Carbo" in t or "Valor" in t or "Aç" in t or "Pro" in t or "Va" in t):
                                matched_sec = sec
                                header_y = ln_sorted[0]["top"]
                                break

                    # Check whole row text for pure section header rows (whose section title
                    # and column labels can differ by >2.3pt vertically, e.g. BRASIL).
                    if val_line is None:
                        row_all = " ".join(w["text"] for w in sorted(words, key=lambda w: (w["top"], w["x0"])))
                        for sec in GIRAFFAS_SECTIONS:
                            if re.search(rf"(?<![A-ZÀ-Ý]){re.escape(sec)}(?![A-ZÀ-Ý])", row_all.upper()) and (
                                "(K" in row_all or "Carbo" in row_all or "Valor" in row_all or "Sódio" in row_all or "Gorduras" in row_all
                            ):
                                section = sec
                                break
                        continue

                    if matched_sec and header_y < val_line[0]["top"]:
                        section = matched_sec

                    num_start_x = None
                    for idx, w in enumerate(val_line):
                        if "/" in w["text"] and re.search(r"\d+[.,]\d+/\d+", w["text"]):
                            num_start_x = w["x0"]
                            break
                        if w["text"].startswith("/") and idx > 0:
                            num_start_x = val_line[idx - 1]["x0"]
                            break
                    if num_start_x is None:
                        if matched_sec:
                            section = matched_sec
                        continue

                    # Exclude words belonging to a trailing section header in the same merged row
                    max_y_allowed = (header_y - 3.0) if (matched_sec and header_y > val_line[0]["top"]) else 1e9
                    left_words = [w for w in words if w["x0"] < num_start_x - 1 and w["top"] < max_y_allowed]
                    left_words.sort(key=lambda w: (round(w["top"] / 3.0), w["x0"]))
                    name_raw = " ".join(w["text"] for w in left_words)
                    name_raw = re.sub(r"%?\s*VD\s*\(\*\)`?", "", name_raw).strip()
                    # Strip any section header words if merged above
                    if matched_sec and header_y < val_line[0]["top"]:
                        left_words = [w for w in words if w["x0"] < num_start_x - 1 and w["top"] > header_y + 3]
                        left_words.sort(key=lambda w: (round(w["top"] / 3.0), w["x0"]))
                        name_raw = re.sub(r"%?\s*VD\s*\(\*\)`?", "", " ".join(w["text"] for w in left_words)).strip()

                    num_str = " ".join(w["text"] for w in val_line if w["x0"] >= num_start_x - 1)
                    m_num = re.match(
                        r"(\d+[.,]\d+)\s*/\s*(\d+[.,]?\d*)\s+"
                        r"(\d+[.,]\d+)\s+(\d+[.,]\d+)\s+(\d+[.,]\d+)\s+"
                        r"(\d+[.,]\d+)\s+(\d+[.,]\d+)\s+(\d+[.,]\d+)\s+"
                        r"(\d+[.,]\d+)\s+(\d+[.,]\d+)\s+(\d+[.,]\d+)",
                        num_str,
                    )
                    if not m_num:
                        if matched_sec and header_y > val_line[0]["top"]:
                            section = matched_sec
                        continue

                    kcal = parse_br_num(m_num.group(1))
                    carbs = parse_br_num(m_num.group(3))
                    prot = parse_br_num(m_num.group(6))
                    fat = parse_br_num(m_num.group(7))
                    sodium = parse_br_num(m_num.group(11))

                    name, serving, extra_desc = extract_giraffas_name_and_serving(name_raw, section)

                    # Categorize & attach official PDF notes
                    note_parts = []
                    if extra_desc:
                        note_parts.append(extra_desc)

                    if section in ("TRADICIONAIS", "BRASILEIRÃO", "BRASIL", "BRASILEIRINHO", "CHURRASCOS"):
                        cat = "principal"
                        note_parts.append("Apenas a proteína (sem acompanhamentos)")
                    elif section == "ESTROGONOFE E PARMEGIANA":
                        cat = "principal"
                        # The PDF names the parts, e.g. "(PROTEÍNA + QUEIJO + MOLHO)": fold them
                        # into one note instead of repeating them next to a generic one.
                        parts = [p.strip().lower() for p in (extra_desc or "").split("+") if p.strip()]
                        if len(parts) >= 2 and parts[0] == "proteína":
                            note_parts = [f"Apenas {', '.join(parts[:-1])} e {parts[-1]} (sem acompanhamentos)"]
                        else:
                            note_parts.append("Apenas proteína e molho/queijo (sem acompanhamentos)")
                    elif section in ("DO TAMANHO DA SUA FOME", "BURGER E CHICKEN"):
                        cat = "principal"
                        note_parts.append("Sanduíche calculado sem molho")
                    elif section == "VEGETARIANO":
                        cat = "principal"
                        if "SALADA" not in name.upper() and "CROC" not in name.upper() and "PARMEGIANA" not in name.upper():
                            note_parts.append("Apenas a proteína (sem acompanhamentos)")
                    elif section == "SALADAS":
                        if "MOLHO" in name.upper() and not name.upper().startswith("SALADA"):
                            cat = "molho"
                        else:
                            cat = "principal"
                            if any(k in name.upper() for k in ("TILÁPIA", "ISCAS")):
                                note_parts.append("Apenas a proteína da salada")
                    elif section == "GIRAPRATO":
                        if any(k in name.upper() for k in ("TIRINHAS", "BIFFINHO", "CUBINHOS")):
                            cat = "principal"
                            note_parts.append("Giraprato · apenas a proteína")
                        else:
                            cat = "acompanhamento"
                    elif section == "PARA COMPARTILHAR":
                        if "GIRABOX" in name.upper():
                            cat = "principal"
                            note_parts.append("Porção para compartilhar")
                        elif any(k in name.upper() for k in ("FEIJÃO", "POLENTA", "MANDIOCA", "BATATA FRITA")):
                            cat = "acompanhamento"
                        else:
                            cat = "principal"
                            note_parts.append("Porção para compartilhar")
                    elif section == "HAPPY HOUR":
                        if any(k in name.upper() for k in ("MAIONESE", "MOLHO")):
                            cat = "molho"
                        elif "CANOA" in name.upper():
                            cat = "principal"
                            note_parts.append("Porção Happy Hour")
                        elif any(k in name.upper() for k in ("BATATA", "POLENTA", "MANDIOCA")):
                            cat = "acompanhamento"
                        else:
                            cat = "principal"
                            note_parts.append("Porção Happy Hour")
                    elif section == "ACOMPANHAMENTOS E MOLHOS":
                        if name.upper().startswith("MOLHO"):
                            cat = "molho"
                        else:
                            cat = "acompanhamento"
                    elif section == "MOLHOS À ESCOLHA DO CLIENTE":
                        cat = "molho"
                    elif section == "ADICIONAIS":
                        if "MOLHO" in name.upper():
                            cat = "molho"
                        else:
                            cat = "ingrediente"
                            note_parts.append("Adicional individual")
                    elif section in ("SOBREMESAS", "MILK-SHAKE"):
                        cat = "sobremesa"
                    elif section == "BEBIDAS":
                        cat = "bebida"
                    else:
                        cat = "principal"

                    raw_items.append({
                        "chain": "giraffas",
                        "name": name,
                        "category": cat,
                        "section": title_section_pt(section),
                        "serving": serving,
                        "calories": clean_num(kcal),
                        "protein_g": clean_num(prot),
                        "carbs_g": clean_num(carbs),
                        "fat_g": clean_num(fat),
                        "sodium_mg": clean_num(sodium),
                        "protein_per_100_kcal": calc_ratio(prot, kcal),
                        "note": " · ".join(note_parts) if note_parts else None,
                    })

                    if matched_sec and header_y > val_line[0]["top"]:
                        section = matched_sec

    # Deduplicate rows the PDF repeats across sections: same item (modulo "Adicional",
    # "de", "Especial", "porção Giraprato" wording) at the same weight with the same numbers.
    # e.g. "Adicional Cheddar 40 g" / "Adicional de Cheddar 40 g", "Maionese Caseira 40 g" /
    # "Maionese Especial Caseira 40 g", "Mandioca Frita 90 g" / "Mandioca Frita 90 g (4 unidades)".
    # Different items that happen to share numbers (Bife Ancho / Picanha Fatiada 150 g) stay.
    # Of two repeats, keep the fuller name, and the regular menu row over the Giraprato one.
    def preference(it: dict[str, Any]) -> tuple[bool, int]:
        return ("Giraprato" not in it["name"], len(it["name"]))

    seen: dict[tuple[Any, ...], int] = {}
    deduped: list[dict[str, Any]] = []
    for it in raw_items:
        norm_name = slugify(
            re.sub(r"\b(adicional|de|especial|porção|porcao|giraprato|pç)\b", "", it["name"], flags=re.I)
        )
        key = (
            norm_name,
            it["serving"].split("(")[0].strip(),
            it["calories"],
            it["protein_g"],
            it["carbs_g"],
            it["fat_g"],
            it["sodium_mg"],
        )
        if key in seen:
            pos = seen[key]
            if preference(it) > preference(deduped[pos]):
                deduped[pos] = it
            continue
        seen[key] = len(deduped)
        deduped.append(it)
    return deduped


# ---------------------------------------------------------------------------
# 4. BOB'S (from official bobs.com.br nutrition PNG OCR)
# ---------------------------------------------------------------------------
BOBS_BADGE_WORDS = ("alto", "sodio", "sódio", "gordura", "saturada", "acucar", "açúcar", "adicionado")
BOBS_DRINK_NAMES = {
    "café com leite",
    "café curto",
    "café longo",
    "cappuccino",
    "chocolate quente",
    "macchiato",
    "mocaccino",
    "latte",
}


def parse_bobs_ocr(ocr_json_path: Path) -> list[dict[str, Any]]:
    raw = json.loads(ocr_json_path.read_text(encoding="utf-8"))
    items: list[dict[str, Any]] = []

    def pnum(s: str) -> float | None:
        s = re.sub(r"[^0-9.,]", "", s.strip().replace(" ", ""))
        if not s:
            return None
        if "," in s and "." in s:
            s = s.replace(".", "").replace(",", ".")
        elif "," in s:
            s = s.replace(",", ".")
        elif re.match(r"^\d{1,3}(\.\d{3})+$", s):
            s = s.replace(".", "")
        try:
            return float(s)
        except ValueError:
            return None

    for entry in raw:
        lines = entry["ocr"]
        rows: list[list[dict[str, Any]]] = []
        for tok in sorted(lines, key=lambda t: (t["y"], t["x"])):
            placed = False
            for r in rows:
                if abs(tok["y"] - r[0]["y"]) <= 11:
                    r.append(tok)
                    placed = True
                    break
            if not placed:
                rows.append([tok])
        for r in rows:
            r.sort(key=lambda t: t["x"])

        porcao_line = None
        col_headers = None
        kcal_row = prot_row = carb_row = fat_row = sod_row = None

        for r in rows:
            clean_r = [
                t
                for t in r
                if not any(
                    bw in t["text"].lower().replace("ç", "c").replace("ú", "u").replace("ó", "o").replace("á", "a")
                    for bw in BOBS_BADGE_WORDS
                )
            ]
            joined = " ".join(t["text"] for t in r)
            low = (
                joined.lower()
                .replace("ç", "c")
                .replace("ã", "a")
                .replace("í", "i")
                .replace("é", "e")
                .replace("ó", "o")
            )
            low_ns = low.replace(" ", "")
            if re.search(r"porc[^:\s]{1,5}\s*:", low) and "embalagem" not in low_ns and porcao_line is None:
                porcao_line = joined
            if "%vd" in low_ns and ("100" in low_ns or len(clean_r) >= 2) and col_headers is None:
                col_headers = clean_r
            if "valor" in low and ("energ" in low or "kcal" in low) and kcal_row is None:
                kcal_row = r
            if "prote" in low and prot_row is None:
                prot_row = r
            if "carboidrato" in low and carb_row is None:
                carb_row = r
            if "gorduras" in low and "totai" in low and fat_row is None:
                fat_row = r
            if "sodio" in low and "alto" not in low and sod_row is None and r[0]["x"] < 120:
                sod_row = r

        assert col_headers and kcal_row and prot_row, f"Failed OCR structure on {entry['path']}"
        vd_tok = [t for t in col_headers if "%vd" in t["text"].lower().replace(" ", "")]
        data_cols = [t for t in col_headers if t not in vd_tok]
        all_cols = data_cols + vd_tok

        def read_row_cols(row: list[dict[str, Any]] | None) -> dict[int, float]:
            if not row:
                return {}
            min_col_x = min(c["x"] for c in all_cols) - 45
            vals: dict[int, float] = {}
            for t in row:
                if t["x"] < min_col_x:
                    continue
                v = pnum(t["text"])
                if v is None:
                    continue
                nearest = min(range(len(all_cols)), key=lambda i: abs(t["x"] - all_cols[i]["x"]))
                vals[nearest] = v
            return vals

        p_idx = 1 if len(data_cols) == 2 else 0
        serving_hdr = data_cols[p_idx]["text"]
        kcal = read_row_cols(kcal_row).get(p_idx)
        prot = read_row_cols(prot_row).get(p_idx)
        carbs = read_row_cols(carb_row).get(p_idx)
        fat = read_row_cols(fat_row).get(p_idx)
        sod = read_row_cols(sod_row).get(p_idx)

        name = html.unescape(entry["name"]).strip()
        serving = re.sub(r"(\d)\s*(g|ml)\b", lambda m: f"{m.group(1)} {m.group(2).lower()}", serving_hdr.strip(), flags=re.I)

        note = None
        if porcao_line:
            m_u = re.search(r"[\(（]([^\)）]+)[\)）]", porcao_line)
            if m_u:
                u = m_u.group(1).strip()
                u = re.sub(r"(\d)(unidade|copo|da)", r"\1 \2", u, flags=re.I)
                u = re.sub(r"porc[aãä]o", "porção", u, flags=re.I)
            # The coffee labels come out of OCR as "(6 2/3 da porção)", "(1 1/9 daporção)":
            # no readable household measure there, so drop it rather than show garbage.
            if m_u and not re.search(r"da\s*porção", u, re.I):
                if len(data_cols) == 1 and serving == "100 g":
                    note = f"Valores oficiais por 100 g ({u})"
                else:
                    serving = f"{serving} ({u})"
        if len(data_cols) == 1 and serving == "100 g" and not note:
            note = "Valores oficiais por 100 g (referência ANVISA)"

        raw_cat = entry["category"]
        if raw_cat == "sanduiches":
            cat = "principal"
            sec_label = "Sanduíches"
        elif raw_cat == "acompanhamentos":
            cat = "acompanhamento"
            sec_label = "Acompanhamentos"
        elif raw_cat == "bobs-refresh":
            cat = "bebida"
            sec_label = "Bob's Refresh"
        elif raw_cat == "sobremesas":
            cat = "sobremesa"
            sec_label = "Sobremesas"
        elif raw_cat == "cafe-da-manha":
            sec_label = "Café da Manhã"
            if name.lower() in BOBS_DRINK_NAMES:
                cat = "bebida"
            elif "pão de queijo" in name.lower():
                cat = "acompanhamento"
            else:
                cat = "principal"
        else:
            cat = "principal"
            sec_label = title_pt(raw_cat)

        items.append({
            "chain": "bobs",
            "name": name,
            "category": cat,
            "section": sec_label,
            "serving": serving,
            "calories": clean_num(kcal),
            "protein_g": clean_num(prot),
            "carbs_g": clean_num(carbs),
            "fat_g": clean_num(fat),
            "sodium_mg": clean_num(sod),
            "protein_per_100_kcal": calc_ratio(prot, kcal),
            "note": note,
        })
    return items


# ---------------------------------------------------------------------------
# 5. HABIB'S (official tb_nutri.pdf — Dezembro 2026)
# ---------------------------------------------------------------------------
def parse_habibs(pdf_path: Path) -> list[dict[str, Any]]:
    cols = [(0, 205), (205, 390), (390, 595.3)]
    rows = [(100, 345), (345, 575), (575, 835)]

    raw_items: list[dict[str, Any]] = []
    with pdfplumber.open(pdf_path) as pdf:
        for pno in list(range(2, 13)) + list(range(14, len(pdf.pages) + 1)):
            p = pdf.pages[pno - 1]
            for y0, y1 in rows:
                for x0, x1 in cols:
                    crop = p.crop((x0, y0, min(x1, p.width), min(y1, p.height)))
                    txt = (crop.extract_text() or "").strip()
                    if not txt or ("Valor energético" not in txt and "Valor Energético" not in txt):
                        continue

                    lines = [l.strip() for l in txt.splitlines() if l.strip()]
                    name_lines: list[str] = []
                    porcao_line = ""
                    hdr_lines: list[str] = []
                    kcal_line = prot_line = carb_line = fat_line = sod_line = ""
                    in_table = False

                    for l in lines:
                        if "Percentual de valores diários" in l or re.match(
                            r"^(TABELA NUTRICIONAL|DEZEMBRO\s+\d{4}|\d+)$", l, re.I
                        ):
                            continue
                        if not in_table and re.search(
                            r"Informa[çc][ãa]o Nutricional|^Por[çc][ãa]o\s*(de|:)", l, re.I
                        ):
                            in_table = True
                            # "... - Porção: 125 g (1 unidade)", "... Porção 48 g (1 unidade)" or,
                            # without the word, "Informação Nutricional - 100 g (1/3 de unidade)"
                            if re.search(r"Por[çc][ãa]o|Nutricional\s*-\s*\d", l, re.I):
                                porcao_line = l
                            continue
                        if not in_table:
                            if re.search(
                                r"^(NÃO\s+)?CONT[ÉE]M\s+(GL[ÚU]TEN|LACTOSE|FENIL)|^AL[ÉE]RGICOS", l, re.I
                            ):
                                continue
                            # Strip trailing inline allergen suffix like ": CONTÉM GLÚTEN - CONTÉM LACTOSE"
                            cleaned_l = re.sub(
                                r":\s*(?:NÃO\s+)?CONT[ÉE]M\s+(?:GL[ÚU]TEN|LACTOSE).*$", "", l, flags=re.I
                            ).strip()
                            if cleaned_l:
                                name_lines.append(cleaned_l)
                        else:
                            if re.search(r"^Por[çc][ãa]o", l, re.I) and not porcao_line:
                                porcao_line = l
                            elif not kcal_line and (
                                "%VD" in l.upper() or re.match(r"^\d+(?:[.,]\d+)?\s*(g|ml)\b", l, re.I)
                            ):
                                hdr_lines.append(l)
                            elif re.search(r"Valor\s+energ[ée]tico", l, re.I) and not kcal_line:
                                kcal_line = l
                            elif re.search(r"^Prote[íi]nas", l, re.I) and not prot_line:
                                prot_line = l
                            elif re.search(r"^Carboidratos", l, re.I) and not carb_line:
                                carb_line = l
                            elif re.search(r"^Gorduras\s+totais", l, re.I) and not fat_line:
                                fat_line = l
                            elif re.search(r"^S[óo]dio", l, re.I) and not sod_line:
                                sod_line = l

                    raw_name = re.sub(r"\s+", " ", " ".join(name_lines)).strip(" :*")
                    raw_name = raw_name.replace("BAUNILHACOM", "BAUNILHA COM")
                    raw_name = raw_name.replace("CHEDDAR*", "CHEDDAR")
                    if not raw_name:
                        continue

                    hdr_joined = " ".join(hdr_lines)
                    col_tokens = re.findall(r"\d+(?:[.,]\d+)?\s*(?:g|ml)", hdr_joined, re.I)

                    m_por = re.search(
                        r"(?:Por[çc][ãa]o(?:\s+de|\s*:)?|Nutricional\s*-)\s*([\d,.]+\s*(?:g|ml)(?:\s*\([^)]+\))?)",
                        porcao_line,
                        re.I,
                    )
                    serving = m_por.group(1).strip() if m_por else (col_tokens[-1] if col_tokens else "1 porção")
                    serving = re.sub(r"\(\s+", "(", serving)
                    serving = re.sub(r"\s+\)", ")", serving)
                    serving = re.sub(r"(\d)\s*(g|ml)\b", lambda m: f"{m.group(1)} {m.group(2).lower()}", serving, flags=re.I)
                    # The PDF writes both "1/3 de unidade" and "1/3 unidade"; keep the short form
                    serving = re.sub(r"(\d+\s*/\s*\d+)\s+de\s+", r"\1 ", serving)

                    if len(col_tokens) >= 2:
                        p_idx = 1
                    elif len(col_tokens) == 1 or "Quantidade por porção" in hdr_joined:
                        p_idx = 0
                    else:
                        continue

                    def get_val(line: str, idx: int, is_kcal: bool = False) -> float | None:
                        if not line:
                            return None
                        # Unit next to each value ("150kcal - 628kJ 8", "38g 12"): take the
                        # idx-th value carrying the unit, so kcal and macros come from the same column.
                        if is_kcal and "kcal" in line.lower() and "(kcal)" not in line.lower():
                            vals = re.findall(r"(\d+(?:[.,]\d+)?)\s*kcal", line, re.I)
                            return parse_br_num(vals[idx]) if idx < len(vals) else None
                        if not is_kcal and "(" not in line:
                            vals = re.findall(r"(\d+(?:[.,]\d+)?)\s*(?:g|mg)\b", line, re.I)
                            return parse_br_num(vals[idx]) if idx < len(vals) else None
                        tail = re.sub(r"^.*?\((?:kcal|g|mg)\)\s*", "", line, flags=re.I)
                        nums = re.findall(r"\d+(?:[.,]\d+)?", tail)
                        return parse_br_num(nums[idx]) if idx < len(nums) else None

                    kcal = get_val(kcal_line, p_idx, is_kcal=True)
                    prot = get_val(prot_line, p_idx)
                    carbs = get_val(carb_line, p_idx)
                    fat = get_val(fat_line, p_idx)
                    sod = get_val(sod_line, p_idx)
                    if kcal is None or prot is None:
                        continue

                    up = raw_name.upper()
                    note = None
                    if len(col_tokens) == 1 and col_tokens[0].lower().startswith("100"):
                        # Only a 100 g / 100 ml column: the values are per that column, whatever the
                        # "Porção" line says (Tabule: "Porção: 218 g"; caipirinhas: "100 g" over a
                        # 100 ml column). Keep the column as serving, the portion text in the note.
                        base = re.sub(r"(\d)\s*(g|ml)\b", lambda m: f"{m.group(1)} {m.group(2).lower()}", col_tokens[0], flags=re.I)
                        m_sp = re.match(r"^([\d,.]+)\s*(?:g|ml)\s*(?:\(([^)]+)\))?$", serving, re.I)
                        portion_num = parse_br_num(m_sp.group(1)) if m_sp else None
                        unit_desc = m_sp.group(2) if m_sp else None
                        if portion_num is not None and portion_num != 100:
                            portion = serving.split("(")[0].strip()
                            desc = f"porção de {portion}" + (f", {unit_desc}" if unit_desc else "")
                            serving = base
                            note = f"Valores oficiais por {base} ({desc})"
                        elif unit_desc and ("/" in unit_desc or "fatia" in unit_desc.lower()):
                            serving = base
                            note = f"Valores oficiais por {base} ({unit_desc})"
                        elif unit_desc:
                            # The whole unit weighs 100 g (Batata Frita 100 g): a real portion
                            serving = f"{base} ({unit_desc})"
                        else:
                            serving = base
                            note = f"Valores oficiais por {base} (referência ANVISA)"

                    # Categorize & assign official section
                    if pno >= 14:
                        cat = "sobremesa"
                        if pno <= 18 and "CREMOSÍSSIMO" not in up:
                            sec = "Sobremesas Soft"
                        elif pno <= 21 and "VELOSA" not in up:
                            sec = "Sorvetes Cremosíssimo"
                        elif "VELOSA" in up or "TAÇA" in up:
                            sec = "Sorvetes Velosa"
                        else:
                            sec = "Extras de Sorvete"
                    elif any(k in up for k in ("CAIPIRINHA", "CHÁ MATE", "CHOPP", "SUCO DE")):
                        cat = "bebida"
                        sec = "Bebidas"
                    elif any(k in up for k in ("CAFÉ", "CAPPUCCINO", "CHOCOLATTO", "LATTE MACCHIATO")):
                        cat = "bebida"
                        sec = "Café"
                    elif any(
                        k in up
                        for k in (
                            "DONUTS",
                            "BANOFFEE",
                            "CHOCOLATE",
                            "M&M",
                            "BATON",
                            "DOCE DE LEITE",
                            "MINICHURRO",
                            "PASTEL DE BELÉM",
                            "PETIT GATEAU",
                            "TORTA CROCANTE",
                            "TAÇA",
                            "SORVETE",
                        )
                    ):
                        cat = "sobremesa"
                        sec = "Sorvetes Velosa" if "VELOSA" in up else "Sobremesas"
                    # "Kafta com ... Batata" is a plate, not a side; the KAFTA rule further down handles it.
                    elif "KAFTA" not in up and any(k in up for k in ("BATATA", "ARROZ BRANCO", "BABAGANUCHE", "COALHADA SECA", "COUVERT ÁRABE", "HOMUS", "MINIPÃO SÍRIO", "TABULE")):
                        cat = "acompanhamento"
                        sec = "Pratos Árabes" if pno >= 6 else ("Pratos" if pno == 5 else "Salgados")
                    elif any(k in up for k in ("BIB’SFIHA", "BIB'SFIHA", "MINIKIBE", "PASTEL DE", "KIBE")):
                        cat = "principal"
                        sec = "Salgados"
                    elif any(k in up for k in ("BEIRUTE", "GENIUS")):
                        cat = "principal"
                        sec = "Sanduíches"
                    elif "PIZZA" in up:
                        cat = "principal"
                        sec = "Pizzas"
                    elif any(k in up for k in ("KAFTA", "PRATO VERÃO", "SALADA FATUCHE")):
                        cat = "principal"
                        sec = "Pratos Árabes"
                    else:
                        cat = "principal"
                        sec = "Pratos"

                    name = title_pt(raw_name)
                    # "Milk-Shake Soft Morango 300 Ml" -> "Milk-Shake Soft Morango (300 ml)"
                    name = re.sub(r"\s(\d+)\s*Ml$", r" (\1 ml)", name)
                    # Fix specific brand casings
                    name = (
                        name.replace("Bib’sfiha", "Bib'sfiha")
                        .replace("M&m’s®", "M&M's®")
                        .replace("M&m's®", "M&M's®")
                        .replace("Habib’s", "Habib's")
                        .replace("Petit Gateau", "Petit Gâteau")
                    )

                    raw_items.append({
                        "chain": "habibs",
                        "name": name,
                        "category": cat,
                        "section": sec,
                        "serving": serving,
                        "calories": clean_num(kcal),
                        "protein_g": clean_num(prot),
                        "carbs_g": clean_num(carbs),
                        "fat_g": clean_num(fat),
                        "sodium_mg": clean_num(sod),
                        "protein_per_100_kcal": calc_ratio(prot, kcal),
                        "note": note,
                    })

    # Deduplicate exact repeats between main section (pages 8-10) and dessert appendix (pages 21-23)
    seen: set[tuple[str, str, Any, Any]] = set()
    deduped: list[dict[str, Any]] = []
    for it in raw_items:
        key = (slugify(it["name"]), it["serving"].split("(")[0].strip(), it["calories"], it["protein_g"])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(it)

    # Disambiguate items with identical display names but different portion sizes (e.g. Batata Frita 50g / 100g / 120g)
    name_counts: dict[str, int] = {}
    for it in deduped:
        name_counts[it["name"]] = name_counts.get(it["name"], 0) + 1
    for it in deduped:
        if name_counts[it["name"]] > 1:
            short_srv = it["serving"].split("(")[0].strip()
            if short_srv.lower() not in it["name"].lower():
                it["name"] = f"{it['name']} ({short_srv})"

    return deduped


# ---------------------------------------------------------------------------
# 6. MCDONALD'S BRASIL (official api-middleware-mcd.mcdonaldscupones.com BR JSON)
# ---------------------------------------------------------------------------
# Typos in the API's product names (the ids keep the old slugs, see LEGACY_IDS)
MCD_NAME_FIXES = [
    (re.compile(r"\bCapuccino\b"), "Cappuccino"),
    (re.compile(r"\bLeite em Po\b"), "Leite em Pó"),
    (re.compile(r"\bBrabissímo\b"), "Brabíssimo"),
    (re.compile(r"\bM\.Fruit sabor uva\b"), "M.Fruit sabor Uva"),
]

MCD_CAT_ORDER = [
    "Sanduíches de Carne Bovina",
    "Família Tasty",
    "Sanduíches de Frango",
    "Méqui 1000",
    "Acompanhamentos",
    "Café da Manhã",
    "McCafé",
    "Sobremesas",
    "Bebidas Frias",
    "Bebidas Quentes",
    "McLanche Feliz",
    "Lançamentos",
]


def parse_mcdonalds(json_path: Path) -> list[dict[str, Any]]:
    raw = json.loads(json_path.read_text(encoding="utf-8"))
    seen_exact: set[tuple[str, float, float]] = set()
    items: list[dict[str, Any]] = []

    for section in MCD_CAT_ORDER:
        bucket = raw.get(section)
        if not isinstance(bucket, dict):
            continue
        for row in bucket.get("data") or []:
            if row.get("country") and str(row.get("country")).upper() != "BR":
                continue
            name = re.sub(r"\s+", " ", str(row.get("name") or "")).strip()
            if not name:
                continue
            for pat, good in MCD_NAME_FIXES:
                name = pat.sub(good, name)

            kcal = parse_br_num(row.get("calories"))
            prot = parse_br_num(row.get("proteins"))
            if kcal is None or prot is None:
                continue

            carbs = parse_br_num(row.get("carbohydrates"))
            fat = parse_br_num(row.get("lipids"))
            sod = parse_br_num(row.get("sodium"))

            exact_key = (name.lower(), kcal, prot)
            if exact_key in seen_exact:
                continue
            seen_exact.add(exact_key)

            up = name.upper()
            note = None

            if section in ("Sanduíches de Carne Bovina", "Família Tasty", "Sanduíches de Frango"):
                cat = "principal"
            elif section == "Méqui 1000":
                if "SUPERMC" in up:
                    cat = "principal"
                    note = "Exclusivo da loja Méqui 1000 (Av. Paulista, 1811, São Paulo)"
                elif "SALAD" in up:
                    cat = "acompanhamento"
                    note = "Méqui 1000 (Av. Paulista, São Paulo)"
                else:
                    cat = "sobremesa"
                    note = "Méqui 1000 (Av. Paulista, São Paulo)"
            elif section == "Acompanhamentos":
                if "SALADA MIX" in up:
                    cat = "principal"
                elif any(k in up for k in ("MOLHO", "KETCHUP", "MOSTARDA", "PISCININHA")):
                    cat = "molho"
                else:
                    cat = "acompanhamento"
            elif section == "Café da Manhã":
                if any(k in up for k in ("CAFÉ", "CAPUCCINO", "CAPPUCCINO", "CHOCOLATE QUENTE")):
                    cat = "bebida"
                elif "PÃO DE QUEIJO" in up:
                    cat = "acompanhamento"
                else:
                    cat = "principal"
            elif section == "McCafé":
                if any(k in up for k in ("PANINI", "FOLHADO")):
                    cat = "principal"
                elif "PÃO DE QUEIJO" in up:
                    cat = "acompanhamento"
                elif any(k in up for k in ("COOKIE", "CROISSANT", "MCSHAKE", "AFFOGATO")):
                    cat = "sobremesa"
                else:
                    cat = "bebida"
            elif section == "Sobremesas":
                cat = "sobremesa"
            elif section in ("Bebidas Frias", "Bebidas Quentes"):
                cat = "bebida"
            elif section == "McLanche Feliz":
                if any(k in up for k in ("HAMBURGER", "CHEESEBURGER")):
                    cat = "principal"
                elif any(k in up for k in ("NUGGETS", "MCFRITAS", "TOMATINHO")):
                    cat = "acompanhamento"
                elif any(k in up for k in ("ÁGUA", "DEL VALLE", "SUCO")):
                    cat = "bebida"
                else:
                    cat = "sobremesa"
            else:
                # Lançamentos (only non-duplicates reach here, if any)
                cat = "principal"

            items.append({
                "chain": "mcdonalds",
                "name": name,
                "category": cat,
                "section": section,
                "serving": "Por porção",
                "calories": clean_num(kcal),
                "protein_g": clean_num(prot),
                "carbs_g": clean_num(carbs),
                "fat_g": clean_num(fat),
                "sodium_mg": clean_num(sod),
                "protein_per_100_kcal": calc_ratio(prot, kcal),
                "image_url": sanitize_image_url(row.get("image")),
                "note": note,
            })

    # Disambiguate items sharing the same name across sections with distinct official nutrition
    name_counts: dict[str, int] = {}
    for it in items:
        name_counts[it["name"].lower()] = name_counts.get(it["name"].lower(), 0) + 1
    for it in items:
        if name_counts[it["name"].lower()] > 1 and it["section"] in ("McLanche Feliz", "McCafé", "Méqui 1000"):
            it["name"] = f"{it['name']} ({it['section']})"

    return items


# Items renamed after their id was published: keep the old id so links and saved state hold.
LEGACY_IDS = {
    "mcdonalds-cappuccino-200ml": "mcdonalds-capuccino-200ml",
    "mcdonalds-cappuccino-300ml": "mcdonalds-capuccino-300ml",
    "giraffas-milk-shake-doce-de-leite": "giraffas-milk-shake-doce-de-leite-bebidas",
    "burger-king-h2oh-limao": "burger-king-h20h-limao",
}


def assign_unique_ids(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    used: dict[str, int] = {}
    out = []
    for it in items:
        base = f"{it['chain']}-{slugify(it['name'])}"
        base = LEGACY_IDS.get(base, base)
        if base in used:
            # Disambiguate by serving size first
            cand = f"{base}-{slugify(it['serving'].split('(')[0])}"
            if cand in used:
                used[base] += 1
                cand = f"{cand}-{used[base]}"
            else:
                used[cand] = 1
            item_id = cand
        else:
            used[base] = 1
            item_id = base
        out.append({"id": item_id, **it})
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Gera public/data/menu.json para o fastfood-bench.")
    parser.add_argument("--bk-pdf", type=Path, required=True)
    parser.add_argument("--subway-pdf", type=Path, required=True)
    parser.add_argument("--giraffas-pdf", type=Path, required=True)
    parser.add_argument("--bobs-ocr", type=Path, required=True)
    parser.add_argument("--habibs-pdf", type=Path, required=True)
    parser.add_argument("--mcdonalds-json", type=Path, required=True)
    parser.add_argument("--bobs-photos", type=Path, default=None)
    parser.add_argument("--giraffas-catalog", type=Path, default=None)
    parser.add_argument("--extra-photos", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=Path("public/data/menu.json"))
    parser.add_argument(
        "--date",
        type=lambda s: dt.date.fromisoformat(s).isoformat(),
        default=dt.date.today().isoformat(),
        help="Data AAAA-MM-DD gravada em generated_at e checked_at (padrão: hoje).",
    )
    args = parser.parse_args()

    all_items: list[dict[str, Any]] = []
    all_items.extend(parse_mcdonalds(args.mcdonalds_json))
    all_items.extend(parse_habibs(args.habibs_pdf))
    all_items.extend(parse_burger_king(args.bk_pdf))
    all_items.extend(parse_bobs_ocr(args.bobs_ocr))
    all_items.extend(parse_subway(args.subway_pdf))
    all_items.extend(parse_giraffas(args.giraffas_pdf))

    if args.bobs_photos:
        attach_bobs_photos(all_items, args.bobs_photos)
    if args.giraffas_catalog:
        attach_giraffas_photos(all_items, args.giraffas_catalog)
    if args.extra_photos:
        attach_extra_photos(all_items, args.extra_photos)

    for it in all_items:
        it.setdefault("image_url", None)

    all_items = assign_unique_ids(all_items)

    # Sort canonically by protein_per_100_kcal descending (nulls last), then protein_g desc, then name
    all_items.sort(
        key=lambda x: (
            x["protein_per_100_kcal"] is None,
            -(x["protein_per_100_kcal"] or 0.0),
            -(x["protein_g"] or 0.0),
            x["name"],
        )
    )

    counts: dict[str, int] = {}
    for it in all_items:
        counts[it["chain"]] = counts.get(it["chain"], 0) + 1

    chains_out = []
    for cid in ["mcdonalds", "habibs", "burger-king", "bobs", "subway", "giraffas"]:
        meta = dict(SOURCES[cid])
        meta["checked_at"] = args.date
        meta["item_count"] = counts.get(cid, 0)
        if meta["item_count"] == 0:
            raise SystemExit(f"Nenhum item extraído para {meta['name']}: confira o arquivo de entrada.")
        chains_out.append(meta)

    payload = {
        "name": "fastfood-bench",
        "description": (
            "Ranking de proteína por caloria (gramas de proteína a cada 100 kcal) "
            "das principais redes de fast food em São Paulo, Brasil."
        ),
        "city": "São Paulo, Brasil",
        "metric": "protein_per_100_kcal",
        "unit": "g de proteína por 100 kcal",
        "generated_at": args.date,
        "categories": CATEGORIES,
        "chains": chains_out,
        "item_count": len(all_items),
        "items": all_items,
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Wrote {args.out} ({len(all_items)} items across {len(chains_out)} chains)")
    for c in chains_out:
        print(f"  {c['name']:14s} [{c['status']:7s}]: {c['item_count']:3d} itens")
    print("\nBreakdown by category:")
    for cat_id, cmeta in CATEGORIES.items():
        n = sum(1 for x in all_items if x["category"] == cat_id)
        print(f"  {cat_id:15s} (default={'ON ' if cmeta['default_included'] else 'OFF'}): {n:3d}")

    print("\nTop 20 default view (principal + acompanhamento):")
    def_items = [x for x in all_items if x["category"] in ("principal", "acompanhamento") and x["protein_per_100_kcal"] is not None]
    for i, it in enumerate(def_items[:20], 1):
        print(
            f"  #{i:2d} | {it['protein_per_100_kcal']:5.2f} g/100kcal | {it['chain']:11s} | "
            f"{it['name']:38s} | {it['serving']:14s} | {it['calories']:5} kcal | {it['protein_g']:4} g"
        )


if __name__ == "__main__":
    main()
