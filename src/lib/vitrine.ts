import { consultar } from '@/lib/db';

export interface ProdutoVitrine {
  id: string;
  slug: string;
  titulo: string;
  categoria: string | null;
  imagem: string | null;
  textoAlt: string | null;
  preco: number | null;
  precoPromocional: number | null;
  cores: string[];
}

export interface CategoriaVitrine {
  nome: string;
  slug: string;
  total: number;
}

/** Sem banco configurado (ex.: build local ou preview) a vitrine mostra o estado "em breve". */
const temBanco = () => Boolean(process.env.DATABASE_URL);

export async function buscarProdutosVitrine(limite = 8): Promise<ProdutoVitrine[]> {
  if (!temBanco()) return [];
  try {
    const linhas = await consultar<{
      id: string; slug: string; titulo: string; categoria: string | null;
      imagem: string | null; texto_alt: string | null;
      preco: string | null; preco_promocional: string | null; cores: string[] | null;
    }>(
      `SELECT p.id, p.slug, p.titulo, c.nome AS categoria,
              img.url AS imagem, img.texto_alt,
              MIN(pc.preco_praticado)   AS preco,
              MIN(pc.preco_promocional) AS preco_promocional,
              array_remove(array_agg(DISTINCT v.cor_hex), NULL) AS cores
         FROM produtos p
         JOIN produto_variacoes v ON v.produto_id = p.id AND v.ativo AND v.estoque_publicado > 0
         JOIN precos_canal pc     ON pc.variacao_id = v.id AND pc.canal = 'loja_propria'
         LEFT JOIN categorias c   ON c.id = p.categoria_id
         LEFT JOIN LATERAL (
           SELECT i.url, i.texto_alt FROM produto_imagens i
            WHERE i.produto_id = p.id ORDER BY i.ordem LIMIT 1
         ) img ON true
        WHERE p.status = 'ativo'
        GROUP BY p.id, c.nome, img.url, img.texto_alt
        ORDER BY p.criado_em DESC
        LIMIT $1`,
      [limite],
    );
    return linhas.map((l) => ({
      id: l.id,
      slug: l.slug,
      titulo: l.titulo,
      categoria: l.categoria,
      imagem: l.imagem,
      textoAlt: l.texto_alt,
      preco: l.preco ? Number(l.preco) : null,
      precoPromocional: l.preco_promocional ? Number(l.preco_promocional) : null,
      cores: (l.cores ?? []).slice(0, 4),
    }));
  } catch {
    return [];
  }
}

export async function buscarCategoriasVitrine(): Promise<CategoriaVitrine[]> {
  if (!temBanco()) return [];
  try {
    const linhas = await consultar<{ nome: string; slug: string; total: string }>(
      `SELECT c.nome, c.slug, COUNT(p.id) AS total
         FROM categorias c
         JOIN produtos p ON p.categoria_id = c.id AND p.status = 'ativo'
        GROUP BY c.id
        ORDER BY COUNT(p.id) DESC
        LIMIT 4`,
    );
    return linhas.map((l) => ({ nome: l.nome, slug: l.slug, total: Number(l.total) }));
  } catch {
    return [];
  }
}

export const formatarPreco = (valor: number) =>
  valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
