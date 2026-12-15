import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function serialize(node) {
  if (node.tagName === '#text') return escape(node.nodeValue);
  const attrs = [...node.attributes].map(([key, value]) => ` ${key}="${escape(value)}"`).join('');
  return `<${node.tagName}${attrs}${node.hidden ? ' hidden' : ''}>${node.childNodes.map(serialize).join('')}</${node.tagName}>`;
}
async function measure(html, viewports) {
  const results = [];
  for (const viewport of viewports) {
    const frame = document.createElement('iframe');
    frame.style.cssText = `width:${viewport}px;height:900px;border:0;display:block`;
    const ready = new Promise(resolve => { frame.onload = resolve; });
    frame.srcdoc = html; document.body.append(frame); await ready;
    const doc = frame.contentDocument; await doc.fonts.ready;
    for (const detail of doc.querySelectorAll('details')) detail.open = true;
    const rect = n => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
    results.push({ viewport, innerWidth: frame.contentWindow.innerWidth, pageScrollWidth: doc.documentElement.scrollWidth, pageClientWidth: doc.documentElement.clientWidth,
      decisionCount: doc.querySelectorAll('.review-decision').length,
      boxes: [...doc.querySelectorAll('.review-decision, .review-choice, .review-move, .game-played-cards, .game-played-card, #review-match, .review-controls .button, .main-nav')]
        .map(n => ({ class: n.className, ...rect(n), scrollWidth: n.scrollWidth, clientWidth: n.clientWidth })),
      columns: frame.contentWindow.getComputedStyle(doc.querySelector('.review-choices')).gridTemplateColumns,
    });
    frame.remove();
  }
  return results;
}
export async function measureReviewLayout(index, css, host) {
  const html = index.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]+>/g, '')
    .replace('</head>', `<style>${css}</style></head>`).replace('id="rules-view"', 'id="rules-view" hidden')
    .replace(/<section id="review-view"[^>]*><\/section>/, serialize(host));
  const chrome = process.env.GUANDAN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  await access(chrome);
  const directory = await mkdtemp(join(tmpdir(), 'guandan-review-layout-'));
  try {
    const path = join(directory, 'review.html');
    const payload = JSON.stringify([html, [320, 375, 1100]]).replaceAll('<', '\\u003c');
    await writeFile(path, `<!doctype html><meta charset="utf-8"><body><script>
      (${measure})(...${payload}).then(results => {
        const output = document.createElement('pre'); output.id = 'review-layout-result';
        output.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(results)))); document.body.append(output);
      });
    </script></body>`);
    const r = spawnSync(chrome, ['--headless', '--disable-gpu', '--disable-background-networking', '--disable-component-update',
      '--disable-sync', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
      `--user-data-dir=${join(directory, 'profile')}`, '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(path).href],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(r.status, 0, `Offline review layout (${r.signal || r.status}): ${r.error || r.stderr}`);
    const encoded = r.stdout.match(/<pre id="review-layout-result">([A-Za-z0-9+/=]+)<\/pre>/)?.[1];
    assert.ok(encoded, r.stderr);
    return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } finally { await rm(directory, { recursive: true, force: true }); }
}
