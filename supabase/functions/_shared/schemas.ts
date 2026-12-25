import { z } from "./deps.ts";
import { validationError } from "./http.ts";
import {
  normalizeEmail,
  normalizeMultiline,
  normalizePhone,
  normalizeSingleLine,
  normalizeSlug,
  tryNormalizePhone,
} from "./normalize.ts";
import {
  exceedsMenuCapacity,
  MAX_STORE_UNITS,
  MENU_MAX_LINES,
  totalUnits,
} from "./order-capacity.ts";

const uuid = z.string().uuid();
const cents = z.number().int().min(0).max(1_000_000_000_000);
const sortOrder = z.number().int().min(-100_000).max(100_000);
const MAX_ORDER_OPTIONS = 30;
const MAX_IMPORT_PRODUCTS = 500;
const MAX_IMPORT_GROUPS = 2_500;
const MAX_IMPORT_OPTIONS = 10_000;

function validTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function validCurrency(value: string): boolean {
  try {
    new Intl.NumberFormat("en", { style: "currency", currency: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function singleLine(max: number, min = 1) {
  return z.string().max(max).transform(normalizeSingleLine).refine(
    (value) => value.length >= min,
    `Debe contener al menos ${min} caracteres.`,
  );
}

function optionalSingleLine(max: number) {
  return z.string().max(max).transform(normalizeSingleLine).optional();
}

function optionalMultiline(max: number) {
  return z.string().max(max).transform(normalizeMultiline).optional();
}

export const phone = z.string().min(8).max(40).refine(
  (value) => tryNormalizePhone(value) !== null,
  "El teléfono debe incluir código de país y área.",
).transform(normalizePhone);

const email = z.string().max(254).email().transform(normalizeEmail);

export const createRestaurantSchema = z.object({
  idempotencyKey: uuid,
  name: singleLine(120, 2),
  slug: z.string().max(100).transform(normalizeSlug).refine(
    (value) => /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(value),
    "El slug debe tener entre 3 y 63 caracteres seguros.",
  ),
  tradeName: singleLine(120, 2),
  description: optionalMultiline(1_200).default(""),
  whatsappPhoneE164: phone,
  address: singleLine(240, 2),
  city: singleLine(120, 2),
  timezone: singleLine(64, 3).refine(validTimeZone, "Zona horaria inválida.").default(
    "America/Argentina/Cordoba",
  ),
  currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).refine(
    validCurrency,
    "Moneda inválida.",
  ).default("ARS"),
  locale: z.string().trim().regex(/^[a-z]{2}(?:-[A-Z]{2})?$/).default("es-AR"),
  primaryColor: z.string().trim().toUpperCase().regex(/^#[0-9A-F]{6}$/),
  secondaryColor: z.string().trim().toUpperCase().regex(/^#[0-9A-F]{6}$/),
  deliveryEnabled: z.boolean(),
  pickupEnabled: z.boolean(),
  minimumOrderCents: cents,
  initialDeliveryFeeCents: cents.optional(),
  defaultPreparationMinutes: z.number().int().min(5).max(360),
  createBasicPaymentMethods: z.boolean().default(true),
  administrator: z.object({
    fullName: singleLine(120, 2),
    email,
  }).strict(),
}).strict().refine((value) => value.deliveryEnabled || value.pickupEnabled, {
  message: "Debe habilitarse envío o retiro.",
  path: ["deliveryEnabled"],
});

export const inviteRestaurantUserSchema = z.object({
  restaurantId: uuid,
  fullName: singleLine(120, 2),
  email,
  role: z.enum(["restaurant_admin", "order_manager"]),
}).strict().or(
  z.object({
    restaurantId: uuid,
    resendUserId: uuid,
    role: z.enum(["restaurant_admin", "order_manager"]),
  }).strict(),
);

export const orderItemSchema = z.object({
  productId: uuid,
  quantity: z.number().int().min(1).max(MAX_STORE_UNITS),
  notes: optionalMultiline(500),
  optionIds: z.array(uuid).max(MAX_ORDER_OPTIONS).refine(
    (values) => new Set(values).size === values.length,
    "No se permiten opciones duplicadas.",
  ),
}).strict();

const fulfillmentSchema = z.object({
  type: z.enum(["delivery", "pickup"]),
  deliveryZoneId: uuid.optional(),
  address: optionalSingleLine(240),
  city: optionalSingleLine(120),
  neighborhood: optionalSingleLine(120),
  floor: optionalSingleLine(40),
  apartment: optionalSingleLine(40),
  reference: optionalMultiline(240),
}).strict().superRefine((value, context) => {
  if (value.type === "delivery") {
    if (!value.deliveryZoneId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["deliveryZoneId"],
        message: "Elegí una zona.",
      });
    }
    if (!value.address || value.address.length < 3) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["address"],
        message: "Ingresá la dirección.",
      });
    }
    if (!value.city || value.city.length < 2) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["city"],
        message: "Ingresá la ciudad.",
      });
    }
  }
});

export const storeToken = z.string().length(43).regex(/^[A-Za-z0-9_-]+$/);

export const createOrderSchema = z.object({
  customerSessionToken: storeToken.optional(),
  sellerId: uuid.optional(),
  channel: z.enum(["menu", "store"]).optional(),
  checkoutMode: z.enum(["whatsapp", "online"]).optional(),
  restaurantSlug: z.string().max(100).transform(normalizeSlug).refine(
    (value) => /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(value),
    "Restaurante inválido.",
  ),
  idempotencyKey: uuid,
  customer: z.object({ name: singleLine(120, 2), phone }).strict(),
  fulfillment: fulfillmentSchema,
  paymentMethodId: uuid,
  notes: optionalMultiline(1_000),
  items: z.array(orderItemSchema).min(1).max(MAX_STORE_UNITS),
  antiSpam: z.object({
    honeypot: z.string().max(200).optional(),
    formStartedAt: z.string().datetime({ offset: true }),
    turnstileToken: z.string().min(10).max(4_096).optional(),
  }).strict(),
}).strict().refine(
  ({ channel, items }) =>
    channel === "store" ? totalUnits(items) <= MAX_STORE_UNITS : !exceedsMenuCapacity(items),
  { path: ["items"], message: "El pedido supera la cantidad permitida." },
).refine(
  (value) => !value.customerSessionToken || value.channel === "store",
  { path: ["channel"], message: "La cuenta de cliente solo se usa en la tienda." },
);

export const registerWhatsappOpenedSchema = z.object({
  actionId: uuid,
  clientEventToken: z.string().min(22).max(256).regex(/^[A-Za-z0-9_-]+$/),
}).strict();

const containsControls = (value: string) =>
  Array.from(value).some((character) =>
    character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
  );
const importCode = z.string().max(80).refine(
  (value) => !containsControls(value),
  "El código no puede contener saltos de línea ni caracteres de control.",
).transform((value) => value.trim()).optional();
const importRowRef = z.string().min(1).max(80).refine((value) => !containsControls(value));

const importProductSchema = z.object({
  expectedProduct: z.object({ id: uuid, revision: z.number().int().nonnegative().safe() }).strict()
    .nullable().optional(),
  rowRef: importRowRef.optional(),
  id: uuid.optional(),
  code: importCode,
  name: singleLine(160),
  description: optionalMultiline(2_000),
  category: singleLine(100).refine(
    (value) => normalizeSlug(value).length > 0,
    "La categoría debe contener letras o números.",
  ),
  basePriceCents: cents,
  promotionalPriceCents: cents.nullable().optional(),
  promotionStartsAt: z.string().datetime({ offset: true }).nullable().optional(),
  promotionEndsAt: z.string().datetime({ offset: true }).nullable().optional(),
  active: z.boolean().optional(),
  available: z.boolean().optional(),
  featured: z.boolean().optional(),
  sortOrder: sortOrder.optional(),
  imageFilename: optionalSingleLine(255),
  familyCode: z.string().trim().min(1).max(80).refine((value) => !containsControls(value))
    .optional(),
  familyName: singleLine(120).optional(),
  variantAttributes: z.record(z.string().trim().min(1).max(40), z.string().trim().min(1).max(80))
    .refine(
      (attributes) => {
        const axes = Object.keys(attributes);
        return axes.length >= 1 && axes.length <= 3 && new Set(axes.map((axis) =>
              axis.toLocaleLowerCase("es")
            )).size === axes.length &&
          Object.entries(attributes).every(([axis, value]) =>
            !containsControls(axis) && !containsControls(value)
          );
      },
      "Usá entre uno y tres atributos diferentes, con valores válidos.",
    ).optional(),
}).strict().refine(
  (value) => !value.promotionalPriceCents || value.promotionalPriceCents <= value.basePriceCents,
  {
    path: ["promotionalPriceCents"],
    message: "El precio promocional no puede superar al precio base.",
  },
).refine(
  (value) =>
    !value.promotionStartsAt || !value.promotionEndsAt ||
    Date.parse(value.promotionStartsAt) < Date.parse(value.promotionEndsAt),
  { path: ["promotionEndsAt"], message: "El fin de promoción debe ser posterior al inicio." },
).refine(
  (value) =>
    [value.familyCode, value.familyName, value.variantAttributes].every((field) =>
      field === undefined
    ) ||
    Boolean(value.familyCode && value.familyName && value.variantAttributes),
  {
    path: ["variantAttributes"],
    message: "La variante requiere código y nombre de familia, y sus atributos.",
  },
);

const importGroupSchema = z.object({
  productRowRef: importRowRef.optional(),
  productCode: importCode,
  groupCode: singleLine(80),
  name: singleLine(120),
  required: z.boolean(),
  minSelect: z.number().int().min(0).max(20),
  maxSelect: z.number().int().min(1).max(20),
  sortOrder: sortOrder.default(0),
  active: z.boolean().default(true),
}).strict().refine((value) => value.maxSelect >= value.minSelect, {
  path: ["maxSelect"],
  message: "El máximo debe ser mayor o igual al mínimo.",
}).refine((value) => !value.required || value.minSelect >= 1, {
  path: ["minSelect"],
  message: "Un grupo obligatorio debe requerir al menos una opción.",
});

const importOptionSchema = z.object({
  preserveExistingPrice: z.literal(true).optional(),
  groupCode: singleLine(80),
  optionCode: singleLine(80),
  name: singleLine(120),
  priceDeltaCents: cents,
  sortOrder: sortOrder.default(0),
  active: z.boolean().default(true),
}).strict();

export const importProductsSchema = z.object({
  restaurantId: uuid,
  batchId: uuid.optional(),
  mode: z.enum(["create_or_update", "create_only", "skip_existing", "update_only"]),
  products: z.array(importProductSchema).min(1).max(MAX_IMPORT_PRODUCTS),
  groups: z.array(importGroupSchema).max(MAX_IMPORT_GROUPS).default([]),
  options: z.array(importOptionSchema).max(MAX_IMPORT_OPTIONS).default([]),
}).strict().superRefine((value, context) => {
  const productCodes = new Set<string>();
  const productRefs = new Map<string, number>();
  const productIds = new Set<string>();
  value.products.forEach((product, index) => {
    const key = product.code?.toLocaleLowerCase("en");
    if (key && productCodes.has(key)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["products", index, "code"],
        message: "Código de producto duplicado en la importación.",
      });
    }
    if (key) productCodes.add(key);
    if (product.rowRef) {
      if (productRefs.has(product.rowRef)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["products", index, "rowRef"],
          message: "Referencia de fila duplicada.",
        });
      }
      productRefs.set(product.rowRef, index);
    }
    if (product.id) {
      if (productIds.has(product.id.toLowerCase())) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["products", index, "id"],
          message: "Producto repetido dentro del lote.",
        });
      }
      productIds.add(product.id.toLowerCase());
    }
    if (!key && !product.id && (!value.batchId || value.mode === "update_only")) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["products", index, "code"],
        message: value.mode === "update_only"
          ? "Para actualizar indicá el código o identificador del producto."
          : "La importación sin códigos requiere un lote recuperable. Volvé a seleccionar el archivo.",
      });
    }
  });

  const groupCodes = new Set<string>();
  value.groups.forEach((group, index) => {
    const key = group.groupCode.toLocaleLowerCase("en");
    const byCode = group.productCode
      ? value.products.findIndex((product) =>
        product.code?.toLocaleLowerCase("en") === group.productCode?.toLocaleLowerCase("en")
      )
      : undefined;
    const byRef = group.productRowRef ? productRefs.get(group.productRowRef) : undefined;
    if (
      (!group.productCode && !group.productRowRef) || (group.productCode && byCode === -1) ||
      (group.productRowRef && byRef === undefined) ||
      (group.productCode && group.productRowRef && byCode !== byRef)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["groups", index, "productCode"],
        message: "El grupo debe referir a un producto incluido en el lote.",
      });
    }
    if (groupCodes.has(key)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["groups", index, "groupCode"],
        message: "Código de grupo duplicado en la importación.",
      });
    }
    groupCodes.add(key);
  });

  const optionKeys = new Set<string>();
  value.options.forEach((option, index) => {
    const groupKey = option.groupCode.toLocaleLowerCase("en");
    const optionKey = `${groupKey}:${option.optionCode.toLocaleLowerCase("en")}`;
    if (optionKeys.has(optionKey)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options", index, "optionCode"],
        message: "Código de opción duplicado dentro del grupo.",
      });
    }
    if (!groupCodes.has(groupKey)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options", index, "groupCode"],
        message: "La opción debe referir a un grupo incluido en el lote.",
      });
    }
    optionKeys.add(optionKey);
  });
});

export const expireOrdersSchema = z.object({
  olderThanMinutes: z.number().int().min(15).max(43_200).optional(),
  expirationMode: z.enum(["expires_at", "legacy_grace"]).optional(),
  limit: z.number().int().min(1).max(5_000).default(500),
}).strict().refine(
  (value) => value.expirationMode !== "expires_at" || value.olderThanMinutes === undefined,
  {
    path: ["olderThanMinutes"],
    message: "No combines vencimiento exacto con una ventana de gracia.",
  },
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function precheckArray(
  value: unknown,
  path: PropertyKey[],
  maximum: number,
  optional = false,
): void {
  if (optional && value === undefined) return;
  if (!Array.isArray(value)) {
    throw validationError([{ path, message: "Se requiere una lista." }]);
  }
  if (value.length > maximum) {
    throw validationError([{ path, message: `La lista admite hasta ${maximum} elementos.` }]);
  }
}

function precheckMerchandise(
  items: unknown,
  maximum: number,
  path: PropertyKey[] = ["items"],
): void {
  precheckArray(items, path, maximum);
  // Only inspect the bounded set of lines, never the contents of optionIds.
  (items as unknown[]).forEach((item, index) => {
    if (isRecord(item)) {
      precheckArray(item.optionIds, [...path, index, "optionIds"], MAX_ORDER_OPTIONS);
    }
  });
}

export function precheckAccountCollections(input: unknown, listLimit: number): void {
  if (!isRecord(input)) return;
  precheckArray(input.cartProductIds, ["cartProductIds"], MAX_STORE_UNITS, true);
  if ("items" in input) {
    precheckMerchandise(input.items, input.action === "saveList" ? listLimit : MAX_STORE_UNITS);
  }
  if (isRecord(input.review)) {
    precheckMerchandise(input.review.lines, MAX_STORE_UNITS, ["review", "lines"]);
  }
}

function precheckCollections(schema: z.ZodTypeAny, input: unknown): void {
  if (!isRecord(input)) return; // Zod rejects a non-object root without traversing it.
  if (schema === createOrderSchema) {
    precheckMerchandise(
      input.items,
      input.channel === "store" ? MAX_STORE_UNITS : MENU_MAX_LINES,
    );
  } else if (schema === importProductsSchema) {
    // Check every top-level length before Zod can allocate per-row issues or
    // run transformations/graph validation on any of the import collections.
    precheckArray(input.products, ["products"], MAX_IMPORT_PRODUCTS);
    precheckArray(input.groups, ["groups"], MAX_IMPORT_GROUPS, true);
    precheckArray(input.options, ["options"], MAX_IMPORT_OPTIONS, true);
  }
}

export function parseInput<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  precheckCollections(schema, input);
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error.issues);
  return parsed.data;
}
