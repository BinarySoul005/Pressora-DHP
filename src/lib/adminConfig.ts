import type { UserRole } from './types';

export function resolveUserRole(role: unknown): UserRole {
  return role === 'admin' ? 'admin' : 'customer';
}
