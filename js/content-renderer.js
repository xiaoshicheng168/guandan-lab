// Only the Markdown subset present in the approved TASK is supported.
// All text uses text nodes; content is never interpreted as HTML.
export function element(tag, attributes = {}, text = null) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (text !== null) node.textContent = text;
  return node;
}

export function appendInline(node, markdown) {
  const parts = markdown.split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (part.startsWith('**') && part.endsWith('**')) {
      node.append(element('strong', {}, part.slice(2, -2)));
    } else {
      node.append(document.createTextNode(part));
    }
  }
  return node;
}

export function parseBlocks(markdown) {
  const blocks = [];
  const lines = markdown.split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === '') { index += 1; continue; }
    if (line.startsWith('|')) {
      const rows = [];
      while (index < lines.length && lines[index].startsWith('|')) {
        const cells = lines[index].slice(1, -1).split('|').map(cell => cell.trim());
        if (!cells.every(cell => /^:?-+:?$/.test(cell))) rows.push(cells);
        index += 1;
      }
      blocks.push({ type: 'table', rows });
    } else if (/^\s*- /.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*- /.test(lines[index])) {
        const match = lines[index].match(/^(\s*)- (.*)$/);
        const item = { text: match[2], children: [] };
        if (match[1].length > 0 && items.length > 0) items.at(-1).children.push(item);
        else items.push(item);
        index += 1;
      }
      blocks.push({ type: 'list', items });
    } else if (line.startsWith('> ')) {
      blocks.push({ type: 'quote', text: line.slice(2) });
      index += 1;
    } else {
      blocks.push({ type: 'paragraph', text: line });
      index += 1;
    }
  }
  return blocks;
}

function renderList(items) {
  const list = element('ul');
  for (const item of items) {
    const li = appendInline(element('li'), item.text);
    if (item.children.length) li.append(renderList(item.children));
    list.append(li);
  }
  return list;
}

export function renderMarkdown(markdown) {
  const fragment = document.createDocumentFragment();
  for (const block of parseBlocks(markdown)) {
    if (block.type === 'list') fragment.append(renderList(block.items));
    else if (block.type === 'table') {
      const table = element('table', { class: 'rule-table', 'aria-label': '十种牌型' });
      const head = element('thead');
      const body = element('tbody');
      block.rows.forEach((cells, index) => {
        const row = element('tr');
        for (const cell of cells) row.append(appendInline(element(index === 0 ? 'th' : 'td', index === 0 ? { scope: 'col' } : {}), cell));
        (index === 0 ? head : body).append(row);
      });
      table.append(head, body);
      fragment.append(table);
    } else if (block.type === 'quote') {
      const quote = element('blockquote');
      quote.append(appendInline(element('p'), block.text));
      fragment.append(quote);
    } else fragment.append(appendInline(element('p'), block.text));
  }
  return fragment;
}
