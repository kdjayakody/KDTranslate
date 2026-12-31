// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KD Jayakody

// Loads the engine and the model packs in Node and checks both directions translate.
import fs from "node:fs";
import path from "node:path";

const web = process.argv[2] ?? "web";
const { instance } = await WebAssembly.instantiate(fs.readFileSync(path.join(web, "ensi.wasm")), {});
const x = instance.exports;
x.__wasm_call_ctors();
const h = x.ensi_new();
if (!h) throw new Error("ensi_new failed");

async function feed(name) {
  const gz = fs.readFileSync(path.join(web, "models", `${name}.ttpack.gz`));
  const raw = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  let state = 0;
  for (let i = 0; i < raw.length; i += 65536) {
    const chunk = raw.subarray(i, i + 65536);
    const p = x.blood_alloc(chunk.length, 16) >>> 0;
    new Uint8Array(x.memory.buffer, p, chunk.length).set(chunk);
    state = x.ensi_feed(h, p, chunk.length);
    x.blood_free(p, chunk.length);
  }
  if (state !== 1) throw new Error(`${name}: feed returned ${state}`);
}
for (const name of ["core", "en", "si", "en_in", "si_out", "si_in", "en_out", "hi", "hi_in", "hi_out"]) await feed(name);

function translate(from, style, width, text) {
  const bytes = new TextEncoder().encode(text);
  const p = x.blood_alloc(bytes.length, 16) >>> 0;
  new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
  const started = x.ensi_begin(h, from, style, width, p, bytes.length);
  x.blood_free(p, bytes.length);
  if (started !== 0) throw new Error(`begin returned ${started}`);
  for (let more = 1; more; ) more = x.ensi_step(h);
  const out = x.blood_alloc(65536, 16) >>> 0;
  const n = x.ensi_output(h, out, 65536);
  return new TextDecoder().decode(new Uint8Array(x.memory.buffer, out, n));
}

const sinhala = /[\u0D80-\u0DFF]/;
const latin = /[A-Za-z]/;
let failed = false;
const hindi = /[\u0900-\u097F]/;
for (const [from, style, width, text, expect] of [
  [2, 0, 4, "Hello, how are you?", hindi],
  [2, 0, 4, "I love India.", hindi],
  [2, 0, 4, "The weather is very good today.", hindi],
  [3, 0, 4, "आप कैसे हैं?", latin],
  [3, 0, 4, "मुझे भारत से प्यार है।", latin],
  [3, 0, 4, "आज मौसम बहुत अच्छा है।", latin],
  [0, 0, 1, "Hello, how are you today?", sinhala],
  [0, 0, 4, "The train to Kandy leaves at eight in the morning.", sinhala],
  [0, 1, 4, "Mom, I was looking for you all night.", sinhala],
  [1, 0, 1, "ඔබට කොහොමද?", latin],
  [1, 0, 4, "අද කාලගුණය ඉතා හොඳයි.", latin],
]) {
  const result = translate(from, style, width, text);
  const ok = expect.test(result) && (from < 2 || !sinhala.test(result));
  failed ||= !ok;
  console.log(`${ok ? "ok" : "FAIL"} from=${from} style=${style} width=${width} ${JSON.stringify(text)} -> ${JSON.stringify(result)}`);
}
process.exit(failed ? 1 : 0);
