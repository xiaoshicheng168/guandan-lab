import assert from 'node:assert/strict';

// Static geometry for this stylesheet's block/grid/scroll containment. This is
// intentionally not a browser renderer: no font shaping or visual claim.
export function cascade(css, viewport) {
  const rules = [];
  function parse(source) {
    let cursor = 0;
    while (cursor < source.length) {
      const open = source.indexOf('{', cursor);
      if (open < 0) break;
      const selector = source.slice(cursor, open).trim();
      let depth = 1, end = open + 1;
      while (depth && end < source.length) {
        if (source[end] === '{') depth += 1;
        if (source[end] === '}') depth -= 1;
        end += 1;
      }
      assert.equal(depth, 0, 'CSS block must close');
      const body = source.slice(open + 1, end - 1);
      if (selector.startsWith('@media')) {
        const max = selector.match(/max-width:\s*(\d+)px/);
        if (max && viewport <= Number(max[1])) parse(body);
      } else if (!selector.startsWith('@')) {
        const declarations = Object.fromEntries(body.split(';').filter(s => s.includes(':')).map(s => {
          const colon = s.indexOf(':'); return [s.slice(0, colon).trim(), s.slice(colon + 1).trim()];
        }));
        rules.push({ selectors: selector.split(',').map(s => s.trim()), declarations });
      }
      cursor = end;
    }
  }
  parse(css.replace(/\/\*[\s\S]*?\*\//g, ''));
  return (...selectors) => Object.assign({}, ...rules.filter(r => r.selectors.some(s => selectors.includes(s))).map(r => r.declarations));
}
const px = s => { assert.match(s, /^-?\d+(?:\.\d+)?(?:px)?$/); return Number.parseFloat(s); };
function horizontalPadding(style) {
  const v = (style.padding || '0').split(/\s+/).map(px);
  const left = v.length === 4 ? v[3] : v[1] ?? v[0];
  const right = v[1] ?? v[0];
  return left + right;
}

export function checkMobileGeometry(css, viewport, cardCount) {
  const s = cascade(css, viewport);
  assert.equal(s('*')['box-sizing'], 'border-box');
  assert.equal(s('body').margin, '0');
  assert.equal(px(s('.workspace')['margin-left']), 0);
  const main = s('main');
  const mainWidth = Math.min(viewport, px(main['max-width']));
  const contentWidth = mainWidth - horizontalPadding(main);
  const panel = s('.panel');
  const panelBorder = px(panel.border.split(' ')[0]);
  const handViewport = contentWidth - horizontalPadding(panel) - 2 * panelBorder;
  assert.ok(handViewport > 0 && handViewport < viewport);
  const containment = s('.game-view', '.game-view > *', '.game-hand-panel > *');
  assert.equal(containment['min-width'], '0');
  assert.equal(containment['max-width'], '100%');
  const scroll = s('.game-hand-scroll');
  assert.equal(scroll.width, '100%');
  assert.equal(scroll['min-width'], '0');
  assert.equal(scroll['max-width'], '100%');
  assert.equal(scroll['overflow-x'], 'auto');
  assert.equal(horizontalPadding(scroll), 0);
  const grid = s('.game-hand');
  assert.equal(grid.display, 'grid');
  assert.equal(grid['grid-auto-flow'], 'column');
  assert.equal(grid.width, 'max-content');
  const rows = grid['grid-template-rows'].match(/^repeat\((\d+), (\d+)px\)$/);
  assert.ok(rows);
  assert.equal(Number(rows[1]), 2);
  const columns = Math.ceil(cardCount / Number(rows[1]));
  const cardWidth = px(grid['grid-auto-columns']);
  const cardHeight = Number(rows[2]);
  const gap = px(grid.gap);
  assert.equal(px(s('.game-card').width), cardWidth);
  assert.equal(px(s('.game-card').height), cardHeight);
  const trackWidth = columns * cardWidth + (columns - 1) * gap + horizontalPadding(grid);
  assert.ok(trackWidth > handViewport, '27 cards must actually have horizontal scrolling');
  assert.ok(cardWidth <= handViewport);
  const pageRight = (mainWidth - contentWidth) / 2 + horizontalPadding(panel) / 2 + panelBorder + handViewport;
  assert.ok(pageRight <= viewport, 'scroll container must not overflow the viewport');
  const table = s('.game-table');
  assert.equal(table['grid-template-columns'], 'repeat(3, minmax(0, 1fr))');
  const seatWidth = (contentWidth - horizontalPadding(table) - 2 * px(table.gap)) / 3;
  assert.ok(seatWidth > 0);
  assert.equal(s('.game-seat')['min-width'], '0');
  assert.equal(s('.game-center')['min-width'], '0');
  assert.equal(s('.main-nav')['flex-wrap'], 'wrap');
  assert.equal(s('.main-nav')['max-width'], '100%');
  assert.equal(s('.game-actions')['flex-wrap'], 'wrap');
  assert.equal(s('.game-declaration select').width, '100%');
  assert.equal(s('body')['overflow-wrap'], 'anywhere');
  assert.doesNotMatch(css, /overflow-x:\s*(?:hidden|clip)/);
  return { viewport, contentWidth, handViewport, handTrackWidth: trackWidth, rows: 2, columns,
    cardWidth, cardHeight, seatWidth: Number(seatWidth.toFixed(2)), pageRight, pageOverflow: 0,
    method: 'CSS cascade + border-box arithmetic + explicit grid/scroll containment; not browser layout' };
}
