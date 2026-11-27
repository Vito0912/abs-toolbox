export function AboutPage() {
  return (
    <section className="space-y-6">
      <h1>About</h1>
      <section className="panel max-w-xl">
        <h2>Audiobookshelf Toolbox</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-4 text-sm">
          <dt className="text-zinc-400">Author</dt>
          <dd>Vito0912</dd>
          <dt className="text-zinc-400">License</dt>
          <dd>GPL-3</dd>
        </dl>
      </section>
    </section>
  );
}
