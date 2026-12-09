/* Event handlers: clicks, form submits, camera, purchase and admin flows. Loaded last; starts the app. */
(function (root) {
  'use strict';
  const NS = (root.Inkwell = root.Inkwell || {});
  const R = NS.Rules;
  const { $, esc, icon, cover, toast, openDialog, closeDialog } = NS.UI;
  const A = NS.App;
  const { app } = A;
  const nowIso = () => new Date().toISOString();
  const say = (sel, html) => { const el = $(sel); if (el) el.innerHTML = html; };
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

  // ---- sign in / out ---------------------------------------------------
  function signIn(id) {
    app.ui.chat = [];
    A.commit({ ...app.state, session: id }, { paint: false });
    const u = A.currentUser();
    toast(`Welcome back, ${u.name}.`, 'ok');
    A.go(u.type === 'SU' ? '#/admin' : '#/');
  }
  function signOut() {
    app.ui.chat = [];
    A.commit({ ...app.state, session: null }, { paint: false });
    toast('You have signed out.');
    A.go('#/');
  }
  function suspendedDialog(reason) {
    openDialog('Account suspended', `<p class="notice notice--error">${icon('alert')}<span>${esc(reason)}</span></p>
      <p>You have been signed out. Please contact a super-user to reinstate your account.</p>
      <div class="row"><button class="btn btn--primary" data-action="close">Understood</button></div>`);
  }

  function demoLogin(id) {
    const u = R.findUser(app.state, id);
    if (!u || u.sample || u.voiceSample) return;
    if (u.status === 'suspended') return toast('This account is suspended. Please contact a super-user.', 'error');
    signIn(id);
  }

  // ---- camera + face (UC-03) -------------------------------------------
  const CAMERA_ERRORS = {
    NotFoundError: 'No camera was found. Connect one, or use a demo account.',
    NotAllowedError: 'Camera access was blocked. Allow it in the address bar, then try again.',
    NotReadableError: 'The camera is busy in another app. Close that app and try again.',
  };
  async function startCamera() {
    const video = $('#cam-video');
    if (!video) return;
    A.stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return say('#cam-status', 'This browser cannot open a camera here. Serve the page from http://localhost, or use a demo account.');
    }
    say('#cam-status', 'Starting camera...');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      if (!$('#cam-video')) { stream.getTracks().forEach(t => t.stop()); return; }
      app.stream = stream;
      video.srcObject = stream;
      $('#cam-off').hidden = true;
      $('#scan-btn').disabled = false;
      say('#cam-status', 'Camera ready. Centre your face in good light.');
    } catch (e) {
      say('#cam-status', CAMERA_ERRORS[e.name] || 'The camera could not be started. Check it is connected and try again.');
    }
  }

  // Blink liveness check (Task #10): the face match only runs after a real blink, so a photo cannot sign in.
  const LIVENESS_PROMPTS = {
    waiting: 'Look at the camera with your eyes open...',
    ready: 'Now blink once.',
    closed: 'Blink seen, hold still...',
  };
  const LIVENESS_FAILURES = {
    timeout: 'We could not see you blink. Face the camera in good light, keep your eyes open, then press the button and blink once.',
    'multiple-faces': 'Only one face can be in front of the camera. Ask others to step aside and try again.',
    'model-missing': 'The blink check is not set up on this computer yet (face_landmarker.task is missing from vendor/mediapipe). Use a voice sample or a demo account.',
    unavailable: 'The blink check could not start, so face sign-in is switched off for now. Use a voice sample or a demo account.',
  };
  let liveBusy = false;
  /** Runs the blink check on the camera preview. Resolves true only when a live blink was seen. */
  async function confirmLive() {
    if (liveBusy) return false;
    liveBusy = true;
    const video = $('#cam-video');
    const stream = app.stream;
    const scanBtn = $('#scan-btn');
    if (scanBtn) scanBtn.disabled = true;
    say('#cam-status', LIVENESS_PROMPTS.waiting);
    try {
      const res = await NS.Liveness.runBlinkCheck(video, {
        isActive: () => app.stream === stream && video.isConnected, // camera turned off or page changed: stop
        onPhase: s => { if (LIVENESS_PROMPTS[s.phase]) say('#cam-status', LIVENESS_PROMPTS[s.phase]); },
      });
      if (res.ok) { say('#cam-status', 'Blink confirmed.'); return true; }
      if (res.reason !== 'stopped') say('#cam-status', LIVENESS_FAILURES[res.reason] || LIVENESS_FAILURES.unavailable);
      return false;
    } catch (e) {
      say('#cam-status', LIVENESS_FAILURES[e && e.code] || LIVENESS_FAILURES.unavailable);
      return false;
    } finally {
      liveBusy = false;
      const btn = $('#scan-btn');
      if (btn && app.stream) btn.disabled = false;
    }
  }

  async function faceLogin() {
    const video = $('#cam-video');
    if (!app.stream || !video.videoWidth) return say('#cam-status', 'Turn on the camera first.');
    if (!(await confirmLive())) return;
    const hit = NS.Biometric.nearest(NS.Biometric.frameSignature(video), app.state.users);
    if (!hit) return say('#cam-status', 'We did not recognise that face. Centre it in good light and try again.'); // R3.6: no account hints
    const u = R.findUser(app.state, hit.id);
    if (u.status === 'suspended') return say('#cam-status', 'This account is suspended. Please contact a super-user.'); // R3.4
    signIn(u.id);
  }

  async function faceCapture() {
    const video = $('#cam-video');
    if (!app.stream || !video.videoWidth) return say('#cam-status', 'Turn on the camera first.');
    if (!(await confirmLive())) return say('#sample-state', 'No sample saved. Blink once when asked.');
    const sig = NS.Biometric.frameSignature(video);
    if (NS.Biometric.nearest(sig, app.state.users)) return say('#sample-state', 'That face is already registered. Sign in instead.');
    app.ui.pendingSample = sig;
    $('#sample-state').className = 'ok sample-done';
    say('#sample-state', 'Sample captured.');
    $('#sample-state').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // Voice sign-up and sign-in (Task #2) submitted and live-tested by Mohamed Aboseria (@Maboseria1).
  async function captureVoice(enrolling) {
    const button = $('#voice-btn');
    if (!button || app.voiceRecording) return;
    const controller = new AbortController();
    app.voiceRecording = controller;
    button.disabled = true;
    say('#voice-status', 'Waiting for microphone access…');
    try {
      const sample = await NS.Voice.record(controller.signal, () => {
        say('#voice-status', 'Recording now. Say “Inkwell is my smart bookstore.”');
      });
      if (controller.signal.aborted) return;
      if (!sample) return say('#voice-status', 'We did not hear enough sound. Speak clearly and try again.');
      const hit = NS.Voice.nearest(sample, app.state.users);
      if (enrolling) {
        if (hit) return say('#voice-status', 'That voice already matches an account. Try signing in instead.');
        app.ui.pendingVoiceSample = sample;
        $('#sample-state').className = 'ok sample-done';
        say('#sample-state', 'Sample captured.');
        return say('#voice-status', 'Voice sample captured.');
      }
      if (!hit) return say('#voice-status', 'We did not recognise that voice. Try again in a quiet room.');
      const user = R.findUser(app.state, hit.id);
      if (user.status === 'suspended') return say('#voice-status', 'This account is suspended. Please contact a super-user.');
      signIn(user.id);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = {
        NotAllowedError: 'Microphone access was blocked. Allow it in the browser and try again.',
        NotFoundError: 'No microphone was found. Connect one or use the camera.',
        NotReadableError: 'The microphone could not be opened. Check whether another app is using it.',
      }[error.name];
      say('#voice-status', esc(message || error.message || 'The microphone could not be opened.'));
    } finally {
      if (app.voiceRecording === controller) app.voiceRecording = null;
      button.disabled = false;
    }
  }

  // ---- purchase (UC-05) ------------------------------------------------
  function purchaseWarning(user, total) {
    return user.balance < total
      ? `<p class="notice notice--warn">${icon('alert')}<span>Your balance is lower than the total. If you confirm, Inkwell will refuse the purchase and charge a ${R.money(R.CONFIG.FINE)} fine.</span></p>`
      : '';
  }

  function confirmBuy(id) {
    const { state, user } = A.ctx();
    const b = state.books.find(x => x.id === id);
    if (!user) { toast('Sign in as a customer to buy.', 'warn'); return A.go('#/login'); }
    if (!b || !R.isCustomer(user)) return;
    if (R.hasPurchased(state, user.id, id)) return toast('You already own this book.', 'warn');
    const price = R.priceFor(user, b);
    openDialog('Confirm purchase', `<div class="dlg-book">${cover(b, 'sm')}<div><strong>${esc(b.title)}</strong><span class="muted">${esc(b.author)}</span></div></div>
      <dl class="sum"><div><dt>List price</dt><dd>${R.money(b.price)}</dd></div>
        ${price !== b.price ? `<div><dt>VIP discount (10%)</dt><dd>-${R.money(b.price - price)}</dd></div>` : ''}
        <div class="sum__total"><dt>You pay</dt><dd>${R.money(price)}</dd></div><div><dt>Your balance</dt><dd>${R.money(user.balance)}</dd></div></dl>
      ${purchaseWarning(user, price)}
      <div class="row"><button class="btn btn--primary" data-action="confirm-buy" data-id="${id}">Confirm purchase</button><button class="btn btn--ghost" data-action="close">Cancel</button></div>`);
  }

  function finishPurchase({ state: next, outcome }, description) {
    if (outcome.ok) {
      A.commit(next);
      return openDialog('Purchase complete', `<p>You bought <strong>${esc(description)}</strong> for ${R.money(outcome.paid)}. Your new balance is <strong>${R.money(outcome.balance)}</strong>.</p>
        ${outcome.promoted ? `<p class="notice notice--ok">${icon('crown')}<span>You are now a VIP customer. You get 10% off future purchases.</span></p>` : ''}
        <div class="row"><a class="btn btn--primary" href="#/account" data-action="close">View account</a><button class="btn btn--ghost" data-action="close">Keep browsing</button></div>`);
    }
    if (outcome.reason !== 'insufficient') {
      const messages = {
        'empty-cart': 'Your cart is empty.',
        'unknown-book': 'Remove unavailable books from your cart and try again.',
        'already-owned': 'You already own this book. If it is in your cart, remove it and try again.',
        'invalid-amount': 'The purchase amount or balance is invalid.',
      };
      return toast(messages[outcome.reason] || 'That purchase is not possible right now.', 'error');
    }
    if (outcome.suspended) { // R5.5: suspended at once, so end the session and show the popup
      const leavingCart = A.route().name === 'cart';
      A.commit({ ...next, session: null }, { paint: !leavingCart });
      if (leavingCart) A.go('#/');
      return suspendedDialog(`Your balance is ${R.money(outcome.balance)} after a ${R.money(outcome.fine)} fine, so your account is suspended.`);
    }
    A.commit(next);
    openDialog('Purchase refused', `<p class="notice notice--error">${icon('alert')}<span>Your balance could not cover the total. A ${R.money(outcome.fine)} fine was charged.</span></p>
      <p>Your new balance is <strong>${R.money(outcome.balance)}</strong>.</p>
      <div class="row"><a class="btn btn--primary" href="#/account" data-action="close">Add funds</a><button class="btn btn--ghost" data-action="close">Understood</button></div>`);
  }

  function buy(id) {
    const { state, user } = A.ctx();
    const b = state.books.find(x => x.id === id);
    if (!user || !b) return;
    finishPurchase(R.purchase(state, user.id, id, nowIso()), b.title);
  }

  // ---- shopping cart ---------------------------------------------------
  function addCartBook(id) {
    const { state, user } = A.ctx();
    if (!user) {
      toast('Sign in to use your shopping cart.', 'warn');
      return A.go('#/login');
    }
    const result = R.addToCart(state, user.id, id);
    if (!result.ok) {
      const messages = {
        'already-owned': 'You already own this book.',
        'already-in-cart': 'This book is already in your cart.',
        'unknown-book': 'Book not found.',
        'not-allowed': 'You cannot add books to your cart.',
      };
      return toast(messages[result.reason] || 'Unable to add book.', 'warn');
    }
    A.commit(result.state);
    toast('Book added to your cart.', 'ok');
  }

  function removeCartBook(id) {
    const { state, user } = A.ctx();
    if (!R.isCustomer(user) || user.status !== 'active') return;
    const result = R.removeFromCart(state, user.id, id);
    if (!result.ok) return;

    A.commit(result.state);
    const title = $('#page-title');
    if (title) title.focus({ preventScroll: true });
    toast('Book removed from your cart.', 'ok');
  }

  function confirmCheckout() {
    const { state, user } = A.ctx();
    if (!R.isCustomer(user) || user.status !== 'active') return;
    const summary = R.cartSummary(state, user.id);
    if (!summary.items.length || summary.items.some(item => item.reason)) return;
    const count = summary.items.length;
    openDialog('Confirm checkout', `<p>You are buying <strong>${count} ${count === 1 ? 'book' : 'books'}</strong>.</p>
      ${NS.ViewsAccount.cartTotals(user, summary)}
      ${purchaseWarning(user, summary.total)}
      <div class="row"><button class="btn btn--primary" data-action="confirm-checkout">Confirm checkout</button><button class="btn btn--ghost" data-action="close">Cancel</button></div>`);
  }

  function checkoutCart() {
    const { state, user } = A.ctx();
    if (!user) return;
    const count = R.getCart(state, user.id).length;
    finishPurchase(R.checkout(state, user.id, nowIso()), `${count} ${count === 1 ? 'book' : 'books'}`);
  }

  // ---- review deletion -------------------------------------------------
  let pendingReviewDeletion = null;

  function confirmDeleteReview(id) {
    const { state, user } = A.ctx();
    if (!R.canDeleteReview(state, user?.id, id)) {
      return toast('This review is unavailable for deletion.', 'error');
    }

    pendingReviewDeletion = state.reviews.find(review => review.id === id);
    openDialog('Delete review?', `<p>This will permanently remove your review, including its comment and star rating.</p>
      <div class="row">
        <button type="button" class="btn btn--ghost" data-action="close" autofocus>Cancel</button>
        <button type="button" class="btn btn--primary" data-action="confirm-delete-review" data-id="${esc(id)}">Delete review</button>
      </div>`);
  }

  function deleteConfirmedReview(id, button) {
    if (!button.closest('#dialog[open]')) return;
    const review = pendingReviewDeletion;
    pendingReviewDeletion = null;
    closeDialog();

    const { state, user } = A.ctx();
    if (review?.id !== id || !state.reviews.includes(review)) {
      return toast('This review has changed or been removed. Try again from the book page.', 'error');
    }
    const { state: next, outcome } = R.deleteReview(state, user?.id, id);
    if (!outcome.ok) {
      return toast('Only the active account that wrote this review can delete it.', 'error');
    }
    if (!A.commit(next, { requireSave: true })) {
      return toast('Could not save the deletion to browser storage. Try again.', 'error');
    }
    $('#page-title')?.focus({ preventScroll: true });
    toast('Review deleted.', 'ok');
  }

  // ---- forms -----------------------------------------------------------
  function submitReview(f, d) {
    const { user } = A.ctx();
    const stars = Number(d.get('stars'));
    const feedback = $('#review-feedback');
    if (!stars) { feedback.innerHTML = '<p class="notice notice--error">Choose a star rating first.</p>'; return; }
    const text = String(d.get('comment') || '');
    const { state, outcome } = R.addReview(app.state, { userId: user ? user.id : null, bookId: Number(f.dataset.id), stars, text, now: nowIso() });
    if (outcome.blocked) {
      let msg = `Comment blocked: more than ${R.CONFIG.TABOO_MASK_MAX} banned words. Your rating was not counted.`;
      if (user && R.isCustomer(user)) msg += ` Warning ${outcome.warnings} of ${R.CONFIG.WARNING_LIMIT + 1}.`;
      if (outcome.demoted) msg += ' You have been moved from VIP to registered customer.';
      if (outcome.suspended) { A.commit({ ...state, session: null }); return suspendedDialog('Your account was suspended after repeated blocked comments.'); }
      A.commit(state);
      const box = $('#comment');
      if (box) box.value = text; // let them edit and retry
      return say('#review-feedback', `<p class="notice notice--error">${esc(msg)}</p>`);
    }
    if (!outcome.ok) {
    const message = outcome.reason === 'duplicate-review'
        ? 'You have already reviewed this book.'
        : 'Your review could not be submitted.';

    return say(
        '#review-feedback',
        `<p class="notice notice--error">${esc(message)}</p>`
    );
}
    A.commit(state);
    toast(outcome.masked ? `Review posted. ${outcome.masked} banned ${outcome.masked === 1 ? 'word was' : 'words were'} replaced with *.` : 'Review posted.', 'ok');
  }

  function submitDeposit(d) {
    const { user } = A.ctx();
    const res = R.deposit(app.state, user.id, R.toCents(d.get('amount')));
    if (!res.ok) return say('#deposit-feedback', `<p class="notice notice--error">${esc(res.error)}</p>`);
    A.commit(res.state);
    toast('Deposit added.', 'ok');
  }

  function submitCard(f, d) {
    const { user } = A.ctx();
    const res = R.addCard(app.state, user.id, Object.fromEntries(['name', 'number', 'expMonth', 'expYear'].map(k => [k, d.get(k)])));
    if (!res.ok) {
      const { form, expiry, ...fields } = res.errors;
      showFieldErrors(f, expiry ? { ...fields, expMonth: expiry } : fields);
      return say('#card-feedback', form ? `<p class="notice notice--error">${esc(form)}</p>` : '');
    }
    A.commit(res.state);
    const added = R.getCards(res.state, user.id).slice(-1)[0];
    say('#card-added', `<p class="notice notice--ok card-added">${icon('check')}<span><strong>Card added.</strong> ${esc(added.brand)} ending ${esc(added.last4)} is saved to your account.</span></p>`);
    const row = [...document.querySelectorAll('.card-row')].pop();
    if (row) row.classList.add('card-row--new');
    $('#card-added')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    toast('Card added.', 'ok');
  }

  function removeCard(id) {
    const { user } = A.ctx();
    const res = R.removeCard(app.state, user.id, id);
    if (!res.ok) return toast(res.error, 'error');
    A.commit(res.state);
    toast('Card removed.', 'ok');
  }

  function submitRegister(d) {
    const name = String(d.get('name') || '').trim();
    const cents = R.toCents(d.get('deposit'));
    const fail = msg => say('#register-feedback', `<p class="notice notice--error">${esc(msg)}</p>`);
    if (!name) return fail('Enter your name.');
    if (app.voiceRecording) return fail('Wait for the voice recording to finish.');
    if (!app.ui.pendingSample && !app.ui.pendingVoiceSample) return fail('Record a face or voice sample first.');
    if (!cents) return fail('Enter a first deposit greater than $0.00.');
    const user = { id: `u${Date.now().toString(36)}`, name, type: 'RC', balance: cents, warnings: 0, status: 'active', sample: app.ui.pendingSample, voiceSample: app.ui.pendingVoiceSample || null };
    app.ui.pendingSample = null;
    app.ui.pendingVoiceSample = null;
    A.commit({ ...app.state, users: [...app.state.users, user], session: user.id }, { paint: false });
    toast(`Welcome, ${name}. Your account is ready.`, 'ok');
    A.go('#/account');
  }

  function showFieldErrors(form, errors) {
    form.querySelectorAll('.field__error').forEach(n => n.remove());
    form.querySelectorAll('.has-error').forEach(n => n.classList.remove('has-error'));
    let first = null;
    for (const [name, msg] of Object.entries(errors)) {
      const input = form.elements[name];
      if (!input) continue;
      const wrap = input.closest('.field');
      const span = document.createElement('span');
      span.className = 'field__error';
      span.id = `${input.id}-err`;
      span.textContent = msg;
      wrap.classList.add('has-error');
      wrap.appendChild(span);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', span.id);
      first = first || input;
    }
    if (first) first.focus();
  }

  function saveBook(input, editId, allowDuplicate) {
    const v = R.validateBook(input, app.state.books, { allowDuplicate, editId });
    if (v.duplicate) {
      app.ui.pendingBook = { input, editId };
      return openDialog('Possible duplicate', `<p>A book with this title and author is already in the catalog. Add another copy anyway?</p>
        <div class="row"><button class="btn btn--primary" data-action="confirm-duplicate">Add anyway</button><button class="btn btn--ghost" data-action="close">Cancel</button></div>`);
    }
    if (!v.ok) return showFieldErrors($('form[data-form=book]'), v.errors);
    const patch = { title: v.book.title, author: v.book.author, category: v.book.category, price: v.book.price, year: v.book.year, description: v.book.description, color: v.book.color };
    if (input.image) patch.image = input.image;
    if (editId) A.commit(R.updateBook(app.state, editId, patch));
    else A.commit(R.addBook(app.state, { ...v.book, ...(input.image ? { image: input.image } : {}) }));
    app.ui.editBookId = null;
    A.renderPage();
    toast(editId ? 'Book updated.' : 'Book added. It is in the catalog now.', 'ok');
  }

  async function submitBook(f, d) {
    const file = d.get('cover');
    const input = Object.fromEntries(['title', 'author', 'category', 'year', 'price', 'description', 'color'].map(k => [k, d.get(k)]));
    if (file && file.size) {
      if (!IMAGE_TYPES.includes(file.type) || file.size > IMAGE_MAX_BYTES) return showFieldErrors(f, { cover: 'Choose a PNG, JPEG or WebP image under 8 MB.' });
      try { input.image = await NS.UI.coverDataUrl(file); }
      catch { return showFieldErrors(f, { cover: 'That image could not be read. Try another file.' }); }
    }
    saveBook(input, Number(f.dataset.id) || null, false);
  }

  function submitReopen(f, d) {
    const cents = R.toCents(d.get('amount'));
    if (cents === null) return toast('Enter a deposit of $0.00 or more.', 'error');
    const res = R.reopen(app.state, f.dataset.id, cents, nowIso());
    if (!res.ok) return toast(res.needed ? `Still suspended. Deposit at least ${R.money(res.needed)} more so the balance is above $0.00.` : res.error, 'error');
    A.commit(res.state);
    toast('Account reopened and recorded in the log.', 'ok');
  }

  function submitTaboo(d) {
    const word = String(d.get('word') || '').trim().toLowerCase();
    const res = NS.Taboo.add(app.state, word); // Task #14: also switches a removed file word back on
    if (!res.ok) return toast({ empty: 'Type a word to add.', invalid: 'Use one word with letters or numbers only.', duplicate: `"${word}" is already on the list.` }[res.reason], 'error');
    A.commit(res.state);
    toast(`Added "${word}".`, 'ok');
    const box = $('#tw'); if (box) box.focus();
  }

  // ---- browse (live filtering, URL as state) ---------------------------
  function paintResults() {
    const res = NS.ViewsPublic.browseResults(A.ctx());
    say('#results', res.html);
    say('#results-count', `${res.count} ${res.count === 1 ? 'book' : 'books'} found`);
    const qs = new URLSearchParams(Object.entries(app.ui.query).filter(([, v]) => v));
    history.replaceState(null, '', `#/browse${qs.toString() ? `?${qs}` : ''}`);
  }

  async function choosePicture(input) {
    const file = input.files[0];
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type) || file.size > IMAGE_MAX_BYTES) return toast('Choose a PNG, JPEG or WebP picture under 8 MB.', 'error');
    try {
      const { r, g, b, url } = await NS.UI.imageInfo(file);
      if (app.ui.picture) URL.revokeObjectURL(app.ui.picture.url);
      app.ui.picture = { url, ids: R.rankByColor(app.state.books, { r, g, b }, 3).map(x => x.id) };
      say('#picture-slot', NS.ViewsPublic.pictureChip(app.ui.picture));
      paintResults();
    } catch { toast('That picture could not be read. Try another file.', 'error'); }
  }

  // ---- finance CSV -----------------------------------------------------
  const csvCell = v => { const s = String(v); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
  function downloadReport() {
    const { state } = A.ctx();
    const name = id => (R.findUser(state, id) || {}).name || id;
    const rows = [
      ['Type', 'Customer', 'Item', 'Amount USD', 'Date'],
      ...state.purchases.map(p => ['Sale', name(p.userId), (state.books.find(b => b.id === p.bookId) || {}).title || 'Removed book', (p.paid / 100).toFixed(2), p.date]),
      ...state.fines.map(f => ['Fine', name(f.userId), 'Over-balance purchase', (f.amount / 100).toFixed(2), f.date]),
    ];
    const url = URL.createObjectURL(new Blob([rows.map(r => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'inkwell-finance.csv' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Finance report downloaded.', 'ok');
  }

  // ---- delegated events ------------------------------------------------
  const ACTIONS = {
    'add-to-cart': id => addCartBook(id),
    'remove-from-cart': id => removeCartBook(id),
    checkout: confirmCheckout,
    'confirm-checkout': () => { closeDialog(); checkoutCart(); },
    close: () => closeDialog(),
    'delete-review': confirmDeleteReview,
    'confirm-delete-review': deleteConfirmedReview,
    'remove-card': id => removeCard(id),
    buy: id => confirmBuy(id),
    'confirm-buy': id => { closeDialog(); buy(id); },
    logout: signOut,
    'demo-login': (id, el) => demoLogin(el.dataset.id),
    'voice-login': () => captureVoice(false), 'voice-capture': () => captureVoice(true),
    'cam-start': startCamera, 'face-login': faceLogin, 'face-capture': faceCapture,
    'fill-deposit': (id, el) => { $('#reg-deposit').value = el.dataset.amount; },
    'fill-amount': (id, el) => { $('#dep').value = el.dataset.amount; },
    ask: (id, el) => NS.Chat.sendChat(el.dataset.text),
    'clear-chat': () => { app.ui.chat = []; A.renderPage(); },
    'mood-chip': (id, el) => { const i = $('#mood-q'); i.value = el.dataset.text; i.focus(); },
    'clear-search': () => { app.ui.query = { q: '', category: '', author: '', year: '' }; if (app.ui.picture) URL.revokeObjectURL(app.ui.picture.url); app.ui.picture = null; history.replaceState(null, '', '#/browse'); A.renderPage(); },
    'use-suggestion': (id, el) => { app.ui.query = { ...app.ui.query, q: el.dataset.q }; const box = $('#f-q'); if (box) box.value = el.dataset.q; paintResults(); }, // Task #13a
    'clear-picture': () => { URL.revokeObjectURL(app.ui.picture.url); app.ui.picture = null; say('#picture-slot', NS.ViewsPublic.pictureChip(null)); paintResults(); },
    'admin-tab': (id, el) => { app.ui.adminTab = el.dataset.tab; app.ui.editBookId = null; A.renderPage(); },
    'edit-book': id => { app.ui.editBookId = id; A.renderPage(); const t = $('#bk-title'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } },
    'cancel-edit': () => { app.ui.editBookId = null; A.renderPage(); },
    'confirm-duplicate': () => { closeDialog(); const p = app.ui.pendingBook; if (p) saveBook(p.input, p.editId, true); },
    'remove-taboo': (id, el) => { // Task #14: works for added words and for words from data/taboo.txt
      const res = NS.Taboo.remove(app.state, el.dataset.word);
      if (!res.ok) return toast('That word is not on the list.', 'error');
      A.commit(res.state);
      toast(`Removed "${el.dataset.word}".`);
    },
    'restore-taboo': (id, el) => {
      const res = NS.Taboo.restore(app.state, el.dataset.word);
      if (!res.ok) return toast('That word is already on the list.', 'error');
      A.commit(res.state);
      toast(`Switched "${el.dataset.word}" back on.`, 'ok');
    },
    'download-report': downloadReport,
    'reset-demo': () => openDialog('Reset demo data?', `<p>This restores the sample books, accounts and reviews and signs you out. Accounts you registered are removed.</p>
      <div class="row"><button class="btn btn--primary" data-action="confirm-reset">Reset everything</button><button class="btn btn--ghost" data-action="close">Cancel</button></div>`),
    'confirm-reset': () => { closeDialog(); app.ui.chat = []; app.ui.picture = null; A.commit(NS.Store.reset()); A.go('#/'); toast('Demo data restored.', 'ok'); },
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = ACTIONS[el.dataset.action];
    if (!fn) return;
    if (el.tagName === 'A' && el.dataset.action === 'close') closeDialog(); // let the link navigate
    else e.preventDefault();
    fn(Number(el.dataset.id) || el.dataset.id, el);
  });

  // Task #14: the super-user's search box on the Taboo words page filters the list as they type.
  document.addEventListener('input', e => {
    if (e.target.id !== 'tw-search') return;
    app.ui.tabooQuery = e.target.value;
    const list = NS.ViewsAdmin.tabooList(app.state, app.ui.tabooQuery);
    say('#tw-count', list.count);
    say('#tw-list', list.items);
  });

  // Group the card number in fours as it is typed.
  document.addEventListener('input', e => {
    if (e.target.id !== 'card-number') return;
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(.{4})(?=.)/g, '$1 ');
  });

  document.addEventListener('submit', e => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const d = new FormData(f);
    const forms = {
      'hero-search': () => A.go(`#/browse${d.get('q').trim() ? `?q=${encodeURIComponent(d.get('q').trim())}` : ''}`),
      browse: () => {},
      review: () => submitReview(f, d), deposit: () => submitDeposit(d), card: () => submitCard(f, d), register: () => submitRegister(d),
      chat: () => { const i = $('#chat-input'); if (app.ui.chatBusy) return; const q = i.value; i.value = ''; NS.Chat.sendChat(q); i.focus(); },
      mood: () => NS.Chat.runMood(d.get('q')), book: () => submitBook(f, d),
      reopen: () => submitReopen(f, d), taboo: () => submitTaboo(d),
    };
    (forms[f.dataset.form] || (() => {}))();
  });

  // document.addEventListener('input', e => {
  //   const f = e.target.closest('form[data-form=browse]');
  //   if (!f) return;
  //   const d = new FormData(f);
  //   app.ui.query = { q: d.get('q').trim(), category: d.get('category'), author: d.get('author'), year: d.get('year') };
  //   paintResults();
  // });

function filterComboList(inputId, listId, attrName, query) {
  const list = $(listId);
  if (!list) return;
  const term = query.trim().toLowerCase();
  let visible = 0;

  list.querySelectorAll(`li[${attrName}]`).forEach(li => {
    const val = li.getAttribute(attrName);
    const match = val === '' ? term === '' : val.toLowerCase().startsWith(term);
    li.hidden = !match;
    if (match) visible++;
  });

  list.hidden = visible === 0;
}

document.addEventListener('input', e => {
  const f = e.target.closest('form[data-form=browse]');
  if (!f) return;

  if (e.target.id === 'f-author') {
    filterComboList('f-author', '#f-author-list', 'data-author', e.target.value);
    const clearBtn = $('#f-author-clear');
    if (clearBtn) clearBtn.hidden = e.target.value.trim() === '';
  } else if (e.target.id === 'f-year') {
    filterComboList('f-year', '#f-year-list', 'data-year', e.target.value);
    const clearBtn = $('#f-year-clear');
    if (clearBtn) clearBtn.hidden = e.target.value.trim() === '';
  }

  const d = new FormData(f);
  app.ui.query = {
    q: d.get('q').trim(),
    category: d.get('category'),
    author: d.get('author').trim(),
    year: d.get('year').trim(),
  };
  paintResults();
});

document.addEventListener('focusin', e => {
  if (e.target.id === 'f-author') filterComboList('f-author', '#f-author-list', 'data-author', e.target.value);
  if (e.target.id === 'f-year') filterComboList('f-year', '#f-year-list', 'data-year', e.target.value);
});

document.addEventListener('focusout', e => {
  if (e.target.id === 'f-author') {
    const list = $('#f-author-list');
    if (list) list.hidden = true;
  } else if (e.target.id === 'f-year') {
    const list = $('#f-year-list');
    if (list) list.hidden = true;
  }
});

document.addEventListener('mousedown', e => {
  const authorOpt = e.target.closest('#f-author-list li[data-author]');
  if (authorOpt) {
    e.preventDefault();
    const input = $('#f-author');
    const list = $('#f-author-list');
    if (!input) return;
    input.value = authorOpt.dataset.author;
    if (list) list.hidden = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }

  const yearOpt = e.target.closest('#f-year-list li[data-year]');
  if (yearOpt) {
    e.preventDefault();
    const input = $('#f-year');
    const list = $('#f-year-list');
    if (!input) return;
    input.value = yearOpt.dataset.year;
    if (list) list.hidden = true;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }

  const clearAuthor = e.target.closest('#f-author-clear');
  if (clearAuthor) {
    e.preventDefault();
    const input = $('#f-author');
    if (!input) return;
    input.value = '';
    clearAuthor.hidden = true;
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }

  const clearYear = e.target.closest('#f-year-clear');
  if (clearYear) {
    e.preventDefault();
    const input = $('#f-year');
    if (!input) return;
    input.value = '';
    clearYear.hidden = true;
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
});
  
  // New stuff here ^

  document.addEventListener('change', e => {
    if (e.target.dataset && e.target.dataset.change === 'picture') choosePicture(e.target);
  });

  document.addEventListener('keydown', e => {
    const el = e.target.closest && e.target.closest('[data-key-activate]');
    if (el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); document.getElementById(el.dataset.keyActivate).click(); }
  });

  const dialog = $('#dialog');
  dialog.addEventListener('click', e => { if (e.target === dialog) closeDialog(); });
  dialog.addEventListener('close', () => { if (!dialog.open) pendingReviewDeletion = null; });
  $('#dialog-close').addEventListener('click', closeDialog);

  if (NS.Taboo) NS.Taboo.load(); // Task #14: read data/taboo.txt in the background; reviews use it as soon as it arrives
  A.start();
})(typeof self !== 'undefined' ? self : this);
