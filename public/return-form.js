(function () {
  const form = document.getElementById('returnForm');
  const refundable = Number(form.dataset.refundable) || 0;
  const qtyInputs = Array.from(form.querySelectorAll('[data-line] input[name="quantity"]'));
  const refundInput = document.getElementById('refund');
  const totalText = document.getElementById('total');
  const creditText = document.getElementById('credit');
  const refundWarn = document.getElementById('refundWarn');
  const customerBox = document.getElementById('customerBox'); // missing when the sale has a customer
  const customerSelect = document.getElementById('customerId');
  const submitButton = form.querySelector('button[type="submit"]');
  let submitting = false;

  let refundTouched = false; // until the owner types an amount, the refund follows the total

  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const naira = (n) =>
    '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function update() {
    let total = 0;
    qtyInputs.forEach((input) => {
      const price = Number(input.closest('[data-line]').dataset.price) || 0;
      total += (Number(input.value) || 0) * price;
    });
    total = round2(total);
    totalText.textContent = naira(total);

    if (!refundTouched) refundInput.value = total ? String(Math.min(total, refundable)) : '';

    const refund = Number(refundInput.value) || 0;
    const credit = round2(total - refund);

    creditText.textContent = credit > 0 ? `Held as credit: ${naira(credit)}` : '';
    refundWarn.textContent =
      refund > refundable ? `Only ${naira(refundable)} can be refunded. Hold the rest as credit.` : '';

    if (customerBox) {
      customerBox.classList.toggle('hidden', !(credit > 0));
      customerSelect.required = credit > 0;
    }
  }

  qtyInputs.forEach((input) => input.addEventListener('input', update));
  refundInput.addEventListener('input', () => {
    refundTouched = true;
    update();
  });

  form.addEventListener('submit', (event) => {
    if (submitting) {
      event.preventDefault();
      return;
    }

    submitting = true;
    submitButton.disabled = true;
    submitButton.textContent = 'Saving...';
  });

  update();
})();