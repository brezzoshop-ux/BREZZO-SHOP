import FormPrimeiroAcesso from '../primeiro-acesso/FormPrimeiroAcesso';

export const metadata = { title: 'Recuperar acesso' };

export default function PaginaRecuperarAcesso() {
  return (
    <main className="adm-auth">
      <div className="adm-auth-cartao">
        <a href="/" className="adm-logo">BREZZO<span>®</span></a>
        <h1>Recuperar o acesso do dono</h1>
        <p className="adm-sutil">
          Perdeu o código do app autenticador ou a senha? Com a <strong>chave de instalação</strong>
          (variável <code>ADMIN_TOKEN</code> da Vercel) você define uma senha nova e recebe uma chave nova para o celular.
        </p>
        <FormPrimeiroAcesso recuperar />
      </div>
    </main>
  );
}
