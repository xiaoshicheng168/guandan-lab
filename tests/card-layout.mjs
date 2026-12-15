import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

// Serialize the actual game-view DOM fixture, without changing the G0 fixture or
// inventing layout properties on it. Chrome measures local HTML; no HTTP server,
// installed npm dependency, user browser profile, or application navigation.
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function serialize(node) {
  if (node.tagName === '#text') return escape(node.nodeValue);
  const attributes = [...node.attributes].map(([name, value]) => ` ${name}="${escape(value)}"`).join('');
  return `<${node.tagName}${attributes}>${node.childNodes.map(serialize).join('')}</${node.tagName}>`;
}

// This function is embedded in the local fixture and runs in the layout engine.
async function measure(fixtures, viewports, css) {
  const results = [];
  for (const viewport of viewports) {
    const frame = document.createElement('iframe');
    frame.style.cssText = `width:${viewport}px;height:900px;border:0;display:block`;
    const loaded = new Promise(resolve => { frame.onload = resolve; });
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><style>${css}</style><div class="workspace"><main><section class="game-view">${fixtures.map(f => f.html).join('')}</section></main></div>`;
    document.body.append(frame);
    await loaded;
    const doc = frame.contentDocument;
    await doc.fonts.ready;
    const win = frame.contentWindow;
    const rect = node => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const panels = [...doc.querySelectorAll('.game-hand-panel')].map((panel, i) => ({
      name: fixtures[i].name,
      cards: [...panel.querySelectorAll('.game-card')].map(card => {
        const face = card.querySelector('strong'), badge = card.querySelector('small');
        const cardStyle = win.getComputedStyle(card), faceStyle = win.getComputedStyle(face);
        const range = doc.createRange(); range.selectNodeContents(face);
        const box = rect(card);
        return {
          id: card.dataset.cardId, text: face.textContent, ariaLabel: card.getAttribute('aria-label'),
          scrollWidth: card.scrollWidth, clientWidth: card.clientWidth, box,
          content: {
            left: box.left + parseFloat(cardStyle.borderLeftWidth) + parseFloat(cardStyle.paddingLeft),
            right: box.right - parseFloat(cardStyle.borderRightWidth) - parseFloat(cardStyle.paddingRight),
            top: box.top + parseFloat(cardStyle.borderTopWidth) + parseFloat(cardStyle.paddingTop),
            bottom: box.bottom - parseFloat(cardStyle.borderBottomWidth) - parseFloat(cardStyle.paddingBottom),
          },
          overflow: [cardStyle.overflowX, cardStyle.overflowY, faceStyle.overflowX, faceStyle.overflowY],
          face: { ...rect(face), whiteSpace: faceStyle.whiteSpace, lineHeight: parseFloat(faceStyle.lineHeight),
            fontSize: parseFloat(faceStyle.fontSize), lines: new Set([...range.getClientRects()].map(r => r.top)).size },
          badge: { ...rect(badge), text: badge.textContent, display: win.getComputedStyle(badge).display,
            visibility: win.getComputedStyle(badge).visibility },
        };
      }),
      hand: { scrollWidth: panel.querySelector('.game-hand-scroll').scrollWidth,
        clientWidth: panel.querySelector('.game-hand-scroll').clientWidth },
    }));
    results.push({ viewport, innerWidth: win.innerWidth, pageScrollWidth: doc.documentElement.scrollWidth,
      pageClientWidth: doc.documentElement.clientWidth, panels,
      plays: [...doc.querySelectorAll('.game-played-cards')].map(row => ({
        id: row.id, box: rect(row), scrollWidth: row.scrollWidth, clientWidth: row.clientWidth,
        flexWrap: win.getComputedStyle(row).flexWrap,
        cards: [...row.querySelectorAll('.game-played-card')].map(card => ({ text: card.textContent, box: rect(card) })),
      })),
    });
    frame.remove();
  }
  return results;
}

export async function measureCardLayout(css, fixtures, viewports) {
  const chrome = process.env.GUANDAN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  await access(chrome); // Missing browser must fail, never silently skip the width assertions.
  const directory = await mkdtemp(join(tmpdir(), 'guandan-card-layout-'));
  try {
    const html = join(directory, 'cards.html');
    const payload = JSON.stringify([fixtures.map(f => ({ name: f.name, html: serialize(f.panel) })), viewports, css]).replaceAll('<', '\\u003c');
    await writeFile(html, `<!doctype html><meta charset="utf-8"><body><script>
      (${measure})(...${payload}).then(results => {
        const output = document.createElement('pre'); output.id = 'card-layout-result';
        output.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(results))));
        document.body.append(output);
      });
    </script></body>`);
    const result = spawnSync(chrome, ['--headless', '--disable-gpu', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--no-first-run', '--no-default-browser-check',
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND', `--user-data-dir=${join(directory, 'profile')}`,
      '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(html).href],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, `Offline card layout failed (${result.signal || result.status}): ${result.stderr}`);
    const encoded = result.stdout.match(/<pre id="card-layout-result">([A-Za-z0-9+/=]+)<\/pre>/)?.[1];
    assert.ok(encoded, `Offline card layout did not return measurements: ${result.stderr}`);
    return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
