import { NextRequest, NextResponse } from 'next/server';
import { consultar, registrarLogSync } from '@/lib/db';
import { cronAutorizado } from '@/lib/cron';
import { sincronizarFeed } from '@/services/importar-fornecedor';
import { sincronizarPlataformas } from '@/services/busca-fornecedores';

/**
 * GET /api/cron/fornecedores — atualiza custo e estoque de todos os fornecedores que têm link de feed.
 * Também atualiza os produtos importados da CJ e do AliExpress.
 * Custo mudou → preço recalculado com a margem alvo. Estoque abaixo do mínimo → sai da loja.
 */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAutorizado(req)) return NextResponse.json({ erro: 'Acesso não autorizado.' }, { status: 401 });
  const fornecedores = await consultar<{ id: string; nome: string; feed: string }>(
    `SELECT id, nome, api_config->>'feed_url' AS feed FROM fornecedores WHERE ativo AND api_config ? 'feed_url'`,
  );
  const resultados = [];
  for (const f of fornecedores) {
    try {
      resultados.push({ fornecedor: f.nome, ...(await sincronizarFeed(f.id, f.feed)) });
    } catch (erro) {
      const mensagem = (erro as Error).message;
      await registrarLogSync({ direcao: 'entrada', origem: 'fornecedor:feed', entidade: 'catalogo', entidadeId: f.id, status: 'erro', mensagem });
      resultados.push({ fornecedor: f.nome, erro: mensagem });
    }
  }
  const plataformas = await sincronizarPlataformas().catch((e) => ({ erro: (e as Error).message }));
  return NextResponse.json({ fornecedores: resultados.length, resultados, plataformas });
}
