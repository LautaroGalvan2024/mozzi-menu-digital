import { ApiError } from "./errors.ts";
import { sanitizeWhatsappText, tryNormalizePhone } from "./normalize.ts";
import { exceedsMenuCapacity, totalUnits } from "./order-capacity.ts";

export type WhatsappOption = { name: string; priceDeltaCents?: number };
export type WhatsappItem = {
  name: string;
  quantity: number;
  lineTotalCents: number;
  notes?: string | null;
  options: readonly WhatsappOption[];
};

export type CanonicalWhatsappOrder = {
  actionId: string;
  displayNumber: string;
  createdAt: string;
  restaurantName: string;
  restaurantTimezone: string;
  restaurantLocale: string;
  whatsappPhone: string;
  sellerName?: string | null;
  sellerWhatsappPhone?: string | null;
  estimatedDeliveryDate?: string | null;
  customerName: string;
  customerPhone: string;
  fulfillmentType: "delivery" | "pickup";
  deliveryAddress?: string | null;
  deliveryCity?: string | null;
  deliveryNeighborhood?: string | null;
  deliveryFloor?: string | null;
  deliveryApartment?: string | null;
  deliveryReference?: string | null;
  customerNotes?: string | null;
  paymentMethodName: string;
  paymentInstructions?: string | null;
  transferAlias?: string | null;
  subtotalCents: number;
  discountCents: number;
  surchargeCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  currencyCode: string;
  items: readonly WhatsappItem[];
};

// A conservative budget for handing an encoded link to a browser or mobile app.
// Keep the full receipt available for viewing and copying, even for 900 lines.
const LINK_BUDGET = 2_000;

function summaryLabel(value: string): string {
  const chars = Array.from(sanitizeWhatsappText(value));
  return chars.length > 25 ? chars.slice(0, 24).join("") + "…" : chars.join("");
}

function orderSummary(order: CanonicalWhatsappOrder, total: string, claimUrl: string): string {
  return [
    `*PEDIDO ${sanitizeWhatsappText(order.displayNumber)}*`,
    summaryLabel(order.restaurantName),
    `Cliente: ${summaryLabel(order.customerName)} · ${sanitizeWhatsappText(order.customerPhone)}`,
    order.fulfillmentType === "pickup" ? "Retiro en el local" : "Envío a domicilio",
    `Pago: ${summaryLabel(order.paymentMethodName)}`,
    `${order.items.length} ${order.items.length === 1 ? "renglón" : "renglones"} · ${
      totalUnits(order.items)
    } unidades`,
    `*TOTAL: ${total}*`,
    "Detalle completo en Pedidos de Mozzi.",
    ...(!order.sellerName ? ["", "✅ *TOMAR PEDIDO*", claimUrl] : []),
  ].join("\n");
}

function localDate(isoDate: string, timezone: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(isoDate));
  } catch {
    return new Intl.DateTimeFormat("es-AR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "UTC",
    })
      .format(new Date(isoDate));
  }
}

function addressLines(order: CanonicalWhatsappOrder): string[] {
  if (order.fulfillmentType === "pickup") return ["Retiro en el local"];
  const main = [order.deliveryAddress, order.deliveryCity].filter(Boolean).map((value) =>
    sanitizeWhatsappText(value ?? "")
  );
  const lines = [`Envío a domicilio`, `Dirección: ${main.join(", ")}`];
  if (order.deliveryNeighborhood) {
    lines.push(`Barrio: ${sanitizeWhatsappText(order.deliveryNeighborhood)}`);
  }
  const unit = [
    order.deliveryFloor && `Piso ${sanitizeWhatsappText(order.deliveryFloor)}`,
    order.deliveryApartment && `Dto. ${sanitizeWhatsappText(order.deliveryApartment)}`,
  ]
    .filter(Boolean).join(" · ");
  if (unit) lines.push(unit);
  if (order.deliveryReference) {
    lines.push(`Referencia: ${sanitizeWhatsappText(order.deliveryReference)}`);
  }
  return lines;
}

export function buildWhatsapp(order: CanonicalWhatsappOrder, appBaseUrl: string): {
  phone: string;
  message: string;
  summary?: string;
  url: string;
  claimUrl: string;
} {
  const normalizedPhone = tryNormalizePhone(order.sellerWhatsappPhone ?? order.whatsappPhone);
  if (!normalizedPhone) {
    throw new ApiError(
      500,
      "INVALID_RESTAURANT_PHONE",
      "El restaurante no tiene un WhatsApp válido.",
    );
  }
  const claimUrl = `${appBaseUrl.replace(/\/$/, "")}/admin/pedidos/tomar/${order.actionId}`;
  if (order.sellerName && !order.sellerWhatsappPhone) {
    const message = `Hola, quisiera consultar por el pedido ${
      sanitizeWhatsappText(order.displayNumber)
    }.`;
    return {
      phone: normalizedPhone,
      message,
      url: `https://wa.me/${normalizedPhone.slice(1)}?text=${encodeURIComponent(message)}`,
      claimUrl,
    };
  }
  const formatter = new Intl.NumberFormat(order.restaurantLocale, {
    style: "currency",
    currency: order.currencyCode,
    maximumFractionDigits: 2,
  });
  const money = (cents: number) => {
    // Avoid losing the last cent on a large order during division by 100.
    const digits = String(cents).padStart(3, "0");
    return formatter.format(`${digits.slice(0, -2)}.${digits.slice(-2)}` as `${number}`);
  };
  const deliveryDate = order.estimatedDeliveryDate?.split("-").reverse().join("/");
  const lines = [
    `*NUEVO PEDIDO ${sanitizeWhatsappText(order.displayNumber)}*`,
    localDate(order.createdAt, order.restaurantTimezone, order.restaurantLocale),
    "",
    `*${sanitizeWhatsappText(order.restaurantName)}*`,
    ...(order.sellerName ? [`Vendedor: ${sanitizeWhatsappText(order.sellerName)}`] : []),
    "",
    "*Cliente*",
    sanitizeWhatsappText(order.customerName),
    `Teléfono: ${sanitizeWhatsappText(order.customerPhone)}`,
    "",
    "*Modalidad*",
    ...addressLines(order),
    ...(deliveryDate ? [`Entrega estimada: ${deliveryDate} (a confirmar por el comercio)`] : []),
    "",
    "*Pedido*",
  ];

  for (const item of order.items) {
    lines.push(`${item.quantity} x ${sanitizeWhatsappText(item.name)}`);
    for (const option of item.options) lines.push(`  - ${sanitizeWhatsappText(option.name)}`);
    if (item.notes) lines.push(`  Nota: ${sanitizeWhatsappText(item.notes)}`);
    lines.push(`  ${money(item.lineTotalCents)}`);
  }

  lines.push(
    "",
    `Subtotal: ${money(order.subtotalCents)}`,
  );
  if (order.discountCents > 0) {
    lines.push(
      `Descuento: -${money(order.discountCents)}`,
    );
  }
  if (order.surchargeCents > 0) {
    lines.push(
      `Recargo: ${money(order.surchargeCents)}`,
    );
  }
  lines.push(
    `Envío: ${order.deliveryFeeCents === 0 ? "Sin cargo" : money(order.deliveryFeeCents)}`,
  );
  lines.push("", `*TOTAL: ${money(order.totalCents)}*`);
  lines.push("", `Medio de pago: ${sanitizeWhatsappText(order.paymentMethodName)}`);
  if (order.transferAlias) lines.push(`Alias: ${sanitizeWhatsappText(order.transferAlias)}`);
  if (order.paymentInstructions) lines.push(sanitizeWhatsappText(order.paymentInstructions));
  if (order.customerNotes) {
    lines.push("", "Observaciones:", sanitizeWhatsappText(order.customerNotes));
  }
  if (!order.sellerName) lines.push("", "✅ *TOMAR PEDIDO*", claimUrl);

  const message = lines.join("\n");
  const destination = `https://wa.me/${normalizedPhone.slice(1)}?text=`;
  const extended = exceedsMenuCapacity(order.items);
  // Don't allocate an encoded copy of a potentially multi-megabyte receipt.
  const encoded = extended && message.length > LINK_BUDGET ? "" : encodeURIComponent(message);
  if (extended && (!encoded || destination.length + encoded.length > LINK_BUDGET)) {
    const summary = orderSummary(order, money(order.totalCents), claimUrl);
    return {
      phone: normalizedPhone,
      message,
      summary,
      url: destination + encodeURIComponent(summary),
      claimUrl,
    };
  }
  return { phone: normalizedPhone, message, url: destination + encoded, claimUrl };
}
