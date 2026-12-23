const $ = (selector) => document.querySelector(selector);
const EMPTY = {
  incoming: 'Nothing to review.',
  approved: 'Nothing waiting. Approved words stay here until your PC adds them to Anki.',
  added: 'Words show up here once they are in Anki.',
};
let status = 'incoming';
let editing = null;
/** Reading being previewed, by capture id. */
const picks = new Map();
let lastShown = '';

async function api(path, method = 'GET', body) {
  const response = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { showLogin(); throw new Error('Please sign in again.'); }
  if (!response.ok) throw new Error(data.error ?? 'Something went wrong.');
  return data;
}

/** Builds an element. Text always goes through textContent, never innerHTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child != null && child !== false));
  return node;
}

let toastTimer;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4000);
}

/** Runs an action, then reloads; failures are shown rather than lost. */
const act = (action) => async (event) => {
  event?.preventDefault();
  try { await action(event); await refresh(); } catch (error) { toast(error.message); }
};
const button = (label, action, className = '') => el('button', { type: 'button', textContent: label, className, onclick: act(action) });

const sameWord = (a, b) => a.term === b.term && a.reading === b.reading;

function card(item) {
  const path = `/api/captures/${item.id}`;
  if (editing === item.id) return editCard(item, path);
  const { lookup } = item;
  const incoming = item.status === 'incoming';
  const candidates = incoming && lookup?.kind === 'ambiguous' ? lookup.candidates : [];
  const picked = candidates.find((c) => picks.has(item.id) && sameWord(c, picks.get(item.id)));
  const shown = item.choice ?? (lookup?.kind === 'clear' ? lookup.candidate : picked);
  const note = !incoming || shown ? null
    : !lookup ? 'Waiting for your PC to look this up.' : candidates.length ? 'Pick a reading to see its card.' : 'Not in your dictionaries. Edit the word or delete it.';
  const send = () => api(`${path}/approve`, 'POST', { choice: shown && { term: shown.term, reading: shown.reading } });
  return el('li', {},
    el('div', {},
      el('span', { className: 'word', lang: 'ja', textContent: shown?.term ?? item.text }),
      shown && shown.reading !== shown.term && el('span', { className: 'reading', lang: 'ja', textContent: shown.reading })),
    item.sentence && el('p', { className: 'sentence', lang: 'ja', textContent: item.sentence }),
    item.problem && !(candidates.length && item.problem === 'Pick a reading.') && el('p', { className: 'problem', textContent: item.problem }),
    candidates.length > 0 && readings(item, candidates, picked),
    note && el('p', { className: 'note', textContent: note }),
    incoming && shown?.preview ? previewBox(shown.preview, !item.sentence)
      : shown?.gloss && el('div', { className: 'gloss', textContent: shown.gloss }),
    el('div', { className: 'actions' },
      incoming && shown && button('Send to Outgoing', send, 'primary'),
      incoming && button('Edit', () => { editing = item.id; }),
      item.status === 'approved' && button('Move back', () => api(`${path}/unapprove`, 'POST', {})),
      button(item.status === 'added' ? 'Remove from list' : 'Delete', () => api(path, 'DELETE'))));
}

/** Tapping a reading only shows its card. Sending it is a separate button. */
function readings(item, candidates, picked) {
  const spellings = new Set(candidates.map((c) => c.term)).size;
  return el('div', { className: 'choices', role: 'group', ariaLabel: 'Readings' }, ...candidates.map((c) => {
    const label = spellings === 1 || c.term === c.reading ? c.reading : `${c.term}（${c.reading}）`;
    const choice = button(label, () => { picks.set(item.id, c); });
    choice.lang = 'ja';
    choice.setAttribute('aria-pressed', String(c === picked));
    return choice;
  }));
}

const SHORT = 5;
function previewBox({ senses, frequency, example }, useExample) {
  const row = ({ tags, text }) => el('li', {}, tags && el('span', { className: 'tags', textContent: tags.join(', ') }), text);
  const more = senses.slice(SHORT);
  return el('section', { className: 'preview', ariaLabel: 'Card preview' },
    el('div', { className: 'preview-head' }, el('span', { textContent: 'Card preview' }), frequency && el('span', { textContent: `Frequency ${frequency}` })),
    useExample && example && el('p', { className: 'sentence' }, el('span', { lang: 'ja', textContent: example }), el('span', { className: 'note', textContent: ' (dictionary example)' })),
    el('ol', {}, ...senses.slice(0, SHORT).map(row)),
    more.length > 0 && el('details', {}, el('summary', { textContent: `${more.length} more` }), el('ol', { start: SHORT + 1 }, ...more.map(row))));
}

function editCard(item, path) {
  const text = el('input', { value: item.text, lang: 'ja', maxLength: 100, required: true, ariaLabel: 'Word' });
  const sentence = el('input', { value: item.sentence ?? '', lang: 'ja', maxLength: 1000, placeholder: 'Sentence (optional)', ariaLabel: 'Sentence' });
  const save = async () => { await api(path, 'PATCH', { text: text.value, sentence: sentence.value }); editing = null; };
  return el('li', {}, el('form', { onsubmit: act(save) }, text, sentence,
    el('button', { className: 'primary', textContent: 'Save' }), button('Cancel', () => { editing = null; })));
}

async function refresh() {
  const statuses = ['incoming', 'approved', 'added'];
  const lists = await Promise.all(statuses.map((s) => api(`/api/captures?status=${s}`)));
  // Redrawing only on change keeps focus and scroll position during background refreshes.
  const next = JSON.stringify([status, editing, [...picks], lists]);
  if (next === lastShown) return;
  lastShown = next;
  statuses.forEach((s, i) => {
    const tab = $(`[data-status=${s}]`);
    tab.setAttribute('aria-current', String(s === status));
    tab.querySelector('span').textContent = lists[i].length || '';
  });
  const items = lists[statuses.indexOf(status)];
  const clear = status === 'incoming' ? items.filter((i) => i.lookup?.kind === 'clear' && !i.problem).length : 0;
  $('#approve-clear').hidden = clear < 2;
  $('#approve-clear').textContent = `Approve ${clear} clear words`;
  $('#list').replaceChildren(...items.map(card));
  $('#empty').textContent = EMPTY[status];
  $('#empty').hidden = items.length > 0;
}

async function showKeys() {
  const keys = await api('/api/keys');
  $('#keys').replaceChildren(...keys.map((key) => el('li', {},
    el('span', { textContent: `${key.name} · ${key.scope === 'agent' ? 'PC' : 'Phone'} · ${key.lastUsedAt ? `used ${new Date(key.lastUsedAt).toLocaleString()}` : 'never used'}` }),
    button('Remove', async () => {
      if (confirm(`Cut off "${key.name}"?`)) { await api(`/api/keys/${key.id}`, 'DELETE'); await showKeys(); }
    }))));
}

async function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  const options = await fetch('/api/login-options').then((r) => r.json());
  $('#google').hidden = !options.google;
  $('#dev').hidden = !options.dev;
  $('#no-login').hidden = options.google || options.dev;
  const error = new URLSearchParams(location.search).get('error');
  $('#login-error').hidden = !error;
  $('#login-error').textContent = error === 'not-invited' ? "That account isn't on the invite list." : 'Sign-in failed. Please try again.';
}

$('#add').onsubmit = act(async ({ target }) => {
  await api('/api/captures', 'POST', { text: target.text.value, sentence: target.sentence.value, source: { kind: 'site' } });
  target.reset();
  target.text.focus();
  status = 'incoming';
});
$('#tabs').onclick = act(({ target }) => { status = target.closest('[data-status]')?.dataset.status ?? status; editing = null; });
$('#approve-clear').onclick = act(() => api('/api/captures/approve-clear', 'POST', {}));
$('#logout').onclick = async () => { await api('/auth/logout', 'POST', {}).catch(() => {}); location.href = '/'; };
$('#open-devices').onclick = act(async () => { $('#secret').hidden = true; await showKeys(); $('#devices').showModal(); });
$('#new-key').onsubmit = act(async ({ target }) => {
  const { secret } = await api('/api/keys', 'POST', { name: target.elements.name.value, scope: target.scope.value });
  $('#secret code').textContent = secret;
  $('#secret').hidden = false;
  target.reset();
  await showKeys();
});
$('#copy-secret').onclick = async () => { await navigator.clipboard.writeText($('#secret code').textContent); toast('Copied.'); };

const me = await fetch('/api/me');
if (me.ok) {
  $('#app').hidden = false;
  await refresh();
  setInterval(() => { if (!document.hidden && !$('#app').hidden) refresh().catch(() => {}); }, 5000);
} else {
  await showLogin();
}
