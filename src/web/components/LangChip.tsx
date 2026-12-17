import { langCode, langName } from "../lib/language";

/** A small "UR" in the corner of a cover. Nothing at all when the book has no (recognisable) language. */
export default function LangChip({ language, className = "absolute bottom-1.5 right-1.5" }: { language: string | null | undefined; className?: string }) {
  const code = langCode(language);
  if (!code) return null;
  return (
    <span className={`${className} rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium uppercase tracking-wide text-white`} title={langName(code)}>
      <span aria-hidden>{code}</span><span className="sr-only">Language: {langName(code)}</span>
    </span>
  );
}
