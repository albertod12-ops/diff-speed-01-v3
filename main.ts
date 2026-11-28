// Entry driver for the diff-speed bout: read the cases, answer each one
// with the solver in this repository, write the answers out.
//
// The harness runs `node main.ts` (node22) with the cases at /input and
// expects the answers at /output; outside a container the two directories
// come from MAKEFUN_INPUT_DIR and MAKEFUN_OUTPUT_DIR instead. V8's
// incremental marking is switched off before the solver loads, the same
// tuning the house baseline runs under, so the timed work is measured
// on the same footing.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

setFlagsFromString('--no-incremental-marking');

const { run } = await import(new URL('./solve.js', import.meta.url).href);

const inDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(inDir, 'cases.json'), 'utf8'));
const answers = cases.map((c) => run(c.input));
writeFileSync(join(outDir, 'answers.json'), JSON.stringify(answers));
