// Books carry a free-text language: "ur", "ur-PK", "Urdu", "اردو" all mean the same thing. These turn any of them
// into one key so the library can list and filter by language.

// Built in, because the display-name data on the server can be missing languages (it has no Kashmiri, for one).
// code, English name, name in the language itself, other spellings
const KNOWN: [string, string, string, string[]?][] = [
  ["en", "English", "English"], ["ur", "Urdu", "اردو"], ["ar", "Arabic", "العربية", ["عربی", "عربي"]], ["fa", "Persian", "فارسی", ["farsi", "dari", "persian (farsi)"]],
  ["ks", "Kashmiri", "کٲشُر", ["کشمیری", "kashmiri (perso-arabic)", "koshur"]], ["ps", "Pashto", "پښتو", ["pushto", "pakhto"]], ["sd", "Sindhi", "سنڌي", ["سنڌی", "سندھی"]],
  ["pa", "Punjabi", "ਪੰਜਾਬੀ", ["panjabi", "پنجابی", "shahmukhi", "punjabi (shahmukhi)"]], ["hi", "Hindi", "हिन्दी", ["हिंदी"]], ["bn", "Bengali", "বাংলা", ["bangla"]],
  ["gu", "Gujarati", "ગુજરાતી"], ["mr", "Marathi", "मराठी"], ["ta", "Tamil", "தமிழ்"], ["te", "Telugu", "తెలుగు"], ["kn", "Kannada", "ಕನ್ನಡ"], ["ml", "Malayalam", "മലയാളം"],
  ["ne", "Nepali", "नेपाली"], ["si", "Sinhala", "සිංහල", ["sinhalese"]], ["sa", "Sanskrit", "संस्कृत"], ["tr", "Turkish", "Türkçe"], ["he", "Hebrew", "עברית"], ["yi", "Yiddish", "ייִדיש"],
  ["ug", "Uyghur", "ئۇيغۇرچە", ["uighur"]], ["ku", "Kurdish", "Kurdî"], ["ckb", "Central Kurdish", "سۆرانی", ["sorani", "kurdish (sorani)"]], ["dv", "Dhivehi", "ދިވެހި", ["maldivian"]],
  ["fr", "French", "Français"], ["de", "German", "Deutsch"], ["es", "Spanish", "Español", ["castilian"]], ["pt", "Portuguese", "Português"], ["it", "Italian", "Italiano"],
  ["nl", "Dutch", "Nederlands", ["flemish"]], ["ru", "Russian", "Русский"], ["uk", "Ukrainian", "Українська"], ["pl", "Polish", "Polski"], ["sv", "Swedish", "Svenska"],
  ["da", "Danish", "Dansk"], ["no", "Norwegian", "Norsk"], ["fi", "Finnish", "Suomi"], ["el", "Greek", "Ελληνικά"], ["la", "Latin", "Latina"], ["zh", "Chinese", "中文", ["mandarin"]],
  ["ja", "Japanese", "日本語"], ["ko", "Korean", "한국어"], ["th", "Thai", "ไทย"], ["vi", "Vietnamese", "Tiếng Việt"], ["id", "Indonesian", "Bahasa Indonesia"], ["ms", "Malay", "Bahasa Melayu"],
  ["sw", "Swahili", "Kiswahili"], ["am", "Amharic", "አማርኛ"], ["tl", "Tagalog", "Tagalog", ["filipino", "fil"]], ["az", "Azerbaijani", "Azərbaycan"], ["uz", "Uzbek", "Oʻzbek"],
  ["kk", "Kazakh", "Қазақ"], ["hy", "Armenian", "Հայերեն"], ["ka", "Georgian", "ქართული"], ["bg", "Bulgarian", "Български"], ["cs", "Czech", "Čeština"], ["ro", "Romanian", "Română"],
  ["hu", "Hungarian", "Magyar"], ["sr", "Serbian", "Српски"], ["hr", "Croatian", "Hrvatski"], ["ca", "Catalan", "Català"], ["cy", "Welsh", "Cymraeg"], ["ga", "Irish", "Gaeilge"],
];
const LABELS = new Map(KNOWN.map(([code, en]) => [code, en]));

let byName: Map<string, string> | null = null; // lower-case name (English or the language's own) -> two-letter code
const ALIASES: Record<string, string> = { farsi: "fa", persian: "fa", pushto: "ps", "persian (farsi)": "fa", kurdish: "ku", sorani: "ckb", maldivian: "dv", panjabi: "pa", castilian: "es", flemish: "nl" };

function names(): Map<string, string> {
  if (byName) return byName;
  const m = new Map<string, string>();
  for (const [code, en, own, alt] of KNOWN) for (const n of [en, own, ...(alt ?? [])]) m.set(n.toLowerCase(), code);
  try {
    const en = new Intl.DisplayNames(["en"], { type: "language" });
    for (let a = 97; a <= 122; a++) for (let b = 97; b <= 122; b++) {
      const code = String.fromCharCode(a, b);
      const n = en.of(code);
      if (!n || n === code || /^unknown/i.test(n)) continue;
      if (!m.has(n.toLowerCase())) m.set(n.toLowerCase(), code);
      try { const own = new Intl.DisplayNames([code], { type: "language" }).of(code); if (own && own !== code && !m.has(own.toLowerCase())) m.set(own.toLowerCase(), code); } catch { /* no native name for it */ }
    }
  } catch { /* no Intl.DisplayNames here: only codes will be understood */ }
  for (const [k, v] of Object.entries(ALIASES)) if (!m.has(k)) m.set(k, v);
  return (byName = m);
}

const nameOf = (code: string): string | null => {
  const known = LABELS.get(code);
  if (known) return known;
  try { const n = new Intl.DisplayNames(["en"], { type: "language" }).of(code); return n && n !== code ? n : null; } catch { return null; }
};

/** "ur", "ur-PK", "Urdu", "اردو" -> "ur". Anything else keeps its own text as "x:text". Empty -> null. */
export function languageKey(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const tag = /^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/.exec(lower);
  if (tag) { const base = tag[1]!; if (base.length === 2 || nameOf(base)) return base; }
  const head = lower.split(/[(,;/\-–]/)[0]!.trim(); // "Kashmiri (Perso-Arabic)" -> "kashmiri"
  const hit = names().get(lower) ?? names().get(head);
  return hit ?? `x:${lower}`;
}

/** The name to show for a key: "ur" -> "Urdu". Unrecognised text is shown as it was typed. */
export function languageLabel(key: string, sample?: string): string {
  if (key.startsWith("x:")) return (sample ?? key.slice(2)).trim().replace(/^./, (c) => c.toUpperCase());
  return nameOf(key) ?? key;
}
