const $ = (selector) => document.querySelector(selector);
const EMPTY = {
  incoming: 'Nothing to review.',
  approved: 'Nothing waiting. Approved words stay here until your PC adds them to Anki.',
  added: 'Words show up here once they are in Anki.',
};
let status = 'incoming';
let editing = null;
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

function card(item) {
  const path = `/api/captures/${item.id}`;
  if (editing === item.id) return editCard(item, path);
  const { lookup } = item;
  const shown = item.choice ?? (lookup?.kind === 'clear' ? lookup.candidate : null);
  const choosing = item.status === 'incoming' && lookup?.kind === 'ambiguous';
  const approve = (choice) => () => api(`${path}/approve`, 'POST', { choice });
  const note = item.status !== 'incoming' || lookup?.kind === 'clear' ? null
    : !lookup ? 'Waiting for your PC to look this up.' : choosing ? 'Which one?' : 'Not in your dictionaries. Edit the word or delete it.';
  return el('li', {},
    el('div', {},
      el('span', { className: 'word', lang: 'ja', textContent: shown?.term ?? item.text }),
      shown && shown.reading !== shown.term && el('span', { className: 'reading', lang: 'ja', textContent: shown.reading })),
    shown?.gloss && el('div', { className: 'gloss', textContent: shown.gloss }),
    item.sentence && el('p', { className: 'sentence', lang: 'ja', textContent: item.sentence }),
    item.problem && !(choosing && item.problem === 'Pick a reading.') && el('p', { className: 'problem', textContent: item.problem }),
    note && el('p', { className: 'note', textContent: note }),
    choosing && el('div', { className: 'choices' }, ...lookup.candidates.map((candidate) => {
      const choice = button('', approve(candidate));
      choice.append(el('strong', { lang: 'ja', textContent: candidate.term === candidate.reading ? candidate.term : `${candidate.term}（${candidate.reading}）` }));
      if (candidate.gloss) choice.append(el('span', { className: 'gloss', textContent: candidate.gloss }));
      return choice;
    })),
    el('div', { className: 'actions' },
      item.status === 'incoming' && !choosing && lookup?.kind !== 'not-found' && button('Approve', approve(), 'primary'),
      item.status === 'incoming' && button('Edit', () => { editing = item.id; }),
      item.status === 'approved' && button('Move back', () => api(`${path}/unapprove`, 'POST', {})),
      button(item.status === 'added' ? 'Remove from list' : 'Delete', () => api(path, 'DELETE'))));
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
  const next = JSON.stringify([status, editing, lists]);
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
