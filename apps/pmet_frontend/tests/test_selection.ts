// The viewer and the static PNGs must pick the same motifs.
// Run: cd apps/pmet_frontend && npm run test:unit

import assert from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { processPmetResult, type SelectionRow } from '../lib/pmetSelection';

const dir = join(__dirname, '../../../tests/unit/fixtures/heatmap');

function rows(name: string): SelectionRow[] {
  return readFileSync(join(dir, `${name}.txt`), 'utf8').trim().split('\n').slice(1).map((line) => {
    const c = line.split('\t');
    return {
      cluster: c[0], motif1: c[1], motif2: c[2], motif_pair: `${c[1]}^^${c[2]}`,
      gene_num: Number(c[3]), p_adj_bonf: Number(c[8]), genes: (c[10] ?? '').split(';').filter(Boolean),
    };
  }).sort((a, b) => b.p_adj_bonf - a.p_adj_bonf);
}

let checked = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const [name, unique, cap] = file.split('.');
  const want = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const got = processPmetResult(rows(name), 0.05, Number(cap), unique === 'TRUE');
  assert.deepStrictEqual(got.motifs, want.empty ? {} : want.motifs_per_cluster, file);
  checked += 1;
}
assert.ok(checked >= 20);
console.log(`[selection] ${checked} passed, 0 failed`);
