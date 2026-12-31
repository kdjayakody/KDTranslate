# Contributing to KDTranslate

Thanks for helping build private, on-device translation. First-time contributors are welcome, and people who want to add a new language are especially welcome.

## Quick start

1. Fork the repository on GitHub.
2. Clone your fork:

```bash
git clone https://github.com/<your-username>/KDTranslate.git
cd KDTranslate
```

3. Serve the page:

```bash
python3 -m http.server 8766 --bind 127.0.0.1 --directory web
```

Then open <http://localhost:8766>. The committed `web/ensi.wasm` is enough to run the page. You only need the Blood toolchain if you change the engine.

## Build the engine

The engine is written in [Blood](https://blood-lang.org). The project is built with Blood 0.0.28, which is pre-alpha, so newer releases may need changes.

```bash
curl -fsSL https://blood-lang.org/install.sh | sh -s -- --version 0.0.28
export PATH="$HOME/.blood/bin:$PATH"
```

Blood also needs Clang 16 or newer and `wasm-ld`:

```bash
sudo apt install clang lld     # Debian/Ubuntu
```

Then build and test:

```bash
./build.sh                                  # writes web/ensi.wasm
cd engine && blood test && blood check && blood lint
node scripts/smoke.mjs web                  # Node 22+: translates in both directions
```

If you change the engine, commit the rebuilt `web/ensi.wasm` together with the source change.

## Test the page in Chromium

With Node 22+, install the browser test dependencies and Chromium, then run the
page test:

```sh
npm ci
npx playwright install chromium
npm run test:browser
```

## Project layout

- `engine/`: the translation engine in Blood (kernels, model reader, transformer, search, tokenizer, text handling, WebAssembly exports)
- `engine/*_tests.blood`: engine tests run by `blood test`
- `web/index.html`: the page
- `web/worker.js`: downloads model packs, caches them, and runs the engine in a worker
- `web/models/`: tinytranslate model packs (Apache-2.0)
- `scripts/smoke.mjs`: end-to-end check of both directions in Node

## Adding a new language

The model family used here, [tinytranslate](https://github.com/dkaraush/tinytranslate), publishes packs for 82 languages. Each language has three packs: `<code>.ttpack.gz` (embeddings), `<code>_in.ttpack.gz` (encoder) and `<code>_out.ttpack.gz` (decoder). The shared `core.ttpack.gz` is the same for every language.

Today the engine and the page are fixed to English and Sinhala:

- `engine/store.blood`: `Owner` only has `English`, `Sinhala` and `Shared`, and the pack reader rejects a pack whose language code is not `en` or `si`. The tensor table holds three owners (two languages plus shared).
- `engine/wasm.blood`: `from` is 0 for English to Sinhala and 1 for Sinhala to English.
- `engine/lib.blood`: `other()` always maps English to Sinhala and back, and the cache key uses `e` or `s`.
- `engine/text.blood`: sentence splitting ends a sentence at `. ! ? …` followed by a space, and long sentences are cut at a space. Scripts that do not use spaces between sentences (for example Japanese, Chinese, Thai, Khmer, Lao and Burmese) need extra sentence-end marks such as `。`, `！`, `？` and `।`/`॥`.
- `web/worker.js`: `SIZES` and `NEEDS` list the English and Sinhala packs, and `from` is 0 or 1.
- `web/index.html`: `LANG` lists English and Sinhala, and the automatic direction switch looks for Sinhala and Latin letters.

A good way to add a language:

1. Comment on the language's issue (or open one with the new language template) so work is not duplicated.
2. Decide the pairs. Most languages are most useful with English, and some with Sinhala (for example Tamil ⇄ Sinhala).
3. Download the language's three packs from tinytranslate and add them to `web/models/`. Keep the tinytranslate license file in that folder.
4. Generalise the engine so a language is identified by its code instead of the fixed `English`/`Sinhala` owners, and accept that language's packs.
5. Extend the JavaScript API and the worker so a direction names its source and target language, and load only the packs that direction needs.
6. Add the language to the page, with its own name in its own script, the right `lang` attribute, and script detection if automatic switching should work for it.
7. If the language does not separate sentences with spaces, update sentence splitting in `engine/text.blood` and add tests.
8. Add tests, run `blood test`, `blood check`, `blood lint` and `node scripts/smoke.mjs web`, and check the page in a browser.
9. In the pull request, include a few example sentences in both directions with screenshots, and say how good the translations look to a native speaker.

Smaller first steps are welcome too, for example making `Owner` data-driven, or adding sentence-end marks for one script.

## Find something to work on

- Browse [good first issues](https://github.com/kdjayakody/KDTranslate/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
- Browse [new language issues](https://github.com/kdjayakody/KDTranslate/issues?q=is%3Aissue+is%3Aopen+label%3Anew-language)
- Comment on an issue before starting so work is not duplicated

## Pull request checklist

- [ ] The change is focused and described in plain language
- [ ] `./build.sh` succeeds if the engine changed, and the rebuilt `web/ensi.wasm` is committed
- [ ] `blood test`, `blood check` and `blood lint` pass
- [ ] `node scripts/smoke.mjs web` passes
- [ ] `npm run test:browser` passes
- [ ] The page still translates in both directions
- [ ] Text still stays on the user's device (no uploads, no translation APIs)
- [ ] Model attribution to tinytranslate is kept

## Code of conduct

Please follow [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).
