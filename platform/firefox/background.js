'use strict';

// Only the Console's own API is reachable; nothing else leaves the extension.
browser.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'ocq-fetch' || typeof msg.path !== 'string') return;
  if (!/^\/console\/api\//.test(msg.path)) {
    return Promise.resolve({ ok: false, status: 0, text: 'blocked path' });
  }
  return fetch('https://opencode.ai' + msg.path, {
    credentials: 'include',
    headers: {
      accept: 'application/json',
      'x-org-id': String(msg.orgId || '')
    }
  }).then(async (r) => ({ ok: r.ok, status: r.status, text: await r.text() }))
    .catch((e) => ({ ok: false, status: 0, text: String(e) }));
});
