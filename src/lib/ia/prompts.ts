/**
 * Prompts do motor de IA da Brezzo Shop + validação da saída.
 * Tudo em PT-BR. A saída é sempre JSON estruturado para ir direto ao banco.
 */

export interface DadosProdutoIA {
  tituloFornecedor: string;
  descricaoFornecedor?: string | null;
  categoria?: string | null;
  material?: string | null;
  cores: string[];
  tamanhos: string[];
  preco?: number | null;
  publicoAlvo?: string | null;
}

export interface ConteudoSeo {
  titulo_loja: string;            // até 70 caracteres
  titulo_marketplace: string;     // até 60 caracteres (ML/Shopee cortam)
  descricao_html: string;
  bullets_beneficios: string[];
  quebra_objecoes: { objecao: string; resposta: string }[];
  meta_title: string;             // até 60
  meta_description: string;       // até 160
  palavras_chave: string[];
}

export interface RoteiroViral {
  angulo: string;
  gancho_0_3s: string;
  corpo: string;
  cta: string;
  cenas_sugeridas: string[];
  duracao_segundos: number;
}

export interface ConteudoViral {
  roteiros: RoteiroViral[];
  legenda: string;
  hashtags: string[];
}

export interface RespostaIAProduto {
  seo: ConteudoSeo;
  viral: ConteudoViral;
}

export const PROMPT_SISTEMA = `Você é o redator-chefe e estrategista de conteúdo da Brezzo Shop, e-commerce brasileiro de moda e produtos virais.
Tom de marca: moderno, direto, confiante, minimalista. Fala com o público jovem-adulto brasileiro, sem gírias forçadas.
Regras obrigatórias:
- Escreva SEMPRE em português do Brasil.
- Nunca cite marcas de terceiros, nunca use "réplica", "original", "primeira linha", "inspirado em".
- Nunca prometa prazo de entrega, "frete grátis" ou "promoção" no título.
- Não invente dados técnicos que não foram informados (composição, medidas). Se faltar informação, escreva de forma genérica.
- Títulos sem CAIXA ALTA total, sem emojis e sem símbolos repetidos.
- Responda APENAS com um objeto JSON válido, sem texto fora do JSON.`;

export function montarPromptProduto(p: DadosProdutoIA): string {
  return `Produto vindo do fornecedor:
- Título original: ${p.tituloFornecedor}
- Descrição original: ${p.descricaoFornecedor ?? 'não informada'}
- Categoria: ${p.categoria ?? 'não informada'}
- Material: ${p.material ?? 'não informado'}
- Cores: ${p.cores.join(', ') || 'não informado'}
- Tamanhos: ${p.tamanhos.join(', ') || 'único'}
- Preço de venda: ${p.preco ? `R$ ${p.preco.toFixed(2)}` : 'não informado'}
- Público-alvo: ${p.publicoAlvo ?? 'jovens adultos que compram moda pelo TikTok e Instagram'}

Gere o JSON com exatamente esta estrutura:
{
  "seo": {
    "titulo_loja": "título pesquisável, até 70 caracteres: tipo de produto + atributo principal + material/estilo",
    "titulo_marketplace": "versão até 60 caracteres, começando pelo termo mais buscado",
    "descricao_html": "HTML simples (<p>, <ul>, <li>, <strong>) focado em benefícios, caimento, material, ocasiões de uso e cuidados",
    "bullets_beneficios": ["5 benefícios curtos"],
    "quebra_objecoes": [{"objecao": "ex.: e se não servir?", "resposta": "..."}],
    "meta_title": "até 60 caracteres",
    "meta_description": "até 160 caracteres com chamada para ação",
    "palavras_chave": ["10 a 15 termos que o cliente digita no Google, Shopee e Mercado Livre"]
  },
  "viral": {
    "roteiros": [
      {
        "angulo": "ex.: problema/solução, antes e depois, provador, unboxing, POV",
        "gancho_0_3s": "frase/ação dos 3 primeiros segundos que prende a atenção",
        "corpo": "o que falar e mostrar no meio do vídeo",
        "cta": "chamada para ação final (link na bio, sacolinha, carrinho laranja)",
        "cenas_sugeridas": ["cena 1", "cena 2", "cena 3"],
        "duracao_segundos": 15
      }
    ],
    "legenda": "legenda pronta para TikTok/Reels com quebra de linha e CTA",
    "hashtags": ["8 a 12 hashtags relevantes, mistura de nicho e alcance amplo"]
  }
}
Crie EXATAMENTE 3 roteiros com ângulos diferentes, cada um entre 15 e 30 segundos.`;
}

const limitar = (s: unknown, max: number) => String(s ?? '').trim().slice(0, max);

/** Valida e normaliza a saída da IA; lança erro se faltar algo essencial. */
export function validarRespostaIA(bruto: unknown): RespostaIAProduto {
  const r = bruto as Partial<RespostaIAProduto>;
  if (!r?.seo || !r?.viral) throw new Error('Resposta da IA incompleta: faltam "seo" ou "viral".');
  if (!Array.isArray(r.viral.roteiros) || r.viral.roteiros.length < 3) {
    throw new Error('A IA não gerou os 3 roteiros exigidos.');
  }
  const s = r.seo;
  return {
    seo: {
      titulo_loja: limitar(s.titulo_loja, 70),
      titulo_marketplace: limitar(s.titulo_marketplace, 60),
      descricao_html: String(s.descricao_html ?? '').replace(/<script[\s\S]*?<\/script>/gi, ''),
      bullets_beneficios: (s.bullets_beneficios ?? []).map((b) => limitar(b, 140)).slice(0, 6),
      quebra_objecoes: (s.quebra_objecoes ?? []).slice(0, 5),
      meta_title: limitar(s.meta_title, 60),
      meta_description: limitar(s.meta_description, 160),
      palavras_chave: (s.palavras_chave ?? []).map((k) => limitar(k, 60).toLowerCase()).slice(0, 15),
    },
    viral: {
      roteiros: r.viral.roteiros.slice(0, 3).map((ro) => ({
        ...ro,
        duracao_segundos: Math.min(30, Math.max(15, Number(ro.duracao_segundos) || 20)),
      })),
      legenda: limitar(r.viral.legenda, 2200),
      hashtags: (r.viral.hashtags ?? [])
        .map((h) => '#' + String(h).replace(/^#/, '').replace(/\s+/g, ''))
        .slice(0, 12),
    },
  };
}

/** Procura termos proibidos nos textos que vão a público. */
export function encontrarTermosProibidos(conteudo: RespostaIAProduto, termos: string[]): string[] {
  const alvo = [
    conteudo.seo.titulo_loja,
    conteudo.seo.titulo_marketplace,
    conteudo.seo.meta_title,
    conteudo.seo.meta_description,
  ]
    .join(' ')
    .toLowerCase();
  return termos.filter((t) => alvo.includes(t.toLowerCase()));
}
