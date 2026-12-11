/**
 * Code 128 bar/space width patterns for symbols 0-106, transposed from the
 * symbology specification (index 106 is the stop pattern with 13 modules).
 * Widths alternate bar and space, starting with a bar.
 */
export const CODE128_PATTERNS: readonly string[] = [
  "212222",
  "222122",
  "222221",
  "121223",
  "121322",
  "131222",
  "122213",
  "122312",
  "132212",
  "221213",
  "221312",
  "231212",
  "112232",
  "122132",
  "122231",
  "113222",
  "123122",
  "123221",
  "223211",
  "221132",
  "221231",
  "213212",
  "223112",
  "312131",
  "311222",
  "321122",
  "321221",
  "312212",
  "322112",
  "322211",
  "212123",
  "212321",
  "232121",
  "111323",
  "131123",
  "131321",
  "112313",
  "132113",
  "132311",
  "211313",
  "231113",
  "231311",
  "112133",
  "112331",
  "132131",
  "113123",
  "113321",
  "133121",
  "313121",
  "211331",
  "231131",
  "213113",
  "213311",
  "213131",
  "311123",
  "311321",
  "331121",
  "312113",
  "312311",
  "332111",
  "314111",
  "221411",
  "431111",
  "111224",
  "111422",
  "121124",
  "121421",
  "141122",
  "141221",
  "112214",
  "112412",
  "122114",
  "122411",
  "142112",
  "142211",
  "241211",
  "221114",
  "413111",
  "241112",
  "134111",
  "111242",
  "121142",
  "121241",
  "114212",
  "124112",
  "124211",
  "411212",
  "421112",
  "421211",
  "212141",
  "214121",
  "412121",
  "111143",
  "111341",
  "131141",
  "114113",
  "114311",
  "411113",
  "411311",
  "113141",
  "114131",
  "311141",
  "411131",
  "211412",
  "211214",
  "211232",
  "2331112",
];

const START_B = 104;
const STOP = 106;
const MODULO = 103;

export class BarcodeEncodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BarcodeEncodingError";
  }
}

/** Checksum for Code 128 subset B, as defined by the symbology specification. */
export function code128Checksum(value: string): number {
  let sum = START_B;
  for (let index = 0; index < value.length; index += 1) {
    sum += (value.charCodeAt(index) - 32) * (index + 1);
  }
  return sum % MODULO;
}

/** Encodes printable ASCII into a bar/space module string ("1" is a bar). */
export function encodeCode128(value: string): string {
  if (value.length === 0) throw new BarcodeEncodingError("value must not be empty");
  const symbols: number[] = [START_B];
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code > 126) {
      throw new BarcodeEncodingError("character out of the Code 128 subset B range");
    }
    symbols.push(code - 32);
  }
  symbols.push(code128Checksum(value), STOP);
  return symbols.map(expandPattern).join("");
}

function expandPattern(symbol: number): string {
  const pattern = CODE128_PATTERNS[symbol];
  if (!pattern) throw new BarcodeEncodingError("unknown Code 128 symbol");
  let modules = "";
  let bar = true;
  for (const width of pattern) {
    modules += (bar ? "1" : "0").repeat(Number(width));
    bar = !bar;
  }
  return modules;
}

/** Returns null instead of throwing when the value cannot be encoded. */
export function tryEncodeCode128(value: string): string | null {
  try {
    return encodeCode128(value);
  } catch {
    return null;
  }
}

/**
 * MUI draws the app bar at zIndex.drawer + 1 and dialogs at zIndex.modal.
 * The barcode dialog must sit above both so it always covers the app shell,
 * even when a theme or another overlay uses an unusual stacking order.
 */
export function barcodeDialogZIndex(layers: { modal: number; drawer: number }): number {
  return Math.max(layers.modal, layers.drawer + 2) + 1;
}
