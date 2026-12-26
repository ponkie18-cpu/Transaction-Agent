import type { LineItem, RateCardItem } from './db.ts';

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

export function calculateFinancials(
  items: Array<{
    id?: string;
    rateCardItemId?: string;
    name: string;
    description: string;
    quantity: number;
    unitPriceCents: number;
  }>,
  vatRate: number = 15,
  depositPercentage: number = 50,
  currency: string = 'ZAR'
): CalculationResult {
  // Deterministic calculation without float precision bugs (all integers/cents)
  const calculatedItems: LineItem[] = items.map((item, idx) => {
    const qty = Math.max(1, Math.round(item.quantity || 1));
    const unitPrice = Math.max(0, Math.round(item.unitPriceCents || 0));
    const totalCents = qty * unitPrice;
    return {
      id: item.id || `li_${idx + 1}_${Date.now()}`,
      rateCardItemId: item.rateCardItemId,
      name: item.name.trim(),
      description: item.description.trim(),
      quantity: qty,
      unitPriceCents: unitPrice,
      totalCents,
    };
  });

  const subtotalCents = calculatedItems.reduce((acc, curr) => acc + curr.totalCents, 0);
  const vatCents = Math.round((subtotalCents * vatRate) / 100);
  const totalCents = subtotalCents + vatCents;
  const depositCents = Math.round((totalCents * depositPercentage) / 100);
  const balanceCents = totalCents - depositCents;

  return {
    lineItems: calculatedItems,
    subtotalCents,
    vatRate,
    vatCents,
    totalCents,
    depositPercentage,
    depositCents,
    balanceCents,
    currency,
  };
}

export function validateItemAgainstRateCards(
  name: string,
  rateCards: RateCardItem[]
): { isMatched: boolean; matchedRate?: RateCardItem } {
  const normalized = name.toLowerCase().trim();
  const match = rateCards.find(
    (rc) => rc.name.toLowerCase().includes(normalized) || normalized.includes(rc.name.toLowerCase())
  );
  if (match) {
    return { isMatched: true, matchedRate: match };
  }
  return { isMatched: false };
}
