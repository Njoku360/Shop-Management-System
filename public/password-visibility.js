(function () {
  const icon = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" class="h-5 w-5">' +
    '<path d="M2.25 12s3.5-6.75 9.75-6.75S21.75 12 21.75 12 18.25 18.75 12 18.75 2.25 12 2.25 12Z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.75"/>' +
    '</svg>';

  document.querySelectorAll('input[type="password"]').forEach((input, index) => {
    let button = Array.from(input.parentElement.children)
      .find((child) => child.hasAttribute('data-password-toggle'));
    if (!button) {
      const wrapper = document.createElement('div');
      wrapper.className = 'relative';
      input.parentNode.insertBefore(wrapper, input);
      wrapper.appendChild(input);

      button = document.createElement('button');
      button.type = 'button';
      button.dataset.passwordToggle = '';
      button.className = 'absolute right-2 top-1/2 -translate-y-1/2 touch-none select-none rounded p-2 text-slate-600';
      button.innerHTML = icon;
      wrapper.appendChild(button);
    }

    if (!input.id) input.id = `password-field-${index + 1}`;
    input.classList.add('pr-12');
    button.setAttribute('aria-label', 'Hold to show password');
    button.setAttribute('aria-controls', input.id);
    button.setAttribute('aria-pressed', 'false');

    let keyboardShowing = false;
    const setVisible = (visible) => {
      input.type = visible ? 'text' : 'password';
      button.setAttribute('aria-label', visible ? 'Password visible; release to hide' : 'Hold to show password');
      button.setAttribute('aria-pressed', String(visible));
    };

    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      keyboardShowing = false;
      setVisible(true);
      button.setPointerCapture(event.pointerId);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((eventName) => {
      button.addEventListener(eventName, () => setVisible(false));
    });
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      keyboardShowing = true;
      setVisible(true);
    });
    window.addEventListener('keyup', (event) => {
      if (!keyboardShowing || (event.key !== 'Enter' && event.key !== ' ')) return;
      keyboardShowing = false;
      setVisible(false);
    });
    button.addEventListener('blur', () => {
      keyboardShowing = false;
      setVisible(false);
    });
    window.addEventListener('blur', () => {
      keyboardShowing = false;
      setVisible(false);
    });
  });
})();
