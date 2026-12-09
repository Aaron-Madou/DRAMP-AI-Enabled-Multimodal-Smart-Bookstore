'use strict';
// "Did you mean" search suggestions (Task #13a).
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/did-you-mean.js');
const R = require('../js/rules.js');

const BOOKS = [
  { id: 1, title: 'Pride and Prejudice', author: 'Jane Austen', category: 'Literature', description: 'Manners and marriage.' },
  { id: 2, title: 'Frankenstein', author: 'Mary Shelley', category: 'Science fiction', description: 'A scientist builds a creature.' },
  { id: 3, title: 'Dracula', author: 'Bram Stoker', category: 'Horror', description: 'A count from Transylvania.' },
  { id: 4, title: 'Jane Eyre', author: 'Charlotte Brontë', category: 'Literature', description: 'An orphan becomes a governess.' },
  { id: 5, title: 'Moby-Dick', author: 'Herman Melville', category: 'Adventure', description: 'A whale hunt.' },
  { id: 6, title: 'The Time Machine', author: 'H. G. Wells', category: 'Science fiction', description: 'Travel to the future.' },
  { id: 7, title: 'Sense and Sensibility', author: 'Jane Austen', category: 'Literature', description: 'Two sisters.' },
];
const q = (s, works) => D.suggest(BOOKS, s, works);

// ---- edit distance ------------------------------------------------------

test('editDistance counts inserts, deletes, changes and neighbour swaps', () => {
  assert.equal(D.editDistance('cat', 'cat'), 0);
  assert.equal(D.editDistance('cat', 'cart'), 1);   // one letter added
  assert.equal(D.editDistance('cart', 'cat'), 1);   // one letter removed
  assert.equal(D.editDistance('cat', 'cut'), 1);    // one letter changed
  assert.equal(D.editDistance('form', 'from'), 1);  // two neighbours swapped counts once
  assert.equal(D.editDistance('francenstien', 'frankenstein'), 2);
  assert.equal(D.editDistance('', 'abc'), 3);
});

test('editDistance gives up early once it is certainly too far', () => {
  assert.ok(D.editDistance('apple', 'zebra', 1) > 1);
  assert.ok(D.editDistance('a', 'abcdefgh', 2) > 2);
});

test('allowedEdits grows with word length and is zero for tiny words', () => {
  assert.equal(D.allowedEdits(2), 0);
  assert.equal(D.allowedEdits(3), 1);
  assert.equal(D.allowedEdits(7), 1);
  assert.equal(D.allowedEdits(8), 2);
  assert.equal(D.allowedEdits(12), 3);
});

// ---- suggestions --------------------------------------------------------

test('the example from the task: "Francenstien" suggests Frankenstein', () => {
  assert.deepEqual(q('Francenstien'), { query: 'frankenstein', label: 'Frankenstein' });
});

test('common typos in titles and authors are fixed', () => {
  assert.equal(q('drakula').query, 'dracula');
  assert.equal(q('jane austin').query, 'jane austen');
  assert.equal(q('prejudise').query, 'prejudice');
  assert.equal(q('Moby Dik').query, 'moby dick');
  assert.equal(q('frankenstien').query, 'frankenstein');
});

test('only the wrong word changes, the right ones stay', () => {
  assert.equal(q('pride and prejudise').query, 'pride and prejudice');
  assert.equal(q('pride and prejudise').label, 'Pride and Prejudice'); // matches a whole title
});

test('the label shows the book title or author when the fix matches one exactly', () => {
  assert.equal(q('mary sheley').label, 'Mary Shelley');
  assert.equal(q('time machin'), null); // "machin" is already part of "machine", so the real search finds it
  assert.equal(q('Charlotte Bronte').query, 'charlotte brontë'); // accent typed without the accent
  assert.equal(q('Charlotte Bronte').label, 'Charlotte Brontë');
});

test('a correctly spelled word that simply is not in any book gets no suggestion', () => {
  assert.equal(q('zebra'), null);
  assert.equal(q('xylophone'), null);
});

test('words that already match, and an empty box, give no suggestion', () => {
  assert.equal(q('dracula'), null);   // the real search finds it, nothing to fix
  assert.equal(q(''), null);
  assert.equal(q('   '), null);
  assert.equal(q('???'), null);
  assert.equal(D.suggest([], 'dracula'), null);
});

test('tiny words are never rewritten', () => {
  assert.equal(q('xq'), null);
  assert.equal(q('zz'), null);
});

test('short words must keep their first letter, so "cat" cannot become anything random', () => {
  const books = [{ id: 1, title: 'Bat Tales', author: 'A. Writer', category: 'Fantasy', description: '' }];
  assert.equal(D.suggest(books, 'cat'), null);
  assert.equal(D.suggest(books, 'bta').query, 'bat');   // same first letter, one swap: fine
});

test('too many slips means no suggestion', () => {
  assert.equal(q('fnkstn'), null);
  assert.equal(q('qqqqqqqq'), null);
});

test('the fewest slips wins, then the word more books share', () => {
  assert.equal(D.closestWord('jaen', D.vocabulary(BOOKS)), 'jane');  // one swap
  assert.equal(D.closestWord('jain', D.vocabulary(BOOKS)), null);    // two slips is too many for a 4-letter word
  const vocab = [{ word: 'bare', count: 1 }, { word: 'barn', count: 5 }];
  assert.equal(D.closestWord('bark', vocab), 'barn');     // tie on slips, 'barn' is used by more books
  const tie = [{ word: 'bbb', count: 2 }, { word: 'aaa', count: 2 }];
  assert.equal(D.closestWord('abb', [{ word: 'abc', count: 1 }, { word: 'abd', count: 1 }]), 'abc'); // tie on everything: A-Z
  assert.equal(D.closestWord('xxx', tie), null);
});

test('the caller can veto a suggestion that would still find nothing (for example because of a filter)', () => {
  assert.equal(q('francenstien', () => false), null);
  assert.deepEqual(q('francenstien', c => c === 'frankenstein').query, 'frankenstein');
});

test('it plays with the real search: the suggested query really finds the book', () => {
  const typed = 'Francenstien';
  assert.equal(R.searchBooks(BOOKS, { q: typed }).length, 0);
  const s = D.suggest(BOOKS, typed, c => R.searchBooks(BOOKS, { q: c }).length > 0);
  assert.equal(R.searchBooks(BOOKS, { q: s.query })[0].title, 'Frankenstein');
});

test('a filter that rules everything out means no suggestion, so we never offer a dead end', () => {
  const works = c => R.searchBooks(BOOKS, { q: c, category: 'Horror' }).length > 0; // Frankenstein is not Horror here
  assert.equal(D.suggest(BOOKS, 'francenstien', works), null);
});

test('accents are ignored when comparing, and the suggestion keeps the real spelling', () => {
  assert.equal(D.plain('Brontë'), 'bronte');
  assert.equal(D.closestWord('bronte', D.vocabulary(BOOKS)), 'brontë');
});
