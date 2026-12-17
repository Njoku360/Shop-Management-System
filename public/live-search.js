(function () {
  document.querySelectorAll('form[data-live-search]').forEach(function (form) {
    var input = form.querySelector('input[name="q"]');
    var results = document.querySelector(form.dataset.results);
    var errorMessage = document.querySelector(form.dataset.error);
    var countElement = document.querySelector(form.dataset.count);
    if (!input || !results) return;

    var timer;
    var controller;
    var requestId = 0;

    function showError(message) {
      if (!errorMessage) return;
      errorMessage.textContent = message;
      errorMessage.classList.toggle('hidden', !message);
    }

    function formUrl() {
      var url = new URL(form.action, window.location.href);
      url.search = '';
      new FormData(form).forEach(function (value, name) {
        if (typeof value !== 'string' || name === 'page' || name === 'partial') return;
        var query = value.trim();
        if (query) url.searchParams.set(name, query);
      });
      return url;
    }

    function syncForm(url) {
      form.querySelectorAll('input[name], select[name], textarea[name]').forEach(function (control) {
        if (control.type === 'submit' || control.type === 'button') return;
        control.value = url.searchParams.get(control.name) || '';
      });
    }

    async function loadResults(url, historyMode, updateInput) {
      if (controller) controller.abort();
      controller = new AbortController();
      var currentRequest = ++requestId;
      var visibleUrl = new URL(url, window.location.href);
      var requestUrl = new URL(visibleUrl);
      requestUrl.searchParams.set('partial', '1');

      try {
        var response = await fetch(requestUrl, {
          credentials: 'same-origin',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
          signal: controller.signal,
        });
        if (response.redirected) {
          window.location.assign(response.url);
          return;
        }
        if (!response.ok) throw new Error('Search request failed with status ' + response.status);

        var html = await response.text();
        if (currentRequest !== requestId) return;
        results.innerHTML = html;
        var resultCount = response.headers.get('X-Result-Count');
        if (countElement && resultCount !== null) {
          var count = Number(resultCount);
          var label = count === 1 ? countElement.dataset.singular : countElement.dataset.plural;
          countElement.textContent = count + ' ' + label;
        }
        showError('');

        visibleUrl.searchParams.delete('partial');
        if (historyMode === 'push') window.history.pushState({}, '', visibleUrl);
        if (historyMode === 'replace') window.history.replaceState({}, '', visibleUrl);
        if (updateInput) syncForm(visibleUrl);
      } catch (error) {
        if (error.name === 'AbortError') return;
        console.error('Live search failed:', error);
        showError('Could not update results. Check your connection and try again.');
      }
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      window.clearTimeout(timer);
      loadResults(formUrl(), 'push', false);
    });

    function scheduleSearch() {
      window.clearTimeout(timer);
      timer = window.setTimeout(function () {
        loadResults(formUrl(), 'replace', false);
      }, 300);
    }

    input.addEventListener('input', scheduleSearch);
    form.querySelectorAll('input[type="date"], select').forEach(function (control) {
      control.addEventListener('change', scheduleSearch);
    });

    results.addEventListener('click', function (event) {
      var link = event.target.closest('a[data-live-page]');
      if (!link) return;
      var url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      event.preventDefault();
      loadResults(url, 'push', true);
    });

    window.addEventListener('popstate', function () {
      var url = new URL(window.location.href);
      if (url.pathname !== new URL(form.action, window.location.href).pathname) return;
      loadResults(url, 'none', true);
    });
  });
})();
