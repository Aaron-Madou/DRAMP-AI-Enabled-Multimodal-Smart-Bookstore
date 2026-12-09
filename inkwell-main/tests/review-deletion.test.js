'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createContext, Script } = require('node:vm');

const BOOK_ID = 1;
const SECOND_BOOK_ID = 2;
const REGISTERED_ID = 'u1';
const VIP_ID = 'u2';
const SUPER_USER_ID = 'u4';
const STORE_KEY = 'inkwell-v2';
const browserScripts = Object.fromEntries(
  ['rules', 'data', 'store', 'ui', 'views-public', 'app', 'handlers'].map(name => [
    name, new Script(readFileSync(join(__dirname, '../js', `${name}.js`), 'utf8'), { filename: `${name}.js` }),
  ]),
);

// Run the real page scripts with just the DOM and storage operations they need.
function openBook({ storage = new Map(), bookId = BOOK_ID, initialSession = VIP_ID } = {}) {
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

  let onClick, onSubmit;
  const document = {
    querySelector: select,
    addEventListener(type, listener) {
      if (type === 'click') onClick = listener;
      if (type === 'submit') onSubmit = listener;
    },
  };
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const context = createContext({
    self: {}, document, localStorage, URLSearchParams,
    FormData: function (form) { return form.data; },
    window: { addEventListener() {}, scrollTo() {} }, location: { hash: `#/book/${bookId}` },
    setTimeout() {}, clearTimeout() {},
  });

  for (const name of ['rules', 'data', 'store', 'ui', 'views-public']) browserScripts[name].runInContext(context);
  const { Data, Rules, Store } = context.self.Inkwell;
  if (!storage.has(STORE_KEY)) {
    const seed = Data.seed();
    const vip = { ...Rules.findUser(seed, VIP_ID), warnings: 1 };
    assert.equal(Store.save(Rules.replaceUser({ ...seed, session: initialSession }, vip)), true);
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

  function reviewForm() {
    const rendered = select('#app').innerHTML.match(/<form\b[^>]*data-form="review"\s+data-id="(\d+)"/);
    assert.ok(rendered, 'The book page should show a review form.');
    const data = new FormData();
    const target = {
      data,
      dataset: { form: 'review', id: rendered[1] },
      closest(selector) { return selector === 'form[data-form]' ? this : null; },
    };
    return {
      submit(stars, comment) {
        data.set('stars', String(stars));
        data.set('comment', comment);
        onSubmit({ target, preventDefault() {} });
      },
    };
  }

  return { App: context.self.Inkwell.App, Rules, dialog, select, click, reviewForm, storage, localStorage };
}

function openBookWithSuperUserReview() {
  const page = openBook({ initialSession: SUPER_USER_ID });
  page.reviewForm().submit(1, 'The opening was slow.');
  return page;
}

function askToDelete(page) {
  const button = page.select('#app').innerHTML.match(/<button\b[^>]*data-action="delete-review"[^>]*>/)?.[0];
  assert.ok(button, 'The review owner should see a delete button.');
  assert.doesNotMatch(button, /\bdisabled\b/);
  const id = Number(button.match(/\bdata-id="(\d+)"/)[1]);
  page.click('delete-review', id);
  assert.equal(page.dialog.open, true);
  assert.equal(page.select('#dialog-title').textContent, 'Delete review?');
  const dialogHtml = page.select('#dialog-body').innerHTML;
  assert.match(dialogHtml, /permanently remove your review, including its comment and star rating/);
  const confirm = dialogHtml.match(/data-action="confirm-delete-review"\s+data-id="(\d+)"/);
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
  const reloaded = openBook({ storage: page.storage });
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

test('a super-user can post, delete, and replace a review across a reload', () => {
  const page = openBookWithSuperUserReview();
  const reviews = page.App.app.state.reviews;
  const posted = reviews.at(-1);
  const remainingReviews = reviews.slice(0, -1);

  assert.equal(page.select('#toast').textContent, 'Review posted.');
  assert.equal(posted.authorKey, SUPER_USER_ID);
  assert.equal(posted.authorType, 'SU');
  assert.equal(posted.bookId, BOOK_ID);
  assert.match(page.select('#app').innerHTML, /The opening was slow\./);
  assert.match(page.select('#app').innerHTML, /4\.0 from 2 ratings/);

  const request = askToDelete(page);
  assert.equal(request.id, posted.id);
  request.confirm();

  assert.equal(page.dialog.open, false);
  assert.equal(page.select('#toast').textContent, 'Review deleted.');
  assert.equal(page.select('#toast').dataset.kind, 'ok');
  assert.deepEqual(page.App.app.state.reviews, remainingReviews);
  assert.doesNotMatch(page.select('#app').innerHTML, /The opening was slow\./);
  assert.match(page.select('#app').innerHTML, /5\.0 from 1 rating\b/);

  const reloaded = openBook({ storage: page.storage });
  assert.equal(reloaded.App.currentUser().id, SUPER_USER_ID);
  assert.equal(JSON.stringify(reloaded.App.app.state.reviews), JSON.stringify(remainingReviews));
  assert.match(reloaded.select('#app').innerHTML, /5\.0 from 1 rating\b/);

  const replacementForm = reloaded.reviewForm();
  replacementForm.submit(3, 'Better on a second reading.');
  assert.equal(reloaded.select('#toast').textContent, 'Review posted.');
  const current = reloaded.App.app.state;
  const saved = reloaded.storage.get(STORE_KEY);
  const ownReviews = current.reviews.filter(review => review.authorKey === SUPER_USER_ID);
  assert.equal(ownReviews.length, 1);
  assert.equal(ownReviews[0].text, 'Better on a second reading.');
  assert.match(reloaded.select('#app').innerHTML, /4\.5 from 2 ratings/);
  assert.match(reloaded.select('#app').innerHTML, /You have already reviewed this book\./);
  assert.doesNotMatch(reloaded.select('#app').innerHTML, /data-form="review"/);

  // Resubmit the form captured before the page hid it.
  replacementForm.submit(2, 'Duplicate review.');
  assertUnchanged(reloaded, current, saved);
});

test('a super-user can submit reviews for different books', () => {
  const first = openBookWithSuperUserReview();
  const second = openBook({ storage: first.storage, bookId: SECOND_BOOK_ID });
  second.reviewForm().submit(4, 'A satisfying ending.');

  const ownReviews = second.App.app.state.reviews.filter(review => review.authorKey === SUPER_USER_ID);
  assert.deepEqual(Array.from(ownReviews, review => review.bookId), [BOOK_ID, SECOND_BOOK_ID]);
  assert.match(second.select('#app').innerHTML, /A satisfying ending\./);
  assert.match(second.select('#app').innerHTML, /4\.0 from 1 rating\b/);
});

test('review deletion enforces ownership across super-users, customers, and visitors', () => {
  const page = openBookWithSuperUserReview();
  const { App } = page;
  const superUserReview = App.app.state.reviews.at(-1);
  const vipReview = App.app.state.reviews.find(review => review.bookId === BOOK_ID && review.authorKey === VIP_ID);
  assert.ok(vipReview);

  App.commit({ ...App.app.state, session: REGISTERED_ID });
  page.reviewForm().submit(3, 'A registered customer review.');
  const registeredReview = App.app.state.reviews.at(-1);
  App.commit({ ...App.app.state, session: null });
  page.reviewForm().submit(4, 'An anonymous review.');
  const visitorReview = App.app.state.reviews.at(-1);
  assert.equal(visitorReview.authorKey, 'visitor');

  const reviews = [superUserReview, vipReview, registeredReview, visitorReview];
  for (const [session, ownReview] of [
    [SUPER_USER_ID, superUserReview], [VIP_ID, vipReview], [REGISTERED_ID, registeredReview], [null, null],
  ]) {
    const current = { ...App.app.state, session };
    App.commit(current);
    const buttons = page.select('#app').innerHTML.matchAll(/data-action="delete-review"\s+data-id="(\d+)"/g);
    assert.deepEqual(Array.from(buttons, ([, id]) => Number(id)), ownReview ? [ownReview.id] : [], session ?? 'visitor');
    const saved = page.storage.get(STORE_KEY);

    for (const review of reviews.filter(review => review !== ownReview)) {
      page.select('#toast').textContent = '';
      page.click('delete-review', review.id);
      assert.equal(page.dialog.open, false);
      assert.equal(page.select('#toast').textContent, 'This review is unavailable for deletion.');
      assertUnchanged(page, current, saved);
    }
  }
});

for (const [role, openOwnerBook] of [
  ['VIP customer', openBook],
  ['super-user', openBookWithSuperUserReview],
]) {
  test(`canceling deletion preserves the ${role}'s review and saved state`, () => {
    const page = openOwnerBook();
    const current = page.App.app.state;
    const saved = page.storage.get(STORE_KEY);
    const request = askToDelete(page);
    assert.match(page.select('#dialog-body').innerHTML, /data-action="close"[^>]*>Cancel<\/button>/);

    page.click('close', undefined, true);
    request.confirm();

    assert.equal(page.dialog.open, false);
    assertUnchanged(page, current, saved);
  });

  test(`changing accounts prevents confirmation of the ${role}'s review deletion`, () => {
    const page = openOwnerBook();
    const request = askToDelete(page);
    const current = { ...page.App.app.state, session: REGISTERED_ID };
    page.App.commit(current, { paint: false });
    const saved = page.storage.get(STORE_KEY);

    request.confirm();

    assert.equal(page.dialog.open, false);
    assertUnchanged(page, current, saved);
    assert.equal(page.select('#toast').dataset.kind, 'error');
    assert.equal(page.select('#toast').textContent, 'Only the active account that wrote this review can delete it.');
    page.App.renderPage();
    assert.doesNotMatch(page.select('#app').innerHTML, /data-action="delete-review"/);
  });

  test(`a failed save keeps the ${role}'s review visible and reports a deletion error`, () => {
    const page = openOwnerBook();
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
}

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

test('a super-user cannot purchase a book or add it to the cart from the book page', () => {
  const page = openBook({ initialSession: SUPER_USER_ID });
  const current = page.App.app.state;
  const saved = page.storage.get(STORE_KEY);
  const html = page.select('#app').innerHTML;
  assert.match(html, /Super-user accounts manage the store and cannot buy\./);
  assert.doesNotMatch(html, /data-action="(?:buy|add-to-cart)"/);

  page.click('buy', BOOK_ID);
  assert.equal(page.dialog.open, false);
  page.click('confirm-buy', BOOK_ID);
  assert.equal(page.dialog.open, false);
  assert.equal(page.select('#toast').dataset.kind, 'error');
  assertUnchanged(page, current, saved);

  page.click('add-to-cart', BOOK_ID);
  assert.equal(page.select('#toast').textContent, 'You cannot add books to your cart.');
  assertUnchanged(page, current, saved);
});
