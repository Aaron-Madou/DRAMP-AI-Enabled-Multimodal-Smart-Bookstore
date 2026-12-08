'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createContext, Script } = require('node:vm');

const BOOK_ID = 1;
const OWNER_ID = 'u2';
const STORE_KEY = 'inkwell-v2';
const browserScripts = Object.fromEntries(
  ['rules', 'data', 'store', 'ui', 'views-public', 'app', 'handlers'].map(name => [
    name, new Script(readFileSync(join(__dirname, '../js', `${name}.js`), 'utf8'), { filename: `${name}.js` }),
  ]),
);

// Run the real page scripts with just the DOM and storage operations they need.
function openBook(storage = new Map()) {
  const elements = new Map();
  for (const id of ['app', 'nav', 'session', 'dialog', 'dialog-title', 'dialog-body', 'dialog-close', 'toast']) {
    elements.set(`#${id}`, {
      innerHTML: '', textContent: '', dataset: {},
      classList: { add() {}, remove() {} }, addEventListener() {},
    });
  }
  const select = selector => elements.get(selector) ?? null;
  const dialog = select('#dialog');
  const dialogListeners = new Map();
  Object.assign(dialog, {
    open: false,
    addEventListener: (type, listener) => dialogListeners.set(type, listener),
    showModal() { this.open = true; },
    close() {
      this.open = false;
      dialogListeners.get('close')?.();
    },
  });

  let onClick;
  const document = {
    querySelector: select,
    addEventListener(type, listener) { if (type === 'click') onClick = listener; },
  };
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const context = createContext({
    self: {}, document, localStorage, URLSearchParams,
    window: { addEventListener() {}, scrollTo() {} }, location: { hash: `#/book/${BOOK_ID}` },
    setTimeout() {}, clearTimeout() {},
  });

  for (const name of ['rules', 'data', 'store', 'ui', 'views-public']) browserScripts[name].runInContext(context);
  const { Data, Rules, Store } = context.self.Inkwell;
  if (!storage.has(STORE_KEY)) {
    const seed = Data.seed();
    const owner = { ...Rules.findUser(seed, OWNER_ID), warnings: 1 };
    assert.equal(Store.save(Rules.replaceUser({ ...seed, session: OWNER_ID }, owner)), true);
  }
  browserScripts.app.runInContext(context);
  browserScripts.handlers.runInContext(context);

  function click(action, id, insideDialog = false) {
    const target = {
      tagName: 'BUTTON', dataset: { action, id: id == null ? undefined : String(id) },
      closest(selector) {
        if (selector === '[data-action]') return this;
        if (selector === '#dialog[open]' && insideDialog && dialog.open) return dialog;
        return null;
      },
    };
    onClick({ target, preventDefault() {} });
  }

  return { App: context.self.Inkwell.App, Rules, dialog, select, click, storage, localStorage };
}

function askToDelete(page) {
  const button = page.select('#app').innerHTML.match(/<button\b[^>]*data-action="delete-review"[^>]*>/)?.[0];
  assert.ok(button, 'The review owner should see a delete button.');
  assert.doesNotMatch(button, /\bdisabled\b/);
  const id = Number(button.match(/\bdata-id="(\d+)"/)[1]);
  page.click('delete-review', id);
  assert.equal(page.dialog.open, true);
  assert.equal(page.select('#dialog-title').textContent, 'Delete review?');
  const confirm = page.select('#dialog-body').innerHTML.match(/data-action="confirm-delete-review"\s+data-id="(\d+)"/);
  assert.ok(confirm);
  assert.equal(Number(confirm[1]), id);
  return { id, confirm: () => page.click('confirm-delete-review', id, true) };
}

function assertUnchanged(page, current, saved) {
  assert.equal(page.App.app.state, current);
  assert.equal(JSON.stringify(page.App.app.state), saved);
  assert.equal(page.storage.get(STORE_KEY), saved);
}

test('confirmed deletion survives a reload and leaves a book unrated after its final review', () => {
  const page = openBook();
  const initial = page.App.app.state;
  const expectedReview = initial.reviews.find(review => review.bookId === BOOK_ID);
  assert.equal(page.Rules.ratingOf(initial, BOOK_ID).count, 1);
  const request = askToDelete(page);
  assert.equal(request.id, expectedReview.id);

  request.confirm();

  assert.equal(page.dialog.open, false);
  assert.equal(page.select('#toast').textContent, 'Review deleted.');
  assert.equal(page.select('#toast').dataset.kind, 'ok');
  assert.match(page.select('#app').innerHTML, /No ratings yet/);
  const reloaded = openBook(page.storage);
  const { count, average } = reloaded.Rules.ratingOf(reloaded.App.app.state, BOOK_ID);
  assert.deepEqual({ count, average }, { count: 0, average: 0 });
  assert.deepEqual(
    Array.from(reloaded.App.app.state.reviews, review => review.id),
    Array.from(initial.reviews, review => review.id).filter(id => id !== request.id),
  );
  assert.equal(reloaded.App.currentUser().warnings, 1);
  const html = reloaded.select('#app').innerHTML;
  assert.match(html, /No ratings yet/);
  assert.match(html, /No reviews yet\. Be the first\./);
  assert.match(html, /data-form="review"/);
});

test('canceling review deletion preserves the review and saved state', () => {
  const page = openBook();
  const current = page.App.app.state;
  const saved = page.storage.get(STORE_KEY);
  const request = askToDelete(page);
  assert.match(page.select('#dialog-body').innerHTML, /data-action="close"[^>]*>Cancel<\/button>/);

  page.click('close', undefined, true);
  request.confirm();

  assert.equal(page.dialog.open, false);
  assertUnchanged(page, current, saved);
});

test('review deletion rechecks ownership when the session changes before confirmation', () => {
  const page = openBook();
  const request = askToDelete(page);
  const current = { ...page.App.app.state, session: 'u1' };
  page.App.commit(current, { paint: false });
  const saved = page.storage.get(STORE_KEY);

  request.confirm();

  assertUnchanged(page, current, saved);
  assert.equal(page.select('#toast').dataset.kind, 'error');
  page.App.renderPage();
  assert.doesNotMatch(page.select('#app').innerHTML, /data-action="delete-review"/);
});

test('a stale confirmation preserves a replacement review with the same ID', () => {
  const page = openBook();
  const request = askToDelete(page);
  const before = page.App.app.state;
  const reviews = before.reviews.map(review => review.id === request.id ? { ...review, text: 'New review' } : review);
  const current = { ...before, reviews };
  page.App.commit(current, { paint: false });
  const saved = page.storage.get(STORE_KEY);

  request.confirm();

  assertUnchanged(page, current, saved);
  assert.equal(page.select('#toast').dataset.kind, 'error');
});

test('a failed save keeps the review visible and reports a deletion error', () => {
  const page = openBook();
  const current = page.App.app.state;
  const saved = page.storage.get(STORE_KEY);
  const request = askToDelete(page);
  page.localStorage.setItem = () => { throw new Error('Storage unavailable'); };

  request.confirm();

  assertUnchanged(page, current, saved);
  assert.match(page.select('#app').innerHTML, /data-action="delete-review"/);
  assert.equal(page.select('#toast').dataset.kind, 'error');
  assert.match(page.select('#toast').textContent, /browser storage/);
});
