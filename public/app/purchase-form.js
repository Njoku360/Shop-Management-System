(function () {
  const products = JSON.parse(document.getElementById('productData').textContent);
  const byName = new Map(products.map((p) => [p.name.toLowerCase(), p]));

  const form = document.getElementById('purchaseForm');
  const clientId = form.dataset.clientId;
  const rowsBox = document.getElementById('rows');
  const template = document.getElementById('rowTemplate');
  const totalText = document.getElementById('total');
  const owedText = document.getElementById('owed');
  const paidInput = document.getElementById('paid');
  const creditBox = document.getElementById('creditBox');
  const creditInput = document.getElementById('creditUsed');
  const creditAvailableText = document.getElementById('creditAvailable');
  const paidMethod = document.getElementById('paidMethod');
  const supplierSelect = document.getElementById('supplier');
  const dateInput = document.getElementById('date');
  const noteInput = document.getElementById('note');
  const errorBox = document.getElementById('error');
  const saveButton = document.getElementById('save');

  const todayValue = dateInput.value;
  let paidTouched = false; // until the owner types an amount, "paid" follows the total

  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const naira = (n) =>
    '₦' + Number(n).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function availableCredit() {
    const option = supplierSelect.options[supplierSelect.selectedIndex];
    return Number(option && option.dataset.credit) || 0;
  }

  function rowProduct(row) {
    return byName.get(row.querySelector('.p-name').value.trim().toLowerCase()) || null;
  }

  function setUnits(row, product) {
    const select = row.querySelector('.p-unit');
    select.replaceChildren();
    if (!product) return;
    select.append(new Option(product.baseUnit, 'base'));
    product.units.forEach((unit) => {
      select.append(new Option(`${unit.name} (${unit.quantity})`, unit.name));
    });
  }

  // Suggests the last known cost. The owner can change it.
  function suggestCost(row) {
    const product = rowProduct(row);
    if (!product) return;
    const base = Number(product.costPrice) || 0;
    const unit = product.units.find((item) => item.name === row.querySelector('.p-unit').value);
    const cost = base * (unit ? unit.quantity : 1);
    row.querySelector('.p-cost').value = cost ? String(round2(cost)) : '';
  }

  function updateTotals() {
    let total = 0;
    rowsBox.querySelectorAll('[data-row]').forEach((row) => {
      const product = rowProduct(row);
      const quantity = Number(row.querySelector('.p-qty').value) || 0;
      const cost = Number(row.querySelector('.p-cost').value) || 0;
      const line = round2(quantity * cost);
      row.querySelector('.p-line').textContent = line ? naira(line) : '';
      total += line;

      // Cost entered in the selected unit; compare the cost per base unit
      // with the base-unit selling price.
      const warn = row.querySelector('.p-warn');
      let message = '';
      if (product && Number(product.sellPrice) > 0 && quantity > 0 && cost > 0) {
        const selectedUnit = row.querySelector('.p-unit').value;
        const unit = product.units.find((item) => item.name === selectedUnit);
        const baseQuantity = unit ? Number(unit.quantity) : 1;
        const perBase = baseQuantity > 0 ? cost / baseQuantity : cost;
        const sellPrice = Number(product.sellPrice);
        if (perBase >= sellPrice) {
          message = `Cost ${naira(round2(perBase))} per ${product.baseUnit} is at or above the selling price ${naira(sellPrice)}. Raise the selling price, or attendants cannot sell it.`;
        }
      }
      warn.textContent = message;
      warn.classList.toggle('hidden', !message);
    });
    total = round2(total);
    totalText.textContent = naira(total);

    const creditBalance = availableCredit();
    creditBox.classList.toggle('hidden', creditBalance <= 0);
    creditAvailableText.textContent = creditBalance > 0 ? `Available: ${naira(creditBalance)}` : '';
    if (creditBalance <= 0) creditInput.value = '';

    const creditUsed = Number(creditInput.value) || 0;
    if (!paidTouched) paidInput.value = total ? String(Math.max(0, round2(total - creditUsed))) : '';
    const paid = Number(paidInput.value) || 0;
    const owed = round2(total - paid - creditUsed);
    const messages = [];
    if (creditUsed > 0) messages.push(`Supplier credit used: ${naira(creditUsed)}`);
    if (owed > 0) messages.push(`Still owed to the supplier: ${naira(owed)}`);
    if (creditUsed > creditBalance) messages.push('Credit used exceeds the available supplier credit.');
    if (owed < 0) messages.push('Paid amount and supplier credit cannot exceed the total.');
    owedText.textContent = messages.join(' · ');
    owedText.className = 'mt-1 text-sm font-semibold ' +
      (owed > 0 || creditUsed > creditBalance || owed < 0
        ? 'text-red-700'
        : creditUsed > 0 ? 'text-emerald-700' : '');
  }

  function addRow() {
    rowsBox.append(template.content.firstElementChild.cloneNode(true));
  }

  rowsBox.addEventListener('input', (event) => {
    const row = event.target.closest('[data-row]');
    if (!row) return;

    if (event.target.classList.contains('p-name')) {
      setUnits(row, rowProduct(row));
      suggestCost(row);
    }
    updateTotals();
  });

  rowsBox.addEventListener('change', (event) => {
    const row = event.target.closest('[data-row]');
    if (row && event.target.classList.contains('p-unit')) {
      suggestCost(row);
      updateTotals();
    }
  });

  rowsBox.addEventListener('click', (event) => {
    if (!event.target.classList.contains('p-remove')) return;
    event.target.closest('[data-row]').remove();
    if (rowsBox.children.length === 0) addRow();
    updateTotals();
  });

  paidInput.addEventListener('input', () => {
    paidTouched = true;
    updateTotals();
  });
  creditInput.addEventListener('input', updateTotals);
  supplierSelect.addEventListener('change', () => {
    creditInput.value = '';
    updateTotals();
  });
  document.getElementById('addRow').addEventListener('click', addRow);

  async function save() {
    errorBox.textContent = '';

    const items = [];
    const rows = Array.from(rowsBox.querySelectorAll('[data-row]'));
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const nameText = row.querySelector('.p-name').value.trim();
      const quantity = row.querySelector('.p-qty').value;
      if (!nameText && !quantity) continue; // an empty row is ignored

      const product = rowProduct(row);
      if (!product) {
        errorBox.textContent = `Pick a product from the list in item ${i + 1}.`;
        return;
      }
      items.push({
        productId: product.id,
        unit: row.querySelector('.p-unit').value,
        quantity: Number(quantity),
        unitCost: Number(row.querySelector('.p-cost').value),
      });
    }
    if (items.length === 0) {
      errorBox.textContent = 'Add at least one item.';
      return;
    }

    const body = {
      clientId,
      supplierId: supplierSelect.value,
      purchasedAt: dateInput.value === todayValue ? '' : dateInput.value,
      note: noteInput.value,
      paidAmount: paidInput.value,
      creditUsed: creditInput.value || '0',
      paidMethod: paidMethod.value,
      items,
    };

    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';
    try {
      const response = await Csrf.fetch('/owner/purchases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save the purchase.');
      window.location.href = data.redirect;
    } catch (err) {
      if (err instanceof TypeError) {
        errorBox.textContent = 'Could not reach the server. Check the internet and tap Save again.';
      } else if (err instanceof SyntaxError) {
        errorBox.textContent = 'Your session may have ended. Log in again.';
      } else {
        errorBox.textContent = err.message;
      }
      saveButton.disabled = false;
      saveButton.textContent = 'Save purchase';
    }
  }

  saveButton.addEventListener('click', save);

  addRow();
  updateTotals();
})();