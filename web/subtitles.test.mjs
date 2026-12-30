// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 KD Jayakody
// Run with `node --test web/subtitles.test.mjs`.
import test from "node:test";
import assert from "node:assert/strict";
import { decode, parse, plan, place, cueText, format } from "./subtitles.js";

/** Translate a file with `say` in place of the engine. */
function run(text, say) {
  const file = parse(text);
  const units = plan(file);
  for (const u of units) place(u, say(u.text));
  return { units: units.map((u) => u.text), out: format(file, cueText).replace(/^\uFEFF/, "") };
}
const same = (t) => t;

const SRT = `1
00:00:01,000 --> 00:00:02,500
{\\an8}<i>Where are you going?</i>

2
00:00:03,000 --> 00:00:04,000
- Home.
- Now?

3
00:00:05,000 --> 00:00:06,000
I told him that

4
00:00:06,100 --> 00:00:08,000
we would be late.

5
00:00:09,000 --> 00:00:10,000
[DOOR OPENS]

6
00:00:11,000 --> 00:00:12,000
JOHN: Run!

7
00:00:13,000 --> 00:00:14,000
♪ La la ♪
`;

test("a file with nothing changed comes back the same", () => {
  assert.equal(run(SRT.replace("[DOOR OPENS]", "[Door opens]"), same).out, SRT.replace("[DOOR OPENS]", "[Door opens]"));
});

test("speakers are separate and a sentence is whole across cues", () => {
  assert.deepEqual(run(SRT, same).units, ["Where are you going?", "Home.", "Now?", "I told him that we would be late.", "Door opens", "Run!", "La la"]);
});

test("a joined sentence is spread over its cues", () => {
  const { out } = run(SRT, (t) => (t.startsWith("I told") ? "අපි පරක්කු වෙනවා කියලා මම එයාට කිව්වා." : t));
  assert.match(out, /05,000 --> 00:00:06,000\nඅපි [^\n]+\n\n4\n00:00:06,100 --> 00:00:08,000\n[^\n]+කිව්වා\./);
});

test("line ends, notes and cue settings of a .vtt survive", () => {
  const vtt = "WEBVTT\r\n\r\nNOTE hello\r\n\r\n00:01.000 --> 00:02.000 align:start\r\nHi there.\r\n\r\nSTYLE\r\n::cue {}\r\n";
  assert.equal(run(vtt, () => "ආයුබෝවන්").out, vtt.replace("Hi there.", "ආයුබෝවන්"));
});

test("an empty line inside a cue does not end it", () => {
  const odd = "1\n00:00:01,000 --> 00:00:02,000\nOne\n\ntwo.\n\n2\n00:00:03,000 --> 00:00:04,000\n1984\n";
  const { units, out } = run(odd, same);
  assert.deepEqual(units, ["One two."]);
  assert.match(out, /1984/);
});

test("long cues get two lines", () => {
  const { out } = run("1\n00:00:01,000 --> 00:00:02,000\nx\n", () => "one two three four five six seven eight nine ten eleven twelve");
  assert.equal(out.split("\n").length, 5);
});

test("old encodings are read", () => {
  assert.equal(decode(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), "café");
  assert.equal(decode(new Uint8Array([0xff, 0xfe, 0x41, 0])).replace("\uFEFF", ""), "A");
});

test("text that is no subtitle file has no cues", () => {
  assert.equal(parse("hello\n\nworld").cues.length, 0);
});
