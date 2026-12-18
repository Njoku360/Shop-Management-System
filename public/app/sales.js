let products = [] //loaded from the server
let cart = [] // [{ productId, name, unit, unitLabel, unitPrice, quantity }]
let me = null
let paymentMethod = 'cash'
let currentSaleId = null
let isSubmitting = false

// samll helpers
const el = (id) => document.getElementById(id)
const naira = (n) => '₦' + Number(n).toLocaleString('en-NG')
const round2 = (n) => Math.round(Number(n) * 100) / 100

// Builds an element. Text goes in with textContent, so a product name can never run as a code.
function h(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
}

const searchInput = el('search')
const resultsList = el('results')
const cartList = el('cart')
const emptyCart = el('emptyCart')
const totalText = el('total')
const payButton = el('payButton')
const unitSheet = el('unitSheet')
const paySheet = el('paySheet')
const confirmPayButton = el('confirmPay')
const payFormError = el('payFormError')

// Messages and Online status
let messageTimer
function showMessage(text, type) {
    const box = el('message')
    box.textContent = text
    box.className = 
        type === 'error'
            ? 'mb-3 rounded-lg bg-red-100 px-4 py-3 text-red-800'
            : 'mb-3 rounded-lg bg-green-100 px-4 py-3 text-green-800'
    box.classList.remove('hidden') // Remove the hidden property on the element to avoid a new message satying hidden.
    // Clear previous message before a new message comes in.
    clearTimeout(messageTimer)
    // Keep message hidden after 5 seconds
    messageTimer = setTimeout(() => box.classList.add('hidden'), 5000)
}

function showPayError(text) {
    payFormError.textContent = text
    payFormError.classList.toggle('hidden', !text)
}

function updateStatus() {
    const badge = el('status')
    if (navigator.onLine) {
        badge.textContent = 'Online'
        badge.className = 'rounded-full bg-emerald-200 px-3 py-1 text-xs font-medium'
    } else {
        badge.textContent = 'Offline'
        badge.className = 'rounded-full bg-amber-500 px-3 py-1 text-xs font-medium text-white'
    }
}
window.addEventListener('online', updateStatus)
window.addEventListener('offline', updateStatus)

window.addEventListener('sales-sync-result', (event) => {
    const summary = event.detail
    if (summary.rejected.length) {
        showMessage(`A saved sale was rejected: ${summary.rejected[0].error}`, 'error')
    } else if (summary.saved) {
        showMessage(`${summary.saved} saved sale${summary.saved === 1 ? '' : 's'} synced.`, 'success')
    }
})

function updateOwnerNavigation() {
    const isOwner = me && me.role === 'owner'
    document.querySelectorAll('[data-owner-nav]').forEach((link) => {
        link.classList.toggle('hidden', !isOwner)
    })
    creditButton.hidden = !isOwner
    useCreditButton.hidden = !isOwner
}

// Loading Products
async function loadProducts() {
    try {
        const response = await fetch('/api/products', { credentials: 'same-origin' })
        if (response.status === 401) {
            window.location.href = '/login'
            return
        }
        if (!response.ok) throw new Error(`Product request failed (${response.status}).`)
        const data = await response.json()
        if (!data || !Array.isArray(data.products)) {
            throw new Error('The product response was invalid.')
        }
        products = data.products
        await LocalDB.setMeta('products', products)
        renderResults()
    } catch (err) {
        console.error('Could not load products:', err)
        products = (await LocalDB.getMeta('products')) || []
        renderResults()
        showMessage(
            products.length
                ? 'Using products saved on this device. New sales will sync when online.'
                : 'Could not load products. Connect to the internet before selling.',
            products.length ? 'success' : 'error'
        )
    }
}

// Search results
function renderResults() {
    const query = searchInput.value.trim().toLowerCase()

    const matches = products.filter(
        (p) => !query || p.name.toLowerCase().includes(query) || (p.barcode || '').toLowerCase().includes(query)
    )

    resultsList.innerHTML = ''
    if(products.length === 0) {
        resultsList.appendChild(h('li', 'px-4 py-3 text-slate-500', 'No products yet. Ask the owner to add some.'))
        return
    }
    if (matches.length === 0) {
        resultsList.appendChild(h('li', 'px-4 py-3 text-slate-500', 'No product found.'))
        return
    }

    matches.forEach((product) => {
        const row = h('li')
        const button = h('button', 'flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-slate-50')
        button.type = 'button'

        const info = h('div', 'min-w-0')
        info.appendChild(h('p', 'text-sm text-slate-500', product.name))

        let detail = `${naira(product.sellPrice)} per ${product.baseUnit}`
        if (product.units.length) {
            detail += `. also by ${product.units.map((u) => u.name).join(', ')}`
        }
        info.appendChild(h('p', 'text-sm text-slate-500', detail))

        button.appendChild(info)
        button.appendChild(h('span', 'text-2xl text-emerald-700', '+'))
        button.addEventListener('click', () => chooseProduct(product))

        row.appendChild(button)
        resultsList.appendChild(row)
    })
}

searchInput.addEventListener('input', renderResults)

// Keyboard-style barcode scanners type into the focused search box.
// When the scanner sends Enter, select only an exact barcode match.
searchInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return

    const scannedCode = searchInput.value.trim().toLowerCase()
    if (!scannedCode) return

    const product = products.find(
        (item) => (item.barcode || '').trim().toLowerCase() === scannedCode
    )

    // Do not interfere with normal search if there is no exact barcode match.
    if (!product) return

    event.preventDefault()
    chooseProduct(product)

    // Clear the search so the next item can be scanned immediately.
    searchInput.value = ''
    renderResults()
})

// Choosing a product and its unit
function chooseProduct(product) {
    if (product.units.length === 0) {
        addToCart(product, 'base')
    } else {
        openUnitSheet(product)
    }
}

// ================= Camera barcode scanner =================
// The camera stays on after every scan, so the attendant can scan one product after
// another. It only stops when the attendant presses Close.

const scannerSheet = el('scannerSheet')
const scannerVideo = el('scannerVideo')
const scannerMessage = el('scannerMessage')
const torchButton = el('torchButton') // optional: only used if the button exists in index.html

let barcodeReader = null
let scannerControls = null
let scannerStarting = false
let scanPaused = false // true while the packet/carton choice is open
let torchOn = false
let lastUnknownBarcode = ''
let lastUnknownBarcodeTime = 0
let lastFoundBarcode = ''
let lastFoundSeenTime = 0

function setScannerMessage(text) {
    scannerMessage.textContent = text
}

function cartItemCount() {
    return cart.reduce((sum, line) => sum + line.quantity, 0)
}

function resetScanState() {
    scanPaused = false
    lastUnknownBarcode = ''
    lastUnknownBarcodeTime = 0
    lastFoundBarcode = ''
    lastFoundSeenTime = 0
}

// Called after the packet/carton choice is made or cancelled, so scanning carries on
function resumeScanning(message) {
    if (!scanPaused) return
    scanPaused = false
    lastFoundSeenTime = Date.now() // the same barcode still in view is not added again
    setScannerMessage(message)
}

// Called every time the camera reads a barcode
function handleScannedCode(scannedCode) {
    if (scanPaused) return

    const normalizedCode = scannedCode.trim().toLowerCase()
    if (!normalizedCode) return

    const now = Date.now()

    // Find an exact barcode match. Do not select partial matches.
    const product = products.find(
        (item) => (item.barcode || '').trim().toLowerCase() === normalizedCode
    )

    if (product) {
        // The same barcode still in front of the camera is not added again.
        // Move it away for about 2 seconds, then show it again to add one more.
        const sameAsBefore = normalizedCode === lastFoundBarcode && now - lastFoundSeenTime < 2000
        lastFoundBarcode = normalizedCode
        lastFoundSeenTime = now
        if (sameAsBefore) return

        if (navigator.vibrate) navigator.vibrate(60)

        if (product.units.length === 0) {
            addToCart(product, 'base')
            setScannerMessage(`Added: ${product.name}. Items in cart: ${cartItemCount()}. Scan the next product.`)
        } else {
            scanPaused = true // wait for the packet or carton choice
            setScannerMessage(`${product.name}: choose packet or carton.`)
            openUnitSheet(product)
        }
        return
    }

    // Avoid showing the same unknown barcode message on every video frame.
    if (normalizedCode !== lastUnknownBarcode || now - lastUnknownBarcodeTime > 2000) {
        lastUnknownBarcode = normalizedCode
        lastUnknownBarcodeTime = now
        setScannerMessage(`Barcode ${scannedCode.trim()} was not found. Try another product or search manually.`)
    }
}

// Only show the light button if this phone's camera has a light
function cameraTrack() {
    const stream = scannerVideo.srcObject
    return stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null
}

function showTorchIfAvailable() {
    if (!torchButton) return
    const track = cameraTrack()
    const capabilities = track && track.getCapabilities ? track.getCapabilities() : {}
    torchButton.classList.toggle('hidden', !capabilities.torch)
}

if (torchButton) {
    torchButton.addEventListener('click', async () => {
        const track = cameraTrack()
        if (!track) return
        try {
            torchOn = !torchOn
            await track.applyConstraints({ advanced: [{ torch: torchOn }] })
            torchButton.textContent = torchOn ? 'Turn light off' : 'Turn light on'
        } catch (error) {
            torchOn = false
        }
    })
}

async function startCameraScanner() {
    if (scannerStarting) return

    if (!window.ShopBarcodeScanner?.BrowserMultiFormatReader) {
        setScannerMessage('Scanner library is unavailable. Refresh the app and try again.')
        return
    }

    if (!navigator.mediaDevices?.getUserMedia) {
        setScannerMessage('Camera access is unavailable. Use HTTPS or a supported browser.')
        return
    }

    scannerStarting = true
    setScannerMessage('Starting camera…')

    try {
        barcodeReader = new window.ShopBarcodeScanner.BrowserMultiFormatReader(
            window.ShopBarcodeScanner.hints
        )

        // Ask for the rear-facing camera where the device provides one.
        scannerControls = await barcodeReader.decodeFromConstraints(
            {
                audio: false,
                video: {
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                    advanced: [{ focusMode: 'continuous' }]
                }
            },
            scannerVideo,
            (result) => {
                if (!result) return
                handleScannedCode(result.getText())
            }
        )

        setScannerMessage('Camera ready. Scan products one after another. Press Close when finished.')
        showTorchIfAvailable()
    } catch (error) {
        console.error('Camera scanner error:', error)

        if (error.name === 'NotAllowedError') {
            setScannerMessage('Camera permission was denied. Allow camera access in your browser settings.')
        } else if (error.name === 'NotFoundError') {
            setScannerMessage('No camera was found on this device.')
        } else if (error.name === 'NotReadableError') {
            setScannerMessage('The camera is busy. Close other apps using it and try again.')
        } else {
            setScannerMessage('Could not start the camera. Check permission and try again.')
        }

        stopCameraScanner()
    } finally {
        scannerStarting = false
    }
}

function stopCameraScanner() {
    scanPaused = false
    torchOn = false
    if (torchButton) {
        torchButton.classList.add('hidden')
        torchButton.textContent = 'Turn light on'
    }

    if (scannerControls) {
        scannerControls.stop()
        scannerControls = null
    }

    // Stop any remaining camera tracks so the camera indicator turns off.
    const stream = scannerVideo.srcObject
    if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach((track) => track.stop())
    }

    scannerVideo.srcObject = null
}

el('openScanner').addEventListener('click', () => {
    resetScanState()
    scannerSheet.classList.remove('hidden')
    startCameraScanner()
})

el('closeScanner').addEventListener('click', () => {
    stopCameraScanner()
    scannerSheet.classList.add('hidden')
})

el('stopScanner').addEventListener('click', () => {
    stopCameraScanner()
    setScannerMessage('Camera stopped. You can start it again by closing and reopening the scanner.')
})

scannerSheet.addEventListener('click', (event) => {
    if (event.target === scannerSheet) {
        stopCameraScanner()
        scannerSheet.classList.add('hidden')
    }
})

// Stop the camera if the user leaves the page or switches apps.
document.addEventListener('visibilitychange', () => {
    if (document.hidden && !scannerSheet.classList.contains('hidden')) {
        stopCameraScanner()
        setScannerMessage('Camera stopped. Close and reopen the scanner to scan again.')
    }
})


function openUnitSheet(product) {
    el('unitTitle').textContent = product.name
    const buttons = el('unitButtons')
    buttons.innerHTML = ''

    const options = [{ unit: 'base', label: `${product.baseUnit} (${naira(product.sellPrice)})` }]
    product.units.forEach((u) => {
        options.push({
            unit: u.name,
            label: `${u.name} (${u.quantity} ${product.baseUnit}) · ${naira(u.price)}`
        })
    })

    options.forEach((option) => {
        const button = h('button', 'rounded-xl bg-emerald-700 px-4 py-4 text-lg font-semibold text-white hover:bg-emerald-800', option.label)
        button.type = 'button'
        button.addEventListener('click', () => {
            addToCart(product, option.unit)
            unitSheet.classList.add('hidden')
            resumeScanning(`Added: ${product.name} (${option.unit === 'base' ? product.baseUnit : option.unit}). Items in cart: ${cartItemCount()}. Scan the next product.`)
        })
        buttons.appendChild(button)
    })

    unitSheet.classList.remove('hidden')
}

el('unitClose').addEventListener('click', () => {
    unitSheet.classList.add('hidden')
    resumeScanning('Nothing added. Scan the next product.')
})

// The cart
function addToCart(product, unit) {
    const existing = cart.find((line) => line.productId === product._id && line.unit === unit)

    if (existing) {
        existing.quantity += 1
    } else {
        const chosen = unit === 'base' ? null : product.units.find((u) => u.name === unit)
        cart.push({
            productId: product._id,
            name: product.name,
            unit, // "base" or the unit's name. This is what the server expects.
            unitLabel: chosen ? chosen.name : product.baseUnit,
            unitPrice: chosen ? chosen.price : product.sellPrice,
            quantity: 1
        })
    }

    currentSaleId = null
    searchInput.value = ''
    renderResults()
    renderCart()
}

function getTotal () {
    return round2(cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0))
}

function clearCart() {
    cart = []
    currentSaleId = null
    renderCart()
}

function renderCart() {
    cartList.innerHTML = ''
    emptyCart.classList.toggle('hidden', cart.length > 0)

    cart.forEach((line, index) => {
        const row = h('li', 'flex items-center justify-between gap-3 px-4 py-3')

        const info = h('div', 'min-w-0')
        info.appendChild(h('p', 'truncate font-semibold', line.name))
        info.appendChild(h('p', 'text-sm text-slate-500', `${line.unitLabel} · ${naira(line.unitPrice)} each`))

        const controls = h('div', 'flex shrink-0 items-center gap-2')

        const minus = h('button', 'h-9 w-9 rounded-lg bg-slate-200 text-xl hover:bg-slate-300', '−')
        minus.type = 'button'
        minus.setAttribute('aria-label', `Decrease ${line.name} quantity`)
        minus.addEventListener('click', () => changeQuantity(index, -1))

        const count = h('span', 'w-8 text-center font-semibold', String(line.quantity))

        const plus = h('button', 'h-9 w-9 rounded-lg bg-slate-200 text-xl hover:bg-slate-300', '+')
        plus.type = 'button'
        plus.setAttribute('aria-label', `Increase ${line.name} quantity`)
        plus.addEventListener('click', () => changeQuantity(index, 1))

        row.appendChild(info)
        controls.appendChild(minus)
        controls.appendChild(count)
        controls.appendChild(plus)
        controls.appendChild(h('span', 'w-24 text-right font-semibold', naira(round2(line.unitPrice * line.quantity))))
        row.appendChild(controls)

        cartList.appendChild(row)
    })

    totalText.textContent = naira(getTotal())
    payButton.disabled = cart.length === 0 || !me
    updateCreditText()
    updateUseCreditText()
}

function changeQuantity(index, change) {
    const line = cart[index]
    if (!line) return
    line.quantity += change
    if (line.quantity < 1) cart.splice(index, 1)
    currentSaleId = null
    renderCart()
}

function updatePaymentMethod(method) {
    paymentMethod = method
    showPayError('')
    el('cashBox').classList.toggle('hidden', method !== 'cash')
    el('splitBox').classList.toggle('hidden', method !== 'split')
    el('creditBox').classList.toggle('hidden', method !== 'credit')
    el('useCreditBox').classList.toggle('hidden', method !== 'storecredit')

    document.querySelectorAll('.method-btn').forEach((button) => {
        const selected = button.dataset.method === method
        button.classList.toggle('border-emerald-600', selected)
        button.classList.toggle('bg-emerald-50', selected)
        button.setAttribute('aria-pressed', String(selected))
    })
    updatePaymentSummary()
    if (method === 'credit') updateCreditText()
    if (method === 'storecredit') {
        updateUseCreditText()
        if (!useCreditCustomer) searchCreditCustomers()
    }
}

function updatePaymentSummary() {
    const total = getTotal()
    const cashGiven = el('cashGiven').value === '' ? total : Number(el('cashGiven').value)
    const splitCash = Number(el('splitCash').value)
    el('payTotal').textContent = naira(total)
    el('changeText').textContent =
        paymentMethod === 'cash' && Number.isFinite(cashGiven) && cashGiven >= total
            ? `Change: ${naira(round2(cashGiven - total))}`
            : ''
    el('splitText').textContent =
        paymentMethod === 'split' && Number.isFinite(splitCash) && splitCash > 0 && splitCash < total
            ? `Transfer: ${naira(round2(total - splitCash))}`
            : ''
    if (paymentMethod === 'storecredit') updateUseCreditText()
}

function createSaleId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID()
    }
    return `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function getPayments(total) {
    if (paymentMethod === 'cash') {
        const cashGiven = el('cashGiven').value === '' ? total : Number(el('cashGiven').value)
        if (!Number.isFinite(cashGiven) || cashGiven < total) {
            throw new Error('Cash received must cover the sale total.')
        }
        return [{ method: 'cash', amount: total }]
    }

    if (paymentMethod === 'transfer') {
        return [{ method: 'transfer', amount: total }]
    }

    if (paymentMethod === 'credit') {
        if (!creditCustomer) throw new Error('Choose the customer first.')
        const rawPaid = el('creditPaid').value.trim()
        const paid = round2(rawPaid === '' ? 0 : Number(rawPaid))
        if (!Number.isFinite(paid) || paid < 0 || paid >= total) {
            throw new Error('The amount paid now must be less than the total.')
        }
        return paid > 0 ? [{ method: el('creditPaidMethod').value, amount: paid }] : []
    }

    if (paymentMethod === 'storecredit') {
        if (!navigator.onLine) throw new Error('Using held credit needs an internet connection.')
        if (!useCreditCustomer) throw new Error('Choose the customer whose credit you are using.')
        const rest = round2(total - creditToUse(total))
        return rest > 0 ? [{ method: el('useCreditRestMethod').value, amount: rest }] : []
    }

    const cash = Number(el('splitCash').value)
    if (!Number.isFinite(cash) || cash <= 0 || cash >= total) {
        throw new Error('Enter a cash amount greater than zero and less than the sale total.')
    }
    return [
        { method: 'cash', amount: round2(cash) },
        { method: 'transfer', amount: round2(total - cash) }
    ]
}

async function submitSale() {
    if (!me) {
        showMessage('Connect to the internet to verify the cashier on this device before selling.', 'error')
        return
    }
    if (isSubmitting || cart.length === 0) return

    const total = getTotal()
    let payments
    try {
        if (!Number.isFinite(total) || total <= 0) {
            throw new Error('The sale total must be greater than zero.')
        }
        payments = getPayments(total)
    } catch (err) {
        showPayError(err.message)
        return
    }

    isSubmitting = true
    confirmPayButton.disabled = true
    confirmPayButton.textContent = 'Saving sale...'
    if (!currentSaleId) currentSaleId = createSaleId()

    try {
        const sale = {
            clientId: currentSaleId,
            userId: me && me.id,
            total,
            items: cart.map((line) => ({
                productId: line.productId,
                unit: line.unit,
                quantity: line.quantity,
                unitPrice: me && me.role === 'owner' ? line.unitPrice : undefined
            })),
            payments,
            occurredAt: new Date().toISOString(),
            madeOffline: !navigator.onLine
        }
        if (paymentMethod === 'credit') {
            if (String(creditCustomer.id).startsWith('new:')) {
                sale.newCustomer = {
                    clientId: creditCustomer.clientId,
                    name: creditCustomer.name,
                    phone: creditCustomer.phone
                }
            } else {
                sale.customerId = creditCustomer.id
            }
            sale.creditAmount = round2(total - payments.reduce((sum, payment) => sum + payment.amount, 0))
        } else if (paymentMethod === 'storecredit') {
            sale.customerId = useCreditCustomer.id
            sale.storeCreditUsed = creditToUse(total)
        }
        await LocalDB.saveSale(sale)

        const syncResult = await SaleSync.syncPendingSales({ targetClientId: currentSaleId })
        if (syncResult.targetStatus === 'rejected') {
            showPayError(syncResult.targetError)
            return
        }

        clearCart()
        el('cashGiven').value = ''
        el('splitCash').value = ''
        el('creditPaid').value = ''
        showCreditCustomer(null)
        showUseCustomer(null)
        el('useCreditSearch').value = ''
        paySheet.classList.add('hidden')
        updatePaymentMethod('cash')
        showMessage(
            syncResult.targetStatus === 'saved'
                ? `Sale synced successfully: ${naira(total)}.`
                : `Sale saved on this device: ${naira(total)}. It will sync when online.`,
            'success'
        )
    } catch (err) {
        console.error('Could not save sale:', err)
        showPayError(err.message || 'Could not save the sale. Please try again.')
    } finally {
        isSubmitting = false
        confirmPayButton.disabled = false
        confirmPayButton.textContent = 'Confirm sale'
    }
}

// ================= Credit (owner only) =================
const creditButton = el('creditButton');
const customerSearch = el('customerSearch');
let creditCustomer = null; // the customer chosen for this credit sale
let searchTimer = null;
let isSavingCustomer = false;
const payError = el('payError');

function credEl(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function showCreditCustomer(customer) {
  creditCustomer = customer;
  showPayError('')
  el('creditPicked').classList.toggle('hidden', !customer);
  el('creditFinder').classList.toggle('hidden', !!customer);
  el('creditPickedName').textContent = customer
    ? customer.name + (customer.phone ? ' · ' + customer.phone : '')
    : '';
  updateCreditText();
}

function updateCreditText() {
  const total = getTotal();
  const paid = Number(el('creditPaid').value) || 0;
  const text = el('creditText');

  if (paid < 0 || paid >= total) {
    text.textContent = 'The amount paid now must be less than the total. Leave it empty if nothing is paid now.';
  } else {
    text.textContent = `On credit: ${naira(round2(total - paid))}`;
  }
}

async function searchCustomers() {
  const box = el('customerResults');
  box.replaceChildren();
  const q = customerSearch.value.trim();

  let found = null; // the answer from the server
  let inactiveClientIds = new Set();
  if (navigator.onLine) {
    try {
      const includeInactive = me && me.role === 'owner' ? '&includeInactive=1' : '';
      const response = await fetch('/api/debtors?q=' + encodeURIComponent(q) + includeInactive, { credentials: 'same-origin' });
      if (response.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          found = data;
        } else if (data && Array.isArray(data.debtors) && Array.isArray(data.inactiveClientIds)) {
          found = data.debtors;
          inactiveClientIds = new Set(data.inactiveClientIds);
        }
      }
    } catch (err) {
      // No real internet. We use the saved list below.
    }
  }
  if (!found) found = customerList.filter((c) => matches(c, q)).slice(0, 20);

  const known = new Set(found.map((c) => c.clientId).filter(Boolean));
  inactiveClientIds.forEach((clientId) => known.add(clientId));
  const mine = localCustomers.filter((c) => matches(c, q) && !known.has(c.clientId));
  const customers = [...mine, ...found];

  if (customers.length === 0) {
    box.append(credEl('p', 'text-sm text-slate-600', 'No match. Add a new customer below.'));
    return;
  }

  customers.forEach((customer) => {
    const button = credEl(
      'button',
      'w-full rounded-lg border border-slate-300 px-3 py-2 text-left',
      customer.name + (customer.phone ? ' · ' + customer.phone : '') + (customer.local ? ' (new)' : '')
    );
    button.type = 'button';
    button.addEventListener('click', () => showCreditCustomer(customer));
    box.append(button);
  });
}

async function saveNewCustomer() {
  if (isSavingCustomer) return;

  const name = el('newName').value.trim().replace(/\s+/g, ' ');
  const phone = el('newPhone').value.trim();

  if (name.length < 2) {
    payError.textContent = "Enter the customer's name.";
    return;
  }

  isSavingCustomer = true;
  el('newCustomerSave').disabled = true;
  payError.textContent = '';

  try {
    let customer = null;

    if (navigator.onLine) {
      try {
        const response = await Csrf.fetch('/api/debtors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, phone }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not add the customer.');
        customer = data;
        refreshCustomers();
      } catch (err) {
        if (!(err instanceof TypeError)) {
          payError.textContent = err.message;
          return;
        }
        // No real internet: fall through and make the customer on this phone.
      }
    }

    if (!customer) customer = await addLocalCustomer(name, phone);

    el('newName').value = '';
    el('newPhone').value = '';
    showCreditCustomer(customer);
  } catch (err) {
    console.error('Could not save customer:', err);
    payError.textContent = err.message || 'Could not save the customer.';
  } finally {
    isSavingCustomer = false;
    el('newCustomerSave').disabled = false;
  }
}

customerSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchCustomers, 250);
});
el('creditChange').addEventListener('click', () => {
  showPayError('')
  showCreditCustomer(null);
  searchCustomers();
});
el('newCustomerSave').addEventListener('click', saveNewCustomer);
el('creditPaid').addEventListener('input', updateCreditText);

payButton.addEventListener('click', () => {
    if (cart.length === 0) return
    showPayError('')
    el('cashGiven').value = ''
    el('splitCash').value = ''
    el('creditPaid').value = ''
    updatePaymentMethod('cash')
    paySheet.classList.remove('hidden')
})
el('payClose').addEventListener('click', () => paySheet.classList.add('hidden'))
document.querySelectorAll('.method-btn').forEach((button) => {
    button.addEventListener('click', () => updatePaymentMethod(button.dataset.method))
})
el('cashGiven').addEventListener('input', updatePaymentSummary)
el('splitCash').addEventListener('input', updatePaymentSummary)
confirmPayButton.addEventListener('click', submitSale)

async function loadMe() {
    try {
        const response = await fetch('/api/me', { credentials: 'same-origin' })
        if (response.status === 401) {
            window.location.href = '/login'
            return
        }
        if (!response.ok) throw new Error(`Account request failed (${response.status}).`)
        me = await response.json()
        if (!me || !me.id || typeof me.role !== 'string') {
            throw new Error('The account response did not include a valid cashier.')
        }
        await LocalDB.setMeta('me', me)
    } catch (err) {
        console.warn('Could not verify cashier online; using the saved profile:', err)
        me = await LocalDB.getMeta('me')
    }
    updateOwnerNavigation()
    if (!me) showMessage('Connect to the internet to verify the cashier on this device before selling.', 'error')
}

async function setupOfflineApp() {
    if (!('serviceWorker' in navigator)) return

    try {
        const registrations = await navigator.serviceWorker.getRegistrations()
        for (const registration of registrations) {
            const rootScope = `${window.location.origin}/`
            if (registration.scope !== rootScope) {
                await registration.unregister()
            }
        }

        if ('caches' in window) {
            const cacheNames = await caches.keys()
            await Promise.all(
                cacheNames
                    .filter((cacheName) => cacheName === 'shop-os-app-v1')
                    .map((cacheName) => caches.delete(cacheName))
            )
        }

        await navigator.serviceWorker.register('/service-worker.js', { scope: '/' })
    } catch (err) {
        console.warn('Could not cache the sales app for offline use:', err)
    }
}

// ---- Customer list saved on the phone, so credit works with no internet ----
let customerList = []; // all active customers, copied from the server
let localCustomers = []; // customers made on this phone while offline, not on the server yet

async function loadSavedCustomers() {
  customerList = (await LocalDB.getMeta('customers')) || [];
  localCustomers = (await LocalDB.getMeta('localCustomers')) || [];
}

async function refreshCustomers() {
  if (!navigator.onLine || !me || me.role !== 'owner') return;
  try {
    const response = await fetch('/api/debtors?all=1&includeInactive=1', { credentials: 'same-origin' });
    if (!response.ok) return;
    const data = await response.json();
    if (!data || !Array.isArray(data.debtors) || !Array.isArray(data.inactiveClientIds)) {
      throw new Error('The customer response was invalid.')
    }
    customerList = data.debtors;
    await LocalDB.setMeta('customers', customerList);

    const known = new Set([
      ...customerList.map((c) => c.clientId).filter(Boolean),
      ...data.inactiveClientIds,
    ]);
    localCustomers = localCustomers.filter((c) => !known.has(c.clientId));
    await LocalDB.setMeta('localCustomers', localCustomers);
  } catch (err) {
    if (!(err instanceof TypeError)) {
      console.error('Could not refresh customers:', err)
    }
  }
}

function matches(customer, q) {
  return customer.name.toLowerCase().includes(q.toLowerCase());
}

// Makes a customer on this phone only. The credit sale carries their details to the server.
async function addLocalCustomer(name, phone) {
  const clientId = createSaleId();
  const customer = { id: 'new:' + clientId, clientId, name, phone, local: true };
  localCustomers.unshift(customer);
  await LocalDB.setMeta('localCustomers', localCustomers);
  return customer;
}

window.addEventListener('offline-customer-synced', async () => {
  await loadSavedCustomers();
  await refreshCustomers();
});

async function startApp() {
    updateStatus()
    renderCart()
    await setupOfflineApp()
    loadSavedCustomers().then(loadMe).then(refreshCustomers);
    window.addEventListener('online', refreshCustomers);
    setInterval(refreshCustomers, 60000);
    renderCart()
    await loadProducts()
    await SaleSync.syncPendingSales()
}

// ---- Paying with a customer's held credit (owner only, online) ----
const useCreditButton = el('useCreditButton');
const useCreditSearch = el('useCreditSearch');
let useCreditCustomer = null; // { id, name, phone, credit }
let useCreditTimer = null;

function showUseCustomer(customer) {
  useCreditCustomer = customer;
  el('useCreditPicked').classList.toggle('hidden', !customer);
  el('useCreditFinder').classList.toggle('hidden', !!customer);
  el('useCreditName').textContent = customer ? `${customer.name} · credit ${naira(customer.credit)}` : '';
  updateUseCreditText();
}

function creditToUse(total) {
  return useCreditCustomer ? round2(Math.min(useCreditCustomer.credit, total)) : 0;
}

function updateUseCreditText() {
  const total = getTotal();
  const text = el('useCreditText');
  if (!useCreditCustomer) {
    text.textContent = '';
    return;
  }
  const used = creditToUse(total);
  const rest = round2(total - used);
  text.textContent =
    rest > 0
      ? `Credit used: ${naira(used)}. Rest to pay: ${naira(rest)}`
      : `Credit used: ${naira(used)}. Nothing left to pay.`;
}

async function searchCreditCustomers() {
  const box = el('useCreditResults');
  box.replaceChildren();

  if (!navigator.onLine) {
    box.append(credEl('p', 'text-sm text-slate-600', 'Using credit needs internet.'));
    return;
  }

  try {
    const q = encodeURIComponent(useCreditSearch.value.trim());
    const response = await fetch(`/api/customers?creditOnly=1&q=${q}`, { credentials: 'same-origin' });
    if (response.status === 401) {
      window.location.href = '/login';
      return;
    }
    const customers = await response.json();

    if (!Array.isArray(customers) || customers.length === 0) {
      box.append(credEl('p', 'text-sm text-slate-600', 'No customer with credit matches.'));
      return;
    }

    customers.forEach((customer) => {
      const button = credEl(
        'button',
        'w-full rounded-lg border border-slate-300 px-3 py-2 text-left',
        `${customer.name} · credit ${naira(customer.credit)}`
      );
      button.type = 'button';
      button.addEventListener('click', () => showUseCustomer(customer));
      box.append(button);
    });
  } catch (err) {
    box.append(credEl('p', 'text-sm text-red-700', 'Could not load customers.'));
  }
}

useCreditSearch.addEventListener('input', () => {
  clearTimeout(useCreditTimer);
  useCreditTimer = setTimeout(searchCreditCustomers, 250);
});
el('useCreditChange').addEventListener('click', () => {
  showUseCustomer(null);
  searchCreditCustomers();
});

useCreditButton.hidden = true;

startApp()