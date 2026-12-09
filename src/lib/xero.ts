import type { OrderItem } from './types';

export function buildXeroInvoicePayload(params: {
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  currency: string;
  issueDateIso: string;
  lineItems: Array<{
    description: string;
    quantity: number;
    unitAmountExVat: number;
  }>;
}) {
  const dueDate = new Date(params.issueDateIso);
  dueDate.setDate(dueDate.getDate() + 14);

  return {
    Type: 'ACCREC',
    Contact: {
      Name: params.customerName || params.customerEmail,
      EmailAddress: params.customerEmail,
    },
    Date: params.issueDateIso.slice(0, 10),
    DueDate: dueDate.toISOString().slice(0, 10),
    LineAmountTypes: 'Exclusive',
    Status: 'AUTHORISED',
    CurrencyCode: params.currency,
    Reference: params.orderNumber,
    LineItems: params.lineItems.map((item) => ({
      Description: item.description,
      Quantity: item.quantity,
      UnitAmount: Number(item.unitAmountExVat.toFixed(4)),
      AccountCode: '200',
    })),
  };
}

type XeroInvoiceOrder = {
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  currency: string;
  createdAt: string;
  subtotalExVat: number;
  items: Array<Pick<OrderItem, 'productName' | 'config' | 'lineTotalExVat'>>;
};

export function getXeroInvoicePayload(order: XeroInvoiceOrder) {
  if (order.items.length === 0) {
    throw new Error(`Order ${order.orderNumber} has no line items for its Xero invoice.`);
  }

  const subtotalExVat = Number(order.subtotalExVat);
  if (!Number.isFinite(subtotalExVat) || subtotalExVat <= 0) {
    throw new Error(`Order ${order.orderNumber} has an invalid subtotal for its Xero invoice.`);
  }

  const lineTotals = order.items.map((item) => Number(item.lineTotalExVat));
  if (lineTotals.some((lineTotal) => !Number.isFinite(lineTotal) || lineTotal < 0)) {
    throw new Error(`Order ${order.orderNumber} has an invalid line total for its Xero invoice.`);
  }
  const itemsSubtotal = lineTotals.reduce((sum, lineTotal) => sum + lineTotal, 0);
  if (Math.abs(itemsSubtotal - subtotalExVat) > 0.02) {
    throw new Error(`Order ${order.orderNumber} line items do not match its subtotal.`);
  }

  const lineItems = order.items.map((item, index) => {
    const quantity = Number(item.config.quantity);
    const lineTotalExVat = lineTotals[index];
    const widthMm = Number(item.config.widthMm);
    const heightMm = Number(item.config.heightMm);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(`Order ${order.orderNumber} has an invalid item quantity for its Xero invoice.`);
    }
    if (!Number.isFinite(widthMm) || widthMm <= 0 || !Number.isFinite(heightMm) || heightMm <= 0) {
      throw new Error(`Order ${order.orderNumber} has invalid item dimensions for its Xero invoice.`);
    }

    return {
      description: `${item.productName} (${widthMm}x${heightMm}mm)`,
      quantity,
      unitAmountExVat: lineTotalExVat / quantity,
    };
  });

  return buildXeroInvoicePayload({
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    currency: order.currency,
    issueDateIso: order.createdAt,
    lineItems,
  });
}
