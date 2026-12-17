(function () {
  const form = document.getElementById('closingForm');
  const expectedCash = Number(form.dataset.expectedCash) || 0;
  const transferIn = Number(form.dataset.transferIn) || 0;

  const countedCash = document.getElementById('countedCash');
  const cashTakenOut = document.getElementById('cashTakenOut');
  const countedTransfer = document.getElementById('countedTransfer');
  const note = document.getElementById('note');
  const cashDiffText = document.getElementById('cashDiff');
  const cashLeftText = document.getElementById('cashLeft');
  const transferDiffText = document.getElementById('transferDiff');

  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const naira = (n) =>
    '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function show(element, difference) {
    if (difference === 0) {
      element.textContent = 'Matches what the system expects.';
      element.className = 'mt-1 text-sm font-semibold text-emerald-700';
    } else {
      element.textContent =
        difference > 0
          ? `${naira(difference)} more than expected.`
          : `${naira(-difference)} less than expected.`;
      element.className = 'mt-1 text-sm font-semibold text-red-700';
    }
  }

  function update() {
    let mismatch = false;

    if (countedCash.value !== '') {
      const difference = round2(Number(countedCash.value) - expectedCash);
      show(cashDiffText, difference);
      if (difference !== 0) mismatch = true;

      const left = round2(Number(countedCash.value) - (Number(cashTakenOut.value) || 0));
      cashLeftText.textContent = left >= 0 ? `Stays in the drawer: ${naira(left)}` : 'You cannot take out more than you counted.';
    } else {
      cashDiffText.textContent = '';
      cashLeftText.textContent = '';
    }

    if (countedTransfer.value !== '') {
      const difference = round2(Number(countedTransfer.value) - transferIn);
      show(transferDiffText, difference);
      if (difference !== 0) mismatch = true;
    } else {
      transferDiffText.textContent = '';
    }

    note.required = mismatch; // the note is needed only when something does not match
  }

  [countedCash, cashTakenOut, countedTransfer].forEach((input) => input.addEventListener('input', update));

  const submitButton = form.querySelector('button[type="submit"]');
  let isSubmitting = false;
  form.addEventListener('submit', (event) => {
    if (isSubmitting) {
      event.preventDefault();
      return;
    }
    isSubmitting = true;
    submitButton.disabled = true;
    submitButton.textContent = 'Saving...';
  });

  update();
})();