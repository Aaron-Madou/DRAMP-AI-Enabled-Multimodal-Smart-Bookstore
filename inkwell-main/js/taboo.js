/* Taboo word engine (Task #14).
   Two jobs:
   1. Load the shop's banned words from data/taboo.txt (one word per line) so the list lives in a file
      anyone can edit, not only in the admin page.
   2. Match words more cleverly than "exact word only". A person who writes "idiots", "stuuupid",
      "id1ot" or "st*pid" is still saying the banned word.
   Matching is still WHOLE WORD only (the text is cut into words first), so a harmless word that merely
   contains a banned one is never flagged, and titles and authors in the catalogue are protected.
   Pure logic, tested in Node (tests/taboo.test.js). Only load() needs a browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else (root.Inkwell = root.Inkwell || {}).Taboo = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const CONFIG = Object.freeze({
    FILE: 'data/taboo.txt',
    SUFFIXES: ['s', 'es', 'ed', 'ing'], // same word, other form: idiot / idiots, scam / scammed / scamming
    MIN_STEM: 3,                        // never cut a word below this many letters
  });

  /** Characters people swap for letters: 0=o 3=e 4=a 5=s 7=t @=a $=s. "1" can be i or l, so it has its own handling. */
  const LEET = { 0: 'o', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

  // A "word" here is letters and digits, plus @ $ * which people use to disguise letters.
  const TOKEN = /[\p{L}\p{N}_@$*]+/gu;

  /** Lower-case and remove accents, so "Idiöt" and "idiot" are the same letters. */
  const plain = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  /** Turns the text of taboo.txt into a clean list. Blank lines and lines starting with # are ignored. One word per line. */
  function parseList(text) {
    const seen = new Set();
    String(text == null ? '' : text).split(/\r?\n/).forEach(line => {
      const w = plain(line.replace(/\s+#.*$/, '').trim());
      if (w && !w.startsWith('#') && /^[\p{L}\p{N}_]+$/u.test(w)) seen.add(w);
    });
    return [...seen];
  }

  const swapLeet = (t, one) => t.replace(/[03457@$1]/g, c => (c === '1' ? one : LEET[c] || c));
  const collapse = (t, keep) => t.replace(/(.)\1{2,}/gu, '$1'.repeat(keep)); // only runs of 3+ letters, which real words never have

  /** Every plain-word reading of one typed word: disguised letters undone, stretched letters squeezed, endings removed. */
  function readings(token) {
    const t = plain(token);
    const bases = new Set([t, swapLeet(t, 'i'), swapLeet(t, 'l')]);
    const out = new Set();
    bases.forEach(b => {
      [b, collapse(b, 1), collapse(b, 2)].forEach(v => {
        out.add(v);
        CONFIG.SUFFIXES.forEach(s => {
          if (!v.endsWith(s) || v.length - s.length < CONFIG.MIN_STEM) return;
          const stem = v.slice(0, -s.length);
          out.add(stem);
          if (stem.length > CONFIG.MIN_STEM && stem.endsWith(stem[stem.length - 1].repeat(2))) out.add(stem.slice(0, -1)); // scammed -> scamm -> scam
        });
      });
    });
    return out;
  }

  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /** Spans [start, end) of the text that are catalogue names ("Moby-Dick"), which are never flagged. */
  function protectedSpans(text, names) {
    const parts = (names || [])
      .map(n => String(n || '').match(/[\p{L}\p{N}]+/gu))
      .filter(w => w && w.length)
      .map(w => w.map(escapeRe).join('[^\\p{L}\\p{N}]+'));
    if (!parts.length) return [];
    const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
    const spans = [];
    let m;
    while ((m = re.exec(text)) !== null) { spans.push([m.index, m.index + m[0].length]); if (!m[0].length) re.lastIndex++; }
    return spans;
  }

  /** "st*pid": a * stands for exactly one hidden letter. Needs at least two real letters so a lone * or *** is ignored. */
  function wildcardHit(token, list) {
    const t = plain(token);
    if (t.length < 3 || (t.match(/[\p{L}]/gu) || []).length < 2) return false;
    const re = new RegExp(`^${t.split('').map(c => (c === '*' ? '.' : escapeRe(c))).join('')}$`, 'u');
    return list.some(w => w.length === t.length && re.test(w));
  }

  /**
   * Finds banned words in text. words: the banned list. options.protect: catalogue names to leave alone.
   * Returns { count, masked } where masked has every banned word replaced by a single *.
   */
  function check(text, words, { protect = [] } = {}) {
    const source = String(text == null ? '' : text);
    const list = [...new Set((words || []).map(w => plain(w).trim()).filter(Boolean))];
    const set = new Set(list);
    const spans = protectedSpans(source, protect);
    let count = 0;
    const masked = source.replace(TOKEN, (word, offset) => {
      if (spans.some(([a, b]) => offset >= a && offset < b)) return word;
      const hit = word.includes('*') ? wildcardHit(word, list) : [...readings(word)].some(r => set.has(r));
      if (!hit) return word;
      count += 1;
      return '*';
    });
    return { count, masked };
  }

  // ---- the file list ----------------------------------------------------

  let fileWords = [];
  let status = { loaded: false, count: 0, error: null };

  const setFileWords = words => { fileWords = parseList(Array.isArray(words) ? words.join('\n') : words); status = { loaded: true, count: fileWords.length, error: null }; return fileWords; };
  const getFileWords = () => fileWords;
  const getStatus = () => ({ ...status });

  /** Browser only: reads data/taboo.txt. If it cannot be read the shop keeps working with the admin list alone. */
  async function load(url = CONFIG.FILE, fetchFn = root.fetch && root.fetch.bind(root)) {
    try {
      if (!fetchFn) throw new Error('This browser cannot load the word list.');
      const res = await fetchFn(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${url} was not found (HTTP ${res.status})`);
      setFileWords(await res.text());
    } catch (e) {
      fileWords = [];
      status = { loaded: false, count: 0, error: (e && e.message) || 'The word list could not be loaded.' };
    }
    return getStatus();
  }

  // ---- managing the list (the super-user's search / add / remove) ------------
  // state.taboo     = words the super-user added.
  // state.tabooOff  = words from data/taboo.txt that the super-user switched off (optional, missing = none).
  // A word is active when it was added, or it is in the file and not switched off.

  const WORD = /^[\p{L}\p{N}_]+$/u;
  const cleanAll = list => [...new Set((list || []).map(w => plain(w).trim()).filter(Boolean))];

  /** The words that are actually enforced. The file list is a parameter so it can be tested. */
  function activeWords(adminList, off, fileList = fileWords) {
    const switchedOff = new Set(cleanAll(off));
    return [...new Set([...cleanAll(adminList), ...cleanAll(fileList).filter(w => !switchedOff.has(w))])];
  }

  /** Every active word as { word, fromFile, added }, A to Z. */
  function listAll(state, fileList = fileWords) {
    const admin = new Set(cleanAll(state.taboo));
    const file = new Set(cleanAll(fileList));
    return activeWords(state.taboo, state.tabooOff, fileList)
      .sort((a, b) => a.localeCompare(b))
      .map(word => ({ word, fromFile: file.has(word), added: admin.has(word) }));
  }

  /** Active words that contain the search text (any capitalisation). An empty search matches everything. */
  function search(state, query, fileList = fileWords) {
    const q = plain(query).trim();
    return listAll(state, fileList).filter(x => !q || x.word.includes(q));
  }

  /** Words from the file that are switched off, A to Z, so they can be restored. */
  function switchedOff(state, fileList = fileWords) {
    const file = new Set(cleanAll(fileList));
    const admin = new Set(cleanAll(state.taboo));
    return cleanAll(state.tabooOff).filter(w => file.has(w) && !admin.has(w)).sort((a, b) => a.localeCompare(b));
  }

  /** Adds a word. Returns { ok, state } or { ok: false, reason: 'empty' | 'invalid' | 'duplicate' }. */
  function add(state, raw, fileList = fileWords) {
    const w = plain(raw).trim();
    if (!w) return { ok: false, reason: 'empty' };
    if (!WORD.test(w)) return { ok: false, reason: 'invalid' };
    if (listAll(state, fileList).some(x => x.word === w)) return { ok: false, reason: 'duplicate' };
    const off = cleanAll(state.tabooOff);
    if (cleanAll(fileList).includes(w) && off.includes(w)) return { ok: true, state: { ...state, tabooOff: off.filter(x => x !== w) } }; // it is a file word: switch it back on
    return { ok: true, state: { ...state, taboo: [...cleanAll(state.taboo), w] } };
  }

  /** Removes a word from whichever list it is on. Returns { ok, state } or { ok: false, reason: 'missing' }. */
  function remove(state, raw, fileList = fileWords) {
    const w = plain(raw).trim();
    if (!listAll(state, fileList).some(x => x.word === w)) return { ok: false, reason: 'missing' };
    const admin = cleanAll(state.taboo);
    const off = cleanAll(state.tabooOff);
    const inFile = cleanAll(fileList).includes(w);
    return { ok: true, state: { ...state, taboo: admin.filter(x => x !== w), ...(inFile ? { tabooOff: [...new Set([...off, w])] } : {}) } };
  }

  /** Switches a file word back on. */
  function restore(state, raw) {
    const w = plain(raw).trim();
    const off = cleanAll(state.tabooOff);
    if (!off.includes(w)) return { ok: false, reason: 'missing' };
    return { ok: true, state: { ...state, tabooOff: off.filter(x => x !== w) } };
  }

  return { CONFIG, plain, parseList, readings, protectedSpans, check, setFileWords, getFileWords, getStatus, load, activeWords, listAll, search, switchedOff, add, remove, restore };
});
