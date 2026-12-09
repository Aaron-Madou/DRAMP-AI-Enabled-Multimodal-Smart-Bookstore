# Inkwell

A smart bookstore website built for a software engineering course. Browse public-domain classics, buy them with a demo balance, leave reviews, and get recommendations from a mood or a chat question.

## Run it

```
python3 -m http.server 8000
```

Then open http://localhost:8000. There is nothing to install.

## What it does

- Four kinds of users: visitor, registered customer, VIP customer, and super-user. Each sees different pages.
- Search the catalog by keyword, category, author, year, or a picture.
- Buy a book from its details page, or add books to your cart and check them out together. Your cart is saved to your account in this browser.
- Pay from your account balance. VIPs get 10% off each book. An unaffordable checkout is refused in full and costs one $1 fine. A negative balance suspends the account.
- Rate and review books. Banned words are masked, and too many get the comment blocked and the author warned.
- Sign in with your face through the camera. No passwords.
- Chat and mood matcher. They answer from local store info first. If you run [Ollama](https://ollama.com) (`ollama pull llama3.2`), they also use a local AI model.
- Admin tools: add books, manage banned words, reopen suspended accounts, view a finance report.

## Delete your review

Registered customers (RC), VIP customers (VC), and super-users (SU) can delete a review only when signed in to the active account that posted it. Anonymous visitors cannot delete reviews.

On the book's detail page, under **Readers say**, select **Delete Review** on your review, then confirm with **Delete review**. Select **Cancel** to keep it.

Deleting a review removes its comment and star rating. The rating count drops by one, and the book's weighted average is recalculated from the remaining ratings. A book with no remaining ratings shows **No ratings yet**. Inkwell saves successful deletions in your browser so they persist after a reload.

You can post a replacement review for the same book after deleting your previous review. Each account can have one review per book at a time.

## Try it

Pick a demo account on the Sign in page.

| Account | Try |
|---|---|
| Alex Rivera | Add funds and check out four different books to become VIP |
| Priya Shah | See the VIP discount at checkout and try the chat |
| Sam Lee | Confirm a checkout to see the fine and suspension |
| Morgan Ellis | Admin tools |

## Notes

- Data is saved in your browser only, and all money is fictional. The Reset link in the footer restores the sample data.
- Picture search matches cover colours, and face matching is a simple demo version. Neither is secure or production-grade.
- Run the tests with `node --test tests/*.test.js`.

Books are from [Project Gutenberg](https://www.gutenberg.org).
