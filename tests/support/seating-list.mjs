// The seating's browser checks, as a list in the run's log and summary: every control that was pressed
// and every scenario, and what came of it (tests/support/seating.ts writes test-results/seating/*.json).
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';

const DIR = 'test-results/seating';
let files = [];
try {
  files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
} catch {
  console.log('No list: the checks did not run.');
}
for (const file of files.sort()) {
  const rows = JSON.parse(readFileSync(`${DIR}/${file}`, 'utf8'));
  // (a test that ran again: its last word)
  const last = new Map(rows.map((r) => [`${r.test}|${r.area}|${r.control}`, r]));
  const list = [...last.values()];
  const failed = list.filter((r) => r.result !== 'ok');
  const title = `${file.replace('.json', '')}: ${list.length - failed.length} of ${list.length} ok`;
  console.log(`\n### ${title}`);
  for (const r of list)
    console.log(`${r.result.padEnd(6)} ${r.area} · ${r.control}${r.note ? ` — ${r.note}` : ''}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### ${title}\n\n| | area | control | note |\n|---|---|---|---|\n${list
        .map((r) =>
          [r.result === 'ok' ? '✓' : '✗', r.area, r.control, r.note]
            .map((x) => String(x).replaceAll('|', '/').replaceAll('\n', ' '))
            .join(' | '),
        )
        .map((l) => `| ${l} |`)
        .join('\n')}\n\n`,
    );
}
