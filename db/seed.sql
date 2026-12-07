-- =====================================================================
-- Brezzo Shop — Dados iniciais
-- ATENÇÃO: as comissões e tarifas abaixo são VALORES DE EXEMPLO para
-- o sistema funcionar no primeiro dia. Os marketplaces mudam essas
-- tabelas com frequência e variam por categoria, tipo de anúncio e
-- programa (frete grátis, Full, etc.). Confira no painel de vendedor de
-- cada canal e ajuste em /admin/precificacao antes de publicar preços.
-- =====================================================================

INSERT INTO canais_venda (codigo, nome, comissao_padrao, taxa_pagamento, teto_comissao, observacoes) VALUES
  ('loja_propria',  'Loja Própria (brezzoshop.com.br)', 0.0000, 0.0499, NULL, 'Taxa média Mercado Pago (cartão). Pix tem taxa menor — ver regra por método.'),
  ('tiktok_shop',   'TikTok Shop',     0.0600, 0, NULL, 'EXEMPLO — conferir no Seller Center.'),
  ('shopee',        'Shopee',          0.1400, 0, NULL, 'EXEMPLO — conferir programa de frete grátis e tarifa por item.'),
  ('amazon',        'Amazon',          0.1400, 0, NULL, 'EXEMPLO — comissão varia por categoria (Seller Central).'),
  ('mercado_livre', 'Mercado Livre',   0.1300, 0, NULL, 'EXEMPLO — anúncio Clássico; Premium tem comissão maior.')
ON CONFLICT (codigo) DO NOTHING;

-- Tarifas fixas por faixa de preço (EXEMPLOS)
INSERT INTO canal_faixas_tarifa (canal, preco_min, preco_max, tarifa_fixa) VALUES
  ('mercado_livre',  0.00, 79.00, 6.50),
  ('mercado_livre', 79.00,  NULL, 0.00),
  ('shopee',         0.00,  NULL, 4.00),
  ('tiktok_shop',    0.00,  NULL, 4.00),
  ('amazon',         0.00, 79.00, 5.50),
  ('amazon',        79.00,  NULL, 0.00);

-- Regra global + ajustes por canal
INSERT INTO regras_precificacao (canal, aliquota_impostos, verba_ads, reserva_devolucao, custo_frete_medio, custo_embalagem, margem_liquida_alvo) VALUES
  (NULL,            0.0600, 0.1000, 0.0300,  0.00, 1.50, 0.1500),
  ('loja_propria',  0.0600, 0.1500, 0.0300, 12.00, 1.50, 0.1500),  -- frete grátis subsidiado + mais tráfego pago
  ('mercado_livre', 0.0600, 0.0500, 0.0300, 10.00, 1.50, 0.1200),
  ('shopee',        0.0600, 0.0500, 0.0300,  0.00, 1.50, 0.1200),
  ('tiktok_shop',   0.0600, 0.0800, 0.0300,  0.00, 1.50, 0.1200),
  ('amazon',        0.0600, 0.0500, 0.0300,  8.00, 1.50, 0.1200);

-- Trava de estoque global: publica 60% do estoque real; pausa abaixo de 3 unidades
INSERT INTO regras_estoque (canal, percentual_publicado, estoque_minimo_pausa, estoque_maximo_publicado)
VALUES (NULL, 0.6000, 3, 50);

-- Termos que a IA nunca pode usar em títulos/descrições
INSERT INTO termos_proibidos (termo, motivo) VALUES
  ('réplica',         'Política de propriedade intelectual dos marketplaces'),
  ('replica',         'Política de propriedade intelectual dos marketplaces'),
  ('primeira linha',  'Sugere falsificação'),
  ('inspirado na',    'Uso de marca de terceiros'),
  ('estilo nike',     'Uso de marca de terceiros'),
  ('original',        'Só usar quando houver nota fiscal de marca licenciada'),
  ('garantia vitalícia', 'Promessa que a operação de dropshipping não cumpre'),
  ('entrega em 24h',  'Prazo que depende do fornecedor'),
  ('frete grátis',    'Não colocar no título: Google e marketplaces penalizam'),
  ('promoção',        'Não colocar no título: Google Merchant reprova'),
  ('melhor preço',    'Alegação comparativa sem prova')
ON CONFLICT DO NOTHING;

INSERT INTO base_conhecimento (topico, pergunta, resposta) VALUES
  ('trocas',    'Posso trocar se não servir?', 'Sim. Você tem 7 dias após o recebimento para solicitar troca ou devolução, conforme o Código de Defesa do Consumidor. A primeira troca de tamanho é por nossa conta.'),
  ('prazos',    'Qual o prazo de entrega?', 'Postamos em até 2 dias úteis após a confirmação do pagamento. O prazo da transportadora aparece no cálculo de frete pelo seu CEP.'),
  ('pagamento', 'Quais as formas de pagamento?', 'Pix (com desconto), cartão de crédito em até 12x e boleto, tudo pelo Mercado Pago.'),
  ('medidas',   'Como escolho meu tamanho?', 'Use o guia de medidas na página do produto. Se ficar entre dois tamanhos, escolha o maior.');

INSERT INTO configuracoes (chave, valor, secreto) VALUES
  ('meta_pixel_id', NULL, false), ('meta_capi_token', NULL, true),
  ('tiktok_pixel_id', NULL, false), ('tiktok_events_token', NULL, true),
  ('gtm_id', NULL, false), ('ga4_measurement_id', NULL, false), ('ga4_api_secret', NULL, true),
  ('desconto_pix', '0.05', false), ('frete_gratis_acima_de', '199.00', false)
ON CONFLICT DO NOTHING;
