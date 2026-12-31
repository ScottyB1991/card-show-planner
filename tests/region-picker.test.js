const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'ui-polish.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const renderStart = app.indexOf('function render() {');
const renderEnd = app.indexOf('\nfunction ', renderStart + 1);
const renderSource = app.slice(renderStart, renderEnd);

// A minimal DOM for exercising the actual browser script without downloads.
function element(tag = '') {
  const node = {
    tag, dataset: {}, children: [], _value: '', classList: { add() {} },
    attributes: {}, listeners: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    dispatchEvent(event) { this.listeners[event.type]?.(event); },
    insertAdjacentElement(_position, child) { this.adjacent = child; },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren() { this.children = []; this._value = ''; },
    querySelector(name) { return this[name] ||= element(); },
    showModal() {}, close() {}, focus() {},
    get options() { return this.children; },
    get selectedIndex() { return this.children.findIndex(child => child.value === this.value); },
    get value() { return this._value; },
    set value(value) {
      this._value = tag === 'select' && !this.children.some(child => child.value === value) ? '' : value;
    }
  };
  return node;
}

async function hydrate(events, { cached = {}, lookup, onRender } = {}) {
  const select = element('select');
  const storage = new Map([['tcm_event_region_cache_v1', JSON.stringify(cached)]]);
  const calls = [];
  const warnings = [];
  let renders = 0;
  const fields = {
    regionSelect: select, searchInput: { value: '' }, dateSelect: { value: 'all' },
    eventsList: {}, countLabel: {}
  };
  const context = {
    CardMapLocation: require("../location-lookup.js"),
    $: id => fields[id],
    updateMatchFilterUI() {}, renderScoutPicks() {},
    matchesOnly: false, userLocation: null, currentView: 'list', lastFilteredEvents: [],
    eventCard: event => event.name || event.city,
    currentEvents: events,
    document: {
      getElementById: id => id === 'regionSelect' ? select : null,
      createElement: element,
      body: element()
    },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    },
    console: { warn: (...args) => warnings.push(args) },
    MutationObserver: class { observe() {} },
    Event: class { constructor(type) { this.type = type; } },
    setTimeout,
    async fetch(url, options) {
      assert.equal(url, 'https://api.postcodes.io/postcodes');
      const codes = JSON.parse(options.body).postcodes;
      assert.ok(codes.length <= 100);
      calls.push(codes);
      return lookup ? lookup(codes, calls.length) : { ok: true, json: async () => ({ result: [] }) };
    }
  };
  vm.createContext(context);
  vm.runInContext(renderSource, context, { filename: 'app-render.js' });
  const render = context.render;
  context.render = () => { render(); renders++; onRender?.(select, renders); };
  vm.runInContext(source, context, { filename: 'ui-polish.js' });
  // Mock fetch responses resolve immediately; all script microtasks complete here.
  await new Promise(setImmediate);
  return { select, calls, warnings, renders, fields, render: context.render,
    filtered: () => context.lastFilteredEvents, cached: JSON.parse(storage.get('tcm_event_region_cache_v1')) };
}

function response(codes, region = 'London') {
  return { ok: true, json: async () => ({
    result: codes.map(query => ({ query, result: { country: 'England', region } }))
  }) };
}

test('city-only pending venues are filterable without inventing an address', async () => {
  const events = [
    { name: 'Elite Card Show April Edition', location: 'Belfast', city: 'Belfast', address: null, venue: '', postcode: '', region: '' },
    { city: '  Cardiff  ', region: '' },
    { city: 'Bangor, Wales', region: '' },
    { city: 'Bangor', region: '' },
    { city: 'Belfast', region: 'London' },
    { city: 'Belfast, England', region: '' }
  ];
  const { select, calls, fields, render, filtered } = await hydrate(events);
  assert.equal(events[0].region, 'Northern Ireland');
  assert.equal(events[0].address, null);
  assert.equal(events[0].venue, '');
  assert.equal(events[1].region, 'Wales');
  assert.equal(events[2].region, 'Wales');
  assert.equal(events[3].region, '');
  assert.equal(events[4].region, 'London');
  assert.equal(events[5].region, '');
  assert.ok(select.options.some(opt => opt.value === 'Northern Ireland'));
  select.value = 'Northern Ireland';
  render();
  assert.deepEqual(filtered(), [events[0]]);
  assert.equal(fields.countLabel.textContent, '1 show');
  assert.equal(fields.eventsList.innerHTML, 'Elite Card Show April Edition');
  fields.searchInput.value = 'elite';
  render();
  assert.deepEqual(filtered(), [events[0]]);
  fields.searchInput.value = 'other show';
  render();
  assert.equal(filtered().length, 0);
  assert.equal(calls.length, 0);
});

test('cached and live postcode results outrank city fallback; selection survives refresh', async () => {
  const events = [
    { city: 'Belfast', region: '', address: null },
    { city: 'Belfast', region: '', postcode: 'SW1A 1AA' },
    { city: 'Cardiff', region: '', address: 'Example, EC1A 1BB' }
  ];
  const { select, calls, cached } = await hydrate(events, {
    cached: { 'SW1A 1AA': 'London' },
    lookup: codes => response(codes),
    onRender(select, count) { if (count === 1) select.value = 'Northern Ireland'; }
  });
  assert.equal(select.value, 'Northern Ireland');
  assert.deepEqual(calls, [['EC1A 1BB']]);
  assert.equal(events[1].region, 'London');
  assert.equal(events[2].region, 'London');
  assert.equal(cached['EC1A 1BB'], 'London');
});

test('all batches are attempted, even if a middle batch fails', async () => {
  const events = Array.from({ length: 201 }, (_, i) => ({
    postcode: `AB${i % 99 + 1} ${Math.floor(i / 99)}AA`,
    city: i === 100 ? 'Belfast' : 'Unknown location',
    region: ''
  }));
  const { calls, warnings, cached } = await hydrate(events, {
    lookup: (codes, batch) => batch === 2 ? { ok: false, status: 503 } : response(codes, 'South East')
  });
  assert.deepEqual(calls.map(codes => codes.length), [100, 100, 1]);
  assert.equal(warnings.length, 1);
  assert.equal(events[0].region, 'South East');
  assert.equal(events[100].region, 'Northern Ireland');
  assert.equal(events[101].region, '');
  assert.equal(events[200].region, 'South East');
  assert.equal(Object.keys(cached).length, 101);
});

test('offline cache version and HTML script version match', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
  const version = html.match(/ui-polish\.js\?v=([\d.]+)/)[1];
  assert.ok(worker.includes(`./ui-polish.js?v=${version}`));
  const appVersion = html.match(/app\.js\?v=([\d.]+)/)[1];
  const placeVersion = html.match(/location-lookup\.js\?v=([\d.]+)/)[1];
  assert.ok(worker.includes(`./app.js?v=${appVersion}`));
  assert.ok(worker.includes(`./location-lookup.js?v=${placeVersion}`));
  const niVersion = html.match(/ni-places\.js\?v=([\d.]+)/)[1];
  assert.ok(worker.includes(`./ni-places.js?v=${niVersion}`));
  assert.ok(worker.includes(`the-card-map-v${appVersion}`));
});
