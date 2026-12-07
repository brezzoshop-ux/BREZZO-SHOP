/**
 * Motor Antifraude — Brezzo Shop
 *
 * Roda ANTES de cobrar o cartão e soma pontos de risco (0–100):
 *   0–39  → aprovar (segue para o Mercado Pago, que tem antifraude próprio)
 *   40–69 → revisar (pedido fica retido; ninguém compra do fornecedor até alguém aprovar)
 *   70+   → recusar (ou bloqueio em lista negra)
 *
 * É uma camada a mais sobre o antifraude do Mercado Pago, focada no que só a
 * loja sabe: histórico do cliente, padrões do catálogo e sinais de revenda.
 * Função pura: os sinais são coletados do banco em lib/seguranca/coletar-sinais.ts.
 */

import { cpfValido, celularValido, emailDescartavel, nomesCompativeis } from '../lib/seguranca/validacoes.ts';

export type Decisao = 'aprovar' | 'revisar' | 'recusar';

export interface SinaisRisco {
  metodo: 'pix' | 'cartao_credito' | 'boleto';
  valorTotal: number;
  cpf: string;
  email: string;
  telefone: string;
  nomeCliente: string;
  nomeCartao?: string;
  paisIp?: string | null;               // ISO (cabeçalho cf-ipcountry da Cloudflare)
  horaLocal: number;                    // 0–23, horário de Brasília
  maiorQuantidadeMesmoItem: number;
  minutosDesdeCriacaoConta?: number | null;
  // Histórico (vem do banco)
  emListaBloqueio: string[];            // tipos bloqueados encontrados: ['cpf','ip',…]
  emListaConfiavel: boolean;
  pedidosEntreguesAntes: number;
  ticketMedioLoja: number;
  cartoesDistintos24h: number;          // mesmo CPF, IP ou dispositivo
  recusasUltimaHora: number;
  cpfsDistintosMesmoDispositivo7d: number;
  cpfsDistintosMesmoEndereco7d: number;
}

export interface RegraAcionada {
  codigo: string;
  pontos: number;
  descricao: string;
}

export interface ResultadoRisco {
  pontuacao: number;
  decisao: Decisao;
  regras: RegraAcionada[];
}

export interface LimitesRisco {
  revisar: number;     // padrão 40
  recusar: number;     // padrão 70
  valorAlto: number;   // padrão R$ 500
}

export function avaliarRisco(
  s: SinaisRisco,
  limites: LimitesRisco = { revisar: 40, recusar: 70, valorAlto: 500 },
): ResultadoRisco {
  const regras: RegraAcionada[] = [];
  const add = (codigo: string, pontos: number, descricao: string) => regras.push({ codigo, pontos, descricao });
  const cartao = s.metodo === 'cartao_credito';

  // --- Bloqueios absolutos ---
  if (s.emListaBloqueio.length) {
    add('LISTA_BLOQUEIO', 100, `Dado bloqueado anteriormente: ${s.emListaBloqueio.join(', ')}.`);
    return { pontuacao: 100, decisao: 'recusar', regras };
  }
  if (!cpfValido(s.cpf)) add('CPF_INVALIDO', 70, 'CPF com dígitos verificadores inválidos.');

  // --- Identidade ---
  if (emailDescartavel(s.email)) add('EMAIL_DESCARTAVEL', 25, 'E-mail de serviço temporário.');
  if (!celularValido(s.telefone)) add('CELULAR_INVALIDO', 15, 'Celular em formato inválido.');
  if (cartao && s.nomeCartao && !nomesCompativeis(s.nomeCliente, s.nomeCartao)) {
    add('NOME_CARTAO_DIFERENTE', 10, 'Nome no cartão não confere com o do comprador (pode ser presente).');
  }

  // --- Teste de cartão / força bruta ---
  if (cartao && s.cartoesDistintos24h >= 3) {
    add('MUITOS_CARTOES', 40, `${s.cartoesDistintos24h} cartões diferentes em 24 h (mesmo CPF, IP ou aparelho).`);
  }
  if (s.recusasUltimaHora >= 3) add('RECUSAS_SEGUIDAS', 35, `${s.recusasUltimaHora} pagamentos recusados na última hora.`);

  // --- Identidades múltiplas ---
  if (s.cpfsDistintosMesmoDispositivo7d >= 3) {
    add('VARIOS_CPFS_APARELHO', 30, `${s.cpfsDistintosMesmoDispositivo7d} CPFs diferentes no mesmo aparelho em 7 dias.`);
  }
  if (s.cpfsDistintosMesmoEndereco7d >= 3) {
    add('VARIOS_CPFS_ENDERECO', 25, `${s.cpfsDistintosMesmoEndereco7d} CPFs diferentes para o mesmo endereço em 7 dias.`);
  }

  // --- Valor e carrinho ---
  const primeiraCompra = s.pedidosEntreguesAntes === 0;
  if (cartao && primeiraCompra && s.valorTotal >= limites.valorAlto) {
    add('VALOR_ALTO_PRIMEIRA_COMPRA', 20, `Primeira compra de R$ ${s.valorTotal.toFixed(2)} no cartão.`);
  }
  if (s.ticketMedioLoja > 0 && s.valorTotal > s.ticketMedioLoja * 3) {
    add('ACIMA_TICKET_MEDIO', 10, 'Valor mais de 3x acima do ticket médio da loja.');
  }
  if (s.maiorQuantidadeMesmoItem >= 4) {
    add('QUANTIDADE_REVENDA', 15, `${s.maiorQuantidadeMesmoItem} unidades do mesmo item (padrão de revenda).`);
  }
  if (cartao && s.minutosDesdeCriacaoConta != null && s.minutosDesdeCriacaoConta < 10 && s.valorTotal >= limites.valorAlto / 2) {
    add('CONTA_RECEM_CRIADA', 10, 'Conta criada há menos de 10 minutos.');
  }

  // --- Contexto ---
  if (s.paisIp && s.paisIp !== 'BR') add('IP_EXTERIOR', 20, `Acesso de fora do Brasil (${s.paisIp}).`);
  if (cartao && s.horaLocal >= 1 && s.horaLocal <= 5) add('MADRUGADA', 5, 'Compra no cartão entre 1 h e 5 h.');

  // --- Redutores de risco ---
  if (!cartao) add('METODO_SEM_ESTORNO', -20, 'Pix/boleto: sem risco de chargeback de cartão.');
  if (s.pedidosEntreguesAntes >= 1) add('CLIENTE_RECORRENTE', -20, `${s.pedidosEntreguesAntes} pedido(s) já entregue(s) sem problema.`);
  if (s.emListaConfiavel) add('LISTA_CONFIAVEL', -30, 'Cliente marcado como confiável.');

  const pontuacao = Math.max(0, Math.min(100, regras.reduce((t, r) => t + r.pontos, 0)));
  const decisao: Decisao =
    pontuacao >= limites.recusar ? 'recusar' : pontuacao >= limites.revisar ? 'revisar' : 'aprovar';

  return { pontuacao, decisao, regras };
}
