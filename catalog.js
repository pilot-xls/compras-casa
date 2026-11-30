'use strict';
// Catálogo base de produtos comuns em Portugal.
// "base" é um preço de referência APROXIMADO em euros, usado apenas para gerar
// preços SIMULADOS (ver prices.js). Não são preços reais das lojas.
(function (root) {
  const STORES = [
    { id: 'continente', name: 'Continente', color: '#e30613', factor: 1.00 },
    { id: 'pingodoce', name: 'Pingo Doce', color: '#00843d', factor: 1.00 },
    { id: 'lidl', name: 'Lidl', color: '#0050aa', factor: 0.93 },
    { id: 'aldi', name: 'Aldi', color: '#00005f', factor: 0.92 },
    { id: 'mercadona', name: 'Mercadona', color: '#008a3e', factor: 0.95 },
    { id: 'auchan', name: 'Auchan', color: '#d6001c', factor: 0.98 },
    { id: 'intermarche', name: 'Intermarché', color: '#e2001a', factor: 0.99 }
  ];

  // [id, nome, categoria, unidade, preço base]
  const RAW = [
    ['leite-meio-gordo', 'Leite meio-gordo', 'Laticínios', '1 L', 0.85],
    ['leite-magro', 'Leite magro', 'Laticínios', '1 L', 0.82],
    ['iogurte-natural', 'Iogurte natural (4 un.)', 'Laticínios', '4x125 g', 1.15],
    ['iogurte-grego', 'Iogurte grego (4 un.)', 'Laticínios', '4x115 g', 2.10],
    ['queijo-flamengo', 'Queijo flamengo fatiado', 'Laticínios', '200 g', 2.20],
    ['manteiga', 'Manteiga com sal', 'Laticínios', '250 g', 2.60],
    ['natas', 'Natas para culinária', 'Laticínios', '200 ml', 0.95],
    ['ovos', 'Ovos classe M (12 un.)', 'Laticínios', '12 un.', 3.10],
    ['pao-forma', 'Pão de forma', 'Padaria', '500 g', 1.45],
    ['tostas', 'Tostas', 'Padaria', '250 g', 1.30],
    ['cereais', 'Cereais de pequeno-almoço', 'Mercearia', '375 g', 2.40],
    ['arroz-agulha', 'Arroz agulha', 'Mercearia', '1 kg', 1.35],
    ['arroz-carolino', 'Arroz carolino', 'Mercearia', '1 kg', 1.55],
    ['massa-esparguete', 'Esparguete', 'Mercearia', '500 g', 0.95],
    ['massa-macarrao', 'Macarrão', 'Mercearia', '500 g', 0.95],
    ['farinha', 'Farinha T65', 'Mercearia', '1 kg', 0.89],
    ['acucar', 'Açúcar branco', 'Mercearia', '1 kg', 1.15],
    ['sal', 'Sal fino', 'Mercearia', '1 kg', 0.45],
    ['azeite', 'Azeite virgem extra', 'Mercearia', '750 ml', 6.99],
    ['oleo', 'Óleo alimentar', 'Mercearia', '1 L', 1.89],
    ['feijao-lata', 'Feijão encarnado (lata)', 'Mercearia', '400 g', 0.79],
    ['grao-lata', 'Grão-de-bico (lata)', 'Mercearia', '400 g', 0.79],
    ['atum', 'Atum em óleo (3 latas)', 'Mercearia', '3x80 g', 2.99],
    ['salsichas', 'Salsichas (lata)', 'Mercearia', '8 un.', 1.20],
    ['polpa-tomate', 'Polpa de tomate', 'Mercearia', '500 g', 0.85],
    ['ketchup', 'Ketchup', 'Mercearia', '500 g', 1.75],
    ['maionese', 'Maionese', 'Mercearia', '450 g', 2.10],
    ['cafe-moido', 'Café moído', 'Mercearia', '250 g', 3.60],
    ['cafe-capsulas', 'Cápsulas de café (10 un.)', 'Mercearia', '10 un.', 2.70],
    ['cha', 'Chá (20 saquetas)', 'Mercearia', '20 un.', 1.40],
    ['bolachas-maria', 'Bolacha Maria', 'Mercearia', '800 g', 1.85],
    ['chocolate', 'Tablete de chocolate de leite', 'Mercearia', '100 g', 1.10],
    ['sumol-laranja', 'Sumol laranja 1,5 L', 'Bebidas', '1,5 L', 1.69],
    ['sumol-ananas', 'Sumol ananás 1,5 L', 'Bebidas', '1,5 L', 1.69],
    ['sumol-lata', 'Sumol laranja (lata)', 'Bebidas', '33 cl', 0.75],
    ['coca-cola', 'Coca-Cola 1,5 L', 'Bebidas', '1,5 L', 1.99],
    ['ice-tea', 'Ice tea limão 1,5 L', 'Bebidas', '1,5 L', 1.49],
    ['agua-6', 'Água 1,5 L (6 un.)', 'Bebidas', '6x1,5 L', 1.95],
    ['agua-gas', 'Água com gás', 'Bebidas', '1 L', 0.79],
    ['sumo-laranja', 'Sumo de laranja 100%', 'Bebidas', '1 L', 1.79],
    ['cerveja', 'Cerveja (6 garrafas)', 'Bebidas', '6x25 cl', 4.20],
    ['vinho-tinto', 'Vinho tinto', 'Bebidas', '75 cl', 3.50],
    ['frango', 'Peito de frango', 'Talho e peixaria', '1 kg', 6.49],
    ['carne-picada', 'Carne picada de vaca', 'Talho e peixaria', '500 g', 4.29],
    ['febras', 'Febras de porco', 'Talho e peixaria', '1 kg', 5.99],
    ['fiambre', 'Fiambre fatiado', 'Talho e peixaria', '200 g', 1.99],
    ['bacalhau', 'Bacalhau graúdo', 'Talho e peixaria', '1 kg', 13.99],
    ['pescada', 'Pescada congelada', 'Congelados', '1 kg', 6.99],
    ['douradinhos', 'Douradinhos', 'Congelados', '400 g', 2.79],
    ['ervilhas', 'Ervilhas congeladas', 'Congelados', '1 kg', 1.99],
    ['batata-frita-cong', 'Batata frita congelada', 'Congelados', '1 kg', 1.69],
    ['gelado', 'Gelado de baunilha', 'Congelados', '1 L', 2.99],
    ['batata', 'Batata', 'Frutas e legumes', '3 kg', 2.99],
    ['cebola', 'Cebola', 'Frutas e legumes', '1 kg', 1.29],
    ['alho', 'Alho', 'Frutas e legumes', '250 g', 1.10],
    ['tomate', 'Tomate', 'Frutas e legumes', '1 kg', 1.99],
    ['alface', 'Alface', 'Frutas e legumes', '1 un.', 0.89],
    ['cenoura', 'Cenoura', 'Frutas e legumes', '1 kg', 0.99],
    ['banana', 'Banana', 'Frutas e legumes', '1 kg', 1.39],
    ['maca', 'Maçã', 'Frutas e legumes', '1 kg', 1.79],
    ['laranja', 'Laranja', 'Frutas e legumes', '1 kg', 1.49],
    ['limao', 'Limão', 'Frutas e legumes', '500 g', 1.19],
    ['papel-higienico', 'Papel higiénico (12 rolos)', 'Casa e limpeza', '12 un.', 4.49],
    ['rolo-cozinha', 'Rolo de cozinha (4 un.)', 'Casa e limpeza', '4 un.', 2.49],
    ['detergente-roupa', 'Detergente de roupa líquido', 'Casa e limpeza', '40 doses', 8.99],
    ['amaciador', 'Amaciador', 'Casa e limpeza', '60 doses', 3.49],
    ['detergente-loica', 'Detergente da loiça', 'Casa e limpeza', '750 ml', 1.79],
    ['pastilhas-maquina', 'Pastilhas máquina da loiça', 'Casa e limpeza', '40 un.', 6.99],
    ['lixivia', 'Lixívia', 'Casa e limpeza', '2 L', 1.15],
    ['sacos-lixo', 'Sacos do lixo', 'Casa e limpeza', '30 un.', 1.49],
    ['esponjas', 'Esponjas (3 un.)', 'Casa e limpeza', '3 un.', 0.99],
    ['champo', 'Champô', 'Higiene', '400 ml', 2.99],
    ['gel-banho', 'Gel de banho', 'Higiene', '750 ml', 2.49],
    ['pasta-dentes', 'Pasta de dentes', 'Higiene', '75 ml', 1.99],
    ['desodorizante', 'Desodorizante', 'Higiene', '150 ml', 2.79],
    ['fraldas', 'Fraldas', 'Higiene', '40 un.', 9.99],
    ['racao-cao', 'Ração para cão', 'Animais', '4 kg', 8.99],
    ['racao-gato', 'Ração para gato', 'Animais', '1,5 kg', 5.49]
  ];

  const PRODUCTS = RAW.map(([id, name, cat, unit, base]) => ({ id, name, cat, unit, base }));
  const CATEGORIES = Array.from(new Set(PRODUCTS.map(p => p.cat))).concat(['Outros']);

  const api = { STORES, PRODUCTS, CATEGORIES };
  root.CCCatalog = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
