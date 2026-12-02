import Link from "next/link";
import { buttonStyles, Icon } from "@/components/ui";

const points = [
  { title: "Um capítulo toda segunda", text: "Novelinhas em temporadas curtas. O próximo capítulo sai às 19h, horário de Brasília." },
  { title: "Duas para começar, grátis", text: "Escolha até duas novelinhas gratuitas para acompanhar enquanto são publicadas." },
  { title: "Premium abre a biblioteca", text: "Assinatura mensal libera todo o catálogo. Cancelou? Seu progresso fica guardado." },
];

export default function LandingPage() {
  return (
    <div className="grid flex-1 items-center gap-12 py-8 lg:grid-cols-[1.1fr_1fr]">
      <section className="space-y-7">
        <p className="text-xs font-semibold tracking-[0.25em] text-rose">NOVELINHAS PARA MAIORES DE 18</p>
        <h1 className="font-serif text-5xl leading-[1.05] text-cream md:text-6xl">
          Histórias para ler <em className="text-rose">nas entrelinhas</em>.
        </h1>
        <p className="max-w-lg text-lg text-muted">
          Romance, desejo e encontros improváveis, em português, escritos para quem gosta de esperar pelo próximo capítulo.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/cadastro" className={buttonStyles.primary}>
            Criar conta grátis <Icon name="arrow-right" />
          </Link>
          <Link href="/entrar" className={buttonStyles.outline}>
            Já tenho conta
          </Link>
        </div>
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
