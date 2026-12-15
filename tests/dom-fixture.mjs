// Minimal in-memory DOM for text and event-handler tests. No layout engine,
// browser, network connection, or claim of visual acceptance is involved.
class FixtureNode {
  constructor(tagName, value = '') {
    this.tagName = tagName;
    this.nodeValue = value;
    this.childNodes = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.hidden = false;
    this.parentNode = null;
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get textContent() {
    return this.tagName === '#text' ? this.nodeValue : this.childNodes.map(node => node.textContent).join('');
  }
  set textContent(value) {
    this.replaceChildren(new FixtureNode('#text', String(value)));
  }
  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === 'string') node = new FixtureNode('#text', node);
      if (node.tagName === '#fragment') {
        this.append(...node.childNodes.slice());
        continue;
      }
      if (node.parentNode) node.parentNode.childNodes = node.parentNode.childNodes.filter(child => child !== node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatch(type) {
    const event = { target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of this.listeners.get(type) || []) listener(event);
    return event;
  }
  focus() { this.focused = true; }
}

export function findAll(root, predicate) {
  const matches = [];
  function visit(node) {
    if (predicate(node)) matches.push(node);
    node.childNodes.forEach(visit);
  }
  visit(root);
  return matches;
}

export function tag(root, name) { return findAll(root, node => node.tagName === name); }
export function byId(root, id) { return findAll(root, node => node.getAttribute('id') === id)[0]; }

export function installDocument() {
  const root = new FixtureNode('body');
  globalThis.document = {
    createElement: name => new FixtureNode(name),
    createTextNode: value => new FixtureNode('#text', value),
    createDocumentFragment: () => new FixtureNode('#fragment'),
    getElementById: id => byId(root, id),
  };
  for (const id of ['chapter-nav', 'lesson', 'sources', 'progress-summary', 'quiz-progress', 'storage-status']) {
    const node = new FixtureNode('div');
    node.setAttribute('id', id);
    root.append(node);
  }
  return root;
}

export function memoryStorage() {
  const values = new Map();
  return {
    values,
    writes: [],
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); this.writes.push({ key, value }); },
  };
}
