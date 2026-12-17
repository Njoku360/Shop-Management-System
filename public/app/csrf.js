window.Csrf = {
  async token() {
    const res = await fetch('/api/csrf', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error('Could not get security token');
    return (await res.json()).token;
  },
  async fetch(url, opts) {
    opts = opts || {};
    const token = await this.token();
    opts.headers = Object.assign({}, opts.headers, { 'X-CSRF-Token': token });
    opts.credentials = 'same-origin';
    return fetch(url, opts);
  },
};