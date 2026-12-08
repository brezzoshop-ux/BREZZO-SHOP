import FormPrimeiroAcesso from './FormPrimeiroAcesso';

export const metadata = { title: 'Primeiro acesso' };

export default function PaginaPrimeiroAcesso() {
  return (
    <main className="adm-auth">
      <div className="adm-auth-cartao">
        <a href="/" className="adm-logo">BREZZO<span>®</span></a>
        <h1>Criar o acesso do dono</h1>
        <p className="adm-sutil">
          Funciona uma única vez, enquanto o painel não tem nenhum usuário. Você vai precisar da
          <strong> chave de instalação</strong> (a variável <code>ADMIN_TOKEN</code> configurada na Vercel).
        </p>
        <FormPrimeiroAcesso />
      </div>
    </main>
  );
}
