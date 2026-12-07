import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { limitarRequisicoes } from '@/lib/seguranca/protecao';
import { celularValido, somenteDigitos } from '@/lib/seguranca/validacoes';
import { INTERESSES, TEXTO_CONSENTIMENTO } from '@/lib/leads';

/**
 * POST /api/leads — cadastro "Receba ofertas no WhatsApp" da vitrine.
 * Corpo: { nome, whatsapp, interesses: string[], consentimento: true, site?: '' }
 *
 * LGPD: só grava com consentimento explícito, e guarda o texto aceito e a data.
 * O cliente pode pedir a exclusão a qualquer momento (respondendo SAIR no WhatsApp).
 */
const INTERESSES_VALIDOS = new Set<string>(INTERESSES);

export async function POST(req: NextRequest) {
  const limite = await limitarRequisicoes(req, 'leads', 5, 60 * 60).catch(() => null);
  if (limite) return limite;

  const corpo = (await req.json().catch(() => ({}))) as {
    nome?: string; whatsapp?: string; interesses?: unknown; consentimento?: boolean; site?: string;
  };

  // Campo invisível: robôs preenchem, pessoas não
  if (corpo.site) return NextResponse.json({ ok: true });

  const nome = (corpo.nome ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (nome.split(' ').length < 2 || nome.length < 5) {
    return NextResponse.json({ erro: 'Informe seu nome completo.' }, { status: 400 });
  }
  if (!celularValido(corpo.whatsapp ?? '')) {
    return NextResponse.json({ erro: 'Informe um WhatsApp válido com DDD.' }, { status: 400 });
  }
  if (corpo.consentimento !== true) {
    return NextResponse.json({ erro: 'Marque a autorização para receber ofertas.' }, { status: 400 });
  }

  let whatsapp = somenteDigitos(corpo.whatsapp!);
  if (whatsapp.length === 11) whatsapp = `55${whatsapp}`;
  const interesses = (Array.isArray(corpo.interesses) ? corpo.interesses : [])
    .filter((i): i is string => typeof i === 'string' && INTERESSES_VALIDOS.has(i))
    .slice(0, 8);

  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const { rows } = await cliente.query<{ id: string }>(
      `INSERT INTO clientes (nome, whatsapp, aceita_marketing, consentimento_em, texto_consentimento, origem)
       VALUES ($1, $2, true, now(), $3, 'vitrine_whatsapp')
       ON CONFLICT (whatsapp) WHERE whatsapp IS NOT NULL
       DO UPDATE SET nome = EXCLUDED.nome, aceita_marketing = true,
                     consentimento_em = now(), texto_consentimento = EXCLUDED.texto_consentimento
       RETURNING id`,
      [nome, whatsapp, TEXTO_CONSENTIMENTO],
    );
    for (const valor of interesses) {
      await cliente.query(
        `INSERT INTO interesses_cliente (cliente_id, tipo, valor, origem) VALUES ($1, 'categoria', $2, 'vitrine')
         ON CONFLICT (cliente_id, tipo, valor) DO NOTHING`,
        [rows[0].id, valor],
      );
    }
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('[leads] Falha ao gravar:', (erro as Error).message);
    return NextResponse.json({ erro: 'Não foi possível concluir agora. Tente novamente.' }, { status: 500 });
  } finally {
    cliente.release();
  }
  return NextResponse.json({ ok: true });
}
