import {
  buscarCategoriasVitrine,
  buscarProdutosVitrine,
  formatarPreco,
  type ProdutoVitrine,
} from '@/lib/vitrine';
import CapturaWhatsApp from '@/components/CapturaWhatsApp';

// Atualiza a vitrine a cada 5 minutos sem rebuild
export const revalidate = 300;

const CATEGORIAS_PADRAO = [
  { nome: 'Feminino', descricao: 'Peças que vestem bem e viralizam' },
  { nome: 'Masculino', descricao: 'Básicos com atitude' },
  { nome: 'Acessórios', descricao: 'O detalhe que fecha o look' },
  { nome: 'Virais', descricao: 'O que está bombando agora' },
];

const BENEFICIOS = [
  { icone: <IconeCaminhao />, titulo: 'Envio para todo o Brasil', texto: 'Código de rastreio direto no seu WhatsApp e e-mail.' },
  { icone: <IconePix />, titulo: 'Pix ou cartão', texto: 'Pix aprovado na hora ou parcelado no cartão.' },
  { icone: <IconeEscudo />, titulo: 'Compra protegida', texto: 'Pagamento processado pelo Mercado Pago.' },
  { icone: <IconeTroca />, titulo: 'Troca descomplicada', texto: '7 dias para se arrepender, como manda a lei.' },
];

export default async function PaginaInicial() {
  const [produtos, categoriasBanco] = await Promise.all([
    buscarProdutosVitrine(8),
    buscarCategoriasVitrine(),
  ]);

  const categorias = categoriasBanco.length
    ? categoriasBanco.map((c) => ({ nome: c.nome, descricao: `${c.total} ${c.total === 1 ? 'produto' : 'produtos'}` }))
    : CATEGORIAS_PADRAO;

  return (
    <>
      <div className="aviso">
        <div className="faixa-rolagem" aria-hidden="true">
          {[0, 1].map((n) => (
            <span key={n}>
              Envio para todo o Brasil <i>✦</i> Pix com aprovação na hora <i>✦</i> Novidades toda semana <i>✦</i>
              Compra protegida pelo Mercado Pago <i>✦</i>&nbsp;
            </span>
          ))}
        </div>
        <span className="sr-only">Envio para todo o Brasil. Pix com aprovação na hora. Compra protegida pelo Mercado Pago.</span>
      </div>

      <header className="topo">
        <div className="container topo-linha">
          <a href="/" className="logo" aria-label="Brezzo Shop — início">
            BREZZO<span>®</span>
          </a>
          <nav className="menu" aria-label="Principal">
            <a href="#novidades">Novidades</a>
            <a href="#categorias">Categorias</a>
            <a href="#virais">Virais</a>
            <a href="#ajuda">Ajuda</a>
          </nav>
          <div className="topo-acoes">
            <a href="#novidades" className="botao-icone" aria-label="Buscar"><IconeBusca /></a>
            <a href="#novidades" className="botao-icone sacola" aria-label="Sacola, 0 itens">
              <IconeSacola />
              <span className="contador">0</span>
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* HERO */}
        <section className="hero">
          <div className="container hero-grade">
            <div className="hero-texto">
              <span className="selo">
                <span className="pulso" /> Nova coleção no ar
              </span>
              <h1>
                Vista o que está <em>viralizando.</em>
              </h1>
              <p>
                Moda e achados que bombam no TikTok, com preço justo, Pix na hora e envio para todo o Brasil.
              </p>
              <div className="hero-botoes">
                <a href="#novidades" className="botao botao-primario">
                  Ver novidades <IconeSeta />
                </a>
                <a href="#categorias" className="botao botao-fantasma">Explorar categorias</a>
              </div>
              <ul className="hero-numeros">
                <li><strong>Pix</strong><span>aprovação na hora</span></li>
                <li><strong>7 dias</strong><span>para trocar</span></li>
                <li><strong>100%</strong><span>compra segura</span></li>
              </ul>
            </div>

            <div className="hero-visual" aria-hidden="true">
              <div className="cartao-visual cartao-a">
                <span className="etiqueta">Em alta</span>
                <span className="cartao-titulo">Drop da semana</span>
              </div>
              <div className="cartao-visual cartao-b">
                <span className="cartao-titulo">Básicos premium</span>
              </div>
              <div className="cartao-visual cartao-c">
                <span className="cartao-titulo">Virais</span>
              </div>
              <div className="chip chip-1">🔥 Visto no TikTok</div>
              <div className="chip chip-2">⚡ Pix aprovado</div>
            </div>
          </div>
        </section>

        {/* CATEGORIAS */}
        <section id="categorias" className="secao">
          <div className="container">
            <div className="secao-cabecalho">
              <div>
                <span className="sobretitulo">Categorias</span>
                <h2>Escolha seu estilo</h2>
              </div>
            </div>
            <div className="bento">
              {categorias.map((c, i) => (
                <a key={c.nome} href="#novidades" className={`bento-item bento-${i + 1}`}>
                  <span className="bento-nome">{c.nome}</span>
                  <span className="bento-desc">{c.descricao}</span>
                  <span className="bento-seta"><IconeSeta /></span>
                </a>
              ))}
            </div>
          </div>
        </section>

        {/* PRODUTOS */}
        <section id="novidades" className="secao">
          <div className="container">
            <div className="secao-cabecalho">
              <div>
                <span className="sobretitulo">Novidades</span>
                <h2>Acabou de chegar</h2>
              </div>
            </div>
            {produtos.length ? (
              <div className="grade-produtos">
                {produtos.map((p) => <CartaoProduto key={p.id} produto={p} />)}
              </div>
            ) : (
              <div className="grade-produtos">
                {[0, 1, 2, 3].map((n) => (
                  <div key={n} className="produto produto-vazio">
                    <div className="produto-imagem esqueleto" />
                    <div className="produto-info">
                      <span className="linha-esqueleto" />
                      <span className="linha-esqueleto curta" />
                    </div>
                  </div>
                ))}
                <p className="aviso-vazio">Os primeiros produtos estão chegando. Volte em breve! ✨</p>
              </div>
            )}
          </div>
        </section>

        {/* BANNER VIRAIS */}
        <section id="virais" className="secao">
          <div className="container">
            <div className="banner">
              <div className="banner-texto">
                <span className="sobretitulo claro">Virais</span>
                <h2>Viu no TikTok? <br />Tem aqui.</h2>
                <p>Garimpamos os achados que estão bombando nas redes e trazemos com preço de verdade.</p>
                <a href="#novidades" className="botao botao-claro">Quero ver <IconeSeta /></a>
              </div>
              <div className="banner-orbita" aria-hidden="true">
                <span /><span /><span />
              </div>
            </div>
          </div>
        </section>

        {/* OFERTAS NO WHATSAPP */}
        <section id="ofertas" className="secao">
          <div className="container">
            <div className="captura">
              <div className="captura-texto">
                <span className="sobretitulo claro">Ofertas no WhatsApp</span>
                <h2>Chegou o que você procura? <br />A gente te avisa.</h2>
                <p>Escolha seus interesses e receba só as novidades que combinam com você. Sem spam.</p>
              </div>
              <CapturaWhatsApp />
            </div>
          </div>
        </section>

        {/* BENEFÍCIOS */}
        <section id="ajuda" className="secao">
          <div className="container">
            <ul className="beneficios">
              {BENEFICIOS.map((b) => (
                <li key={b.titulo}>
                  <span className="beneficio-icone">{b.icone}</span>
                  <strong>{b.titulo}</strong>
                  <span>{b.texto}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className="rodape">
        <div className="container">
          <div className="rodape-topo">
            <div>
              <a href="/" className="logo logo-grande">BREZZO<span>®</span></a>
              <p>Moda e achados virais com entrega para todo o Brasil.</p>
            </div>
            <div className="rodape-colunas">
              <div>
                <h3>Loja</h3>
                <a href="#novidades">Novidades</a>
                <a href="#categorias">Categorias</a>
                <a href="#virais">Virais</a>
              </div>
              <div>
                <h3>Ajuda</h3>
                <a href="#ajuda">Entregas</a>
                <a href="#ajuda">Trocas e devoluções</a>
                <a href="#ajuda">Formas de pagamento</a>
              </div>
            </div>
          </div>
          <div className="rodape-base">
            <span>© {new Date().getFullYear()} Brezzo Shop. Todos os direitos reservados.</span>
            <span className="pagamentos">Pix · Cartão · Boleto — via Mercado Pago</span>
          </div>
        </div>
      </footer>
    </>
  );
}

function CartaoProduto({ produto: p }: { produto: ProdutoVitrine }) {
  const emPromocao = p.precoPromocional !== null && p.preco !== null && p.precoPromocional < p.preco;
  const desconto = emPromocao ? Math.round((1 - p.precoPromocional! / p.preco!) * 100) : 0;
  return (
    <article className="produto">
      <div className="produto-imagem">
        {p.imagem ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imagem} alt={p.textoAlt ?? p.titulo} loading="lazy" />
        ) : (
          <div className="esqueleto" />
        )}
        {emPromocao && <span className="produto-selo">-{desconto}%</span>}
      </div>
      <div className="produto-info">
        {p.categoria && <span className="produto-categoria">{p.categoria}</span>}
        <h3>{p.titulo}</h3>
        <div className="produto-rodape">
          <div className="produto-preco">
            {emPromocao ? (
              <>
                <strong>{formatarPreco(p.precoPromocional!)}</strong>
                <s>{formatarPreco(p.preco!)}</s>
              </>
            ) : p.preco !== null ? (
              <strong>{formatarPreco(p.preco)}</strong>
            ) : null}
          </div>
          {p.cores.length > 0 && (
            <div className="produto-cores" aria-label={`${p.cores.length} cores`}>
              {p.cores.map((cor) => <span key={cor} style={{ background: cor }} />)}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

/* Ícones (SVG inline, sem dependências) */
const svg = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
function IconeBusca() { return <svg {...svg}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>; }
function IconeSacola() { return <svg {...svg}><path d="M5 8h14l-1 12H6L5 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>; }
function IconeSeta() { return <svg {...svg} width={18} height={18}><path d="M5 12h14M13 6l6 6-6 6" /></svg>; }
function IconeCaminhao() { return <svg {...svg}><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></svg>; }
function IconePix() { return <svg {...svg}><path d="m12 3 9 9-9 9-9-9 9-9Z" /><path d="m8 12 4-4 4 4-4 4-4-4Z" /></svg>; }
function IconeEscudo() { return <svg {...svg}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" /><path d="m9 12 2 2 4-4" /></svg>; }
function IconeTroca() { return <svg {...svg}><path d="M4 9h13l-3-3M20 15H7l3 3" /></svg>; }
