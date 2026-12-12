const ZERO_DECIMAL_FALLBACK = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

export function getCurrencyDecimalPlaces(currencyCode: string): number {
  const code = currencyCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return 2;

  try {
    const resolved = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
    }).resolvedOptions();
    if (resolved.maximumFractionDigits === 0) {
      return 0;
    }
    return 2;
  } catch {
    return ZERO_DECIMAL_FALLBACK.has(code) ? 0 : 2;
  }
}

function parseDecimalToScaledBigInt(value: number): {
  digits: bigint;
  scale: number;
} {
  if (!Number.isFinite(value)) {
    throw new Error('Cannot perform exact decimal math on non-finite number.');
  }

  // Convert scientific notation (if any) to fixed decimal string
  const raw = value.toString();
  let normalized = raw;
  if (/[eE]/.test(raw)) {
    normalized = value.toFixed(12).replace(/\.?0+$/, '');
  }

  const negative = normalized.startsWith('-');
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [intPart = '0', fracPart = ''] = unsigned.split('.');
  const digits = BigInt(`${intPart}${fracPart}` || '0');

  return {
    digits: negative ? -digits : digits,
    scale: fracPart.length,
  };
}

/**
 * Multiplies amount * rate using exact integer BigInt arithmetic and rounds
 * half-up to the target currency's minor units (0 for JPY-like, 2 otherwise).
 */
export function convertAmount(
  amount: number,
  rate: number,
  targetCurrency = 'INR'
): number {
  const decimals = getCurrencyDecimalPlaces(targetCurrency);
  const a = parseDecimalToScaledBigInt(amount);
  const r = parseDecimalToScaledBigInt(rate);

  const rawProduct = a.digits * r.digits;
  const totalScale = a.scale + r.scale;

  if (totalScale <= decimals) {
    const factor = BigInt(10) ** BigInt(decimals - totalScale);
    const scaled = rawProduct * factor;
    return Number(scaled) / 10 ** decimals;
  }

  const divisor = BigInt(10) ** BigInt(totalScale - decimals);
  const isNegative = rawProduct < BigInt(0);
  const absProduct = isNegative ? -rawProduct : rawProduct;
  const quotient = absProduct / divisor;
  const remainder = absProduct % divisor;
  const half = divisor / BigInt(2);

  const roundedAbs = remainder >= half ? quotient + BigInt(1) : quotient;
  const signed = isNegative ? -roundedAbs : roundedAbs;

  return Number(signed) / 10 ** decimals;
}
