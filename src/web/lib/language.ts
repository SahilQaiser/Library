// A book's language is free text ("ur", "ur-PK", "Urdu", "اردو"). For book cards we want one short code ("UR").
// This is the same idea as the server's languageKey, trimmed to what a card needs: no network, no big tables.

// code, English name, name in the language itself
const KNOWN: [string, string, string][] = [
  ["en", "English", "English"], ["ur", "Urdu", "اردو"], ["ar", "Arabic", "العربية"], ["fa", "Persian", "فارسی"], ["ks", "Kashmiri", "کٲشُر"],
  ["ps", "Pashto", "پښتو"], ["sd", "Sindhi", "سنڌي"], ["pa", "Punjabi", "ਪੰਜਾਬੀ"], ["hi", "Hindi", "हिन्दी"], ["bn", "Bengali", "বাংলা"],
  ["gu", "Gujarati", "ગુજરાતી"], ["mr", "Marathi", "मराठी"], ["ta", "Tamil", "தமிழ்"], ["te", "Telugu", "తెలుగు"], ["kn", "Kannada", "ಕನ್ನಡ"],
  ["ml", "Malayalam", "മലയാളം"], ["ne", "Nepali", "नेपाली"], ["si", "Sinhala", "සිංහල"], ["sa", "Sanskrit", "संस्कृत"], ["tr", "Turkish", "Türkçe"],
  ["he", "Hebrew", "עברית"], ["ug", "Uyghur", "ئۇيغۇرچە"], ["ku", "Kurdish", "Kurdî"], ["fr", "French", "Français"], ["de", "German", "Deutsch"],
  ["es", "Spanish", "Español"], ["pt", "Portuguese", "Português"], ["it", "Italian", "Italiano"], ["nl", "Dutch", "Nederlands"], ["ru", "Russian", "Русский"],
  ["uk", "Ukrainian", "Українська"], ["pl", "Polish", "Polski"], ["sv", "Swedish", "Svenska"], ["el", "Greek", "Ελληνικά"], ["la", "Latin", "Latina"],
  ["zh", "Chinese", "中文"], ["ja", "Japanese", "日本語"], ["ko", "Korean", "한국어"], ["th", "Thai", "ไทย"], ["vi", "Vietnamese", "Tiếng Việt"],
  ["id", "Indonesian", "Bahasa Indonesia"], ["ms", "Malay", "Bahasa Melayu"], ["sw", "Swahili", "Kiswahili"], ["az", "Azerbaijani", "Azərbaycan"], ["uz", "Uzbek", "Oʻzbek"],
];
const NAMES = new Map<string, string>();
for (const [code, en, own] of KNOWN) { NAMES.set(en.toLowerCase(), code); NAMES.set(own.toLowerCase(), code); }
for (const [k, v] of Object.entries({ farsi: "fa", pushto: "ps", panjabi: "pa", bangla: "bn", mandarin: "zh", castilian: "es", sorani: "ku", "عربی": "ar", "کشمیری": "ks", "پنجابی": "pa", "سندھی": "sd" })) NAMES.set(k, v);
const LABELS = new Map(KNOWN.map(([code, en]) => [code, en]));

/** "ur", "ur-PK", "Urdu", "اردو" -> "ur". Text we don't recognise, or an empty value, gives null (the card then shows nothing). */
export function langCode(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim().toLowerCase();
  if (!text) return null;
  const tag = /^([a-z]{2,3})(?:[-_][a-z0-9]{2,8})*$/.exec(text);
  if (tag) return tag[1]!;
  const head = text.split(/[(,;/\-–]/)[0]!.trim(); // "Kashmiri (Perso-Arabic)" -> "kashmiri"
  return NAMES.get(text) ?? NAMES.get(head) ?? null;
}

/** "ur" -> "Urdu", for tooltips and screen readers. */
export function langName(code: string): string {
  const known = LABELS.get(code);
  if (known) return known;
  try { const n = new Intl.DisplayNames(["en"], { type: "language" }).of(code); return n && n !== code ? n : code.toUpperCase(); } catch { return code.toUpperCase(); }
}
