'use strict';
// Taboo word file and smarter matching (Task #14).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const T = require('../js/taboo.js');
const R = require('../js/rules.js');

const WORDS = ['spam', 'scam', 'idiot', 'stupid', 'trash', 'dick', 'ass'];
const hits = (text, words = WORDS, protect = []) => T.check(text, words, { protect });

// ---- reading the word file ----------------------------------------------

test('parseList keeps one word per line and ignores blanks, comments and phrases', () => {
  const text = '# header\n\nspam\r\n  Scam  \nidiot # trailing note\nTWO WORDS\nspam\n#hidden\nbad-word\n';
  assert.deepEqual(T.parseList(text), ['spam', 'scam', 'idiot']);
});

test('parseList lower-cases, removes accents and copes with junk input', () => {
  assert.deepEqual(T.parseList('Idiöt\nSTUPID'), ['idiot', 'stupid']);
  assert.deepEqual(T.parseList(''), []);
  assert.deepEqual(T.parseList(null), []);
  assert.deepEqual(T.parseList(undefined), []);
});

test('the real data/taboo.txt parses, keeps the original five words and has no duplicates', () => {
  const text = fs.readFileSync(path.join(__dirname, '../data/taboo.txt'), 'utf8');
  const list = T.parseList(text);
  ['spam', 'scam', 'idiot', 'trash', 'stupid'].forEach(w => assert.ok(list.includes(w), w));
  assert.equal(list.length, 20);
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  assert.equal(new Set(lines).size, lines.length);
});

// ---- the old rules still hold --------------------------------------------

test('whole words only, any capitalisation, and the rest of the text is untouched', () => {
  assert.deepEqual(hits('This SPAM is fine'), { count: 1, masked: 'This * is fine' });
  assert.deepEqual(hits('Spammer talk'), { count: 0, masked: 'Spammer talk' });
});

test('harmless words that merely contain a banned word are never flagged', () => {
  ['assist', 'class', 'assess', 'passing', 'bass', 'glasses', 'massive', 'trashcan', 'hello', 'Scunthorpe'].forEach(w =>
    assert.equal(hits(w).count, 0, w));
});

test('punctuation around a word does not hide it', () => {
  assert.equal(hits('What an idiot!').masked, 'What an *!');
  assert.equal(hits('"spam", "scam".').count, 2);
});

test('an empty list or empty text never flags anything', () => {
  assert.deepEqual(hits('spam', []), { count: 0, masked: 'spam' });
  assert.deepEqual(hits('', WORDS), { count: 0, masked: '' });
  assert.deepEqual(T.check(undefined, undefined), { count: 0, masked: '' });
});

// ---- the new, smarter matching -------------------------------------------

test('other forms of a banned word are caught: plurals, -ed and -ing', () => {
  assert.equal(hits('idiots everywhere').count, 1);
  assert.equal(hits('they scammed me').count, 1);
  assert.equal(hits('stop spamming').count, 1);
  assert.equal(hits('trashes').count, 1);
});

test('stretched letters are caught', () => {
  assert.equal(hits('stuuuupid').count, 1);
  assert.equal(hits('ssspam').count, 1);
  assert.equal(hits('idiooooot').count, 1);
});

test('numbers and symbols swapped for letters are caught', () => {
  assert.equal(hits('id1ot').count, 1);   // 1 as i
  assert.equal(hits('5cam').count, 1);    // 5 as s
  assert.equal(hits('tr@sh').count, 1);   // @ as a
  assert.equal(hits('$pam').count, 1);    // $ as s
  assert.equal(hits('stup1d').count, 1);
  assert.equal(hits('1d1ot').count, 1);   // both 1s
  assert.equal(hits('d1ck').count, 1);
});

test('one hidden letter shown as * is caught', () => {
  assert.equal(hits('st*pid').count, 1);
  assert.equal(hits('s*am').count, 1);
  assert.equal(hits('id*ot').masked, '*');
});

test('stars on their own, and unrelated words with a star, are not flagged', () => {
  assert.equal(hits('5 * stars ***').count, 0);
  assert.equal(hits('gr*at book').count, 0);
});

test('accents do not hide a word', () => {
  assert.equal(hits('idiöt').count, 1);
  assert.equal(hits('STÜPID').count, 1);
  assert.equal(hits('stúpid').count, 1);
});

test('each banned word counts once, however it is written', () => {
  assert.deepEqual(hits('spam SPAM $pam idiots'), { count: 4, masked: '* * * *' });
});

test('real sentences: a normal review passes, an angry one is caught', () => {
  assert.equal(hits('A wonderful, thoughtful read. I loved the ending and the classic prose.').count, 0);
  assert.equal(hits('What a st*pid, id1ot, trashy scam!').count, 3); // trashy is a different word, so not counted
});

// ---- protected catalogue names ---------------------------------------------

test('a catalogue title that contains a banned word is left alone', () => {
  const protect = ['Moby-Dick', 'Herman Melville'];
  assert.equal(hits('I loved Moby-Dick', WORDS, protect).count, 0);
  assert.equal(hits('moby dick was long', WORDS, protect).count, 0);
  assert.equal(hits('MOBY-DICK!', WORDS, protect).masked, 'MOBY-DICK!');
});

test('protection covers only the name itself, not the same word elsewhere', () => {
  const protect = ['Moby-Dick'];
  assert.deepEqual(hits('Moby-Dick but you dick', WORDS, protect), { count: 1, masked: 'Moby-Dick but you *' });
  assert.equal(hits('dick', WORDS, protect).count, 1);
});

test('protection needs the whole name, and ignores odd names', () => {
  assert.equal(hits('Moby', WORDS, ['Moby-Dick']).count, 0);
  assert.equal(hits('Dick', WORDS, ['Moby-Dick']).count, 1);
  assert.equal(hits('Moby-Dickens', WORDS, ['Moby-Dick']).count, 0); // not a banned word, nothing to protect
  assert.doesNotThrow(() => hits('spam', WORDS, ['', null, undefined, '(((', '.*', '$^']));
  assert.equal(hits('spam', WORDS, ['', null, '.*']).count, 1);
});

test('every book title, author and description in the shop passes the filter', () => {
  const ctx = vm.createContext({ self: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/rules.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/data.js'), 'utf8'), ctx);
  const fileWords = T.parseList(fs.readFileSync(path.join(__dirname, '../data/taboo.txt'), 'utf8'));
  const books = ctx.self.Inkwell.Data.seed().books;
  const protect = books.flatMap(b => [b.title, b.author]);
  books.forEach(b => {
    [b.title, b.author, b.description].forEach(text =>
      assert.equal(T.check(text, fileWords, { protect }).count, 0, `${b.title}: ${text}`));
  });
});

// ---- the loader ---------------------------------------------------------------

test('load reads the file, remembers the words and reports success', async () => {
  const fake = async () => ({ ok: true, status: 200, text: async () => '# list\nspam\nscam\n' });
  const status = await T.load('data/taboo.txt', fake);
  assert.deepEqual(status, { loaded: true, count: 2, error: null });
  assert.deepEqual(T.getFileWords(), ['spam', 'scam']);
});

test('load fails softly: a missing file, a network error and no fetch all leave an empty list and a reason', async () => {
  let status = await T.load('x', async () => ({ ok: false, status: 404, text: async () => '' }));
  assert.equal(status.loaded, false);
  assert.match(status.error, /404/);
  assert.deepEqual(T.getFileWords(), []);
  status = await T.load('x', async () => { throw new Error('offline'); });
  assert.deepEqual(status, { loaded: false, count: 0, error: 'offline' });
  status = await T.load('x', null);
  assert.equal(status.loaded, false);
  assert.match(status.error, /cannot load/);
});

test('setFileWords accepts a list or text and is replaced by the next load', () => {
  T.setFileWords(['Spam', 'spam', 'scam']);
  assert.deepEqual(T.getFileWords(), ['spam', 'scam']);
  T.setFileWords('idiot\nstupid');
  assert.deepEqual(T.getFileWords(), ['idiot', 'stupid']);
});

// ---- wired into the business rules ----------------------------------------------

test('Rules.tabooCheck uses the file words as well as the admin list', () => {
  T.setFileWords(['idiot']);
  const r = R.tabooCheck('spam and an idiot', ['spam']);
  assert.deepEqual({ count: r.count, masked: r.masked }, { count: 2, masked: '* and an *' });
  T.setFileWords([]);
  assert.equal(R.tabooCheck('spam and an idiot', ['spam']).count, 1);
});

test('Rules.tabooCheck still blocks above the limit and allows up to it', () => {
  T.setFileWords(['idiot', 'stupid']);
  assert.equal(R.tabooCheck('spam scam idiot', ['spam', 'scam']).blocked, false);
  assert.equal(R.tabooCheck('spam scam idiot stupid', ['spam', 'scam']).blocked, true);
  T.setFileWords([]);
});

test('Rules.tabooCheck catches disguised words from the admin list too', () => {
  assert.equal(R.tabooCheck('what a sp@m', ['spam']).count, 1);
});

test('a review that names a book with a banned word in its title is accepted unmasked', () => {
  const ctx = vm.createContext({ self: {} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/rules.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/data.js'), 'utf8'), ctx);
  const seed = ctx.self.Inkwell.Data.seed();
  T.setFileWords(T.parseList(fs.readFileSync(path.join(__dirname, '../data/taboo.txt'), 'utf8')));
  const moby = seed.books.find(b => b.title === 'Moby-Dick');
  const user = seed.users.find(u => u.type === 'RC');
  const { state, outcome } = R.addReview(seed, { userId: user.id, bookId: moby.id, stars: 5, text: 'Moby-Dick is a classic.', now: 'd' });
  T.setFileWords([]);
  assert.equal(outcome.ok, true);
  assert.equal(outcome.masked, 0);
  assert.equal(state.reviews[state.reviews.length - 1].text, 'Moby-Dick is a classic.');
});

// ---- Task #14: admin list management (search, remove, restore) ----
const T2 = require('../js/taboo.js');
const FILE = ['spam', 'scam', 'badword'];
const base = () => ({ taboo: ['rude'], tabooOff: undefined });

test('listAll merges file words and added words, A to Z', () => {
  const all = T2.listAll(base(), FILE);
  assert.deepEqual(all.map(x => x.word), ['badword', 'rude', 'scam', 'spam']);
  assert.equal(all.find(x => x.word === 'rude').fromFile, false);
  assert.equal(all.find(x => x.word === 'spam').fromFile, true);
});

test('search finds part of a word and an empty query shows everything', () => {
  assert.deepEqual(T2.search(base(), 'sc', FILE).map(x => x.word), ['scam']);
  assert.equal(T2.search(base(), '  ', FILE).length, 4);
  assert.equal(T2.search(base(), 'zzz', FILE).length, 0);
});

test('remove deletes an added word and switches a file word off', () => {
  let r = T2.remove(base(), 'rude', FILE);
  assert.ok(r.ok); assert.deepEqual(r.state.taboo, []);
  r = T2.remove(base(), 'spam', FILE);
  assert.ok(r.ok); assert.deepEqual(r.state.tabooOff, ['spam']);
  assert.ok(!T2.listAll(r.state, FILE).some(x => x.word === 'spam'));
  assert.equal(T2.remove(base(), 'nothing', FILE).reason, 'missing');
});

test('restore switches a file word back on, add also restores it', () => {
  const off = T2.remove(base(), 'spam', FILE).state;
  assert.deepEqual(T2.switchedOff(off, FILE), ['spam']);
  const back = T2.restore(off, 'spam');
  assert.ok(back.ok); assert.ok(T2.listAll(back.state, FILE).some(x => x.word === 'spam'));
  const viaAdd = T2.add(off, 'spam', FILE);
  assert.ok(viaAdd.ok); assert.ok(!(viaAdd.state.tabooOff || []).includes('spam'));
});

test('add rejects empty, invalid and duplicate words', () => {
  assert.equal(T2.add(base(), '', FILE).reason, 'empty');
  assert.equal(T2.add(base(), 'two words', FILE).reason, 'invalid');
  assert.equal(T2.add(base(), 'rude', FILE).reason, 'duplicate');
  assert.equal(T2.add(base(), 'spam', FILE).reason, 'duplicate');
  assert.deepEqual(T2.add(base(), 'Fresh', FILE).state.taboo, ['rude', 'fresh']);
});

test('a switched-off file word no longer blocks a comment', () => {
  const Rules = require('../js/rules.js');
  T2.setFileWords(['spam']);
  assert.ok(Rules.tabooCheck('this is spam', [], [], []).count > 0);
  assert.equal(Rules.tabooCheck('this is spam', [], [], ['spam']).count, 0);
  T2.setFileWords([]);
});
