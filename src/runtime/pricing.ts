import type { LineItem, LineItemInput, RateCardItem } from './types.ts';

export interface CalculationResult {
  lineItems: LineItem[];
  subtotalCents: number;
  vatRate: number;
  vatCents: number;
  totalCents: number;
  depositPercentage: number;
  depositCents: number;
  balanceCents: number;
  currency: string;
}

export interface OfferTotalsInput {
  lineItems: LineItemInput[];
  vatRate?: number;
  depositPercentage?: number;
  currency?: string;
}

/**
 * Convert a non-negative finite number (e.g. 15, 12.5, 50) into an exact
 * integer numerator / denominator pair without floating-point arithmetic.
 */
function percentageToFraction(pct: number): { numerator: bigint; denominator: bigint } {
  if (!Number.isFinite(pct) || pct < 0) {
    throw new Error(`INVALID_PERCENTAGE: Expected non-negative finite percentage, received ${pct}.`);
  }
  const raw = String(pct);
  const [intPart, fracPart = ''] = raw.split('.');
  const digits = `${intPart}${fracPart}`;
  const scale = 10n ** BigInt(fracPart.length);
  return {
    numerator: BigInt(digits),
    denominator: 100n * scale,
  };
}

/**
 * Exact BigInt division with half-up rounding (matches Math.round for non-negative integers).
 */
function mulDivRoundHalfUp(value: bigint, numerator: bigint, denominator: bigint): bigint {
  const product = value * numerator;
  const half = denominator / 2n;
  return (product + half) / denominator;
}

function toSafeInt(value: bigint, label: string): number {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const min = BigInt(Number.MIN_SAFE_INTEGER);
  if (value > max || value < min) {
    throw new Error(`INTEGER_OVERFLOW: ${label} exceeds JavaScript safe integer range.`);
  }
  return Number(value);
}

/**
 * Deterministic integer-cent calculation using BigInt minor units.
 * Zero floating-point arithmetic in subtotal, VAT, deposit, or balance splits.
 */
export function calculateFinancials(
  items: LineItemInput[],
  vatRate: number = 15,
  depositPercentage: number = 50,
  currency: string = 'ZAR'
): CalculationResult {
  let subtotal = 0n;

  const calculatedItems: LineItem[] = items.map((item, idx) => {
    const qtyNum = Math.max(1, Math.round(item.quantity || 1));
    const unitPriceNum = Math.max(0, Math.round(item.unitPriceCents || 0));
    const qty = BigInt(qtyNum);
    const unitPrice = BigInt(unitPriceNum);
    const total = qty * unitPrice;
    subtotal += total;

    return {
      id: item.id || `li_${idx + 1}_${Date.now()}`,
      rateCardItemId: item.rateCardItemId,
      name: item.name.trim(),
      description: item.description.trim(),
      quantity: toSafeInt(qty, 'quantity'),
      unitPriceCents: toSafeInt(unitPrice, 'unitPriceCents'),
      totalCents: toSafeInt(total, 'totalCents'),
    };
  });

  const vatFrac = percentageToFraction(vatRate);
  const vat = mulDivRoundHalfUp(subtotal, vatFrac.numerator, vatFrac.denominator);
  const total = subtotal + vat;

  const depFrac = percentageToFraction(depositPercentage);
  const deposit = mulDivRoundHalfUp(total, depFrac.numerator, depFrac.denominator);
  const balance = total - deposit;

  return {
    lineItems: calculatedItems,
    subtotalCents: toSafeInt(subtotal, 'subtotalCents'),
    vatRate,
    vatCents: toSafeInt(vat, 'vatCents'),
    totalCents: toSafeInt(total, 'totalCents'),
    depositPercentage,
    depositCents: toSafeInt(deposit, 'depositCents'),
    balanceCents: toSafeInt(balance, 'balanceCents'),
    currency: currency.toUpperCase(),
  };
}

export function calculate_offer_totals(input: OfferTotalsInput): CalculationResult {
  return calculateFinancials(
    input.lineItems,
    input.vatRate ?? 15,
    input.depositPercentage ?? 50,
    input.currency ?? 'ZAR'
  );
}

export function validateItemAgainstRateCards(
  name: string,
  rateCards: RateCardItem[]
): { isMatched: boolean; matchedRate?: RateCardItem } {
  const normalized = name.toLowerCase().trim();
  const match = rateCards.find(
    (rc) =>
      rc.name.toLowerCase().includes(normalized) ||
      normalized.includes(rc.name.toLowerCase())
  );
  if (match) {
    return { isMatched: true, matchedRate: match };
  }
  return { isMatched: false };
}
