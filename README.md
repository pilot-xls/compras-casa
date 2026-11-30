# Compras casa

PWA de lista de compras partilhada pela família. HTML/CSS/JS sem build, publicada no GitHub Pages.

## Páginas
- **Painel**: contadores (Comprar / Não há / Há), botão "Vou às compras", mosaicos do que falta, custo estimado de tudo numa só loja e atividade da família.
- **Quadro**: os produtos são mosaicos com foto e etiqueta de prateleira (estado + preço mais barato). Dois modos:
  - **Em casa**: colunas por estado (Comprar / Não há / Há). Cada mosaico tem um botão com o passo seguinte: "Comprei ✓", "Comprar" ou "Acabou".
  - **Na loja**: colunas por supermercado, cada uma com o que é mais barato lá e o total; "✓ No carrinho" passa a Há para todos.
  - Muda de coluna na barra de baixo ou a deslizar para o lado. Cada alteração tem "Desfazer" durante 4 s. Tocar na foto ou no nome abre os detalhes e preços.
- **Pesquisar**: escreve "sumol" e vês os preços de referência por supermercado; adiciona à lista ou regista o preço que viste.
- **Loja** (`#/loja/lidl`, …): plano completo para esta loja (mais barato aqui ou em promoção). O resto fica para a loja onde é mais barato.
- **Definições**: o teu nome, casas (criar, renomear, apagar), supermercados, preços, partilha e cópia de segurança.

```
Painel ──► Vou às compras ──► Quadro NA LOJA (colunas = supermercados) ──► ✓ No carrinho = Há
   └─► Quadro EM CASA (colunas = estados): Acabou ──► Comprar ──► Comprei ✓ ──► Há
```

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

## Preços: de onde vêm
```
GitHub Action (todos os dias 05:17 UTC)
  └─▶ scripts/precos.js lê as páginas de produto do Continente, Pingo Doce e Auchan
        └─▶ grava precos.json neste repo
              └─▶ a app lê precos.json (etiqueta "online")
```
- **online**: preço da loja online, lido 1x por dia. Pode ser diferente na loja física.
- **✓**: preço registado por alguém da família. Entre online e ✓ vale o mais recente.
- **Lidl e Aldi** não vendem online em Portugal: só têm preço quando alguém o regista.
- **estim.**: estimativa para lojas sem preço online (Lidl, Aldi, Mercadona, Intermarché): média online × relação mediana entre os preços que a família registou nessa loja e os online. Só com 3 ou mais registos nessa loja.
- **sim.**: preço simulado, desligado por omissão. Quando ligado, é só referência: nunca conta para escolher a loja nem para os totais.
- `precos/historico.json` guarda 90 dias de preços online; cada preço leva o mínimo e a média desse período.
- Respeita o `robots.txt` das lojas, só lê páginas de produto (nunca a pesquisa), um pedido de cada vez com 1,5 s de pausa, identificando-se no User-Agent.
- `precos/regras.json` diz como encontrar cada produto (palavras e tamanho); entre os produtos com o tamanho certo escolhe o mais barato (normalmente a marca própria).
- `precos/urls.json` guarda o produto escolhido em cada loja. Para fixar outro, troca o `url` e põe `"fixo": true`.
- Para correr à mão: separador **Actions** → "Preços das lojas online" → **Run workflow**.

## Desenvolvimento
- `node test/test.js` corre os testes da lógica e da sincronização.
- Ao alterar ficheiros, sobe `CACHE` em `sw.js` para os telemóveis receberem a versão nova.
