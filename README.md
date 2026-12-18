<img src="src/icon.png" width="64" height="64" alt="fastfood-bench">

# fastfood-bench

Site estático em português do Brasil que ordena itens de redes de fast food em São Paulo por gramas de proteína a cada 100 kcal, inspirado no [TacoBench](https://tacobench.vercel.app/).

Os valores vêm das tabelas nutricionais oficiais brasileiras de cada rede e ficam no arquivo estático [`public/data/menu.json`](public/data/menu.json). A página busca esse JSON e calcula todo o ranking no navegador.

## O que o site faz

Você marca as redes que tem por perto entre as 6 da v1 (McDonald's, Habib's, Burger King, Bob's, Subway e Giraffas), e o ranking atualiza na hora junto com o card de 1º lugar. A seleção, os filtros e o tema (claro ou escuro) ficam salvos no `localStorage`.

Por padrão, bebidas, molhos, sobremesas e adicionais/ingredientes ficam de fora, mas cada grupo pode ser ligado com um clique. Há também busca sem acento, troca de ordenação e filtro de proteína mínima. O arquivo `/data/menu.json` é servido com CORS liberado (`Access-Control-Allow-Origin: *`) e botão direto para download.

## Build e preview local

Requer Node.js >= 18 (sem dependências externas de npm).

```bash
# Validar menu.json e gerar o build estático em dist/
npm run build

# Rodar os testes unitários e de integridade dos dados
npm test

# Servir dist/ localmente em http://127.0.0.1:4173
npm run preview
```

Também funciona `npm run dev` (faz o build e sobe o servidor) ou `PORT=8080 npm run preview`.

## Como atualizar os dados

Os itens ficam em [`public/data/menu.json`](public/data/menu.json) e são gerados por [`scripts/build_menu.py`](scripts/build_menu.py) usando `uv` com `pdfplumber` para os PDFs e `rapidocr-onnxruntime` para os rótulos PNG do Bob's.

Fontes oficiais usadas:

- McDonald's: `https://www.mcdonalds.com.br/cardapio` e API oficial BR (`api-middleware-mcd.mcdonaldscupones.com/api/product/list/<categoria>?country=br`, exige rede não bloqueada pela Cloudflare)
- Habib's: `https://www.habibs.com.br/storage/pdf/tb_nutri.pdf` (exige download de uma rede brasileira por causa do WAF GoCache)
- Burger King: `https://bk-media.burgerking.com.br/Tabela-Nutricional-Geral.pdf`
- Bob's: páginas de produto em `https://bobs.com.br/cardapio` (imagens PNG da tabela ANVISA de cada item)
- Subway Brasil (Zamp): `https://sbw-cms.zamp.com.br/Tabela_Nutricional_15_05_2026_a7b1fe9dee/Tabela_Nutricional_15_05_2026_a7b1fe9dee.pdf`
- Giraffas: `https://www.giraffas.com.br/documentos/Tabela_Nutricional_A3_26.pdf`

Depois de baixar os arquivos atualizados, regenere o JSON e valide:

```bash
uv run --with pdfplumber python3 scripts/build_menu.py \
  --mcdonalds-json /caminho/mcdonalds.json \
  --habibs-pdf /caminho/tb_nutri.pdf \
  --bk-pdf /caminho/bk.pdf \
  --subway-pdf /caminho/subway.pdf \
  --giraffas-pdf /caminho/giraffas.pdf \
  --bobs-ocr /caminho/bobs_ocr_raw.json \
  --out public/data/menu.json

npm run build && npm test
```

O script `scripts/build.mjs` confere a conta de `protein_per_100_kcal`, a unicidade dos IDs e a contagem por rede antes de montar `dist/`.

## Deploy estático no Cloudflare Pages

O site é totalmente estático (sem servidor nem Functions) e roda no plano gratuito do Cloudflare Pages. Os arquivos [`wrangler.toml`](wrangler.toml) e [`public/_headers`](public/_headers) já configuram o diretório de saída e os cabeçalhos do JSON.

- Comando de build: `npm run build`
- Diretório de saída: `dist`
- Node.js: >= 18
- Variáveis de ambiente em runtime: nenhuma

Conectando o repositório `storopoli/fastfood-bench` (branch `main`) diretamente no painel do Cloudflare Pages, não é preciso criar token manual. Para publicar por CLI (`npx wrangler pages deploy dist --project-name fastfood-bench`) ou GitHub Actions, são necessários `CLOUDFLARE_API_TOKEN` (com permissão `Cloudflare Pages: Edit`) e `CLOUDFLARE_ACCOUNT_ID`.
