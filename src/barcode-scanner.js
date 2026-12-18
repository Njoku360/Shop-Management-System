
import { BrowserMultiFormatReader } from '@zxing/browser'
import { BarcodeFormat, DecodeHintType } from '@zxing/library'

const hints = new Map()

// Prioritize common shop and retail barcode formats.
hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
    BarcodeFormat.UPC_A,
    BarcodeFormat.UPC_E,
    BarcodeFormat.CODE_128,
    BarcodeFormat.CODE_39,
    BarcodeFormat.ITF
])

// // Ask ZXing to search more thoroughly.
hints.set(DecodeHintType.TRY_HARDER, true)

// Expose both the reader and its configuration.
window.ShopBarcodeScanner = {
    BrowserMultiFormatReader,
    hints
}

// import { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType } from '@zxing/browser'

// const hints = new Map()

// hints.set(DecodeHintType.POSSIBLE_FORMATS, [
//     BarcodeFormat.EAN_13,
//     BarcodeFormat.EAN_8,
//     BarcodeFormat.UPC_A,
//     BarcodeFormat.UPC_E,
//     BarcodeFormat.CODE_128,
//     BarcodeFormat.CODE_39,
//     BarcodeFormat.ITF
// ])

// hints.set(DecodeHintType.TRY_HARDER, true)

// window.ShopBarcodeScanner = {
//     BrowserMultiFormatReader,
//     hints
// }