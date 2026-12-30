// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KD Jayakody

// Reads .srt and .vtt files, cuts them into sentences to translate, and puts
// the translations back. Numbers, timings and everything else that is not
// spoken stay exactly as they were.

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;
const JOIN_GAP = 2;       // seconds between two parts of one sentence
const JOIN_CHARS = 200;   // longest sentence put together from several cues
const LINE_CHARS = 42;    // longer cues get a second line

const seconds = (t) => t.replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** The text of a subtitle file, whatever it was saved as. */
export function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** The lines of a file, and which of them are the text of a cue. */
export function parse(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const cues = [];
  for (let i = 0; i < lines.length; i++) {
    const time = TIMING.exec(lines[i]);
    if (!time) continue;
    let to = i + 1;
    // Some files have empty lines inside a cue: it goes on until the next one.
    for (let j = to; j < lines.length && !TIMING.test(lines[j]); j++) {
      if (lines[j].trim()) {
        const next = TIMING.test(lines[j + 1] ?? "") && !lines[j - 1].trim();
        const block = !lines[j - 1].trim() && /^(NOTE|STYLE|REGION)\b/.test(lines[j]);
        if (next || block) break;
        to = j + 1;
      }
    }
    cues.push({ at: i + 1, to, start: seconds(time[1]), end: seconds(time[2]), time: time[1], lines: lines.slice(i + 1, to) });
    i = to - 1;
  }
  return { lines, cues, eol: /\r\n/.test(text) ? "\r\n" : "\n", vtt: /^\uFEFF?WEBVTT/.test(text) };
}

const bare = (s) => s.replace(/<[^>]*>/g, "").replace(/\{\\[^}]*\}/g, "").replace(/\s+/g, " ").trim();
const LETTER = /\p{L}/u;
const ENDS = /[.?!…:;♪#"”)\]]$/;

/** Screaming subtitles, which the model does not read well. */
function calm(text) {
  if (!/[A-Z]{2}/.test(text) || /[a-z]/.test(text)) return text;
  return text.toLowerCase().replace(/(^|[.?!]\s+)([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\bi\b/g, "I");
}

/** What one person says in a cue: marks around it, and the text. */
function part(raw) {
  const m = /^([-–—‐]?\s*(?:[♪#]\s*)?(?:[A-Z][A-Z0-9 .'’-]*[A-Z0-9.]:\s+)?["“(\[]?)(.*?)([)\]"”]?\s*[♪#]?)$/su.exec(raw);
  return { before: m[1], text: m[2], after: m[3] };
}

/**
 * What to translate: `units` are whole sentences, each made of one or more
 * parts of cues. Fills in `cue.parts`.
 */
export function plan(file) {
  const units = [];
  let last = null;
  for (const cue of file.cues) {
    const all = cue.lines.join("\n");
    cue.source = cue.lines.map(bare).filter(Boolean).join("\n");
    // Styling around the whole cue is kept, styling inside it is not.
    cue.head = /^\s*((?:\{\\[^}]*\}|<[^>]*>)*)/.exec(all)[1];
    cue.tail = /((?:<\/[^>]*>)*)\s*$/.exec(all)[1];
    const open = (cue.head.match(/<[a-z]/gi) ?? []).length;
    const closed = (cue.tail.match(/<\//g) ?? []).length;
    if (open !== closed) { cue.head = (cue.head.match(/\{\\[^}]*\}/g) ?? []).join(""); cue.tail = ""; }

    const said = [];
    for (const line of cue.source.split("\n")) {
      const alone = /^[-–—‐♪#[(]/.test(line) || /^[A-Z][A-Z0-9 .'’-]*:\s/.test(line);
      const apart = /^[[(].*[)\]]$/.test(said.at(-1) ?? "");
      if (said.length && !alone && !apart) said[said.length - 1] += " " + line;
      else if (line) said.push(line);
    }
    cue.parts = said.map(part);
    cue.parts.forEach((p, i) => {
      if (!LETTER.test(p.text)) { p.out = p.text; return; }
      const follows = i === 0 && last && !p.before && last.part.text && !last.part.after
        && !ENDS.test(last.part.text) && !/^[A-Z]/.test(p.text.replace(/^I\b/, "i"))
        && cue.start - last.cue.end < JOIN_GAP && last.unit.text.length + p.text.length < JOIN_CHARS;
      if (follows) {
        last.unit.text += " " + p.text;
        last.unit.parts.push(p);
      } else {
        units.push({ text: p.text, parts: [p], cues: [] });
      }
      const unit = units.at(-1);
      unit.cues.push(cue);
      last = { unit, cue, part: p };
    });
    // Only the last thing said in a cue can go on in the next one.
    if (last && last.cue !== cue) last = null;
  }
  for (const unit of units) unit.text = calm(unit.text.replace(/^(?:\.\.\.|…)\s*/, ""));
  return units;
}

/** Where to cut `text` near `goal`: at a space, better after a comma. */
function cutNear(text, goal) {
  let best = -1, cost = Infinity;
  for (let i = text.indexOf(" "); i >= 0; i = text.indexOf(" ", i + 1)) {
    const c = Math.abs(i - goal) - (/[,;.?!]/.test(text[i - 1]) ? text.length / 8 : 0);
    if (c < cost) { cost = c; best = i; }
  }
  return best;
}

/** Spread the translation of a unit over the cues it came from. */
export function place(unit, translated) {
  let rest = translated.replace(/\s+/g, " ").trim();
  let left = unit.parts.reduce((n, p) => n + p.text.length, 0);
  unit.parts.forEach((p, i) => {
    const at = i + 1 < unit.parts.length ? cutNear(rest, rest.length * p.text.length / left) : -1;
    p.out = at < 0 ? rest : rest.slice(0, at);
    rest = at < 0 ? "" : rest.slice(at + 1);
    left -= p.text.length;
  });
}

function wrap(text) {
  if ([...text.replace(/\p{M}/gu, "")].length <= LINE_CHARS) return text;
  const at = cutNear(text, text.length / 2);
  return at < 0 ? text : text.slice(0, at) + "\n" + text.slice(at + 1);
}

/** The translated text of a cue, once all of its parts have one. */
export function cueText(cue) {
  if (cue.parts.some((p) => p.out === undefined)) return null;
  return cue.parts
    .map((p) => (cue.parts.length > 1 ? p.before + p.out + p.after : wrap(p.before + p.out + p.after)))
    .filter((line) => line.trim())
    .join("\n");
}

/** The whole file again, with `text(cue)` in place of each cue. */
export function format(file, text) {
  const out = [];
  let at = 0;
  for (const cue of file.cues) {
    out.push(...file.lines.slice(at, cue.at));
    const said = text(cue);
    if (said) out.push(...(cue.head + said + cue.tail).split("\n"));
    at = cue.to;
  }
  out.push(...file.lines.slice(at));
  // Televisions and older players need the mark to see that this is UTF-8.
  return (file.vtt ? "" : "\uFEFF") + out.join(file.eol);
}
