import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { setLocale } from '../../../src/app/locale-state.js';
beforeEach(() => setLocale('en'));

import { mountMinimap, objectAt, planView } from '../../../src/scene/legacy/minimap.js';
import {
  isMobilePointer,
  mountMobileGuidance,
} from '../../../src/scene/legacy/mobile-guidance.js';

class RecordingContext {
  constructor() {
    this.operations = [];
    this.fillStyle = '';
    this.strokeStyle = '';
  }

  clearRect(...args) { this.operations.push({ name: 'clearRect', args }); }
  fillRect(...args) { this.operations.push({ name: 'fillRect', args, color: this.fillStyle }); }
  strokeRect(...args) { this.operations.push({ name: 'strokeRect', args, color: this.strokeStyle }); }
  beginPath() { this.operations.push({ name: 'beginPath' }); }
  moveTo(...args) { this.operations.push({ name: 'moveTo', args }); }
  lineTo(...args) { this.operations.push({ name: 'lineTo', args }); }
  stroke() { this.operations.push({ name: 'stroke', color: this.strokeStyle }); }
  arc(...args) { this.operations.push({ name: 'arc', args }); }
  fill() { this.operations.push({ name: 'fill', color: this.fillStyle }); }
  fillText(...args) { this.operations.push({ name: 'fillText', args, color: this.fillStyle }); }
  strokeText() {}
  measureText(text) { return { width: String(text).length * 6 }; }
  rotate(...args) { this.operations.push({ name: 'rotate', args }); }
  closePath() {} save() {} restore() {} translate() {} setTransform() {}
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.attributes = {};
    this.children = [];
    this.listeners = new Map();
    this.parentNode = null;
    this.style = {};
    this.textContent = '';
    this.open = false;
    this.clientWidth = tagName === 'div' || tagName === 'dialog' ? 480 : 0;
    if (tagName === 'canvas') this.context = new RecordingContext();
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  append(...children) {
    children.forEach((child) => this.appendChild(child));
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    this.listeners.set(type, listeners.filter((candidate) => candidate !== listener));
  }

  dispatchEvent(event) {
    event.target ??= this;
    event.currentTarget = this;
    event.preventDefault ??= () => { event.defaultPrevented = true; };
    for (const listener of this.listeners.get(event.type) ?? []) listener(event);
    return !event.defaultPrevented;
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  showModal() {
    this.open = true;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent({ type: 'close' });
  }

  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }

  getContext() {
    return this.context;
  }

  getBoundingClientRect() {
    return {
      left: 100,
      top: 100,
      right: 100 + this.clientWidth,
      bottom: 520,
      width: this.clientWidth,
      height: 420,
    };
  }
}

function createDocument() {
  const document = {
    activeElement: null,
    createElement(tagName) {
      return new FakeElement(tagName, document);
    },
  };
  document.body = document.createElement('body');
  return document;
}

function descendants(root) {
  return [root, ...root.children.flatMap(descendants)];
}

function find(root, predicate) {
  return descendants(root).find(predicate);
}

function visibleText(document) {
  return descendants(document.body).map((element) => element.textContent).join(' ');
}

function createFrameScheduler() {
  let nextId = 1;
  const pending = new Map();
  const cancelled = [];
  return {
    pending,
    cancelled,
    request(callback) {
      const id = nextId;
      nextId += 1;
      pending.set(id, callback);
      return id;
    },
    cancel(id) {
      cancelled.push(id);
      pending.delete(id);
    },
    runNext(time) {
      const [id, callback] = pending.entries().next().value;
      pending.delete(id);
      callback(time);
    },
  };
}

const boundary = { min_x: -10, max_x: 10, min_z: -10, max_z: 10 };
const presets = [{ id: 'start', name: 'Start', position: '1 1.6 2', is_default: true }];
const square = (x, z, half) => [[x - half, z - half], [x + half, z - half], [x + half, z + half], [x - half, z + half]];
const plan = {
  surfaces: [{ id: 'tv', name: 'TV', flat: false, outline: [[-4, 0], [4, 0]] }, { id: 'floor', name: 'Floor', flat: true, outline: square(0, 0, 10) }],
  objects: [
    { id: 'table', name: 'Table', movement: 'fixed', category: 'furniture', outline: square(5, 5, 2) },
    { id: 'statue', name: 'Statue', movement: 'fixed', category: 'artwork', outline: square(-7, 7, 0.5) },
    { id: 'pillar', name: 'Pillar', movement: 'fixed', category: 'structure', outline: square(-7, -7, 0.5) },
    { id: 'cup', name: 'Cup', movement: 'movable', outline: square(5, 5, 0.5) },
    { id: 'scan', name: 'Room scan', movement: 'fixed', outline: square(0, 0, 9) },
  ],
  people: [{ name: 'Guest', color: '#123456', x: -5, z: -5, heading: 1 }],
  me: { x: 3, z: 4, heading: 0.5 },
};

function mountFixture() {
  const document = createDocument();
  const frames = createFrameScheduler();
  const selected = [], visited = [];
  const minimap = mountMinimap({
    presets,
    boundary,
    getPlan: () => plan,
    onSelect: (id) => selected.push(id),
    onGo: (x, z) => visited.push([x, z]),
    document,
    requestAnimationFrame: frames.request.bind(frames),
    cancelAnimationFrame: frames.cancel.bind(frames),
  });
  return { document, frames, selected, visited, ...minimap };
}

test('compact minimap opens an accessible large map without moving the visitor', () => {
  const fixture = mountFixture();
  fixture.canvas.focus();
  fixture.canvas.dispatchEvent({ type: 'click' });

  assert.equal(fixture.dialog.open, true);
  assert.deepEqual(fixture.visited, []);
  assert.equal(fixture.canvas.attributes.role, 'button');
  assert.match(fixture.canvas.attributes['aria-label'], /open.*map/i);
  assert.equal(fixture.dialog.attributes['aria-labelledby'], 'expanded-map-title');
  assert.match(fixture.dialog.style.cssText, /80vw/);
  assert.match(fixture.dialog.style.cssText, /80vh/);
});

test('map shows modes and people; the large map names displays, people and objects but not a room scan', () => {
  const fixture = mountFixture();
  fixture.canvas.dispatchEvent({ type: 'click' });
  for (const context of [fixture.canvas.context, fixture.expandedCanvas.context]) {
    const colors = context.operations.map((operation) => operation.color);
    ['#7FB2FF', '#FF6E6E', '#8B93A7', '#FFB74D', '#FFD700', '#123456', '#00E676'].forEach((color) => assert.ok(colors.includes(color), `missing ${color}`));
    assert.ok(context.operations.some(({ name, args }) => name === 'rotate' && args[0] === 0.5));
  }
  const names = (context) => context.operations.filter(({ name }) => name === 'fillText').map(({ args }) => args[0]);
  assert.deepEqual(names(fixture.canvas.context), []);
  assert.deepEqual(new Set(names(fixture.expandedCanvas.context)), new Set(['TV', 'Guest', 'You', 'Table', 'Cup', 'Statue', 'Pillar', 'Start']));
  assert.match(visibleText(fixture.document), /Linked to a real object/);
});

test('plan keeps one scale in a long room and finds the smallest object under the pointer', () => {
  const view = planView({ min_x: 0, max_x: 20, min_z: 0, max_z: 5 }, 212, 212);
  const [a, b] = [view.toScreen(0, 0), view.toScreen(1, 1)];
  assert.equal(b.x - a.x, b.y - a.y);
  assert.deepEqual(view.toWorld(a.x, a.y), { x: 0, z: 0 });
  const square20 = planView(boundary, 400, 400);
  const at = (x, z) => { const p = square20.toScreen(x, z); return objectAt(plan, square20, p.x, p.y)?.id; };
  assert.equal(at(5, 5), 'cup');
  assert.equal(at(6.5, 6.5), 'table');
  assert.equal(at(-5, 5), undefined);
  assert.equal(at(-7, 7), 'statue');
  assert.equal(at(-7, -7), undefined);
});

test('clicking the large map selects an object or goes to the floor point, then closes', () => {
  const fixture = mountFixture();
  const width = Number.parseInt(fixture.expandedCanvas.style.width || '480', 10);
  for (const [x, z] of [[5, 5], [-5, 5]]) {
    fixture.canvas.dispatchEvent({ type: 'click' });
    const size = Number.parseInt(fixture.expandedCanvas.style.width, 10) || width;
    const point = planView(boundary, size, size).toScreen(x, z);
    const rect = fixture.expandedCanvas.getBoundingClientRect();
    fixture.expandedCanvas.dispatchEvent({ type: 'click', clientX: rect.left + point.x, clientY: rect.top + point.y });
    assert.equal(fixture.dialog.open, false);
  }
  assert.deepEqual(fixture.selected, ['cup']);
  assert.deepEqual(fixture.visited.flat().map(Math.round), [-5, 5]);
});

test('large map closes from its button, backdrop, and Escape and restores focus', () => {
  const fixture = mountFixture();
  const closeButton = find(fixture.dialog, (element) => element.textContent === 'Close');

  fixture.canvas.focus();
  fixture.canvas.dispatchEvent({ type: 'click' });
  closeButton.dispatchEvent({ type: 'click' });
  assert.equal(fixture.dialog.open, false);
  assert.equal(fixture.document.activeElement, fixture.canvas);

  fixture.canvas.dispatchEvent({ type: 'click' });
  fixture.dialog.dispatchEvent({
    type: 'click',
    target: fixture.dialog,
    clientX: 110,
    clientY: 110,
  });
  assert.equal(fixture.dialog.open, true);
  fixture.dialog.dispatchEvent({
    type: 'click',
    target: fixture.dialog,
    clientX: 50,
    clientY: 50,
  });
  assert.equal(fixture.dialog.open, false);
  assert.equal(fixture.document.activeElement, fixture.canvas);

  fixture.canvas.dispatchEvent({ type: 'click' });
  fixture.dialog.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(fixture.dialog.open, false);
  assert.equal(fixture.document.activeElement, fixture.canvas);
});

test('minimap redraw uses a cancellable animation-frame lifecycle', () => {
  const fixture = mountFixture();

  assert.equal(fixture.frames.pending.size, 1);
  fixture.frames.runNext();
  assert.equal(fixture.frames.pending.size, 1);

  const pendingId = fixture.frames.pending.keys().next().value;
  fixture.destroy();
  assert.deepEqual(fixture.frames.cancelled, [pendingId]);
  assert.equal(fixture.frames.pending.size, 0);
  assert.equal(fixture.canvas.parentNode, null);
  assert.equal(fixture.dialog.parentNode, null);
});

test('minimap limits periodic painting to 10 Hz while opening paints immediately', () => {
  const fixture = mountFixture();
  const count = () => fixture.canvas.context.operations.filter(op => op.name === 'clearRect').length;
  const initial = count();
  fixture.frames.runNext(0);
  fixture.frames.runNext(16);
  fixture.frames.runNext(32);
  assert.equal(count(), initial + 1);
  fixture.frames.runNext(101);
  assert.equal(count(), initial + 2);
  fixture.canvas.dispatchEvent({type:'click'});
  assert.equal(count(), initial + 3);
  fixture.destroy();
});

function createMediaQuery(matches) {
  const listeners = new Set();
  return {
    matches,
    addEventListener(type, listener) {
      if (type === 'change') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'change') listeners.delete(listener);
    },
    setMatches(nextMatches) {
      this.matches = nextMatches;
      listeners.forEach((listener) => listener({ matches: nextMatches }));
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

test('movement guidance requires both a coarse pointer and a mobile width', () => {
  assert.equal(isMobilePointer({ matches: true }, { matches: false }), false);
  assert.equal(isMobilePointer({ matches: false }, { matches: true }), false);
  assert.equal(isMobilePointer({ matches: true }, { matches: true }), true);
});

test('movement guidance reacts to both media queries and cleans up', () => {
  const document = createDocument();
  const coarse = createMediaQuery(true);
  const mobileWidth = createMediaQuery(false);
  const queries = {
    '(pointer: coarse)': coarse,
    '(max-width: 767px)': mobileWidth,
  };
  const guidance = mountMobileGuidance({
    document,
    matchMedia: (query) => queries[query],
  });

  assert.doesNotMatch(visibleText(document), /Hold and drag to move/);
  mobileWidth.setMatches(true);
  assert.equal(visibleText(document).match(/Hold and drag to move/g)?.length, 1);
  coarse.setMatches(false);
  assert.doesNotMatch(visibleText(document), /Hold and drag to move/);
  coarse.setMatches(true);
  assert.equal(visibleText(document).match(/Hold and drag to move/g)?.length, 1);

  guidance.destroy();
  assert.doesNotMatch(visibleText(document), /Hold and drag to move/);
  assert.equal(coarse.listenerCount, 0);
  assert.equal(mobileWidth.listenerCount, 0);
});
