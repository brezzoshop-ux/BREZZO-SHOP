import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { analisarRiscoCheckout } from '@/lib/seguranca/coletar-sinais';
import { ipDoCliente, limitarRequisicoes, verificarTurnstile } from '@/lib/seguranca/protecao';
import { cpfValido, emailValido, celularValido, hashSeguro, somenteDigitos } from '@/lib/seguranca/validacoes';

/**
 * POST /api/checkout/pagar — checkout transparente com proteção antifraude.
 *
 * Ordem das defesas:
 *  1. Limite de tentativas por IP (anti-teste de cartão)
 *  2. Turnstile (não é robô)
 *  3. Validação de CPF, e-mail e celular
 *  4. Preço e estoque RECALCULADOS no servidor (o valor enviado pelo navegador é ignorado)
 *  5. Motor antifraude próprio → aprovar / revisar / recusar
 *  6. Mercado Pago com device_id, dados completos do comprador e 3DS no cartão
 *  7. Pedido só vai ao fornecedor depois do webhook ASSINADO confirmar o pagamento
 */

interface CorpoCheckout {
  carrinhoId: string;
  metodo: 'pix' | 'cartao_credito' | 'boleto';
  tokenCartao?: string;           // gerado pelo SDK do Mercado Pago no navegador (cartão nunca passa pelo servidor)
  bandeira?: string;              // payment_method_id: visa, master…
  parcelas?: number;
  nomeCartao?: string;
  cartaoBin?: string;
  cartaoFinal?: string;
  dispositivoId?: string;         // MP_DEVICE_SESSION_ID do script de segurança do Mercado Pago
  turnstileToken: string;
  totalExibido: number;           // apenas para avisar se o preço mudou
  comprador: { nome: string; cpf: string; email: string; celular: string; aceitaMarketing?: boolean };
  endereco: { cep: string; logradouro: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: string };
}

export async function POST(req: NextRequest) {
  const ip = ipDoCliente(req);

  const bloqueio = await limitarRequisicoes(req, 'checkout', 8, 15 * 60);
  if (bloqueio) return bloqueio;

  const corpo = (await req.json().catch(() => null)) as CorpoCheckout | null;
  if (!corpo?.carrinhoId || !corpo.comprador || !corpo.endereco) {
    return NextResponse.json({ erro: 'Dados do pedido incompletos.' }, { status: 400 });
  }
  if (!(await verificarTurnstile(corpo.turnstileToken, ip))) {
    return NextResponse.json({ erro: 'Não foi possível confirmar que você não é um robô. Atualize a página.' }, { status: 403 });
  }

  const c = corpo.comprador;
  const erros: string[] = [];
  if (!c.nome || c.nome.trim().split(/\s+/).length < 2) erros.push('Informe nome e sobrenome.');
  if (!cpfValido(c.cpf)) erros.push('CPF inválido.');
  if (!emailValido(c.email)) erros.push('E-mail inválido.');
  if (!celularValido(c.celular)) erros.push('Celular inválido (use DDD + número).');
  if (somenteDigitos(corpo.endereco.cep).length !== 8) erros.push('CEP inválido.');
  if (corpo.metodo === 'cartao_credito' && !corpo.tokenCartao) erros.push('Dados do cartão ausentes.');
  if (erros.length) return NextResponse.json({ erro: erros.join(' ') }, { status: 422 });

  // ---- 4. Recalcula tudo no servidor ----
  const itens = await consultar<{
    variacao_id: string; sku: string; titulo: string; quantidade: number; preco: string;
    custo: string; estoque_publicado: number; fornecedor_id: string;
  }>(
    `SELECT ci.variacao_id, v.sku, p.titulo, ci.quantidade, COALESCE(pc.preco_promocional, pc.preco_praticado) AS preco,
            v.custo_fornecedor AS custo, v.estoque_publicado, p.fornecedor_id
       FROM carrinho_itens ci
       JOIN carrinhos ca        ON ca.id = ci.carrinho_id AND ca.status IN ('ativo','abandonado')
       JOIN produto_variacoes v ON v.id = ci.variacao_id AND v.ativo
       JOIN produtos p          ON p.id = v.produto_id AND p.status = 'ativo'
       JOIN precos_canal pc     ON pc.variacao_id = v.id AND pc.canal = 'loja_propria'
      WHERE ci.carrinho_id = $1`,
    [corpo.carrinhoId],
  );
  if (!itens.length) return NextResponse.json({ erro: 'Carrinho vazio ou expirado.' }, { status: 404 });

  const semEstoque = itens.filter((i) => i.quantidade > i.estoque_publicado);
  if (semEstoque.length) {
    return NextResponse.json({ erro: `Sem estoque suficiente: ${semEstoque.map((i) => i.titulo).join(', ')}.` }, { status: 409 });
  }

  const cfg = Object.fromEntries(
    (await consultar<{ chave: string; valor: string | null }>(
      `SELECT chave, valor FROM configuracoes WHERE chave IN ('desconto_pix','frete_gratis_acima_de','frete_valor_padrao')`,
    )).map((x) => [x.chave, Number(x.valor ?? 0)]),
  );
  const subtotal = itens.reduce((t, i) => t + Number(i.preco) * i.quantidade, 0);
  // TODO Fase 1: trocar pelo frete cotado por CEP (Melhor Envio / Frenet) guardado no carrinho
  const frete = cfg.frete_gratis_acima_de && subtotal >= cfg.frete_gratis_acima_de ? 0 : cfg.frete_valor_padrao ?? 0;
  const desconto = corpo.metodo === 'pix' ? Math.round(subtotal * (cfg.desconto_pix ?? 0) * 100) / 100 : 0;
  const total = Math.round((subtotal - desconto + frete) * 100) / 100;

  if (Math.abs(total - Number(corpo.totalExibido)) > 0.01) {
    return NextResponse.json({ erro: 'Os valores do carrinho foram atualizados. Confira o novo total.', total }, { status: 409 });
  }

  // ---- Cria cliente e pedido (aguardando pagamento) ----
  const conexao = await pool.connect();
  let pedidoId: string;
  let clienteCriadoEm: Date;
  try {
    await conexao.query('BEGIN');
    const { rows: [cli] } = await conexao.query(
      `INSERT INTO clientes (nome, email, whatsapp, cpf, aceita_marketing, consentimento_em)
       VALUES ($1,$2,$3,$4,$5, CASE WHEN $5 THEN now() END)
       ON CONFLICT (email) DO UPDATE SET nome = EXCLUDED.nome, whatsapp = EXCLUDED.whatsapp, cpf = EXCLUDED.cpf
       RETURNING id, criado_em`,
      [c.nome.trim(), c.email.trim().toLowerCase(), somenteDigitos(c.celular), somenteDigitos(c.cpf), !!c.aceitaMarketing],
    );
    clienteCriadoEm = cli.criado_em;
    const { rows: [ped] } = await conexao.query(
      `INSERT INTO pedidos (canal, cliente_id, carrinho_id, subtotal, desconto, frete_cobrado, total,
                            custo_total_produtos, endereco_entrega, ip_compra, dispositivo_id)
       VALUES ('loja_propria',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [cli.id, corpo.carrinhoId, subtotal, desconto, frete, total,
       itens.reduce((t, i) => t + Number(i.custo) * i.quantidade, 0),
       JSON.stringify({ ...corpo.endereco, cep: somenteDigitos(corpo.endereco.cep) }), ip, corpo.dispositivoId ?? null],
    );
    pedidoId = ped.id;
    for (const i of itens) {
      await conexao.query(
        `INSERT INTO pedido_itens (pedido_id, variacao_id, sku, titulo, quantidade, preco_unitario, custo_unitario, fornecedor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [pedidoId, i.variacao_id, i.sku, i.titulo, i.quantidade, i.preco, i.custo, i.fornecedor_id],
      );
    }
    await conexao.query('COMMIT');
  } catch (e) {
    await conexao.query('ROLLBACK');
    console.error('[checkout] Erro ao criar pedido:', (e as Error).message);
    return NextResponse.json({ erro: 'Não foi possível criar o pedido. Tente novamente.' }, { status: 500 });
  } finally {
    conexao.release();
  }

  // ---- 5. Antifraude ----
  const risco = await analisarRiscoCheckout({
    pedidoId, carrinhoId: corpo.carrinhoId, metodo: corpo.metodo, valorTotal: total,
    cpf: c.cpf, email: c.email, telefone: c.celular, nomeCliente: c.nome, nomeCartao: corpo.nomeCartao,
    cep: corpo.endereco.cep, numeroEndereco: corpo.endereco.numero, ip,
    paisIp: req.headers.get('cf-ipcountry'), dispositivoId: corpo.dispositivoId,
    itens: itens.map((i) => ({ sku: i.sku, quantidade: i.quantidade })), clienteCriadoEm,
  });

  if (risco.decisao === 'recusar') {
    await pool.query(`UPDATE pedidos SET status = 'cancelado' WHERE id = $1`, [pedidoId]);
    // Mensagem neutra: nunca dizer ao fraudador qual regra disparou
    return NextResponse.json(
      { erro: 'Não conseguimos concluir este pagamento. Tente outra forma de pagamento ou fale com nosso atendimento.' },
      { status: 402 },
    );
  }
  if (risco.decisao === 'revisar' && corpo.metodo === 'cartao_credito') {
    // Cartão em revisão: oferece Pix (sem risco de chargeback) em vez de cobrar
    return NextResponse.json({ pedidoId, exigirPix: true, mensagem: 'Para este pedido, finalize com Pix e ganhe o desconto.' }, { status: 200 });
  }

  // ---- 6. Mercado Pago ----
  const [primeiroNome, ...resto] = c.nome.trim().split(/\s+/);
  const pagamento: Record<string, unknown> = {
    transaction_amount: total,
    description: `Pedido Brezzo Shop`,
    external_reference: pedidoId,
    notification_url: `${process.env.URL_LOJA}/api/webhooks/mercado-pago`,
    statement_descriptor: 'BREZZOSHOP',
    payer: {
      email: c.email,
      first_name: primeiroNome,
      last_name: resto.join(' '),
      identification: { type: 'CPF', number: somenteDigitos(c.cpf) },
    },
    // Dados extras melhoram a taxa de aprovação e o antifraude do próprio Mercado Pago
    additional_info: {
      ip_address: ip,
      items: itens.map((i) => ({ id: i.sku, title: i.titulo, quantity: i.quantidade, unit_price: Number(i.preco), category_id: 'fashion' })),
      payer: {
        first_name: primeiroNome, last_name: resto.join(' '),
        phone: { area_code: somenteDigitos(c.celular).slice(0, 2), number: somenteDigitos(c.celular).slice(2) },
        address: { zip_code: somenteDigitos(corpo.endereco.cep), street_name: corpo.endereco.logradouro, street_number: corpo.endereco.numero },
      },
      shipments: {
        receiver_address: {
          zip_code: somenteDigitos(corpo.endereco.cep), street_name: corpo.endereco.logradouro,
          street_number: corpo.endereco.numero, city_name: corpo.endereco.cidade, state_name: corpo.endereco.uf,
        },
      },
    },
  };
  if (corpo.metodo === 'pix') {
    pagamento.payment_method_id = 'pix';
    pagamento.date_of_expiration = new Date(Date.now() + 30 * 60_000).toISOString();
  } else if (corpo.metodo === 'boleto') {
    pagamento.payment_method_id = 'bolbradesco';
  } else {
    pagamento.token = corpo.tokenCartao;
    pagamento.payment_method_id = corpo.bandeira;
    pagamento.installments = Math.min(12, Math.max(1, corpo.parcelas ?? 1));
    pagamento.three_d_secure_mode = 'optional'; // banco pode pedir autenticação no app (3DS)
  }

  const resp = await fetch('https://api.mercadopago.com/v1/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.MERCADO_PAGO_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': randomUUID(), // evita cobrança dupla se o cliente clicar duas vezes
      ...(corpo.dispositivoId ? { 'X-meli-session-id': corpo.dispositivoId } : {}),
    },
    body: JSON.stringify(pagamento),
    signal: AbortSignal.timeout(30_000),
  });
  const mp = await resp.json().catch(() => ({}));

  await pool.query(
    `INSERT INTO tentativas_pagamento (pedido_id, cpf_hash, email_hash, ip, dispositivo_id, cartao_final, cartao_bin, metodo, aprovado, motivo_recusa)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [pedidoId, hashSeguro(c.cpf, 'cpf'), hashSeguro(c.email, 'email'), ip, corpo.dispositivoId ?? null,
     corpo.cartaoFinal ?? null, corpo.cartaoBin ?? null, corpo.metodo,
     ['approved', 'pending', 'in_process'].includes(mp.status), mp.status_detail ?? null],
  );

  if (!resp.ok) {
    return NextResponse.json({ erro: 'Pagamento não autorizado. Confira os dados ou tente outra forma de pagamento.' }, { status: 402 });
  }

  await pool.query(
    `INSERT INTO pagamentos (pedido_id, id_gateway, metodo, status, valor, parcelas, pix_copia_cola, pix_expira_em, boleto_url, payload)
     VALUES ($1,$2,$3,'pendente',$4,$5,$6,$7,$8,$9)`,
    [pedidoId, String(mp.id), corpo.metodo, total, pagamento.installments ?? 1,
     mp.point_of_interaction?.transaction_data?.qr_code ?? null, mp.date_of_expiration ?? null,
     mp.transaction_details?.external_resource_url ?? null, JSON.stringify({ status: mp.status, detalhe: mp.status_detail })],
  );

  // O status "aprovado" de verdade só vem pelo webhook assinado
  return NextResponse.json({
    pedidoId,
    statusPagamento: mp.status,
    emRevisao: risco.decisao === 'revisar',
    pix: corpo.metodo === 'pix'
      ? { copiaECola: mp.point_of_interaction?.transaction_data?.qr_code, qrCodeBase64: mp.point_of_interaction?.transaction_data?.qr_code_base64 }
      : undefined,
    boletoUrl: mp.transaction_details?.external_resource_url,
    redirecionar3ds: mp.three_ds_info?.external_resource_url,
  });
}
