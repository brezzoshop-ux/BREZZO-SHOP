import { exigirAdminPagina } from '@/lib/admin/sessao';
import MenuLateral from './MenuLateral';

export const dynamic = 'force-dynamic';

export default async function LayoutPainel({ children }: { children: React.ReactNode }) {
  const admin = await exigirAdminPagina();
  return (
    <div className="adm-casca">
      <MenuLateral nome={admin.nome} papel={admin.papel} />
      <main className="adm-conteudo">{children}</main>
    </div>
  );
}
