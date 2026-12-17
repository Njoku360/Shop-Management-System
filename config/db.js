const mongoose = require('mongoose')
const User = require('../models/User')
const Product = require('../models/Product')
const Expense = require('../models/Expense')
const Closing = require('../models/Closing')

async function ensureUserIndexes() {
    const indexes = await User.collection.indexes()
    const emailIndexes = indexes.filter(index =>
        Object.keys(index.key).length === 1 && index.key.email === 1
    )
    const isCorrectEmailIndex = index =>
        index.unique === true &&
        index.partialFilterExpression?.email?.$type === 'string' &&
        index.partialFilterExpression.email.$gt === ''

    for (const index of emailIndexes) {
        if (!isCorrectEmailIndex(index)) {
            await User.collection.dropIndex(index.name)
        }
    }

    await User.createIndexes()
}

async function ensureProductIndexes() {
    const duplicates = await Product.aggregate([
        { $group: { _id: { shop: '$shop', name: '$name' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 }
    ])

    if (duplicates.length) {
        console.error('Cannot enforce unique product names: duplicate names exist in a shop. Resolve them and restart.')
        return
    }

    const indexes = await Product.collection.indexes()
    const nameIndexes = indexes.filter(index =>
        Object.keys(index.key).length === 2 &&
        index.key.shop === 1 &&
        index.key.name === 1
    )

    for (const index of nameIndexes) {
        if (index.unique !== true) {
            await Product.collection.dropIndex(index.name)
        }
    }

    await Product.collection.createIndex({ shop: 1, name: 1 }, { unique: true })
}

async function ensureExpenseIndexes() {
    const duplicates = await Expense.aggregate([
        { $match: { clientId: { $type: 'string' } } },
        { $group: { _id: { shop: '$shop', clientId: '$clientId' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 }
    ])

    if (duplicates.length) {
        console.error('Cannot enforce unique expense submissions: duplicate form submissions already exist. Resolve them and restart.')
        return
    }

    const indexes = await Expense.collection.indexes()
    const submissionIndexes = indexes.filter(index =>
        Object.keys(index.key).length === 2 &&
        index.key.shop === 1 &&
        index.key.clientId === 1
    )
    const isCorrectSubmissionIndex = index =>
        index.unique === true &&
        index.partialFilterExpression?.clientId?.$type === 'string'

    for (const index of submissionIndexes) {
        if (!isCorrectSubmissionIndex(index)) {
            await Expense.collection.dropIndex(index.name)
        }
    }

    await Expense.collection.createIndex(
        { shop: 1, clientId: 1 },
        { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } }
    )
}

async function ensureClosingIndexes() {
    const duplicateClient = await Closing.aggregate([
        { $match: { clientId: { $type: 'string' } } },
        { $group: { _id: { shop: '$shop', clientId: '$clientId' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 }
    ])
    if (duplicateClient.length) {
        throw new Error('Cannot enforce unique closing submissions: duplicate submissions already exist.')
    }

    const duplicateStarts = await Closing.aggregate([
        { $match: { isStart: true } },
        { $group: { _id: '$shop', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 }
    ])
    if (duplicateStarts.length) {
        throw new Error('Cannot enforce one starting closing per shop: duplicates already exist.')
    }

    const duplicatePeriods = await Closing.aggregate([
        { $match: { periodStart: { $type: 'date' } } },
        { $group: { _id: { shop: '$shop', periodStart: '$periodStart' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 }
    ])
    if (duplicatePeriods.length) {
        throw new Error('Cannot enforce one closing per period: duplicate periods already exist.')
    }

    await Closing.createIndexes()
}

// Use the function to connect to mongodb
async function connectDB() {
    const uri = process.env.MONGO_URI

    // If mongo uri is not defined, throw an error
    if (!uri) {
        throw new Error('MONGO_URI is not defined in the environment variables')
    }

    // Else, connected to mongodb
    await mongoose.connect(uri, { autoIndex: false })
    await ensureUserIndexes()
    await ensureProductIndexes()
    await ensureExpenseIndexes()
    await ensureClosingIndexes()
    console.log('Connected to MongoDB')
}

module.exports = connectDB