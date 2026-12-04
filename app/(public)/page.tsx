import Link from "next/link";
import { buttonStyles, Icon } from "@/components/ui";
import { signupsOpen, SIGNUPS_CLOSED_SHORT } from "@/lib/signups";

const points = [
  { title: "Histórias inteiras, para ler ou ouvir", text: "Contos completos, de poucos minutos a uma noite inteira, com narração e uma voz para cada personagem." },
  { title: "Comece de graça", text: "Com a conta grátis você lê o começo de todas as histórias, algumas delas inteiras com narração e, todo mês, mais uma." },
  { title: "Premium abre tudo", text: "Assinatura mensal libera o catálogo completo, texto e áudio. Cancelou? Seu progresso fica guardado." },
];

export default function LandingPage() {
  const open = signupsOpen();
  return (
    <div className="grid flex-1 items-center gap-12 py-8 lg:grid-cols-[1.1fr_1fr]">
      <section className="space-y-7">
        <p className="text-xs font-semibold tracking-[0.25em] text-rose">HISTÓRIAS PARA MAIORES DE 18</p>
        <h1 className="font-serif text-5xl leading-[1.05] text-cream md:text-6xl">
          Histórias para ler <em className="text-rose">nas entrelinhas</em>.
        </h1>
        <p className="max-w-lg text-lg text-muted">
          Romance, desejo e encontros improváveis, em português, para ler de uma vez ou ouvir com a luz apagada.
        </p>
        <div className="flex flex-wrap gap-3">
          {open ? (
            <Link href="/cadastro" className={buttonStyles.primary}>
              Criar conta grátis <Icon name="arrow-right" />
            </Link>
          ) : (
            <button type="button" disabled aria-disabled="true" aria-describedby="cadastros-aviso" className={buttonStyles.primary}>
              Cadastros em breve
            </button>
          )}
          <Link href="/entrar" className={buttonStyles.outline}>
            Já tenho conta
          </Link>
        </div>
        {!open && (
          <p id="cadastros-aviso" role="status" className="text-sm text-muted">
            {SIGNUPS_CLOSED_SHORT}
          </p>
        )}
      </section>

      <section className="grid gap-4">
        {points.map((p, i) => (
          <div key={p.title} className="flex gap-4 rounded-2xl border border-line/70 bg-plum/70 p-5 backdrop-blur">
            <span className="font-serif text-3xl text-rose/80">{i + 1}</span>
            <div>
              <h2 className="font-serif text-xl text-cream">{p.title}</h2>
              <p className="mt-1 text-sm text-muted">{p.text}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
