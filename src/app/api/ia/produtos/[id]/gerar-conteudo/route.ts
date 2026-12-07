import { NextRequest, NextResponse } from 'next/server';
import { consultar, pool } from '@/lib/db';
import { exigirAdmin } from '@/lib/seguranca/protecao';
import { gerarJson, type MensagemIA } from '@/lib/ia/cliente';
import {
  PROMPT_SISTEMA,
  montarPromptProduto,
  validarRespostaIA,
  encontrarTermosProibidos,
  type RespostaIAProduto,
} from '@/lib/ia/prompts';

/**
 * POST /api/ia/produtos/:id/gerar-conteudo
 * Gera SEO de catálogo + 3 roteiros virais (TikTok/Reels) + legenda + hashtags.
 *
 * Acesso: sessão do painel (senha + 2FA) ou Authorization: Bearer <ADMIN_TOKEN>
 * Query opcional: ?aplicar=true  → grava título/descrição/meta direto no produto
 *                                   (padrão: fica salvo como rascunho para aprovação no painel)
 *
 * Também é chamado automaticamente pelo importador de produtos do fornecedor.
 */

// Preço de referência por 1M tokens (USD) para estimar custo — ajuste no .env se mudar
const CUSTO_POR_MILHAO: Record<string, { entrada: number; saida: number }> = {
  groq: { entrada: Number(process.env.GROQ_CUSTO_ENTRADA ?? 0.59), saida: Number(process.env.GROQ_CUSTO_SAIDA ?? 0.79) },
  openai: { entrada: Number(process.env.OPENAI_CUSTO_ENTRADA ?? 0.15), saida: Number(process.env.OPENAI_CUSTO_SAIDA ?? 0.6) },
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await exigirAdmin(req);
  if (admin instanceof NextResponse) return admin;

  const { id } = await ctx.params;
  const aplicar = req.nextUrl.searchParams.get('aplicar') === 'true';

  // 1. Carrega produto, variações e preço da loja
  const [produto] = await consultar<{
    id: string; titulo_fornecedor: string; descricao_fornecedor: string | null;
    material: string | null; categoria: string | null; cores: string[] | null;
    tamanhos: string[] | null; preco: string | null;
  }>(
    `SELECT p.id, p.titulo_fornecedor, p.descricao_fornecedor, p.material, c.nome AS categoria,
            array_agg(DISTINCT v.cor) FILTER (WHERE v.cor IS NOT NULL)         AS cores,
            array_agg(DISTINCT v.tamanho) FILTER (WHERE v.tamanho IS NOT NULL) AS tamanhos,
            MIN(pc.preco_praticado)                                            AS preco
       FROM produtos p
       LEFT JOIN categorias c        ON c.id = p.categoria_id
       LEFT JOIN produto_variacoes v ON v.produto_id = p.id AND v.ativo
       LEFT JOIN precos_canal pc     ON pc.variacao_id = v.id AND pc.canal = 'loja_propria'
      WHERE p.id = $1
      GROUP BY p.id, c.nome`,
    [id],
  );
  if (!produto) return NextResponse.json({ erro: 'Produto não encontrado.' }, { status: 404 });

  const termosProibidos = (await consultar<{ termo: string }>('SELECT termo FROM termos_proibidos')).map((t) => t.termo);

  // 2. Chama a IA (com 1 nova tentativa se aparecer termo proibido)
  const mensagens: MensagemIA[] = [
    { role: 'system' as const, content: PROMPT_SISTEMA },
    {
      role: 'user' as const,
      content: montarPromptProduto({
        tituloFornecedor: produto.titulo_fornecedor,
        descricaoFornecedor: produto.descricao_fornecedor,
        categoria: produto.categoria,
        material: produto.material,
        cores: produto.cores ?? [],
        tamanhos: produto.tamanhos ?? [],
        preco: produto.preco ? Number(produto.preco) : null,
      }),
    },
  ];

  let conteudo: RespostaIAProduto | null = null;
  let proibidos: string[] = [];
  let tentativa = 0;

  while (tentativa < 2) {
    tentativa++;
    const inicio = Date.now();
    try {
      const r = await gerarJson<unknown>(mensagens, { temperatura: 0.8, maxTokens: 3000 });
      conteudo = validarRespostaIA(r.dados);
      proibidos = encontrarTermosProibidos(conteudo, termosProibidos);

      const preco = CUSTO_POR_MILHAO[r.provedor];
      const custo = preco ? (r.tokensEntrada * preco.entrada + r.tokensSaida * preco.saida) / 1_000_000 : null;
      await registrarExecucao(id, r.provedor, r.modelo, r.tokensEntrada, r.tokensSaida, custo, r.duracaoMs, true, null);

      if (!proibidos.length) break;
      mensagens.push(
        { role: 'assistant', content: JSON.stringify(r.dados) },
        { role: 'user', content: `Reescreva removendo estes termos proibidos: ${proibidos.join(', ')}. Mantenha a mesma estrutura JSON.` },
      );
    } catch (erro) {
      await registrarExecucao(id, 'desconhecido', '-', 0, 0, null, Date.now() - inicio, false, (erro as Error).message);
      if (tentativa >= 2) {
        return NextResponse.json({ erro: 'Não foi possível gerar o conteúdo com IA.', detalhe: (erro as Error).message }, { status: 502 });
      }
    }
  }
  if (!conteudo) return NextResponse.json({ erro: 'A IA não retornou conteúdo válido.' }, { status: 502 });

  // 3. Persiste (nova versão) e, se pedido, aplica no produto
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    for (const [tipo, dados] of [['seo_catalogo', conteudo.seo], ['roteiros_virais', conteudo.viral]] as const) {
      await cliente.query(
        `INSERT INTO conteudos_ia (produto_id, tipo, versao, conteudo, aprovado)
         VALUES ($1, $2,
                 COALESCE((SELECT MAX(versao) FROM conteudos_ia WHERE produto_id = $1 AND tipo = $2), 0) + 1,
                 $3, $4)`,
        [id, tipo, JSON.stringify(dados), aplicar && !proibidos.length],
      );
    }
    if (aplicar && !proibidos.length) {
      await cliente.query(
        `UPDATE produtos SET titulo = $2, descricao_html = $3, meta_title = $4, meta_description = $5,
                palavras_chave = $6, conteudo_ia_aprovado = true WHERE id = $1`,
        [id, conteudo.seo.titulo_loja, conteudo.seo.descricao_html, conteudo.seo.meta_title,
         conteudo.seo.meta_description, conteudo.seo.palavras_chave],
      );
    }
    await cliente.query('COMMIT');
  } catch (erro) {
    await cliente.query('ROLLBACK');
    console.error('[IA] Erro ao salvar conteúdo gerado:', (erro as Error).message);
    return NextResponse.json({ erro: 'Conteúdo gerado, mas houve falha ao salvar no banco.' }, { status: 500 });
  } finally {
    cliente.release();
  }

  return NextResponse.json({
    produtoId: id,
    aplicadoNoProduto: aplicar && !proibidos.length,
    alertas: proibidos.length
      ? [`Termos proibidos ainda presentes: ${proibidos.join(', ')}. Revise antes de publicar.`]
      : [],
    ...conteudo,
  });
}

async function registrarExecucao(
  referencia: string, provedor: string, modelo: string, entrada: number, saida: number,
  custo: number | null, duracao: number, sucesso: boolean, erro: string | null,
) {
  await pool
    .query(
      `INSERT INTO ia_execucoes (tipo, provedor, modelo, referencia_id, tokens_entrada, tokens_saida,
                                 custo_estimado, duracao_ms, sucesso, erro)
       VALUES ('seo_catalogo', $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [provedor, modelo, referencia, entrada, saida, custo, duracao, sucesso, erro],
    )
    .catch((e) => console.error('[IA] Falha ao registrar execução:', e.message));
}
