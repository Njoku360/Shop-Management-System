(function () {
  'use strict';

  var toggle = document.getElementById('mobile-nav-toggle');
  var menu = document.getElementById('main-navigation');
  var backdrop = document.getElementById('navigation-backdrop');
  var closeButton = document.getElementById('mobile-nav-close');
  if (!toggle || !menu || !backdrop || !closeButton) return;
  var desktop = window.matchMedia('(min-width: 640px)');

  function setOpen(open) {
    var drawerOpen = open && !desktop.matches;
    toggle.setAttribute('aria-expanded', String(drawerOpen));
    toggle.setAttribute('aria-label', drawerOpen ? 'Close navigation menu' : 'Open navigation menu');
    menu.classList.toggle('-translate-x-full', !drawerOpen);
    menu.classList.toggle('translate-x-0', drawerOpen);
    backdrop.classList.toggle('hidden', !drawerOpen);
    menu.setAttribute('aria-hidden', String(!desktop.matches && !drawerOpen));
    if (!desktop.matches && !drawerOpen) {
      menu.setAttribute('inert', '');
    } else {
      menu.removeAttribute('inert');
    }
    document.body.classList.toggle('overflow-hidden', drawerOpen);
    if (drawerOpen) closeButton.focus();
  }

  toggle.addEventListener('click', function () {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  closeButton.addEventListener('click', function () {
    setOpen(false);
    toggle.focus();
  });

  menu.addEventListener('click', function (event) {
    if (event.target.closest('a') && !desktop.matches) setOpen(false);
  });

  menu.addEventListener('submit', function () {
    if (!desktop.matches) setOpen(false);
  });

  backdrop.addEventListener('click', function () {
    setOpen(false);
    toggle.focus();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
      return;
    }

    if (event.key === 'Tab' && toggle.getAttribute('aria-expanded') === 'true') {
      var focusable = menu.querySelectorAll('a[href], button:not([disabled])');
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  desktop.addEventListener('change', function () {
    setOpen(false);
  });

  setOpen(false);
})();
