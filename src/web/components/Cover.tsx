import type { Book } from "../lib/api";

// Deterministic muted colour per title, for books without an embedded cover.
function hue(s: string) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export default function Cover({ book, className = "" }: { book: Pick<Book, "id" | "title" | "authors" | "hasCover" | "coverV">; className?: string }) {
  return (
    <div className={`relative aspect-[2/3] overflow-hidden rounded-[3px] bg-sunken shadow-md ring-1 ring-black/10 ${className}`}>
      {book.hasCover ? (
        <img src={`/covers/${book.id}${book.coverV ? `?v=${book.coverV}` : ""}`} alt={`Cover of ${book.title}`} loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-3 text-center text-white"
             style={{ background: `linear-gradient(160deg, hsl(${hue(book.title)} 35% 38%), hsl(${(hue(book.title) + 40) % 360} 35% 26%))` }}>
          <span dir="auto" className="line-clamp-4 font-serif text-sm font-semibold leading-tight">{book.title}</span>
          {book.authors[0] && <span className="line-clamp-1 text-[10px] uppercase tracking-wide opacity-80">{book.authors[0]}</span>}
        </div>
      )}
    </div>
  );
}
