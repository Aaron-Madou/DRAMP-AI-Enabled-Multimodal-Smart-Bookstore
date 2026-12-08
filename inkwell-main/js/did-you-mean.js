/* "Did you mean ...?" for the Browse search box (Task #13a).
   When a search finds nothing, look at each typed word. A word that matches nothing is compared
   with every word in the catalogue (titles, authors, categories) and swapped for the closest one
   if it is only a few typing slips away. "Francenstien" -> "frankenstein".
   "Closeness" is edit distance: how many one-letter fixes (insert, delete, change, or swap two
   neighbours) turn the typed word into a real one. Pure logic, tested in Node (tests/did-you-mean.test.js). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.Inkwell = root.Inkwell || {}).DidYouMean = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONFIG = Object.freeze({
    MIN_LENGTH: 3,       // words shorter than this are never "fixed" (too easy to guess wrong)
    SHORT_WORD: 4,       // words this short or shorter must keep their first letter
  });

  /** Same word-splitting as the real search (rules.js `words`), so we agree on what a "word" is. */
  const words = s => String(s == null ? '' : s).toLowerCase().match(/[\p{L}\p{N}_]+/gu) || [];

  /** Lower-case and remove accents, so "bronte" and "Brontë" count as the same letters. */
  const plain = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  /** How many slips a word of this length may have: 1 for short words, up to 3 for long ones. */
  function allowedEdits(length) {
    if (length < CONFIG.MIN_LENGTH) return 0;
    if (length <= 7) return 1;
    if (length <= 11) return 2;
    return 3;
  }

  /**
   * Edit distance with swaps (Damerau-Levenshtein, "optimal string alignment" kind).
   * Gives up early and returns max + 1 once the answer is certainly bigger than max.
   */
  function editDistance(a, b, max = Infinity) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    const rows = [];
    for (let i = 0; i <= a.length; i++) { rows.push(new Array(b.length + 1).fill(0)); rows[i][0] = i; }
    for (let j = 0; j <= b.length; j++) rows[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      let rowBest = Infinity;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let d = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2][j - 2] + 1); // two neighbours swapped
        rows[i][j] = d;
        if (d < rowBest) rowBest = d;
      }
      if (rowBest > max) return max + 1;
    }
    return rows[a.length][b.length];
  }

  /** Every word the catalogue can show: { word, count } where count = how many books use it. */
  function vocabulary(books) {
    const seen = new Map();
    books.forEach(b => {
      const own = new Set(words(`${b.title} ${b.author} ${b.category}`));
      own.forEach(w => seen.set(w, (seen.get(w) || 0) + 1));
    });
    return [...seen].map(([word, count]) => ({ word, count }));
  }

  /** Closest catalogue word to a mistyped one, or null. Fewest slips wins, then the more common word, then A-Z. */
  function closestWord(term, vocab) {
    const typed = plain(term);
    const max = allowedEdits(typed.length);
    if (!max) return null;
    let best = null;
    for (const v of vocab) {
      const cand = plain(v.word);
      if (typed.length <= CONFIG.SHORT_WORD && cand[0] !== typed[0]) continue;
      const d = editDistance(typed, cand, max);
      if (d > max) continue;
      if (!best || d < best.d || (d === best.d && (v.count > best.count || (v.count === best.count && v.word < best.word)))) {
        best = { word: v.word, d, count: v.count };
      }
    }
    return best ? best.word : null;
  }

  /**
   * Suggests a corrected search for a query that found nothing, or null.
   * books: the catalogue. query: what the person typed.
   * works(candidateQuery): optional; return true only if searching for the candidate really finds books
   *   (this lets the caller include the filters the person has switched on, so we never suggest a dead end).
   * Returns { query, label }: query is what to search, label is how to show it.
   */
  function suggest(books, query, works = () => true) {
    const terms = words(query);
    if (!terms.length || !books.length) return null;
    const haystacks = books.map(b => `${b.title} ${b.author} ${b.category} ${b.description}`.toLowerCase());
    const vocab = vocabulary(books);
    let changed = false;
    const fixed = terms.map(t => {
      if (haystacks.some(h => h.includes(t))) return t;       // the real search already finds this word
      const better = closestWord(t, vocab);
      if (better) { changed = true; return better; }
      return t;
    });
    if (!changed) return null;
    const candidate = fixed.join(' ');
    if (!works(candidate)) return null;
    const tidy = s => plain(words(s).join(' '));
    const named = books.find(b => tidy(b.title) === tidy(candidate)) || null;
    const writer = books.find(b => tidy(b.author) === tidy(candidate)) || null;
    return { query: candidate, label: named ? named.title : writer ? writer.author : candidate };
  }

  return { CONFIG, words, plain, allowedEdits, editDistance, vocabulary, closestWord, suggest };
});
