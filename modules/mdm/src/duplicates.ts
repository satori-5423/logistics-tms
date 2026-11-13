export type DuplicateMatchType = "name" | "email" | "phone";

export interface DuplicateCustomer {
  id: string;
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface DuplicateGroup {
  key: string;
  matchType: DuplicateMatchType;
  customers: DuplicateCustomer[];
}

const MATCH_TYPES: DuplicateMatchType[] = ["name", "email", "phone"];

export function normalizeName(value: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function normalizeEmail(value: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

export function normalizePhone(value: string | null): string {
  return (value ?? "").replace(/\D/g, "");
}

function matchValue(matchType: DuplicateMatchType, customer: DuplicateCustomer): string | null {
  if (matchType === "name") return normalizeName(customer.name) || null;
  if (matchType === "email") return normalizeEmail(customer.email) || null;
  return normalizePhone(customer.phone) || null;
}

export function detectCustomerDuplicates(
  customers: DuplicateCustomer[],
  maxGroups = 100,
): DuplicateGroup[] {
  const groups: DuplicateGroup[] = [];
  for (const matchType of MATCH_TYPES) {
    const byKey = new Map<string, DuplicateCustomer[]>();
    for (const customer of customers) {
      const key = matchValue(matchType, customer);
      if (!key) continue;
      const bucket = byKey.get(key);
      if (bucket) bucket.push(customer);
      else byKey.set(key, [customer]);
    }
    for (const [key, bucket] of byKey) {
      if (bucket.length >= 2) {
        groups.push({ key, matchType, customers: bucket });
      }
    }
  }
  groups.sort((a, b) => {
    const typeOrder = MATCH_TYPES.indexOf(a.matchType) - MATCH_TYPES.indexOf(b.matchType);
    return typeOrder !== 0 ? typeOrder : a.key.localeCompare(b.key);
  });
  return groups.slice(0, maxGroups);
}
