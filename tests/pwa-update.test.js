const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const currentCache = source('service-worker.js').match(/const CACHE_NAME = '([^']+)'/)[1];
const appScript = source('index.html').match(/src="(app\.js\?v=[^"]+)"/)[1];

function workerHarness({ failInstall = false, failNetwork = false, status = 200 } = {}) {
  const handlers = {}, requests = [], deleted = [], logs = [];
  const entries = new Map([['https://thecardmap.co.uk/index.html', new Response('offline shell')]]);
  const key = value => new URL(typeof value === 'string' ? value : value.url, 'https://thecardmap.co.uk/').href;
  const cache = {
    async addAll(requests) {
      logs.push('precache');
      assert.ok(requests.every(r => r.cache === 'reload'));
      assert.ok(requests.some(r => r.url.endsWith(appScript)));
      if (failInstall) throw Error('unavailable essential script');
    },
    async add(r) { assert.equal(r.cache, 'reload'); },
    async match(r) { return entries.get(key(r)); },
    async put(r, response) { entries.set(key(r), response); }
  };
  const context = {
    URL, Request, Response, Promise,
    self: {
      location: new URL('https://thecardmap.co.uk/service-worker.js'),
      addEventListener(n, fn) { handlers[n] = fn; },
      async skipWaiting() { logs.push('skipWaiting'); },
      clients: { async claim() { logs.push('claim'); } }
    },
    caches: {
      async open() { return cache; },
      async keys() { return ['the-card-map-v0-test', currentCache, 'unrelated-app']; },
      async delete(k) { deleted.push(k); }
    },
    async fetch(r, options) {
      requests.push({ url: r.url, cache: options.cache });
      if (failNetwork) throw Error('offline');
      return new Response(status === 200 ? 'fresh' : 'server error', { status, headers: { 'content-type': 'text/html' } });
    }
  };
  vm.runInNewContext(source('service-worker.js'), context);
  function event(n, request) {
    let result;
    handlers[n]({ request, waitUntil(p) { result = p; }, respondWith(p) { result = p; } });
    return result;
  }
  return { event, requests, deleted, logs, entries };
}

test('updates precache all required assets before activation; failed installs do not displace working version', async () => {
  const ok = workerHarness();
  await ok.event('install');
  assert.deepEqual(ok.logs, ['precache', 'skipWaiting']);
  await ok.event('activate');
  assert.deepEqual(ok.deleted, ['the-card-map-v0-test']);
  assert.equal(ok.logs.at(-1), 'claim');
  const failed = workerHarness({ failInstall: true });
  await assert.rejects(failed.event('install'), /unavailable/);
  assert.deepEqual(failed.logs, ['precache']);
});

test('navigation uses fresh network content but falls back to offline shell for network or server errors', async () => {
  const req = { url: 'https://thecardmap.co.uk/', mode: 'navigate', method: 'GET' };
  const online = workerHarness();
  assert.equal(await (await online.event('fetch', req)).text(), 'fresh');
  assert.deepEqual(online.requests, [{ url: req.url, cache: 'no-store' }]);
  for (const options of [{failNetwork:true}, {status:503}]) {
    const offline = workerHarness(options);
    assert.equal(await (await offline.event('fetch', req)).text(), 'offline shell');
  }
  const notFound = workerHarness({ status: 404 });
  assert.equal((await notFound.event('fetch', req)).status, 404);
});

test('foreground checks for fresh versions without reloading until a user presses refresh', async () => {
  const win = {}, doc = {}, service = {}, buttons = {};
  let updates = 0, reloads = 0, now = 0, registrationOptions;
  const button = () => ({ hidden: true, addEventListener(n, fn) { this[n] = fn; } });
  for (const id of ['appUpdateNotice','refreshAppBtn','applyAppUpdateBtn']) buttons[id] = button();
  const reg = {async update() { updates++; }};
  const sw = {
    controller: {},
    addEventListener(n,fn) { service[n] = fn; },
    async register(url, options) { assert.equal(url, './service-worker.js'); registrationOptions = options; return reg; }
  };
  vm.runInNewContext(source('pwa.js'), {
    window: { matchMedia: () => ({matches:false}), navigator: {}, addEventListener(n,fn) { win[n]=fn; }, location: {reload() { reloads++; }} },
    document: { visibilityState:'visible', getElementById(id) { return buttons[id] || null; }, addEventListener(n,fn) { doc[n]=fn; } },
    navigator: { serviceWorker:sw, onLine:true, userAgent:'' },
    Date:{now:()=>now}, setTimeout() {}, Promise
  });
  await win.load();
  assert.equal(registrationOptions.updateViaCache, 'none');
  assert.equal(updates,1);
  now = 60000;
  await doc.visibilitychange();
  assert.equal(updates,2);
  sw.controller = {};
  service.controllerchange();
  assert.equal(buttons.appUpdateNotice.hidden,false);
  assert.equal(reloads,0);
  await buttons.applyAppUpdateBtn.click();
  assert.equal(updates,3);
  assert.equal(reloads,1);
});
