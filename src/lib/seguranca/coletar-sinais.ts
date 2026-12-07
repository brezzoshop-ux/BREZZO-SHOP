import { consultar, pool } from '@/lib/db';
import { hashSeguro, somenteDigitos } from '@/lib/seguranca/validacoes';
import { avaliarRisco, type ResultadoRisco, type SinaisRisco } from '@/services/antifraude';

/**
 * Busca no banco o histórico necessário, roda o motor antifraude e grava a análise.
 * Chamado pelo checkout ANTES de criar o pagamento no Mercado Pago.
 */
export interface DadosCheckout {
  pedidoId: string;
  carrinhoId?: string;
  metodo: 'pix' | 'cartao_credito' | 'boleto';
  valorTotal: number;
  cpf: string;
  email: string;
  telefone: string;
  nomeCliente: string;
  nomeCartao?: string;
  cep: string;
  numeroEndereco: string;
  ip: string;
  paisIp?: string | null;
  dispositivoId?: string | null;
  itens: { sku: string; quantidade: number }[];
  clienteCriadoEm?: Date | null;
}

export async function analisarRiscoCheckout(d: DadosCheckout): Promise<ResultadoRisco> {
  const cpfHash = hashSeguro(d.cpf, 'cpf');
  const emailHash = hashSeguro(d.email, 'email');
  const telHash = hashSeguro(d.telefone, 'telefone');
  const ipHash = hashSeguro(d.ip);
  const dispHash = d.dispositivoId ? hashSeguro(d.dispositivoId) : null;
  const cepHash = hashSeguro(somenteDigitos(d.cep));

  const listas = await consultar<{ tipo: string; confiavel: boolean }>(
    `SELECT tipo::text, confiavel FROM listas_bloqueio
      WHERE (expira_em IS NULL OR expira_em > now())
        AND ((tipo = 'cpf' AND valor_hash = $1) OR (tipo = 'email' AND valor_hash = $2)
          OR (tipo = 'telefone' AND valor_hash = $3) OR (tipo = 'ip' AND valor_hash = $4)
          OR (tipo = 'dispositivo' AND valor_hash = $5) OR (tipo = 'cep' AND valor_hash = $6))`,
    [cpfHash, emailHash, telHash, ipHash, dispHash, cepHash],
  );

  const [hist] = await consultar<{
    entregues: number; ticket_medio: string | null; cartoes_24h: number; recusas_1h: number;
    cpfs_disp_7d: number; cpfs_end_7d: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
         WHERE c.email = $1 AND p.status = 'entregue')                                       AS entregues,
       (SELECT avg(total) FROM pedidos WHERE status IN ('pago','enviado','entregue')
         AND criado_em > now() - interval '90 days')                                         AS ticket_medio,
       (SELECT count(DISTINCT cartao_bin || cartao_final)::int FROM tentativas_pagamento
         WHERE metodo = 'cartao_credito' AND criado_em > now() - interval '24 hours'
           AND (cpf_hash = $2 OR ip = $3::inet OR (dispositivo_id IS NOT NULL AND dispositivo_id = $4))) AS cartoes_24h,
       (SELECT count(*)::int FROM tentativas_pagamento
         WHERE NOT aprovado AND criado_em > now() - interval '1 hour'
           AND (cpf_hash = $2 OR ip = $3::inet))                                              AS recusas_1h,
       (SELECT count(DISTINCT cpf_hash)::int FROM tentativas_pagamento
         WHERE $4::text IS NOT NULL AND dispositivo_id = $4 AND criado_em > now() - interval '7 days') AS cpfs_disp_7d,
       (SELECT count(DISTINCT c.cpf)::int FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
         WHERE p.endereco_entrega->>'cep' = $5 AND p.endereco_entrega->>'numero' = $6
           AND p.criado_em > now() - interval '7 days')                                       AS cpfs_end_7d`,
    [d.email, cpfHash, d.ip, d.dispositivoId ?? null, somenteDigitos(d.cep), d.numeroEndereco],
  );

  const [limites] = await consultar<{ revisar: string; recusar: string; valor_alto: string }>(
    `SELECT max(valor) FILTER (WHERE chave = 'antifraude_limite_revisar') AS revisar,
            max(valor) FILTER (WHERE chave = 'antifraude_limite_recusar') AS recusar,
            max(valor) FILTER (WHERE chave = 'antifraude_valor_alto')     AS valor_alto
       FROM configuracoes`,
  );

  const horaBrasilia = Number(
    new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo' }).format(new Date()),
  );

  const sinais: SinaisRisco = {
    metodo: d.metodo,
    valorTotal: d.valorTotal,
    cpf: d.cpf,
    email: d.email,
    telefone: d.telefone,
    nomeCliente: d.nomeCliente,
    nomeCartao: d.nomeCartao,
    paisIp: d.paisIp,
    horaLocal: horaBrasilia,
    maiorQuantidadeMesmoItem: Math.max(0, ...d.itens.map((i) => i.quantidade)),
    minutosDesdeCriacaoConta: d.clienteCriadoEm ? (Date.now() - d.clienteCriadoEm.getTime()) / 60000 : null,
    emListaBloqueio: listas.filter((l) => !l.confiavel).map((l) => l.tipo),
    emListaConfiavel: listas.some((l) => l.confiavel),
    pedidosEntreguesAntes: hist?.entregues ?? 0,
    ticketMedioLoja: Number(hist?.ticket_medio ?? 0),
    cartoesDistintos24h: hist?.cartoes_24h ?? 0,
    recusasUltimaHora: hist?.recusas_1h ?? 0,
    cpfsDistintosMesmoDispositivo7d: hist?.cpfs_disp_7d ?? 0,
    cpfsDistintosMesmoEndereco7d: hist?.cpfs_end_7d ?? 0,
  };

  const resultado = avaliarRisco(sinais, {
    revisar: Number(limites?.revisar ?? 40),
    recusar: Number(limites?.recusar ?? 70),
    valorAlto: Number(limites?.valor_alto ?? 500),
  });

  await pool.query(
    `INSERT INTO avaliacoes_risco (pedido_id, carrinho_id, pontuacao, decisao, regras_acionadas, ip, dispositivo_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [d.pedidoId, d.carrinhoId ?? null, resultado.pontuacao, resultado.decisao,
     JSON.stringify(resultado.regras), d.ip, d.dispositivoId ?? null],
  );
  await pool.query(
    `UPDATE pedidos SET status_risco = $2, ip_compra = $3, dispositivo_id = $4 WHERE id = $1`,
    [d.pedidoId, resultado.decisao, d.ip, d.dispositivoId ?? null],
  );

  return resultado;
}

/** Bloqueia automaticamente os dados de um pedido com chargeback ou fraude confirmada. */
export async function bloquearDadosDoPedido(pedidoId: string, motivo: string, usuario = 'sistema') {
  const [p] = await consultar<{ cpf: string | null; email: string | null; whatsapp: string | null; ip: string | null; disp: string | null }>(
    `SELECT c.cpf, c.email, c.whatsapp, host(p.ip_compra) AS ip, p.dispositivo_id AS disp
       FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id WHERE p.id = $1`,
    [pedidoId],
  );
  if (!p) return;
  const itens: [string, string | null][] = [
    ['cpf', p.cpf ? hashSeguro(p.cpf, 'cpf') : null],
    ['email', p.email ? hashSeguro(p.email, 'email') : null],
    ['telefone', p.whatsapp ? hashSeguro(p.whatsapp, 'telefone') : null],
    ['ip', p.ip ? hashSeguro(p.ip) : null],
    ['dispositivo', p.disp ? hashSeguro(p.disp) : null],
  ];
  for (const [tipo, hash] of itens) {
    if (!hash) continue;
    await pool.query(
      `INSERT INTO listas_bloqueio (tipo, valor_hash, motivo, pedido_id, criado_por,
                                    expira_em)
       VALUES ($1::tipo_bloqueio, $2, $3, $4, $5, CASE WHEN $1::text = 'ip' THEN now() + interval '30 days' END)
       ON CONFLICT (tipo, valor_hash) DO NOTHING`,
      [tipo, hash, motivo, pedidoId, usuario],
    );
  }
}
