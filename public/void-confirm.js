(() => {
  const dialog = document.getElementById('voidConfirmDialog');
  const title = document.getElementById('voidConfirmTitle');
  const message = document.getElementById('voidConfirmMessage');
  const cancelButton = document.getElementById('cancelVoid');
  const confirmButton = document.getElementById('confirmVoid');
  let pendingForm = null;
  let confirmedForm = null;

  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) ||
        !form.matches('.void-sale-form, .void-purchase-form, .void-expense-form')) return;

    if (confirmedForm === form) {
      confirmedForm = null;
      return;
    }

    event.preventDefault();
    pendingForm = form;
    title.textContent = form.dataset.confirmTitle;
    message.textContent = form.dataset.confirmMessage;
    confirmButton.textContent = form.dataset.confirmLabel;
    dialog.showModal();
  });

  cancelButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    pendingForm = null;
  });

  confirmButton.addEventListener('click', () => {
    if (!pendingForm) return;

    const form = pendingForm;
    pendingForm = null;
    confirmedForm = form;
    dialog.close();
    form.requestSubmit();
  });
})();
