/* Sign in, registration, account and cart views (UC-03, UC-04, UC-05). */
(function (root) {
  'use strict';
  const NS = (root.Inkwell = root.Inkwell || {});
  const R = NS.Rules;
  const { esc, icon, typeLabel, fmtDate } = NS.UI;

  const cameraPanel = (primary) => `
    <div class="camera" id="cam-box">
      <video id="cam-video" autoplay playsinline muted aria-label="Camera preview"></video>
      <div class="camera__off" id="cam-off">${icon('camera')}<p>Camera is off</p></div>
    </div>
    <div class="row">
      <button type="button" class="btn btn--ghost" data-action="cam-start">${icon('camera')}<span>Turn on camera</span></button>
      ${primary}
    </div>
    <p id="cam-status" class="hint" role="status">You will be asked to blink once. Face data stays on this computer.</p>`;

  // Voice sign-up and sign-in (Task #2) submitted and live-tested by Mohamed Aboseria (@Maboseria1).
  const voicePanel = action => `
    <div class="row">
      <button type="button" class="btn btn--ghost" data-action="${action}" id="voice-btn">Record voice sample</button>
    </div>
    <p id="voice-status" class="hint" role="status">When recording starts, say “Inkwell is my smart bookstore.”</p>`;

  function login({ state }) {
    return `
    <header class="page-head"><h1 id="page-title" tabindex="-1">Sign in</h1>
      <p class="lede">There are no passwords. Choose your camera or microphone to sign in.</p></header>
    <div class="auth">
      <section class="panel" aria-labelledby="face-h"><h2 id="face-h">Sign in with your face</h2>
        ${cameraPanel(`<button type="button" class="btn btn--primary" data-action="face-login" id="scan-btn" disabled>${icon('user')}<span>Scan my face</span></button>`)}
        <h2>Sign in with your voice</h2>
        ${voicePanel('voice-login')}
        <p class="auth__alt">New here? <a href="#/register">Register an account</a></p></section>
      <section class="panel" aria-labelledby="demo-h"><h2 id="demo-h">Demo accounts</h2>
        <p class="hint">Use a sample account to try the demo.</p>
        <ul class="demo-list">${state.users.filter(u => !u.sample && !u.voiceSample).map(u => `
          <li><button type="button" class="demo-user" data-action="demo-login" data-id="${esc(u.id)}">
            <span class="avatar" aria-hidden="true">${esc(u.name[0])}</span>
            <span class="demo-user__text"><strong>${esc(u.name)}</strong><span class="muted">${typeLabel(u.type)}${u.status === 'suspended' ? ' &middot; suspended' : ''}</span></span>
            ${icon('arrow')}</button></li>`).join('')}</ul></section>
    </div>`;
  }

  function register(ctx) {
    const sampled = !!(ctx.ui.pendingSample || ctx.ui.pendingVoiceSample);
    return `
    <header class="page-head"><h1 id="page-title" tabindex="-1">Create an account</h1>
      <p class="lede">Enter your name, record a face or voice sample, and make a first deposit. You start as a registered customer.</p></header>
    <form class="auth auth--register" data-form="register" novalidate>
      <section class="panel" aria-labelledby="who-h"><h2 id="who-h">1. About you</h2>
        <div class="field"><label for="reg-name">Name</label><input id="reg-name" name="name" required maxlength="40" autocomplete="name"></div>
        <div class="field"><label for="reg-deposit">First deposit (USD)</label>
          <input id="reg-deposit" name="deposit" type="number" inputmode="decimal" min="0.01" step="0.01" required placeholder="25.00"></div>
        <ul class="chips" aria-label="Quick amounts">${[10, 25, 50].map(n => `<li><button type="button" class="chip" data-action="fill-deposit" data-amount="${n}">$${n}</button></li>`).join('')}</ul>
        <p class="hint">Just enter an amount. No card details are asked for. You can save a card later on your account page.</p></section>
      <section class="panel auth__sample" aria-labelledby="face2-h"><h2 id="face2-h">2. Face or voice sample</h2>
        ${cameraPanel(`<button type="button" class="btn btn--primary" data-action="face-capture" id="scan-btn" disabled>${icon('check')}<span>Capture sample</span></button>`)}
        ${voicePanel('voice-capture')}
        <p id="sample-state" class="${sampled ? 'ok sample-done' : 'hint'}">${sampled ? 'Sample captured.' : 'No sample yet.'}</p></section>
      <div class="auth__submit"><button class="btn btn--primary btn--lg" type="submit">Create account</button><div id="register-feedback" role="alert"></div></div>
    </form>`;
  }

  // ---- account (UC-04, R5.6) ------------------------------------------
  function account({ state, user }) {
    const st = R.statsOf(state, user.id);
    const history = state.purchases.filter(p => p.userId === user.id).slice().reverse();
    const cards = R.getCards(state, user.id);
    const isVip = user.type === 'VC';
    const needBuys = Math.max(0, R.CONFIG.PROMOTE_AFTER_PURCHASES + 1 - st.count);
    const needSpend = Math.max(0, R.CONFIG.PROMOTE_AFTER_SPENT + 1 - st.spent);
    return `
    <header class="page-head"><h1 id="page-title" tabindex="-1">Your account</h1>
      <p class="lede">${esc(user.name)} &middot; ${typeLabel(user.type)}</p></header>
    <div class="account">
      <section class="balance panel" aria-labelledby="bal-h">
        <h2 id="bal-h">Balance</h2><p class="balance__amount" aria-live="polite">${R.money(user.balance)}</p>
        <form data-form="deposit" class="deposit" novalidate>
          <div class="field"><label for="dep">Add funds (USD)</label>
            <input id="dep" name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" required placeholder="20.00"></div>
          <ul class="chips" aria-label="Quick amounts">${[10, 25, 50].map(n => `<li><button type="button" class="chip" data-action="fill-amount" data-amount="${n}">$${n}</button></li>`).join('')}</ul>
          <button class="btn btn--primary btn--block" type="submit">${icon('plus')}<span>Deposit</span></button>
          <div id="deposit-feedback" role="alert"></div></form>
        <p class="hint">Demo funds only.</p>
      </section>
      <div class="account__side">
        <section class="panel" aria-labelledby="prog-h"><h2 id="prog-h">${isVip ? 'VIP status' : 'Progress to VIP'}</h2>
          <dl class="stats"><div><dt>Purchases</dt><dd>${st.count}</dd></div><div><dt>Total paid</dt><dd>${R.money(st.spent)}</dd></div><div><dt>Warnings</dt><dd>${user.warnings}</dd></div></dl>
          ${isVip ? `<p class="badge badge--vip">${icon('crown')} VIP &middot; 10% off every purchase</p>`
            : `<label class="meter-label" for="vip-meter">${needBuys ? `${needBuys} more ${needBuys === 1 ? 'purchase' : 'purchases'}` : 'Purchase target met'}, or ${R.money(needSpend)} more spent, makes you VIP.</label>
               <progress id="vip-meter" max="${R.CONFIG.PROMOTE_AFTER_PURCHASES + 1}" value="${Math.min(st.count, R.CONFIG.PROMOTE_AFTER_PURCHASES + 1)}"></progress>`}
        </section>
        <section class="panel" aria-labelledby="cards-h"><h2 id="cards-h">Payment cards</h2>
          <div id="card-added" role="status"></div>
          ${cards.length ? `<ul class="cards">${cards.map(c => `<li class="card-row"><span><strong>${esc(c.brand)}</strong> ending ${esc(c.last4)}<span class="muted"> &middot; expires ${String(c.expMonth).padStart(2, '0')}/${c.expYear}</span></span>
            <button type="button" class="btn btn--ghost btn--sm" data-action="remove-card" data-id="${c.id}" aria-label="Remove ${esc(c.brand)} card ending ${esc(c.last4)}">Remove</button></li>`).join('')}</ul>`
            : '<p class="muted">No cards saved.</p>'}
          ${cards.length < R.MAX_CARDS ? `<form data-form="card" class="card-form" novalidate>
            <div class="field"><label for="card-name">Name on card</label><input id="card-name" name="name" autocomplete="cc-name" required></div>
            <div class="field"><label for="card-number">Card number</label><input id="card-number" name="number" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242" required></div>
            <div class="field-row">
              <div class="field"><label for="card-month">Month</label><input id="card-month" name="expMonth" type="number" inputmode="numeric" min="1" max="12" autocomplete="cc-exp-month" placeholder="MM" required></div>
              <div class="field"><label for="card-year">Year</label><input id="card-year" name="expYear" type="number" inputmode="numeric" min="2000" max="2100" autocomplete="cc-exp-year" placeholder="YYYY" required></div>
            </div>
            <button class="btn btn--primary" type="submit">${icon('plus')}<span>Add card</span></button>
            <div id="card-feedback" role="alert"></div></form>` : `<p class="hint">You have ${R.MAX_CARDS} cards, the most you can save. Remove one to add another.</p>`}
          <p class="hint">Demo only. We keep the brand, last 4 digits and expiry. The full number is never saved.</p>
        </section>
        <section class="panel" aria-labelledby="hist-h"><h2 id="hist-h">Purchase history</h2>
          ${history.length ? `<div class="table-wrap"><table><thead><tr><th scope="col">Book</th><th scope="col">Paid</th><th scope="col">Date</th></tr></thead><tbody>
            ${history.map(p => { const b = state.books.find(x => x.id === p.bookId); return `<tr><td><a href="#/book/${p.bookId}">${esc(b ? b.title : 'Removed book')}</a></td><td class="nowrap">${R.money(p.paid)}</td><td class="nowrap">${fmtDate(p.date)}</td></tr>`; }).join('')}</tbody></table></div>`
            : `<div class="empty empty--small"><p>No purchases yet.</p><a class="btn btn--ghost" href="#/browse">Browse books</a></div>`}
        </section>
      </div>
    </div>`;
  }

  // ---- shopping cart ---------------------------------------------------
  function cartTotals(user, { subtotal, total }) {
    return `<dl class="sum"><div><dt>Subtotal</dt><dd>${R.money(subtotal)}</dd></div>
      ${user.type === 'VC' ? `<div><dt>VIP discount (${R.CONFIG.VIP_DISCOUNT * 100}%)</dt><dd>${R.money(total - subtotal)}</dd></div>` : ''}
      <div class="sum__total"><dt>Total</dt><dd>${R.money(total)}</dd></div>
      <div><dt>Your balance</dt><dd>${R.money(user.balance)}</dd></div></dl>`;
  }

  function cart({ state, user }) {
    const summary = R.cartSummary(state, user.id);
    const { items, total } = summary;
    const head = '<header class="page-head"><h1 id="page-title" tabindex="-1">Your cart</h1></header>';
    if (!items.length) {
      return `${head}<div class="empty"><p>Your cart is empty.</p><a class="btn btn--primary" href="#/browse">Browse books</a></div>`;
    }

    const unavailable = items.some(item => item.reason);
    return `${head}
    <div class="cart">
      <section class="panel" aria-labelledby="cart-books-h"><h2 id="cart-books-h">${items.length} ${items.length === 1 ? 'book' : 'books'}</h2>
        <div class="table-wrap"><table><thead><tr><th scope="col">Book</th><th scope="col">Price</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>
          ${items.map(({ id, book, price, reason }) => `<tr>
            <td>${book ? `<a href="#/book/${id}">${esc(book.title)}</a><br><span class="muted">${esc(book.author)}</span>` : 'Unavailable book'}</td>
            <td>${reason === 'already-owned' ? 'Already purchased' : reason ? 'Unavailable' : R.money(price)}</td>
            <td><button class="link" type="button" data-action="remove-from-cart" data-id="${id}">Remove<span class="sr-only"> ${book ? esc(book.title) : 'unavailable book'}</span></button></td>
          </tr>`).join('')}</tbody></table></div>
      </section>
      <section class="panel" aria-labelledby="cart-summary-h"><h2 id="cart-summary-h">Order summary</h2>
        ${cartTotals(user, summary)}
        ${unavailable ? '<p class="notice notice--warn">Remove unavailable or already purchased books to check out.</p>' : ''}
        <div class="row">
          <button class="btn btn--primary" type="button" id="cart-checkout" data-action="checkout"${unavailable ? ' disabled' : ''}>Checkout</button>
          ${user.balance < total ? '<a class="btn btn--ghost" href="#/account">Add funds</a>' : ''}
        </div>
      </section>
    </div>`;
  }

  NS.ViewsAccount = { login, register, account, cart, cartTotals };
})(typeof self !== 'undefined' ? self : this);
