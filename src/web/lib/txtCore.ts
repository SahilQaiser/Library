// Turns plain English text into sections and paragraphs, ready to become an EPUB (see txt.ts).
// No imports on purpose: the tests run this file directly.

export interface Section { title: string; paragraphs: string[]; words: number }
export interface Plan { sections: Section[]; words: number; mode: "headings" | "size"; warning?: string }

const ABBR = new Set(["mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "mt", "gen", "col", "lt", "capt", "sgt", "fig", "vol", "inc", "ltd", "cf", "approx", "dept", "rev", "sen", "pres", "messrs", "mme", "mlle", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"]);
const KEYWORD_HEADING = /^(chapter|part|book|section|prologue|epilogue|preface|foreword|introduction|prelude|interlude|appendix|canto|act|scene|volume)\b[^.!?]{0,70}$/i;
const wordsIn = (s: string) => { let n = 0; for (const _ of s.matchAll(/\S+/g)) n++; return n; };

/** Cut a run of text into sentences, without splitting after "Mr.", an initial, or before a lowercase letter. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  const re = /[.!?]+["'”’)\]]*\s+/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const next = text.charAt(end);
    if (next && /[a-z]/.test(next)) continue;                     // "e.g. something": not the end
    if (m[0][0] === "." && !m[0].startsWith("..")) {              // a single full stop: maybe an abbreviation or an initial
      const before = text.slice(Math.max(0, m.index - 12), m.index);
      const word = /([A-Za-z]+)$/.exec(before)?.[1] ?? "";
      if (ABBR.has(word.toLowerCase())) continue;
      if (/(^|[\s(])[A-Z]$/.test(before)) continue;               // an initial: "J. K. Rowling"
    }
    out.push(text.slice(last, end).trim());
    last = end;
  }
  const tail = text.slice(last).trim();
  if (tail) out.push(tail);
  // no punctuation to go by (or one enormous sentence): cut at spaces
  return out.flatMap((s) => {
    if (s.length <= 1500) return [s];
    const parts: string[] = [];
    let rest = s;
    while (rest.length > 1500) {
      let cut = rest.lastIndexOf(" ", 800);
      if (cut < 200) cut = rest.indexOf(" ", 800);
      if (cut < 0) break;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut + 1);
    }
    if (rest.trim()) parts.push(rest.trim());
    return parts;
  });
}

/** A long run of text becomes paragraphs of a few sentences each. */
export function paragraphsOf(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [], chars = 0;
  for (const s of sentences(text)) {
    cur.push(s); chars += s.length + 1;
    if (cur.length >= 6 || chars >= 650) { out.push(cur.join(" ")); cur = []; chars = 0; }
  }
  if (cur.length) out.push(cur.join(" "));
  return out;
}

const isHeadingLine = (b: string) => {
  if (b.includes("\n") || b.length > 90) return false;
  if (KEYWORD_HEADING.test(b)) return true;
  if (/^[IVXLCDM]{1,7}\.?$/.test(b)) return true;
  const letters = b.replace(/[^A-Za-z]/g, "");
  return letters.length >= 3 && b.length <= 60 && letters === letters.toUpperCase() && !/[.!?,;:]$/.test(b) && /[A-Z]{3}/.test(b);
};

/** Blocks of text (what sits between blank lines), with hard-wrapped lines joined back into paragraphs. */
function blocksOf(raw: string): string[] {
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "").replace(/\t/g, " ");
  const blocks = text.split(/\n[ \t]*\n+/).map((b) => b.trim()).filter(Boolean);
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const median = lines.length ? lines.map((l) => l.length).sort((a, b) => a - b)[Math.floor(lines.length / 2)]! : 0;
  const hardWrapped = lines.length >= 20 && median >= 30 && median <= 110;
  if (blocks.length <= 2 && lines.length > 3) {
    // no blank lines to go by: a line per paragraph if lines are long, one run of text if they're wrapped
    if (median > 110) return lines;
    if (hardWrapped) return [lines.join(" ")];
    return lines;
  }
  // blank lines separate paragraphs; lines inside a block are wrapped lines of one paragraph (a heading line stays itself)
  return blocks.flatMap((b) => {
    if (!b.includes("\n")) return [b];
    const ls = b.split("\n").map((l) => l.trim()).filter(Boolean);
    if (isHeadingLine(ls[0]!) && ls.length > 1) return [ls[0]!, ls.slice(1).join(" ")];
    return [ls.join(" ")];
  });
}

/** Split text into sections of roughly `targetWords` words (or by its own chapter headings when it has them). */
export function planText(raw: string, targetWords: number): Plan {
  const garbled = (raw.match(/�/g) ?? []).length;
  const warning = garbled > 20 && garbled > raw.length / 400 ? "This file doesn’t look like plain UTF-8 text, so some characters may show wrongly." : undefined;
  const flat: string[] = blocksOf(raw).flatMap((b) => (b.length > 2000 ? paragraphsOf(b) : [b]));
  const total = flat.reduce((n, p) => n + wordsIn(p), 0);

  // chapter headings, if the text has its own
  const idx: number[] = [];
  flat.forEach((p, i) => { if (isHeadingLine(p)) idx.push(i); });
  const keyword = idx.filter((i) => KEYWORD_HEADING.test(flat[i]!));
  const caps = idx.filter((i) => !KEYWORD_HEADING.test(flat[i]!) && !/^[IVXLCDM]{1,7}\.?$/.test(flat[i]!));
  const roman = idx.filter((i) => /^[IVXLCDM]{1,7}\.?$/.test(flat[i]!));
  const headingIdx = keyword.length >= 3 ? [...keyword, ...(roman.length >= 3 ? roman : [])].sort((a, b) => a - b)
    : roman.length >= 3 ? roman : caps.length >= 3 ? caps : [];
  const useHeadings = headingIdx.length >= 3 && total / headingIdx.length >= 150;

  const sections: Section[] = [];
  const addBySize = (title: string, paras: string[]) => {
    let cur: string[] = [], w = 0, n = 0;
    const flush = () => { if (!cur.length) return; n++; sections.push({ title: n === 1 ? title : `${title} · ${n}`, paragraphs: cur, words: w }); cur = []; w = 0; };
    for (const p of paras) { const pw = wordsIn(p); if (w >= targetWords && cur.length) flush(); cur.push(p); w += pw; }
    flush();
  };
  if (useHeadings) {
    const first = headingIdx[0]!;
    if (first > 0) { const lead = flat.slice(0, first); if (lead.reduce((n, p) => n + wordsIn(p), 0) >= 50) addBySize("Beginning", lead); }
    headingIdx.forEach((start, k) => {
      const end = headingIdx[k + 1] ?? flat.length;
      const title = flat[start]!.replace(/\s+/g, " ").slice(0, 80);
      const body = flat.slice(start + 1, end);
      if (!body.length) return;
      const w = body.reduce((n, p) => n + wordsIn(p), 0);
      if (w > targetWords * 2) addBySize(title, body); else sections.push({ title, paragraphs: body, words: w });
    });
  } else {
    // no usable headings: even parts, cut between paragraphs
    const tmp: Section[] = [];
    let cur: string[] = [], w = 0;
    const flush = () => { if (cur.length) { tmp.push({ title: "", paragraphs: cur, words: w }); cur = []; w = 0; } };
    for (const p of flat) { if (w >= targetWords && cur.length) flush(); cur.push(p); w += wordsIn(p); }
    flush();
    // a short last part is better folded into the one before it
    if (tmp.length > 1 && tmp[tmp.length - 1]!.words < targetWords * 0.25) { const last = tmp.pop()!; const prev = tmp[tmp.length - 1]!; prev.paragraphs.push(...last.paragraphs); prev.words += last.words; }
    tmp.forEach((s, i) => sections.push({ ...s, title: tmp.length === 1 ? "Text" : `Part ${i + 1}` }));
  }
  if (!sections.length) sections.push({ title: "Text", paragraphs: flat.length ? flat : [""], words: total });
  return { sections, words: total, mode: useHeadings ? "headings" : "size", warning };
}
