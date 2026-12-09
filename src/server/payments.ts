import Stripe from 'stripe';
import type { PaymentEnvironment } from '../lib/types';

export function detectStripeEnvironment(secretKey?: string | null): PaymentEnvironment {
  if (secretKey?.startsWith('sk_test_')) return 'stripe_test';
  if (secretKey?.startsWith('sk_live_')) return 'stripe_live';
  return 'unconfigured';
}

export function getPaymentConfig(): {
  mode: 'stripe' | 'unconfigured';
  environment: PaymentEnvironment;
  isTestMode: boolean;
  modeLabel: string;
  webhookConfigured: boolean;
} {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim() || null;
  const environment = detectStripeEnvironment(secretKey);
  const webhookConfigured = Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());

  return {
    mode: environment === 'unconfigured' ? 'unconfigured' : 'stripe',
    environment,
    isTestMode: environment === 'stripe_test',
    modeLabel:
      environment === 'stripe_test'
        ? 'Stripe Test Mode'
        : environment === 'stripe_live'
          ? 'Stripe Live Mode'
          : 'Stripe Not Configured',
    webhookConfigured,
  };
}

export function getStripeClient(): Stripe | null {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) return null;
  if (detectStripeEnvironment(secretKey) === 'unconfigured') {
    throw new Error('STRIPE_SECRET_KEY must be a Stripe secret key beginning with sk_test_ or sk_live_.');
  }
  return new Stripe(secretKey);
}

export function getStripeWebhookSecret(): string | null {
  return process.env.STRIPE_WEBHOOK_SECRET?.trim() || null;
}

export function getStripeAmountInMinorUnits(amountInr: number): number {
  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    throw new Error('Stripe payment amount must be a positive INR amount.');
  }
  const amount = Math.round(amountInr * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('Stripe payment amount is outside the supported range.');
  }
  return amount;
}
