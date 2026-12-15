import { writeFile } from 'node:fs/promises';

export async function runTests(stage, tests, details = {}) {
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const results = [];
  for (const [name, run] of tests) {
    try { await run(); results.push({ name, passed: true }); console.log(`✓ ${name}`); }
    catch (error) { results.push({ name, passed: false, error: error.stack }); console.error(`✗ ${name}\n${error.stack}`); }
  }
  const passedCount = results.filter(r => r.passed).length;
  const report = { task: `GUANDAN-${stage.toUpperCase()}`, startedAt, completedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started), passed: passedCount === tests.length,
    passedCount, total: tests.length, httpServerStarted: false, browserLayoutVerified: false, ...details, results };
  await writeFile(new URL(`../evidence/${stage}-results.json`, import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\n${report.passed ? 'PASS' : 'FAIL'} ${passedCount}/${tests.length} · HTTP 服务未启动`);
  if (!report.passed) process.exitCode = 1;
}
