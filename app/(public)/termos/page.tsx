import type { Metadata } from "next";

export const metadata: Metadata = { title: "Termos e privacidade" };

// Texto provisório: os termos definitivos precisam de revisão jurídica antes do lançamento.
export default function TermsPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-5 py-10 text-muted">
      <h1 className="font-serif text-4xl text-cream">Termos e privacidade</h1>
      <p className="rounded-lg border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
        Versão provisória para desenvolvimento. O texto final será publicado após revisão jurídica.
      </p>
      <h2 className="font-serif text-2xl text-cream">Maioridade</h2>
      <p>O Entrelinhas publica ficção adulta e é exclusivo para pessoas com 18 anos ou mais.</p>
      <h2 className="font-serif text-2xl text-cream">Assinatura</h2>
      <p>
        O plano grátis permite ler uma amostra do começo de cada história publicada, sem narração, e a história escolhida como
        grátis do mês inteira (texto e narração) durante o mês. A assinatura Premium libera todo o catálogo publicado, com narração.
        Ao cancelar, o acesso continua até o fim do período pago; depois, as histórias voltam para a amostra grátis e o progresso
        é preservado.
      </p>
      <h2 className="font-serif text-2xl text-cream">Dados pessoais</h2>
      <p>
        Guardamos e-mail, nome de exibição, data de nascimento, sua biblioteca e progresso de leitura para operar o serviço, nos
        termos da LGPD. Você pode pedir a exclusão da conta a qualquer momento.
      </p>
    </article>
  );
}
