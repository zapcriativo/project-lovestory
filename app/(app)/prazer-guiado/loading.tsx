export default function Loading() {
  return (
    <div className="mx-auto max-w-3xl space-y-4 pt-6" role="status" aria-label="Carregando">
      <div className="h-10 w-2/3 animate-pulse rounded-lg bg-wine/60" />
      <div className="h-5 w-full animate-pulse rounded bg-wine/40" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-40 animate-pulse rounded-2xl bg-plum" />
      ))}
    </div>
  );
}
