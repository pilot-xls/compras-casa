# Compras casa

PWA de lista de compras partilhada pela família. HTML/CSS/JS sem build, publicada no GitHub Pages.

## Páginas
- **Início**: resumo (Comprar / Não há / Há), botões "O que comprar aqui" por supermercado, custo estimado por loja, últimas alterações.
- **Lista**: produtos da casa atual por categoria; cada pessoa muda o estado (Há / Não há / Comprar).
- **Pesquisar**: escreve "sumol" e vês os preços de referência por supermercado; adiciona à lista ou regista o preço que viste.
- **Loja** (`#/loja/lidl`, …): o que comprar nesta loja (mais barato aqui ou em promoção). O resto fica para a loja onde é mais barato.
- **Definições**: o teu nome, casas (criar, renomear, apagar), supermercados, preços, partilha e cópia de segurança.

## Como funciona
```
telemóvel A ──grava──▶ compras.json (repo GitHub privado) ◀──lê/grava── telemóvel B
     ▲                          │
     └──── lê a cada 20 s ──────┘   (junta registo a registo: a última alteração ganha)
```

## Partilha (uma vez)
1. Cria um repositório **privado** para os dados (ex.: `compras-casa-dados`) com um README.
2. Cria um *fine-grained token* só para esse repositório com **Contents: Read and write**.
3. Na app: Definições → Partilha → repositório + token → Ligar.
4. "Copiar código de ligação" e envia aos familiares; eles colam em "Colar código de ligação".

## Preços: o que é real e o que é simulado
- Não existe API pública nem dados abertos de preços do Continente, Pingo Doce, Lidl, Aldi, Mercadona, Auchan ou Intermarché. A app não faz scraping.
- **sim.** = preço simulado: gerado a partir de um preço base aproximado (`catalog.js`) e de um fator por loja. Serve para testar; não é real.
- **✓** = preço registado por alguém da família na loja. Tem sempre prioridade e vale 90 dias.
- Para ligar uma fonte real no futuro, basta acrescentar uma origem em `pricesFor()` em `lib.js`.

## Desenvolvimento
- `node test/test.js` corre os testes da lógica e da sincronização.
- Ao alterar ficheiros, sobe `CACHE` em `sw.js` para os telemóveis receberem a versão nova.
