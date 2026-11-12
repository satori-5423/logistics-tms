export type CostAllocationBasis = "WEIGHT" | "VOLUME" | "PIECE";

export interface AllocationLineInput {
  id: string;
  weightKg: number;
  volumeM3: number;
  pieces: number;
}

export interface AllocationLineResult {
  id: string;
  /** Basis metric used for this line (kg, m3 or pieces). */
  weight: number;
  amount: number;
}

export interface AllocationResult {
  basis: CostAllocationBasis;
  totalAmount: number;
  totalWeight: number;
  /** Units handed out by the largest-remainder pass (0..lines-1). */
  remainderUnits: number;
  rows: AllocationLineResult[];
}

function metricFor(basis: CostAllocationBasis, line: AllocationLineInput): number {
  switch (basis) {
    case "WEIGHT":
      return line.weightKg;
    case "VOLUME":
      return line.volumeM3;
    case "PIECE":
      return line.pieces;
  }
}

/**
 * Split an integer amount proportionally to one metric per line. Floors every
 * exact share and hands the remaining units to the largest fractional
 * remainders (input order breaks ties), so the rows always sum to the total.
 */
export function allocateCost(
  totalAmount: number,
  basis: CostAllocationBasis,
  lines: AllocationLineInput[],
): AllocationResult {
  if (!Number.isInteger(totalAmount) || totalAmount < 0) {
    throw new RangeError("totalAmount must be a non-negative integer");
  }
  if (lines.length === 0) {
    throw new RangeError("at least one line is required");
  }

  const weights = lines.map((line) => {
    const weight = metricFor(basis, line);
    if (!Number.isFinite(weight) || weight < 0) {
      throw new RangeError(`line ${line.id} has an invalid ${basis.toLowerCase()} value`);
    }
    return weight;
  });
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalWeight <= 0) {
    throw new RangeError("total weight must be positive");
  }

  const shares = weights.map((weight) => (totalAmount * weight) / totalWeight);
  const amounts = shares.map((share) => Math.floor(share + 1e-9));
  let remainder = totalAmount - amounts.reduce((sum, amount) => sum + amount, 0);

  const order = shares
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  // Floating point can only make the floor sum exceed the total by a hair.
  if (remainder < 0) {
    for (const entry of [...order].reverse()) {
      if (remainder === 0) break;
      if (amounts[entry.index]! > 0) {
        amounts[entry.index]!--;
        remainder += 1;
      }
    }
  }

  const distributed = remainder;
  for (let offset = 0; offset < remainder; offset += 1) {
    const entry = order[offset % order.length]!;
    amounts[entry.index]! += 1;
  }

  return {
    basis,
    totalAmount,
    totalWeight,
    remainderUnits: distributed,
    rows: lines.map((line, index) => ({
      id: line.id,
      weight: weights[index]!,
      amount: amounts[index]!,
    })),
  };
}
