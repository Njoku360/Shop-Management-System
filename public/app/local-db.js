/*The phone's own storage (IndexDB). It keeps sales that have not reached
the server yet, and a copy of the product list and the logged-in user.*/
globalThis.LocalDB = (function() {
    const DB_NAME = 'shopos'
    const DB_VERSION = 1
    let dbPromise = null

    function open() {
        if (dbPromise) return dbPromise
        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION)
            request.onupgradeneeded = () => {
                const db = request.result
                db.createObjectStore('sales', { keyPath: 'clientId' })
                db.createObjectStore('meta', { keyPath: 'key' })
            }
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
        })
        return dbPromise
    }

    //Runs one action on one store and waits until it is fully saved.
    async function run(storeName, mode, action) {
        const db = await open()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, mode)
            const request = action(tx.objectStore(storeName))
            tx.oncomplete = () => resolve(request ? request.result : undefined)
            tx.onerror = () => reject(tx.error)
            tx.onabort = () => reject(tx.error)
        })
    }

    // Sales waiting to be sent
    function saveSale(sale) {
        return run('sales', 'readwrite', (store) => store.put({ ...sale, status: 'pending' }))
    }

    function allSales() {
        return run('sales', 'readonly', (store) => store.getAll())
    }

    async function getPendingSales() {
        const sales = await allSales()
        return sales.filter((sale) => sale.status === 'pending').sort((a, b) => String(a.occurredAt).localeCompare(String(b.occurredAt)))


    }

    async function countPending(params) {
        return (await getPendingSales()).length
    }

    // A sale the server refused. We keep it so it is not lost, and show the reason.
    async function markRejected(clientId, error) {
        const sale = await run('sales', 'readonly', (store) => store.get(clientId))
        if (!sale) return
        await run('sales', 'readwrite', (store) => store.put({...sale, status: 'rejected', error }))
    }

    async function getRejectedSales() {
        const sales = await allSales()
        return sales.filter((sale) => sale.status === 'rejected')
    }

    function removeSale(clientId) {
        return run('sales', 'readwrite', (store) => store.delete(clientId))
    }

    async function clearAll() {
        const db = await open()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(['sales', 'meta'], 'readwrite')
            tx.objectStore('sales').clear()
            tx.objectStore('meta').clear()
            tx.oncomplete = () => resolve()
            tx.onerror = () => reject(tx.error)
            tx.onabort = () => reject(tx.error || new Error('Could not clear saved phone data.'))
        })
    }

    // Small saved values (product list, logged-in user)
    function setMeta(key, value) {
        return run('meta', 'readwrite', (store) => store.put({key, value}))
    }

    async function removeLocalCustomer(clientId) {
        const customers = (await getMeta('localCustomers')) || []
        const remaining = customers.filter((customer) => customer.clientId !== clientId)
        if (remaining.length !== customers.length) {
            await setMeta('localCustomers', remaining)
        }
    }

    async function getMeta(key) {
        const row = await run('meta', 'readonly', (store) => store.get(key))
        return row ? row.value : null
    }

    return {
        saveSale,
        getPendingSales,
        countPending,
        markRejected,
        getRejectedSales,
        removeSale,
        clearAll,
        removeLocalCustomer,
        setMeta,
        getMeta
    }
})()