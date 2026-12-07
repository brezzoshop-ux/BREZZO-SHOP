/**
 * Trava de Segurança de Estoque (dropshipping)
 *
 * Nunca anunciamos o estoque real do fornecedor: publicamos só um percentual
 * dele e pausamos o anúncio quando o fornecedor fica abaixo de um mínimo.
 * Isso evita vender o que o fornecedor já não tem (cancelamento = punição
 * de reputação em todos os marketplaces).
 */

export interface RegraEstoque {
  percentualPublicado: number;       // 0.6 = publica 60% do real
  estoqueMinimoPausa: number;        // abaixo disso: pausa
  estoqueMaximoPublicado?: number | null;
}

export interface ResultadoTrava {
  estoquePublicado: number;
  pausar: boolean;
  motivo: string;
}

export function aplicarTravaEstoque(estoqueFornecedor: number, regra: RegraEstoque): ResultadoTrava {
  const real = Math.max(0, Math.floor(estoqueFornecedor || 0));

  if (real < regra.estoqueMinimoPausa) {
    return {
      estoquePublicado: 0,
      pausar: true,
      motivo: `Estoque do fornecedor (${real}) abaixo do mínimo de segurança (${regra.estoqueMinimoPausa}). Anúncio pausado.`,
    };
  }

  let publicado = Math.floor(real * regra.percentualPublicado);
  if (regra.estoqueMaximoPublicado) publicado = Math.min(publicado, regra.estoqueMaximoPublicado);
  publicado = Math.max(publicado, 1);

  return {
    estoquePublicado: publicado,
    pausar: false,
    motivo: `Publicando ${publicado} de ${real} unidades (${Math.round(regra.percentualPublicado * 100)}%).`,
  };
}
