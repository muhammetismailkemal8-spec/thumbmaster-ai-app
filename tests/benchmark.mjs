// Offline only. Reads approved exports and never calls a provider.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { blindReport, humanScore, scenarios, rubric } from './quality-benchmark.ts';
const [file, dir] = process.argv.slice(2);
if (!file) console.log(JSON.stringify({ scenarios, rubric }, null, 2));
else {
  const rows = JSON.parse(readFileSync(file, 'utf8'));
  if (!dir)
    console.log(
      JSON.stringify(
        rows.map(({ id, ratings, expectedEdits, preservedEdits }) => ({
          id,
          score: humanScore(ratings),
          retention:
            expectedEdits > 0 &&
            Number.isInteger(preservedEdits) &&
            preservedEdits >= 0 &&
            preservedEdits <= expectedEdits
              ? preservedEdits / expectedEdits
              : null,
        })),
      ),
    );
  else {
    const report = blindReport(rows);
    mkdirSync(dir, { recursive: true });
    for (const [name, data] of Object.entries(report))
      writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
  }
}
