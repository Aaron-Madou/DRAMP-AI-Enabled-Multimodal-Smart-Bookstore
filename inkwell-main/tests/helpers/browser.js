'use strict';
const { createContext } = require('node:vm');

// Supply the DOM, events and storage used by the page scripts.
function createBrowser({ hash = '#/', storage = new Map(), fetch, elementIds = [] } = {}) {
  const ids = ['app', 'nav', 'session', 'dialog', 'dialog-title', 'dialog-body', 'dialog-close', 'toast', ...elementIds];
  const elements = new Map(ids.map(id => [`#${id}`, {
    innerHTML: '', textContent: '', dataset: {},
    classList: { add() {}, remove() {} }, addEventListener() {},
  }]));
  const select = selector => elements.get(selector) ?? null;
  const dialog = select('#dialog');
  const dialogListeners = new Map();
  Object.assign(dialog, {
    open: false,
    addEventListener: (type, listener) => dialogListeners.set(type, listener),
    showModal() { this.open = true; },
    close() {
      this.open = false;
      dialogListeners.get('close')?.();
    },
  });

  const listeners = new Map();
  const document = {
    querySelector: select,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
  };
  let onHashChange;
  const location = {
    get hash() { return hash; },
    set hash(next) {
      if (hash === next) return;
      hash = next;
      onHashChange?.();
    },
    replace(next) { this.hash = next; },
  };
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  const context = createContext({
    document, location, localStorage, URLSearchParams, fetch,
    FormData: function (form) { return form.data; },
    addEventListener(type, listener) {
      if (type === 'hashchange') onHashChange = listener;
    },
    scrollTo() {}, setTimeout() {}, clearTimeout() {},
  });
  context.self = context;
  context.window = context;

  function dispatch(type, target) {
    const event = { target, preventDefault() {} };
    for (const listener of listeners.get(type) ?? []) listener(event);
  }

  function click(action, dataset = {}, insideDialog = false) {
    dispatch('click', {
      tagName: 'BUTTON',
      dataset: { action, ...dataset },
      closest(selector) {
        if (selector === '[data-action]') return this;
        if (selector === '#dialog[open]' && insideDialog && dialog.open) return dialog;
        return null;
      },
    });
  }

  function submit(dataset, data) {
    dispatch('submit', {
      data, dataset,
      closest(selector) { return selector === 'form[data-form]' ? this : null; },
    });
  }

  return { context, dialog, select, click, submit, dispatch, storage, localStorage };
}

module.exports = { createBrowser };
