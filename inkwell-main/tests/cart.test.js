'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Script } = require('node:vm');
const R = require('../js/rules.js');

const user = (id, type) => ({ id, type, status: 'active', balance: 5000, warnings: 0 });
const make = (over = {}) => ({
  version: 2, session: null,
  users: [user('rc', 'RC'), user('vc', 'VC'), user('su', 'SU')],
  books: [{ id: 1, price: 1000 }, { id: 2, price: 2000 }, { id: 3, price: 0 }, { id: 4, price: 1100 }],
  purchases: [], reviews: [], views: [], fines: [], reopenings: [], taboo: [],
  ...over,
});
const updateUser = (s, id, patch) => R.replaceUser(s, { ...R.findUser(s, id), ...patch });
const sale = (id, userId, bookId, paid, date = 'earlier') => ({ id, userId, bookId, paid, date });

function fillCart(state, userId, ...ids) {
  for (const id of ids) {
    const result = R.addToCart(state, userId, id);
    assert.equal(result.ok, true);
    state = result.state;
  }
  return state;
}

test('cart additions and removals are independent and reject duplicate items', () => {
  const original = make();
  const s = fillCart(fillCart(original, 'rc', 1, 2), 'vc', 1);
  assert.deepEqual(R.getCart(original, 'rc'), []);
  assert.deepEqual(R.addToCart(s, 'rc', 1), { state: s, ok: false, reason: 'already-in-cart' });
  assert.equal(R.cartTotal(s, 'rc'), 3000);
  assert.equal(R.cartTotal(s, 'vc'), 900);

  const removed = R.removeFromCart(s, 'rc', 1);
  assert.equal(removed.ok, true);
  assert.deepEqual(R.getCart(removed.state, 'rc'), [2]);
  assert.equal(R.cartTotal(removed.state, 'rc'), 2000);
  assert.deepEqual(R.getCart(removed.state, 'vc'), [1]);
  assert.deepEqual(R.getCart(s, 'rc'), [1, 2]);
  assert.deepEqual(R.removeFromCart(removed.state, 'rc', 1), { state: removed.state, ok: false });
});

test('adding to a cart requires an active customer and an unowned catalog book', () => {
  const s = make({ purchases: [sale(1, 'rc', 1, 1000)] });
  for (const [id, bookId, reason] of [
    ['su', 2, 'not-allowed'], [null, 2, 'not-allowed'], ['rc', 99, 'unknown-book'], ['rc', 1, 'already-owned'],
  ]) {
    assert.deepEqual(R.addToCart(s, id, bookId), { state: s, ok: false, reason });
  }
  const suspended = updateUser(s, 'rc', { status: 'suspended' });
  assert.deepEqual(R.addToCart(suspended, 'rc', 2), { state: suspended, ok: false, reason: 'not-allowed' });
  assert.equal(R.addToCart(s, 'vc', 1).ok, true);
});

test('the browser store reloads legacy accounts and persists carts across account switches', () => {
  const script = new Script(readFileSync(join(__dirname, '../js/store.js'), 'utf8'));
  const seedScript = new Script(readFileSync(join(__dirname, '../js/data.js'), 'utf8'));
  const data = new Map();
  const localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const openStore = () => {
    const self = { Inkwell: {} };
    seedScript.runInNewContext({ self });
    script.runInNewContext({ self, localStorage });
    return self.Inkwell.Store;
  };

  let store = openStore();
  assert.equal(store.save(make({ session: 'rc' })), true);
  store = openStore();
  let { state, notice } = store.load();
  assert.equal(notice, null);
  assert.equal(state.books.length, make().books.length + 6);
  assert.equal(state.catalogExpansion, true);
  assert.deepEqual(R.getCart(state, 'rc'), []);
  state = fillCart(state, 'rc', 1, 2);
  state = fillCart({ ...state, session: 'vc' }, 'vc', 2, 3);
  assert.equal(store.save(state), true);

  store = openStore();
  state = store.load().state;
  assert.deepEqual(R.getCart(state, state.session), [2, 3]);
  assert.deepEqual(R.getCart(state, 'rc'), [1, 2]);
  state = R.removeFromCart(state, 'vc', 2).state;
  assert.equal(store.save({ ...state, session: null }), true);
  state = openStore().load().state;
  assert.equal(state.session, null);
  assert.deepEqual(R.getCart(state, 'vc'), [3]);
  assert.deepEqual(R.getCart(state, 'rc'), [1, 2]);
});

test('checkout spends the exact balance once, records every book and clears just that cart', () => {
  const previous = sale(12, 'vc', 4, 990);
  let s = updateUser(make({ purchases: [previous] }), 'rc', { balance: 3000 });
  s = fillCart(fillCart(s, 'rc', 2, 1, 3), 'vc', 2);
  const result = R.checkout(s, 'rc', 'today');
  assert.deepEqual(result.outcome, { ok: true, paid: 3000, balance: 0, promoted: false });
  assert.deepEqual(result.state.purchases, [previous,
    sale(13, 'rc', 2, 2000, 'today'), sale(14, 'rc', 1, 1000, 'today'), sale(15, 'rc', 3, 0, 'today'),
  ]);
  assert.equal(R.findUser(result.state, 'rc').balance, 0);
  assert.deepEqual(R.statsOf(result.state, 'rc'), { count: 3, spent: 3000 });
  assert.deepEqual(R.getCart(result.state, 'rc'), []);
  assert.deepEqual(R.getCart(result.state, 'vc'), [2]);
  assert.equal(result.state.fines.length, 0);
  assert.deepEqual(s.purchases, [previous]);
  assert.deepEqual(R.getCart(s, 'rc'), [2, 1, 3]);
  assert.equal(R.findUser(s, 'rc').balance, 3000);
  assert.deepEqual(R.checkout(result.state, 'rc', 'today'), { state: result.state, outcome: { ok: false, reason: 'empty-cart' } });
});

test('VIP checkout uses the displayed prices with the discount rounded per book', () => {
  let s = make({ books: [{ id: 1, price: 15 }, { id: 2, price: 15 }] });
  s = fillCart(updateUser(s, 'vc', { balance: 28 }), 'vc', 1, 2);
  const summary = R.cartSummary(s, 'vc');
  assert.equal(summary.subtotal, 30);
  assert.equal(summary.total, 28);
  const result = R.checkout(s, 'vc', 'today');
  assert.equal(result.outcome.paid, summary.total);
  assert.equal(result.outcome.balance, 0);
  assert.deepEqual(result.state.purchases.map(p => p.paid), [14, 14]);
});

test('checkout promotes after the order crosses the purchase count threshold', () => {
  const purchases = [sale(1, 'rc', 10, 1000), sale(2, 'rc', 11, 1000), sale(3, 'rc', 12, 1000)];
  const s = fillCart(make({ purchases }), 'rc', 1, 2);
  const result = R.checkout(s, 'rc', 'today');
  assert.equal(result.outcome.promoted, true);
  assert.deepEqual(result.state.purchases.slice(-2).map(p => p.paid), [1000, 2000]);
  assert.equal(R.findUser(result.state, 'rc').type, 'VC');
  assert.equal(R.cartTotal(fillCart(result.state, 'rc', 4), 'rc'), 990);
});

test('checkout uses the strict $200 lifetime spending threshold', () => {
  for (const [price, promoted] of [[12000, false], [12001, true]]) {
    const purchases = [sale(1, 'rc', 4, 5000)];
    const books = [{ id: 1, price: 3000 }, { id: 2, price }];
    let s = updateUser(make({ purchases, books }), 'rc', { balance: 20000 });
    s = fillCart(s, 'rc', 1, 2);
    const result = R.checkout(s, 'rc', 'today');
    assert.equal(result.outcome.ok, true);
    assert.equal(result.outcome.promoted, promoted);
    assert.deepEqual(R.statsOf(result.state, 'rc'), { count: 3, spent: 8000 + price });
  }
});

test('an unaffordable cart records one fine and can be retried after a deposit', () => {
  const purchases = [sale(1, 'rc', 3, 0), sale(2, 'rc', 4, 1100)];
  const s = fillCart(updateUser(make({ purchases }), 'rc', { balance: 2000 }), 'rc', 1, 2);
  const result = R.checkout(s, 'rc', 'today');
  assert.deepEqual(result.outcome, { ok: false, reason: 'insufficient', price: 3000, fine: 100, balance: 1900, suspended: false });
  assert.deepEqual(result.state.purchases, purchases);
  assert.deepEqual(result.state.fines, [{ userId: 'rc', amount: 100, date: 'today' }]);
  assert.deepEqual(R.getCart(result.state, 'rc'), [1, 2]);
  assert.equal(R.findUser(result.state, 'rc').type, 'RC');

  const funded = R.deposit(result.state, 'rc', 1100).state;
  const retry = R.checkout(funded, 'rc', 'later');
  assert.equal(retry.outcome.ok, true);
  assert.equal(retry.outcome.promoted, true);
  assert.equal(retry.state.purchases.length, 4);
  assert.equal(retry.state.fines.length, 1);
});

test('a checkout fine suspends only when the new balance is negative', () => {
  for (const [balance, expectedStatus] of [[100, 'active'], [50, 'suspended']]) {
    const s = fillCart(updateUser(make(), 'rc', { balance }), 'rc', 1, 2);
    const result = R.checkout(s, 'rc', 'today');
    const customer = R.findUser(result.state, 'rc');
    assert.equal(customer.balance, balance - 100);
    assert.equal(customer.status, expectedStatus);
    assert.equal(result.outcome.suspended, expectedStatus === 'suspended');
    assert.equal(result.state.purchases.length, 0);
    assert.deepEqual(R.getCart(result.state, 'rc'), [1, 2]);
    if (expectedStatus === 'suspended') {
      assert.deepEqual(R.checkout(result.state, 'rc', 'later'), { state: result.state, outcome: { ok: false, reason: 'suspended' } });
    }
  }
});

test('empty, unauthorized and unavailable carts leave the entire state untouched', () => {
  const s = make({ purchases: [sale(1, 'rc', 2, 2000)] });
  const missing = updateUser(s, 'rc', { cart: [1, 99] });
  const owned = updateUser(s, 'rc', { cart: [1, 2] });
  for (const [state, id, reason] of [
    [s, 'rc', 'empty-cart'], [s, 'su', 'not-allowed'], [s, null, 'not-allowed'],
    [missing, 'rc', 'unknown-book'], [owned, 'rc', 'already-owned'],
  ]) {
    assert.deepEqual(R.checkout(state, id, 'today'), { state, outcome: { ok: false, reason } });
  }
  assert.deepEqual(R.getCart(R.removeFromCart(missing, 'rc', 99).state, 'rc'), [1]);
});

test('checkout refuses invalid prices and balances without a charge', () => {
  const s = fillCart(make(), 'rc', 1, 2);
  const badPrice = R.updateBook(s, 2, { price: -1 });
  const badBalance = updateUser(s, 'rc', { balance: null });
  for (const state of [badPrice, badBalance]) {
    assert.deepEqual(R.checkout(state, 'rc', 'today'), { state, outcome: { ok: false, reason: 'invalid-amount' } });
  }
});

test('saved duplicate IDs result in one item and one purchase per book', () => {
  const s = updateUser(make(), 'rc', { cart: [1, 1, 2] });
  assert.deepEqual(R.getCart(s, 'rc'), [1, 2]);
  const result = R.checkout(s, 'rc', 'today');
  assert.equal(result.outcome.paid, 3000);
  assert.deepEqual(result.state.purchases.map(p => p.bookId), [1, 2]);
  assert.deepEqual(R.getCart(result.state, 'rc'), []);
});

test('buying a single book directly removes just that book from the customer cart', () => {
  const s = fillCart(fillCart(make(), 'rc', 1, 2), 'vc', 1);
  const result = R.purchase(s, 'rc', 1, 'today');
  assert.equal(result.outcome.ok, true);
  assert.deepEqual(R.getCart(result.state, 'rc'), [2]);
  assert.deepEqual(R.getCart(result.state, 'vc'), [1]);
  assert.equal(R.checkout(result.state, 'rc', 'later').outcome.ok, true);
});

test('cart purchases qualify for purchaser review weight and retain duplicate-review protection', () => {
  let s = fillCart(make(), 'rc', 1, 2);
  s = R.checkout(s, 'rc', 'today').state;
  const input = { userId: 'rc', bookId: 2, stars: 5, text: 'Loved it', now: 'today' };
  const review = R.addReview(s, input);
  assert.equal(review.outcome.ok, true);
  assert.equal(review.state.reviews[0].purchaser, true);
  assert.equal(review.state.reviews[0].weight, R.CONFIG.PURCHASER_WEIGHT);
  assert.deepEqual(R.addReview(review.state, { ...input, stars: 1 }), {
    state: review.state, outcome: { ok: false, reason: 'duplicate-review' },
  });
});
