// fast-diff: the entry driver for "Diff two texts faster, 27 November 2026".
//
// The harness runs `node /bot/main.ts` (Node 22) in a fresh container with no
// network, a read-only /bot and /input, a writable /output, one CPU and a
// 10-second wall budget. This program reads the case list from the input
// directory, answers every case alone with run() from solve.js, and writes the
// answers, one per case and in the cases' order, to the output directory.
//
// Nothing here is timed work: the speed lives in solve.js. This file only
// moves bytes — read the cases, map each input through run, write the JSON
// array — so the harness's CPU clock measures the diff, not the driver.
// Deterministic throughout: the same cases file always produces the same
// answers file, byte for byte, since run() itself is deterministic and the
// cases are answered in file order with nothing shared between them.
//
// Outside a container, MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR stand in for
// /input and /output, which is how the entry is graded locally.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// Keep V8's incremental marking off for the whole run, set before solve.js is
// imported so its work runs under it too; the house baseline runs this way,
// and the rules let an entry tune V8's flags the same way.
setFlagsFromString('--no-incremental-marking');

/** solve.js, loaded by its URL, typed by the contract it keeps: run(input) returns makefun-diff's answer. */
const { run } = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => unknown;
};

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** One case as the harness lists it: an id and the input to answer. */
interface Case {
  id: string;
  input: unknown;
}

const cases = JSON.parse(readFileSync(join(INPUT_DIR, 'cases.json'), 'utf8')) as Case[];
const answers = cases.map((c) => run(c.input));
mkdirSync(OUTPUT_DIR, { recursive: true });
writeFileSync(join(OUTPUT_DIR, 'answers.json'), JSON.stringify(answers));
