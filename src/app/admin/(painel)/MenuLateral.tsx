'use client';

import { usePathname } from 'next/navigation';

const ITENS = [
  { href: '/admin', rotulo: 'Visão geral', icone: 'M3 12 12 3l9 9M5 10v10h14V10' },
  { href: '/admin/oportunidades', rotulo: 'Radar de oportunidades', icone: 'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 12l6-6M12 7a5 5 0 1 0 5 5' },
  { href: '/admin/produtos', rotulo: 'Produtos', icone: 'M5 8h14l-1 12H6L5 8ZM9 8V6a3 3 0 0 1 6 0v2' },
  { href: '/admin/fornecedores', rotulo: 'Fornecedores', icone: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z' },
  { href: '/admin/pedidos', rotulo: 'Pedidos', icone: 'M4 4h16v16H4zM8 9h8M8 13h8M8 17h5' },
  { href: '/admin/clientes', rotulo: 'Clientes', icone: 'M16 19a4 4 0 0 0-8 0M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 19a3 3 0 0 0-3-3M4 19a3 3 0 0 1 3-3' },
  { href: '/admin/canais', rotulo: 'Canais e integrações', icone: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1' },
];

export default function MenuLateral({ nome, papel }: { nome: string; papel: string }) {
  const atual = usePathname();
  return (
    <aside className="adm-lateral">
      <a href="/admin" className="adm-logo">BREZZO<span>®</span></a>
      <nav>
        {ITENS.map((i) => {
          const ativo = i.href === '/admin' ? atual === '/admin' : atual.startsWith(i.href);
          return (
            <a key={i.href} href={i.href} className={ativo ? 'ativo' : undefined} aria-current={ativo ? 'page' : undefined}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={i.icone} /></svg>
              {i.rotulo}
            </a>
          );
        })}
      </nav>
      <div className="adm-usuario">
        <span className="adm-avatar">{nome.slice(0, 1).toUpperCase()}</span>
        <div>
          <strong>{nome}</strong>
          <span>{papel}</span>
        </div>
        <form action="/api/admin/logout" method="post">
          <button className="adm-sair" title="Sair">Sair</button>
        </form>
      </div>
      <a href="/" className="adm-ver-loja" target="_blank" rel="noreferrer">Ver loja ↗</a>
    </aside>
  );
}
