// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KD Jayakody

// Owns the translation engine, so that typing never waits for it.
//
// in:  { type: "load", from }              fetch what this direction needs
//      { type: "translate", id, from, style, text }
//      { type: "subtitles", id, from, style, units }   many texts, one by one
//      Either of these replaces the previous request.
// out: { type: "progress", from, loaded, total }, { type: "ready", from },
//      { type: "output", id, text, stage, ms }, { type: "error", message },
//      { type: "units", id, at, texts }   the translations from number `at` on
// Directions: 0 en-si, 1 si-en, 2 en-hi, 3 hi-en. `style` is
// 0 for general and 1 for talkative.

const SIZES = {
  core: 25417297,
  en: 3379341,
  en_in: 7045355,
  en_out: 7479962,
  si: 3400159,
  si_in: 6970604,
  si_out: 7396488,
  hi: 3403029,
  hi_in: 7006245,
  hi_out: 7438581
};
const NEEDS = [
  ["core", "en", "si", "en_in", "si_out"],
  ["core", "en", "si", "si_in", "en_out"],
  ["core", "en", "hi", "en_in", "hi_out"],
  ["core", "en", "hi", "hi_in", "en_out"]
];
const CACHE = "ensi-models-1";

const SLICE_MS = 10;        // work between two looks at the mailbox
const SHOW_PARTIAL_MS = 160; // quicker translations appear in one go
const REFINE_AFTER_MS = 280; // typing pause before the careful pass
const BEST = 4;              // candidates to follow in the careful pass
const REPORT_MS = 200;       // between two batches of subtitles

let engine;                  // promise of { x, h }
let loaded = new Map();      // pack name -> promise
let queue = Promise.resolve(); // the engine reads one pack at a time
const ready = NEEDS.map(() => false);
let job = null;
let out = { p: 0, n: 0 };    // buffer for the engine's output

const channel = new MessageChannel();
let resume;
channel.port1.onmessage = () => resume();
const nextTask = () => new Promise((r) => { resume = r; channel.port2.postMessage(0); });

async function start() {
  const url = new URL("ensi.wasm", import.meta.url);
  const { instance } = await WebAssembly.instantiateStreaming(fetch(url), {});
  const x = instance.exports;
  x.__wasm_call_ctors();
  const h = x.ensi_new();
  if (!h) throw new Error("Not enough memory for the translation engine.");
  return { x, h };
}

/** Lend `bytes` to `call(pointer, length)` for the length of the call. */
function lend(x, bytes, call) {
  const p = x.blood_alloc(bytes.length, 16) >>> 0;
  if (!p && bytes.length) throw new Error("Not enough memory.");
  new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
  const result = call(p, bytes.length);
  x.blood_free(p, bytes.length);
  return result;
}

const packUrl = (name) => new URL(`models/${name}.ttpack.gz`, import.meta.url);
const openCache = async () => self.caches?.open(CACHE).catch(() => null);

async function fetchPack(name) {
  const url = packUrl(name);
  const cache = await openCache();
  const hit = await cache?.match(url);
  if (hit) return hit;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download the ${name} model (${response.status}).`);
  // Saved as plain bytes, since Chromium can refuse to save a big download as it
  // arrives. If saving fails (a full disk), it just downloads again next time.
  if (cache) {
    response.clone().arrayBuffer().then((bytes) => cache.put(url, new Response(bytes))).catch(() => {});
  }
  return response;
}

/** The unpacked bytes, also when the server already undid the compression. */
async function unpack(response, onBytes) {
  const reader = response.body.getReader();
  const first = await reader.read();
  const zipped = first.value?.[0] === 0x1f && first.value?.[1] === 0x8b;
  const counted = new ReadableStream({
    start(c) { if (first.done) c.close(); else { onBytes(first.value.length); c.enqueue(first.value); } },
    async pull(c) {
      const { done, value } = await reader.read();
      if (done) return c.close();
      onBytes(value.length);
      c.enqueue(value);
    },
  });
  return zipped ? counted.pipeThrough(new DecompressionStream("gzip")) : counted;
}

function loadPack(name, onBytes) {
  if (loaded.has(name)) return loaded.get(name);
  const response = fetchPack(name);
  response.catch(() => {}); // reported by the queue below
  const done = queue.then(async () => {
    const { x, h } = await engine;
    const reader = (await unpack(await response, onBytes)).getReader();
    let state = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      state = lend(x, value, (p, n) => x.ensi_feed(h, p, n));
      if (state < 0) throw new Error(`The ${name} model file is damaged.`);
    }
    if (state !== 1) throw new Error(`The ${name} model file is incomplete.`);
  });
  // Do not read a bad saved copy again.
  done.catch(async () => (await openCache())?.delete(packUrl(name))).catch(() => {});
  queue = done.catch(() => {});
  loaded.set(name, done);
  return done;
}

const loading = NEEDS.map(() => null);
function load(from) {
  return (loading[from] ??= (async () => {
    engine ??= start();
    const total = NEEDS[from].reduce((sum, name) => sum + SIZES[name], 0);
    let bytes = 0;
    let shown = 0;
    const progress = (n) => {
      bytes += n;
      if (bytes - shown > total / 200) {
        shown = bytes;
        postMessage({ type: "progress", from, loaded: Math.min(bytes, total), total });
      }
    };
    await Promise.all(NEEDS[from].map((name) => {
      if (loaded.has(name)) { bytes += SIZES[name]; return loaded.get(name); }
      return loadPack(name, progress);
    }));
    ready[from] = true;
    postMessage({ type: "ready", from });
    if (job?.from === from) begin(job);
  })().catch(fail));
}

/** Report an error and drop the engine: the next "load" starts a new one. */
function fail(e) {
  engine = undefined;
  loaded = new Map();
  queue = Promise.resolve();
  loading.fill(null);
  ready.fill(false);
  out = { p: 0, n: 0 };
  postMessage({ type: "error", message: e.message });
}

const decoder = new TextDecoder();
function output({ x, h }) {
  for (;;) {
    const n = x.ensi_output(h, out.p, out.n);
    if (n <= out.n) return decoder.decode(new Uint8Array(x.memory.buffer, out.p, n));
    if (out.n) x.blood_free(out.p, out.n);
    out = { n: n * 2, p: x.blood_alloc(n * 2, 16) >>> 0 };
  }
}

/**
 * Work on `text` until it is done, calling `look` between slices. Returns
 * false when a newer job came in.
 */
async function work({ x, h }, j, text, width, look) {
  const bytes = new TextEncoder().encode(text);
  if (lend(x, bytes, (p, n) => x.ensi_begin(h, j.from, j.style, width, p, n)) < 0) return false;
  for (;;) {
    const slice = performance.now();
    let more = 1;
    while (more && performance.now() - slice < SLICE_MS) {
      more = x.ensi_step(h);
      if (more < 0) throw new Error("The translation engine stopped.");
    }
    if (!more) return true;
    look?.();
    await nextTask();
    if (job !== j) return false;
  }
}

/** Translate `j.units` one by one. */
async function runMany(j) {
  const e = await engine;
  let texts = [], at = 0, sent = performance.now();
  for (let i = 0; i < j.units.length; i++) {
    if (job !== j || !(await work(e, j, j.units[i], BEST))) return;
    texts.push(output(e));
    if (i + 1 === j.units.length || performance.now() - sent > REPORT_MS) {
      postMessage({ type: "units", id: j.id, at, texts });
      at = i + 1;
      texts = [];
      sent = performance.now();
      await nextTask();
    }
  }
}

/** Translate `j`, quickly first and then carefully, until a newer job comes. */
async function run(j) {
  const e = await engine;
  if (job !== j) return;
  const t0 = performance.now();
  for (const [stage, width] of [["quick", 1], ["final", BEST]]) {
    if (stage === "final") {
      await new Promise((r) => setTimeout(r, REFINE_AFTER_MS));
      if (job !== j) return;
    }
    const began = performance.now();
    const done = await work(e, j, j.text, width, () => {
      if (stage === "quick" && performance.now() - t0 > SHOW_PARTIAL_MS) {
        postMessage({ type: "output", id: j.id, text: output(e), stage: "partial" });
      }
    });
    if (!done) return;
    postMessage({ type: "output", id: j.id, text: output(e), stage, ms: performance.now() - began });
  }
}

const begin = (j) => (j.units ? runMany(j) : run(j)).catch(fail);

self.onmessage = ({ data }) => {
  if (data.type === "load") load(data.from);
  if (data.type === "translate" || data.type === "subtitles") {
    job = data;
    if (ready[data.from]) begin(data);
  }
};
