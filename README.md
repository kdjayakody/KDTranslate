# KDTranslate

**Real-time English ⇄ Sinhala translation in the browser.**
No server. No account. Your text never leaves your device.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](./LICENSE)
[![CI](https://github.com/kdjayakody/KDTranslate/actions/workflows/ci.yml/badge.svg)](https://github.com/kdjayakody/KDTranslate/actions/workflows/ci.yml)
[![GitHub Pages](https://img.shields.io/badge/demo-GitHub%20Pages-3b82f6.svg)](https://kdjayakody.github.io/KDTranslate/)
[![Good first issues](https://img.shields.io/badge/good%20first%20issue-welcome-7057ff.svg)](https://github.com/kdjayakody/KDTranslate/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
[![New languages](https://img.shields.io/badge/new%20languages-wanted-008672.svg)](https://github.com/kdjayakody/KDTranslate/issues?q=is%3Aissue+is%3Aopen+label%3Anew-language)

**Live demo:** [https://kdjayakody.github.io/KDTranslate/](https://kdjayakody.github.io/KDTranslate/)

KDTranslate is an open-source project started in Sri Lanka by KD Jayakody ([@kdjayakody](https://github.com/kdjayakody)) and open to contributors worldwide. It translates between English and Sinhala as you type. The translation engine is written in [Blood](https://blood-lang.org) and compiled to a 248 KB WebAssembly module (89 KB gzipped), so the whole translation runs inside the browser tab.

## Features

- Translates as you type, in both directions: English to Sinhala and Sinhala to English
- Runs fully on the device. The text is never sent anywhere
- Two styles: **General** for written text, **Talkative** for the way people speak
- Translates subtitle files (`.srt`, `.vtt`) and keeps the timing
- Common everyday sentences come from a built-in grammar, in a few milliseconds
- 248 KB WebAssembly engine (89 KB gzipped) written in Blood
- Quick first result (greedy search), then a refined result (beam search, 4 candidates) after a short pause in typing
- Switches direction automatically when you type in the other script
- Swap languages, clear, and copy the translation
- Model files are saved in the browser's Cache Storage after the first visit, so later visits do not download them again
- Works on phones and desktops in recent Chrome, Edge, Firefox and Safari
- Light and dark colour schemes

The models are small, so translations contain mistakes, especially in spoken Sinhala, names and long sentences. Check anything important.

## Talkative style and subtitles

Talkative uses spoken words (ඔයා, not ඔබ) and handles short replies, exclamations and names in the middle of a sentence. The model files are the same. The engine leans the search towards spoken words, then replaces the written forms that are left.

To translate a film, press **Subtitles** or drop the file on the page. Numbers, timing, italics, speaker names and `[sounds]` stay in place, and a sentence that runs over several subtitles is translated as one. Click a line to correct it, then download the file. A full film should take around two minutes on an Apple silicon Mac.

Treat the result as a first draft. In a test on 38 film lines the engine had not been tuned on, about 20 carried the meaning well. The rest were stiff or wrong.

## How it works

| Path | What it does |
| --- | --- |
| `engine/kernels.blood` | SIMD matrix multiplication on 2-bit and 4-bit weights |
| `engine/store.blood` | Reads the model files as they arrive |
| `engine/model.blood` | The transformer: a 14-layer encoder and an 8-layer decoder |
| `engine/search.blood` | Greedy and beam search, one token per step |
| `engine/vocab.blood` | Unigram tokenizer (SentencePiece style) |
| `engine/phrases.blood` | Two-way grammar for everyday sentences; Sri Lankan town names |
| `engine/phrases_data.blood` | The sentences and words it knows. Add new ones here |
| `engine/talk.blood` | Talkative style: spoken words, sentences cut at commas |
| `engine/talk_data.blood` | Its word lists and film sentences. Add new ones here |
| `engine/text.blood` | Splits sentences; keeps emoji and unknown letters as they are |
| `engine/lib.blood` | The engine: works in small steps and remembers finished sentences |
| `engine/wasm.blood` | The functions JavaScript calls |
| `web/worker.js` | Downloads the models and runs the engine off the main thread |
| `web/subtitles.js` | Reads and writes subtitle files |
| `web/index.html` | The page |
| `web/models/` | Model packs from [tinytranslate](https://github.com/dkaraush/tinytranslate) |
| [`docs/pack-format.md`](./docs/pack-format.md) | `TTPACK03` model pack binary format, tensor names, and per-direction packs |
| `scripts/smoke.mjs` | Loads the engine in Node and checks both directions translate |

Each keystroke starts a quick pass (greedy). After a short pause a careful pass (beam 4) replaces it. A new keystroke cancels either one.

The models are a one-time download: about 47 MB for one direction, 61 MB for both. They are split into packs: a shared core, plus embeddings, an encoder and a decoder for each language.

## Run

```sh
python3 -m http.server 8766 --bind 127.0.0.1 --directory web
```

Then open <http://localhost:8766>. Any static host works: upload the `web` folder. Nothing needs special headers.

## Build and test

```sh
./build.sh                 # writes web/ensi.wasm; needs blood, clang and wasm-ld
cd engine && blood test && blood check && blood lint
node --test web/subtitles.test.mjs
node scripts/smoke.mjs web # checks English to Sinhala and Sinhala to English in Node
```

Built with Blood 0.0.28, which is pre-alpha: newer releases may need changes. See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup.

## Using the engine from JavaScript

`web/worker.js` is a complete client. The calls are:

| Call | Result |
| --- | --- |
| `ensi_new()` | engine handle (a BigInt), 0 if out of memory |
| `ensi_feed(h, ptr, len)` | 1 file complete, 0 needs more, -2 bad file |
| `ensi_begin(h, from, style, width, ptr, len)` | 0 started, -1 bad input, -3 model not loaded |
| `ensi_step(h)` | 1 more to do, 0 done |
| `ensi_output(h, ptr, len)` | length of the translation so far |
| `ensi_free(h)` | releases the engine |

`from` is 0 for English to Sinhala and 1 for Sinhala to English. `style` is 0 for General and 1 for Talkative. `width` is 1 to 4. Call `__wasm_call_ctors()` once first. After a trap, throw the instance away.

## Add your language

Right now KDTranslate only translates English ⇄ Sinhala. The model family it uses, [tinytranslate](https://github.com/dkaraush/tinytranslate), publishes packs for 82 languages, including Tamil, Hindi, Bengali, Japanese, Korean, Chinese, Arabic, French, Spanish and German. The engine does not load those packs yet: it currently accepts only the English and Sinhala packs, and the page only knows those two languages.

If you speak another language and would like to see it here, you are welcome to help. Pick a language from the [new-language issues](https://github.com/kdjayakody/KDTranslate/issues?q=is%3Aissue+is%3Aopen+label%3Anew-language), comment on it so others know you are working on it, and follow the guide in [CONTRIBUTING.md](./CONTRIBUTING.md#adding-a-new-language). Native speakers are especially helpful for judging translation quality.

## Roadmap

- More languages, starting with Tamil and other languages used in Sri Lanka and South Asia
- A language picker once more than one pair is available
- Sentence splitting for scripts that do not put spaces between sentences
- An installable offline app (PWA) that also caches the page and the engine
- Browser tests for the page
- Accessibility improvements for keyboard and screen reader users

## Contribute

Start with the [good first issue](https://github.com/kdjayakody/KDTranslate/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) list, then read [CONTRIBUTING.md](./CONTRIBUTING.md). Please follow the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Support the project

If KDTranslate is useful to you, you can support its development through [GitHub Sponsors](https://github.com/sponsors/kdjayakody). Starring the repository and reporting issues also helps.

## License

Copyright 2026 KD Jayakody. Licensed under the [Apache License 2.0](./LICENSE): you may use, change and share it, also commercially, if you keep the license and the [NOTICE](./NOTICE).

The model files in `web/models` are from [tinytranslate](https://github.com/dkaraush/tinytranslate) (Apache-2.0).
