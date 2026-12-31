# TTPACK03 Model Pack Format

KDTranslate loads model weights and vocabularies from `.ttpack.gz` files in `web/models/`. Each file is gzip-compressed (or already decompressed by the HTTP server; `web/worker.js` inspects the first two bytes for the `0x1f 0x8b` gzip header) and holds a stream of little-endian records defined by `engine/store.blood`.

## Record layout

Every pack contains three sections in order:

1. **Header** (1 record)
2. **Vocabulary pieces** (`pieces` records)
3. **Tensors** (`tensors` records)

`Reader.feed` in `engine/store.blood` processes records as soon as their bytes arrive so loading streams alongside the download.

## Pack header

| Offset | Size | Field | Notes |
| --- | --- | --- | --- |
| `0` | 8 | Magic | Must be ASCII `TTPACK03`. |
| `8` | 1 | `kind` | `1` = core, `2` = encoder, `3` = decoder, `4` = embeddings. |
| `9` | 1 | `flags` | `flags & 3` must be `3`. For `kind == 4`, bit `2` (`flags & 4 != 0`) enables whitespace/marker collapse in `Vocab`. |
| `10` | 1 | `lang_len` | Byte length of the language code. |
| `11` | `lang_len` | `lang` | UTF-8 language code (e.g. `en`, `si`). Ignored when `kind == 1`; otherwise `engine/store.blood` currently accepts `en` and `si`. |
| `p = 11 + lang_len` | 16 | Shape (`4 × u32`) | Must match `[VOCAB, EMBED, MODEL, FFN]` = `[24576, 256, 640, 1600]`. |
| `p + 16` | 20 | Depth (`10 × u16`) | Must match `[14, 8, 10, 5, 10, 10, 5, 10, 512, 5]`. |
| `p + 36` | 4 | Reserved | Unused by `Reader.header`. |
| `p + 40` | 4 | `pieces` (`u32`) | Number of vocabulary piece records following the header. |
| `p + 44` | 4 | `tensors` (`u32`) | Number of tensor records following the vocabulary pieces. |

Total header size is `11 + lang_len + 48` bytes.

## Pack kinds

| `kind` | Role | Filename pattern | Owner in `Store` |
| --- | --- | --- | --- |
| `1` | Shared core layers | `core.ttpack.gz` | `Shared` |
| `2` | Language encoder | `<lang>_in.ttpack.gz` | `<lang>` |
| `3` | Language decoder | `<lang>_out.ttpack.gz` | `<lang>` |
| `4` | Embeddings and vocabulary | `<lang>.ttpack.gz` | `<lang>` |

## Vocabulary piece records

Each of the `pieces` records has the layout:

| Offset | Size | Field | Notes |
| --- | --- | --- | --- |
| `0` | 2 | `len` (`u16`) | Byte length of the token piece. |
| `2` | `len` | `piece` | UTF-8 token bytes. |
| `2 + len` | 4 | `score` (`f32`) | Unigram log-probability (little-endian IEEE 754 `f32`; non-finite values fall back to `-100.0`). |

Only embeddings packs (`kind == 4`) load vocabulary pieces into `Store.vocabs`; other pack kinds skip them.

## Tensor records

Each of the `tensors` records has the layout:

| Offset | Size | Field | Notes |
| --- | --- | --- | --- |
| `0` | 2 | `name_len` (`u16`) | Byte length of the tensor name. |
| `2` | `name_len` | `name` | UTF-8 tensor name. |
| `p = 2 + name_len` | 1 | `dtype` (`u8`) | `1` = Dense (`f16`), `3` = Nibble (4-bit), `4` = 3-bit bit-planes, `5` = Ternary (2-bit). |
| `p + 1` | 2 | Reserved | Unused by `Reader.tensor`. |
| `p + 3` | 4 | `rows` (`u32`) | Matrix rows. |
| `p + 7` | 4 | `cols` (`u32`) | Matrix columns. |
| `p + 11` | 4 | `bytes` (`u32`) | Payload byte length. |
| `p + 15` | 4 | Reserved | Unused by `Reader.tensor`. |
| `p + 19` | `bytes` | `data` | Tensor payload. |

### Payload encodings (`dtype`)

- **`dtype = 1` (Dense):** `rows × cols` little-endian `f16` values (`rows × cols × 2` bytes).
- **`dtype = 3` (Nibble):** `f16` group scales (`cells / 64 × 2` bytes, stored as all low bytes then all high bytes) followed by 4-bit biased weights packed two per byte (`cells / 2` bytes).
- **`dtype = 4` (3-bit planes):** `f16` group scales (`cells / 64 × 2` bytes, low bytes then high bytes) followed by `sign`, `low`, and `high` bit-planes (`cells / 8 × 3` bytes, expanded to 4-bit biased nibbles with scale unit `0.5`).
- **`dtype = 5` (Ternary):** 2-byte `f16` level ratio `b` (`fit_levels`), followed by `f16` group scales (`cells / 64 × 2` bytes, low bytes then high bytes) and 2-bit codes packed four per byte (`cells / 4` bytes).

Quantised matrices (`dtype` `3`, `4`, `5`) require `rows % 16 == 0` (`LANES = 16`) and `cols % 64 == 0` (`GROUP = 64`), where `cells = rows × cols`.

## Tensor naming

`find` in `engine/store.blood` maps tensor names into `Store.mats` (unrecognised tensor names are skipped):

### Language and model extras

- `token_emb.weight`
- `emb_in_proj.weight`
- `emb_out_proj.weight`
- `enc_final_norm.weight`
- `dec_final_norm.weight`
- `depth_logits`

### Layer tensors (`<group>.<layer>.<part>`)

| Group prefix | Base layer offset | Parts accepted |
| --- | --- | --- |
| `enc_layers.` | `0` | Any `<part>` below |
| `dec_layers.` | `14` (`ENC_LAYERS`) | Any `<part>` below |
| `enc_lang_norms.` | `4` (`ENC_SHARED_FROM`) | Norm index `0` (`norm1`), `1` (`norm2`), `2` (`norm3`) |
| `dec_lang_norms.` | `14` (`ENC_LAYERS`) | Norm index `0` (`norm1`), `1` (`norm2`), `2` (`norm3`) |
| `enc_lang_loras.` | `4` (`ENC_SHARED_FROM`) | `norm.weight`, `down.weight`, `up.weight` |
| `dec_lang_loras.` | `14` (`ENC_LAYERS`) | `norm.weight`, `down.weight`, `up.weight` |

Layer `<part>` names recognised by `part_named`:

- **Layer norms:** `norm1.weight`, `norm2.weight`, `norm3.weight`
- **Self-attention:** `self_attn.q_proj.weight`, `self_attn.k_proj.weight`, `self_attn.v_proj.weight`, `self_attn.o_proj.weight`, `self_attn.q_norm.weight`, `self_attn.k_norm.weight`
- **Cross-attention:** `cross_attn.q_proj.weight`, `cross_attn.k_proj.weight`, `cross_attn.v_proj.weight`, `cross_attn.o_proj.weight`, `cross_attn.q_norm.weight`, `cross_attn.k_norm.weight`
- **Feed-forward network:** `ffn.w_gate.weight`, `ffn.w_up.weight`, `ffn.w_down.weight`
- **LoRA adapters:** `norm.weight`, `down.weight`, `up.weight`

## Packs required per direction

Every translation direction needs the shared core, embeddings for both languages, the source encoder, and the target decoder (`Store.needed` in `engine/store.blood`, matching `NEEDS` in `web/worker.js`):

| `from` | Direction | `NEEDS` (`web/worker.js`) | Pack files |
| --- | --- | --- | --- |
| `0` | English → Sinhala | `["core", "en", "si", "en_in", "si_out"]` | `core.ttpack.gz`, `en.ttpack.gz`, `si.ttpack.gz`, `en_in.ttpack.gz`, `si_out.ttpack.gz` |
| `1` | Sinhala → English | `["core", "en", "si", "si_in", "en_out"]` | `core.ttpack.gz`, `en.ttpack.gz`, `si.ttpack.gz`, `si_in.ttpack.gz`, `en_out.ttpack.gz` |
