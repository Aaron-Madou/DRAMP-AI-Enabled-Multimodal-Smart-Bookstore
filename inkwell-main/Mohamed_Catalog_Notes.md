# Inkwell catalog expansion by Mohamed Aboseria

## Step 1 — Task #4a. Expand the catalog

I added six books using the existing catalog structure. Each entry includes a title, author, publication year, category, demo price, cover color, searchable tags, and a short description.

| Book | Author | Year |
| --- | --- | --- |
| Sense and Sensibility | Jane Austen | 1811 |
| The Invisible Man | H. G. Wells | 1897 |
| Through the Looking-Glass | Lewis Carroll | 1871 |
| The Mysterious Affair at Styles | Agatha Christie | 1920 |
| The Call of the Wild | Jack London | 1903 |
| The Turn of the Screw | Henry James | 1898 |

The starter catalog grew from 20 to 26 titles. New installations get all 26. Existing browser saves get a one-time update that preserves accounts, balances, carts, and book history. The update skips matching title-and-author pairs and assigns a new ID if an existing book or saved record already uses the proposed ID.

**Files:** `js/data.js`, `js/store.js`, `tests/cart.test.js`

To demo, open Browse, search for **The Invisible Man**, and open the result to show its author, year, category, and price.
