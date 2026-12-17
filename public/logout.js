(function () {
  let isLoggingOut = false;

  function showDialog({ title, message, confirmLabel = 'Okay', cancelLabel = null, danger = false }) {
    return new Promise((resolve) => {
      const previousFocus = document.activeElement;
      const overlay = document.createElement('div');
      overlay.className = 'fixed inset-0 z-[100] grid place-items-center bg-slate-950/50 p-4';

      const dialog = document.createElement('section');
      dialog.className = 'w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'logout-dialog-title');
      dialog.setAttribute('aria-describedby', 'logout-dialog-message');

      const marker = document.createElement('div');
      marker.className = 'mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 font-bold text-amber-800';
      marker.setAttribute('aria-hidden', 'true');
      marker.textContent = '!';

      const heading = document.createElement('h2');
      heading.id = 'logout-dialog-title';
      heading.className = 'text-lg font-bold text-slate-900';
      heading.textContent = title;

      const description = document.createElement('p');
      description.id = 'logout-dialog-message';
      description.className = 'mt-2 whitespace-pre-line text-sm leading-6 text-slate-600';
      description.textContent = message;

      const actions = document.createElement('div');
      actions.className = 'mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end';

      const confirmButton = document.createElement('button');
      confirmButton.type = 'button';
      confirmButton.className = danger
        ? 'rounded-lg bg-red-700 px-4 py-2.5 font-semibold text-white hover:bg-red-800 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2'
        : 'rounded-lg bg-emerald-700 px-4 py-2.5 font-semibold text-white hover:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2';
      confirmButton.textContent = confirmLabel;

      const buttons = [];
      let settled = false;
      const finish = (confirmed) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKeydown);
        overlay.remove();
        if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
        resolve(confirmed);
      };
      const onKeydown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          finish(false);
          return;
        }
        if (event.key === 'Tab' && buttons.length === 1) {
          event.preventDefault();
          buttons[0].focus();
          return;
        }
        if (event.key === 'Tab' && buttons.length > 1) {
          const first = buttons[0];
          const last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      };

      if (cancelLabel) {
        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.className = 'rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2';
        cancelButton.textContent = cancelLabel;
        cancelButton.addEventListener('click', () => finish(false));
        actions.appendChild(cancelButton);
        buttons.push(cancelButton);
      }

      confirmButton.addEventListener('click', () => finish(true));
      actions.appendChild(confirmButton);
      buttons.push(confirmButton);

      dialog.append(marker, heading, description, actions);
      overlay.appendChild(dialog);
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) finish(false);
      });
      document.addEventListener('keydown', onKeydown);
      document.body.appendChild(overlay);
      (cancelLabel ? buttons[0] : confirmButton).focus();
    });
  }

  async function handle(form, ev) {
    ev.preventDefault();
    if (isLoggingOut) return;

    if (!navigator.onLine) {
      isLoggingOut = true;
      try {
        await showDialog({
          title: 'Connection needed',
          message: 'Reconnect to the internet before logging out. Sales made offline has not been recorded.',
        });
      } finally {
        isLoggingOut = false;
      }
      return;
    }

    const button = form.querySelector('[type="submit"]');
    isLoggingOut = true;
    if (button) button.disabled = true;

    let loggedOutUrl = null;
    try {
      if (!window.LocalDB || typeof LocalDB.getPendingSales !== 'function' ||
          typeof LocalDB.getRejectedSales !== 'function' || typeof LocalDB.clearAll !== 'function') {
        throw new Error('Saved phone data tools are unavailable.');
      }

      if (!window.SaleSync || typeof SaleSync.syncPendingSales !== 'function') {
        throw new Error('Sale sync tools are unavailable.');
      }
      if (!window.Csrf || typeof Csrf.fetch !== 'function') {
        throw new Error('Security token tools are unavailable.');
      }
      const syncResult = await SaleSync.syncPendingSales();
      if (syncResult.deferred) {
        await showDialog({
          title: 'Sales are not synced yet',
          message: 'The saved sales could not finish syncing. No phone data was cleared. Check the connection and try again.',
        });
        return;
      }

      const [pending, rejected] = await Promise.all([
        LocalDB.getPendingSales(),
        LocalDB.getRejectedSales(),
      ]);
      const unsent = pending.length + rejected.length;
      if (unsent > 0 && !await showDialog({
        title: 'Unsynced sales',
        message: `${unsent} saved sale${unsent === 1 ? '' : 's'} ${unsent === 1 ? 'has' : 'have'} not been accepted by the server.\n${pending.length} waiting to sync and ${rejected.length} rejected.\n\nLogging out will remove this phone's saved sales and customer/product data.`,
        confirmLabel: 'Log out anyway',
        cancelLabel: 'Stay logged in',
        danger: true,
      })) {
        return;
      }

      const response = await Csrf.fetch(form.action || '/logout', {
        method: (form.method || 'POST').toUpperCase(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(new FormData(form)).toString(),
        redirect: 'follow',
      });
      const destination = new URL(response.url, window.location.href);
      if (!response.ok) {
        let detail = '';
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = await response.json();
          detail = data.error || '';
        } else if (contentType.startsWith('text/')) {
          const text = await response.text();
          detail = contentType.includes('text/html')
            ? new DOMParser().parseFromString(text, 'text/html').body.textContent.trim()
            : text;
        }
        throw new Error(detail || `Logout request failed (${response.status}).`);
      }
      if (destination.pathname !== '/login') {
        throw new Error(`Logout did not finish (the server returned ${destination.pathname}). Reload and try again.`);
      }
      loggedOutUrl = response.url;

      try {
        await LocalDB.clearAll();
      } catch (error) {
        console.error('Could not clear saved phone data after logout:', error);
        await showDialog({
          title: 'Phone data could not be cleared',
          message: 'You have been logged out, but saved phone data could not be cleared. Avoid sharing this device until it is cleared.',
        });
        window.location.assign(loggedOutUrl);
        return;
      }

      window.location.assign(loggedOutUrl);
    } catch (error) {
      console.error('Could not complete logout safely:', error);
      if (loggedOutUrl) {
        await showDialog({
          title: 'Phone data could not be cleared',
          message: 'You have been logged out, but saved phone data could not be cleared. Avoid sharing this device until it is cleared.',
        });
        window.location.assign(loggedOutUrl);
      } else {
        await showDialog({
          title: 'Could not log out',
          message: `Saved phone data was not cleared. ${error.message || 'Please try again.'}`,
        });
      }
    } finally {
      isLoggingOut = false;
      if (button) button.disabled = false;
    }
  }

  document.addEventListener('submit', (ev) => {
    const form = ev.target;
    if (form instanceof HTMLFormElement && form.matches('[data-logout]')) {
      handle(form, ev);
    }
  });
})();