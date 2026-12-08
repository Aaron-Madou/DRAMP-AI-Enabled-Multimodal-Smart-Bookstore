'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createContext, runInContext } = require('node:vm');

const project = join(__dirname, '..');
const site = createContext({ self: {} });
for (const file of ['rules.js', 'ui.js', 'views-public.js']) {
  runInContext(readFileSync(join(project, 'js', file), 'utf8'), site, { filename: file });
}
const { UI, ViewsPublic } = site.self.Inkwell;

const book = (id, category, baseViews) => ({
  id, category, baseViews, title: `Book ${id}`, author: 'Sample Author', year: 1900,
  description: 'A sample book.', price: 1000, color: '#335544',
});
const reader = { id: 'reader', type: 'RC', status: 'active' };
const catalog = {
  books: [book(1, 'Mystery', 2), book(2, 'Mystery', 6), book(3, 'Adventure', 5),
    book(4, 'History', 9), book(5, 'Fantasy', 8)],
  views: [{ userId: reader.id, bookId: 3 }, { userId: 'another-reader', bookId: 3 },
    { userId: 'another-reader', bookId: 5 }],
  purchases: [{ userId: reader.id, bookId: 1 }, { userId: 'another-reader', bookId: 5 }],
  reviews: [{ bookId: 3, stars: 5, weight: 1 }, { bookId: 1, stars: 4, weight: 1 }],
};

function assertFeaturedRanks(state, user, expectedIds) {
  const html = ViewsPublic.home({ state, user });
  const stack = html.match(/<div class="hero__stack"[^>]*>([\s\S]*?)<\/div>\s*<\/section>/)?.[1];
  const list = html.match(/<ol class="top-list">([\s\S]*?)<\/ol>/)?.[1];
  assert.notEqual(stack, undefined, 'The homepage should render a hero stack.');
  assert.notEqual(list, undefined, 'The homepage should render a recommendation list.');

  const listedIds = Array.from(list.matchAll(/class="top-item__link" href="#\/book\/(\d+)"/g),
    ([, id]) => Number(id));
  assert.deepEqual(listedIds, expectedIds);

  const heroBooks = [...stack.matchAll(/class="hero__book hero__book--(\d+)"[^>]*>\s*/g)];
  assert.deepEqual(heroBooks.map(([, rank]) => Number(rank)), listedIds.map((_, index) => index + 1));
  for (const [index, id] of listedIds.entries()) {
    const expectedCover = UI.cover(state.books.find(book => book.id === id), 'lg');
    const opening = heroBooks[index];
    assert.ok(stack.startsWith(expectedCover, opening.index + opening[0].length),
      `Hero rank ${index + 1} should show recommendation ${id}.`);
  }
}

test('the visitor homepage uses the popular ranking in the hero and list', () => {
  assertFeaturedRanks(catalog, null, [5, 4, 3]);
});

test('customers without history see the popular ranking in the hero and list', () => {
  for (const type of ['RC', 'VC']) {
    assertFeaturedRanks(catalog, { id: 'new-reader', type, status: 'active' }, [5, 4, 3]);
  }
});

test('the hero follows the personalized ranking from reading and purchase history', () => {
  assertFeaturedRanks(catalog, reader, [3, 1, 2]);
});

test('short catalogs render only the available ranks in both sections', () => {
  const cases = [
    { popular: [], personal: [] },
    { popular: [1], personal: [1] },
    { popular: [4, 1], personal: [1, 4] },
  ];
  for (const { popular, personal } of cases) {
    const state = { ...catalog, books: catalog.books.filter(book => popular.includes(book.id)) };
    assertFeaturedRanks(state, null, popular);
    assertFeaturedRanks(state, reader, personal);
  }
});

const css = readFileSync(join(project, 'css', 'pages.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = new Map(Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ([, selector, body]) => [selector.trim().replace(/\s+/g, ' '), body]));

function declarations(selector) {
  const body = rules.get(selector);
  assert.notEqual(body, undefined, `Missing CSS rule for ${selector}.`);
  return Object.fromEntries(Array.from(body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g),
    ([, name, value]) => [name, value.trim()]));
}

function percent(value) {
  assert.match(value, /^\d+(?:\.\d+)?%$/);
  return Number.parseFloat(value);
}

test('the hero CSS puts rank one in the center foreground and ranks two and three on the sides', () => {
  const base = declarations('.hero__book');
  assert.equal(base.position, 'absolute');
  const halfWidth = percent(base.width) / 2;
  const [first, second, third] = [1, 2, 3].map(rank => declarations(`.hero__book--${rank}`));

  assert.equal(percent(first.left) + halfWidth, 50);
  assert.ok(percent(second.left) + halfWidth < 50, 'Rank two should be left of center.');
  assert.ok(percent(third.left) + halfWidth > 50, 'Rank three should be right of center.');
  assert.ok(Number(first['z-index']) > Math.max(Number(second['z-index']), Number(third['z-index'])),
    'Rank one should be stacked above both side covers.');
  assert.match(second.transform, /rotate\(-[\d.]+deg\)/);
  assert.match(third.transform, /rotate\([\d.]+deg\)/);
});

test('the hero hover rules move the side covers outward', () => {
  const prefix = '.hero__stack:hover .hero__book--';
  const hoverTargets = [...rules.keys()].filter(selector => selector.startsWith(prefix)).sort();
  assert.deepEqual(hoverTargets, [`${prefix}2`, `${prefix}3`]);
  for (const [rank, direction] of [[2, -1], [3, 1]]) {
    const { transform } = declarations(`${prefix}${rank}`);
    const offset = transform?.match(/translateX\((-?[\d.]+)px\)/)?.[1];
    assert.equal(Math.sign(Number(offset)), direction, `Rank ${rank} should move outward on hover.`);
  }
});
