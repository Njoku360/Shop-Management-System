globalThis.SaleSync = (function() {
	let isSyncing = false

	async function syncPendingSales({ notify = false, targetClientId = null } = {}) {
		if (isSyncing || !navigator.onLine) return { deferred: true }

		isSyncing = true
		const summary = { saved: 0, rejected: [], targetStatus: null, targetError: null }
		try {
			const pendingSales = await LocalDB.getPendingSales()
			for (let offset = 0; offset < pendingSales.length; offset += 50) {
				const batch = pendingSales.slice(offset, offset + 50)
				const response = await Csrf.fetch('/api/sync/sales', {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ sales: batch })
				})

				if (response.status === 401) {
					window.location.href = '/login'
					return { ...summary, unauthorized: true }
				}

				const data = await response.json()
				if (!response.ok) throw new Error(data.error || 'Could not sync saved sales.')
				if (!Array.isArray(data.results)) throw new Error('The server returned an invalid sync response.')

				for (const sale of batch) {
					const result = data.results.find((item) => item.clientId === sale.clientId)
					if (result && ['saved', 'duplicate'].includes(result.status)) {
						if (sale.newCustomer && sale.newCustomer.clientId) {
							await LocalDB.removeLocalCustomer(sale.newCustomer.clientId)
						}
						await LocalDB.removeSale(sale.clientId)
						if (sale.newCustomer && sale.newCustomer.clientId) {
							window.dispatchEvent(new CustomEvent('offline-customer-synced'))
						}
						summary.saved += 1
						if (sale.clientId === targetClientId) summary.targetStatus = 'saved'
					} else if (result && result.status === 'rejected') {
						const reason = result.error || 'The server rejected this sale.'
						await LocalDB.markRejected(sale.clientId, reason)
						summary.rejected.push({ clientId: sale.clientId, error: reason })
						if (sale.clientId === targetClientId) {
							summary.targetStatus = 'rejected'
							summary.targetError = reason
						}
					}
				}
			}
		} catch (err) {
			console.warn('Could not sync saved sales:', err)
			summary.deferred = true
			summary.error = err.message
		} finally {
			isSyncing = false
		}

		if (notify && (summary.saved || summary.rejected.length)) {
			window.dispatchEvent(new CustomEvent('sales-sync-result', { detail: summary }))
		}
		return summary
	}

	window.addEventListener('online', () => syncPendingSales({ notify: true }))

	return { syncPendingSales }
})()