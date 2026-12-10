'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setImmediate } = require('node:timers/promises');
const { Script } = require('node:vm');
const { createBrowser } = require('./helpers/browser.js');

const project = join(__dirname, '..');
const documentUrl = new URL('http://inkwell.test/index.html');
const wordFile = readFileSync(join(project, 'data/taboo.txt'), 'utf8');
const FILE_WORD = 'moron';
const SEED_WORD = 'spam';

function parseAttributes(attributes) {
  return new Map(Array.from(
    attributes.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g),
    ([, name, doubleQuoted, singleQuoted, unquoted]) =>
      [name.toLowerCase(), doubleQuoted ?? singleQuoted ?? unquoted ?? ''],
  ));
}

function elements(html, tag) {
  const tags = html.matchAll(new RegExp(`<${tag}\\b([^>]*)>`, 'gi'));
  return Array.from(tags, ([, attributes]) => parseAttributes(attributes));
}

function scriptOrder() {
  const index = readFileSync(join(project, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const immediate = [];
  const deferred = [];
  for (const attributes of elements(index, 'script')) {
    const src = attributes.get('src');
    if (!src || attributes.has('nomodule')) continue;
    const url = new URL(src, documentUrl);
    if (url.origin !== documentUrl.origin) continue;
    const type = attributes.get('type')?.trim().toLowerCase();
    if (type && !['text/javascript', 'application/javascript', 'module'].includes(type)) continue;
    assert.ok(!attributes.has('async') && type !== 'module',
      `The simulated browser cannot determine the execution order of ${src}.`);
    (attributes.has('defer') ? deferred : immediate).push(url.pathname.slice(1));
  }
  return [...immediate, ...deferred];
}

const scripts = scriptOrder();
const browserScripts = scripts.map(src =>
  new Script(readFileSync(join(project, src), 'utf8'), { filename: src }));

async function openStore({
  hash = '#/login', storage,
  fetchWordFile = () => ({ ok: true, status: 200, text: async () => wordFile }),
} = {}) {
  const requests = [];
  const page = createBrowser({
    hash, storage, elementIds: ['tw-count', 'tw-list'],
    async fetch(url) {
      requests.push(url);
      if (url !== 'data/taboo.txt') throw new Error(`Unexpected request to ${url}`);
      return fetchWordFile();
    },
  });
  for (const script of browserScripts) script.runInContext(page.context);
  // Let the startup fetch and its response body settle before interacting with the page.
  await setImmediate();
  return { ...page, requests };
}

const markup = page => page.select('#app').innerHTML;

function clickButton(page, action, data = {}) {
  const button = elements(markup(page), 'button').find(attributes =>
    attributes.get('data-action') === action &&
    Object.entries(data).every(([name, value]) => attributes.get(`data-${name}`) === value));
  assert.ok(button, `Expected a rendered ${action} button with ${JSON.stringify(data)}.`);
  assert.ok(!button.has('disabled'), `The ${action} button should be enabled.`);
  page.click(action, data);
}

function submitForm(page, name, values) {
  const forms = markup(page).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi);
  const form = Array.from(forms, ([, attributes, content]) => ({ attributes: parseAttributes(attributes), content }))
    .find(({ attributes }) => attributes.get('data-form') === name);
  assert.ok(form, `Expected a rendered ${name} form.`);
  const controls = [...elements(form.content, 'input'), ...elements(form.content, 'textarea')];
  for (const field of Object.keys(values)) {
    assert.ok(controls.some(attributes => attributes.get('name') === field && !attributes.has('disabled')),
      `The ${name} form should have an enabled ${field} field.`);
  }
  const submitButton = elements(form.content, 'button').find(attributes =>
    !attributes.has('disabled') && (attributes.get('type') ?? 'submit') === 'submit');
  assert.ok(submitButton, `The ${name} form should have an enabled submit button.`);
  page.submit({ form: name, id: form.attributes.get('data-id') }, new Map(Object.entries(values)));
}

async function openAdmin(options) {
  const page = await openStore(options);
  clickButton(page, 'demo-login', { id: 'u4' });
  assert.equal(page.context.location.hash, '#/admin');
  return page;
}

function selectTab(page, tab) {
  clickButton(page, 'admin-tab', { tab });
}

function visibleWords(html) {
  return elements(html, 'button')
    .filter(attributes => attributes.get('data-action') === 'remove-taboo')
    .map(attributes => attributes.get('data-word'));
}

test('index.html loads taboo.js before its consumers', () => {
  const taboo = scripts.indexOf('js/taboo.js');
  assert.notEqual(taboo, -1, 'index.html must include js/taboo.js.');
  for (const dependent of ['js/rules.js', 'js/views-admin.js', 'js/handlers.js']) {
    assert.ok(scripts.indexOf(dependent) > taboo, `js/taboo.js must execute before ${dependent}.`);
  }
});

test('the browser initializes Inkwell.Taboo and requests the word file at startup', async () => {
  const page = await openStore();
  const { Taboo } = page.context.Inkwell;
  assert.equal(typeof Taboo?.listAll, 'function');
  assert.deepEqual(page.requests, ['data/taboo.txt']);
  assert.equal(Taboo.getStatus().loaded, true);
});

test('the super-user opens Taboo words and sees the current list', async () => {
  const page = await openAdmin();
  assert.match(markup(page), /<h1\b[^>]*>Super-user workspace<\/h1>/);
  const adminLink = elements(page.select('#nav').innerHTML, 'a')
    .find(attributes => attributes.get('href') === '#/admin');
  assert.equal(adminLink?.get('aria-current'), 'page');

  selectTab(page, 'taboo');

  const html = markup(page);
  assert.match(html, /<h2>Taboo words<\/h2>/);
  assert.match(html, /<span>spam<\/span>/);
  assert.match(html, /<span>moron<\/span>/);
  assert.match(html, /<code>data\/taboo\.txt<\/code> \(\d+ words\)/);
});

test('the search input filters the rendered word list and clearing it shows the full list', async () => {
  const page = await openAdmin();
  selectTab(page, 'taboo');
  assert.match(markup(page), /<input\b[^>]*\bid="tw-search"/);
  assert.match(markup(page), /<p\b[^>]*\bid="tw-count"/);
  assert.match(markup(page), /<ul\b[^>]*\bid="tw-list"/);
  const original = visibleWords(markup(page));
  const search = value => page.dispatch('input', { id: 'tw-search', value, closest() { return null; } });

  search('oro');
  assert.deepEqual(visibleWords(page.select('#tw-list').innerHTML), [FILE_WORD]);
  assert.match(page.select('#tw-count').innerHTML, /^1 of \d+ words match/);

  search('');
  assert.deepEqual(visibleWords(page.select('#tw-list').innerHTML), original);
});

test('the admin form adds a word and its remove button deletes it', async () => {
  const page = await openAdmin();
  selectTab(page, 'taboo');
  const word = 'integrationword';
  const savedWords = () => page.context.Inkwell.Store.load().state.taboo;

  submitForm(page, 'taboo', { word });
  assert.ok(visibleWords(markup(page)).includes(word));
  assert.ok(savedWords().includes(word));

  clickButton(page, 'remove-taboo', { word });
  assert.ok(!visibleWords(markup(page)).includes(word));
  assert.ok(!savedWords().includes(word));
});

test('a disabled file word can be restored after reloading the admin workspace', async () => {
  const page = await openAdmin();
  selectTab(page, 'taboo');
  clickButton(page, 'remove-taboo', { word: FILE_WORD });
  assert.ok(!visibleWords(markup(page)).includes(FILE_WORD));

  const reloaded = await openStore({ hash: '#/admin', storage: page.storage });
  selectTab(reloaded, 'taboo');
  assert.ok(!visibleWords(markup(reloaded)).includes(FILE_WORD));
  assert.match(markup(reloaded), /1 word from the file switched off/);

  clickButton(reloaded, 'restore-taboo', { word: FILE_WORD });
  assert.ok(visibleWords(markup(reloaded)).includes(FILE_WORD));
  assert.doesNotMatch(markup(reloaded), /data-action="restore-taboo"/);
});

test('submitting a review masks a disguised taboo word from the loaded file', async () => {
  const page = await openAdmin();
  page.context.location.hash = '#/book/1';

  submitForm(page, 'review', { stars: '4', comment: 'A m0ron is central to the plot.' });

  assert.match(markup(page), /A \* is central to the plot\./);
  assert.doesNotMatch(markup(page), /A m0ron is central to the plot\./);
  assert.match(page.select('#toast').textContent, /1 banned word was replaced with \*/);
});

for (const [scenario, fetchWordFile, message] of [
  ['the word file returns HTTP 404', () => ({ ok: false, status: 404 }), /HTTP 404/],
  ['the word-file request fails', () => { throw new Error('Network unavailable'); }, /Network unavailable/],
]) {
  test(`the Taboo words panel warns and still accepts entries when ${scenario}`, async () => {
    const page = await openAdmin({ fetchWordFile });
    selectTab(page, 'taboo');

    assert.match(markup(page), /The word file <code>data\/taboo\.txt<\/code> is not in use/);
    assert.match(markup(page), message);
    assert.ok(visibleWords(markup(page)).includes(SEED_WORD));
    assert.ok(!visibleWords(markup(page)).includes(FILE_WORD));
    submitForm(page, 'taboo', { word: 'offlineword' });
    assert.ok(visibleWords(markup(page)).includes('offlineword'));
  });
}

test('the other admin tabs still render when selected from Taboo words', async () => {
  const page = await openAdmin();
  for (const [tab, heading] of [
    ['overview', /<h2>Finance report<\/h2>/],
    ['books', /<h2>Add a book<\/h2>/],
    ['accounts', /<h2>Customer accounts<\/h2>/],
    ['lists', /<h2>To-order list<\/h2>/],
  ]) {
    selectTab(page, 'taboo');
    selectTab(page, tab);
    assert.match(markup(page), heading);
    const current = elements(markup(page), 'button').find(attributes =>
      attributes.get('data-action') === 'admin-tab' && attributes.get('aria-current') === 'page');
    assert.equal(current?.get('data-tab'), tab);
  }
});
