(function () {
  var meta = document.querySelector('meta[name="csrf-token"]');

  function add(form, token) {
    if (!form || String(form.method).toLowerCase() !== 'post') return;
    var input = form.querySelector('input[name="_csrf"]');
    if (!input) {
      input = document.createElement('input');
      input.type = 'hidden';
      input.name = '_csrf';
      form.appendChild(input);
    }
    if (typeof token === 'string') input.value = token;
  }

  document.querySelectorAll('form').forEach(function (form) {
    add(form, meta ? meta.content : '');
  });

  var pending = new WeakSet();
  var resubmitting = new WeakSet();
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!(form instanceof HTMLFormElement) || String(form.method).toLowerCase() !== 'post') return;

    var action = new URL(form.action || window.location.href, window.location.href);
    if (action.origin !== window.location.origin) return;
    if (resubmitting.has(form)) {
      resubmitting.delete(form);
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    if (pending.has(form)) return;
    pending.add(form);

    var submitter = event.submitter;
    fetch('/api/csrf', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Could not get a fresh security token.');
        return response.json();
      })
      .then(function (data) {
        if (!data || typeof data.token !== 'string' || !data.token) {
          throw new Error('The server returned an invalid security token.');
        }
        add(form, data.token);
        resubmitting.add(form);
        if (submitter && submitter.form === form) form.requestSubmit(submitter);
        else form.requestSubmit();
        resubmitting.delete(form);
      })
      .catch(function (error) {
        console.error('Could not submit form securely:', error);
        window.alert('Could not verify this form submission. Refresh the page and try again.');
      })
      .finally(function () {
        pending.delete(form);
      });
  }, true);
})();