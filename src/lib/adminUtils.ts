import type { OrderItem } from './types';

export interface AdminCustomerProfileUpdate {
  fullName: string;
  companyName: string;
  phone: string;
}

export function parseAdminCustomerProfileUpdate(
  value: unknown
): AdminCustomerProfileUpdate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const record = value as Record<string, unknown>;
  const allowedFields = ['fullName', 'companyName', 'phone'];
  const keys = Object.keys(record);
  if (keys.length !== allowedFields.length || keys.some((key) => !allowedFields.includes(key))) {
    return null;
  }

  const { fullName, companyName, phone } = record;
  if (
    typeof fullName !== 'string' ||
    typeof companyName !== 'string' ||
    typeof phone !== 'string'
  ) {
    return null;
  }

  const profile = {
    fullName: fullName.trim(),
    companyName: companyName.trim(),
    phone: phone.trim(),
  };
  if (
    !profile.fullName ||
    profile.fullName.length > 120 ||
    profile.companyName.length > 160 ||
    profile.phone.length > 40
  ) {
    return null;
  }

  return profile;
}

export function matchesOrderProductType(
  items: readonly Pick<OrderItem, 'divisionSlug'>[],
  selectedDivisionSlug: string
): boolean {
  return (
    selectedDivisionSlug === 'ALL' ||
    items.some((item) => item.divisionSlug === selectedDivisionSlug)
  );
}
