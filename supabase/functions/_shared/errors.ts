export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type SafeDatabaseError = {
  status: number;
  code: string;
  message: string;
};

const DATABASE_ERROR_MAP: Readonly<Record<string, SafeDatabaseError>> = {
  ORDER_AMOUNT_EXCEEDED: {
    status: 422,
    code: "ORDER_AMOUNT_EXCEEDED",
    message: "El importe del pedido es demasiado alto. Revisá los productos y las cantidades.",
  },
  ORDER_CAPACITY_EXCEEDED: {
    status: 422,
    code: "ORDER_CAPACITY_EXCEEDED",
    message: "El pedido supera el límite de la tienda. Revisá los productos y las cantidades.",
  },
  STORE_SESSION_INVALID: {
    status: 401,
    code: "STORE_SESSION_INVALID",
    message: "Tu sesión venció. Volvé a entrar para continuar.",
  },
  STORE_ACCOUNT_DISABLED: {
    status: 403,
    code: "STORE_ACCOUNT_DISABLED",
    message: "Las cuentas de clientes no están disponibles en esta tienda.",
  },
  STORE_ACCOUNT_INVALID: {
    status: 422,
    code: "STORE_ACCOUNT_INVALID",
    message: "Revisá los datos enviados y volvé a intentar.",
  },
  STORE_ORDER_UNAVAILABLE: {
    status: 404,
    code: "STORE_ORDER_UNAVAILABLE",
    message: "Este pedido no está disponible o el acceso venció.",
  },
  STORE_HABIT_CONFLICT: {
    status: 409,
    code: "STORE_HABIT_CONFLICT",
    message: "El habitual cambió. Revisá la última versión antes de guardar.",
  },
  STORE_HABIT_LIMIT: {
    status: 422,
    code: "STORE_HABIT_LIMIT",
    message: "Podés tener hasta 10 habituales en esta tienda. Editá o eliminá uno para crear otro.",
  },
  STORE_HABIT_UNAVAILABLE: {
    status: 404,
    code: "STORE_HABIT_UNAVAILABLE",
    message: "Ese habitual ya no está disponible.",
  },
  STORE_LIST_DISABLED: {
    status: 403,
    code: "STORE_LIST_DISABLED",
    message: "La lista de reposición no está habilitada en esta tienda.",
  },
  STORE_LIST_CONFLICT: {
    status: 409,
    code: "STORE_LIST_CONFLICT",
    message: "Tu lista cambió. Revisá la última versión antes de guardar.",
  },
  STORE_LIST_UNAVAILABLE: {
    status: 422,
    code: "STORE_LIST_UNAVAILABLE",
    message: "Revisá los productos y las opciones que cambiaron antes de guardar.",
  },
  IMPORT_REVIEW_CHANGED: {
    status: 409,
    code: "IMPORT_REVIEW_CHANGED",
    message:
      "El catálogo cambió desde la revisión. Volvé a comparar los precios antes de importar.",
  },
  CATALOG_PROMO_ABOVE_BASE: {
    status: 422,
    code: "IMPORT_VALUE_INVALID",
    message: "El precio promocional supera al precio habitual. Revisá los importes.",
  },
  SELLER_NOT_AVAILABLE: {
    status: 422,
    code: "SELLER_NOT_AVAILABLE",
    message: "Ese vendedor ya no está disponible. Podés continuar con el comercio.",
  },
  CHECKOUT_CHANNEL_INVALID: {
    status: 422,
    code: "CHECKOUT_CHANNEL_INVALID",
    message: "La modalidad de compra no es válida.",
  },
  CHECKOUT_MODE_DISABLED: {
    status: 409,
    code: "CHECKOUT_MODE_DISABLED",
    message: "El comercio desactivó esta forma de compra. Volvé a la tienda.",
  },
  ONLINE_CHECKOUT_NOT_READY: {
    status: 409,
    code: "ONLINE_CHECKOUT_NOT_READY",
    message: "El comercio todavía no está listo para recibir pagos online.",
  },
  ONLINE_AMOUNT_INVALID: {
    status: 422,
    code: "ONLINE_AMOUNT_INVALID",
    message: "El importe del pago online debe ser mayor que cero.",
  },
  PAYMENT_ATTEMPT_EXPIRED: {
    status: 409,
    code: "PAYMENT_ATTEMPT_EXPIRED",
    message: "Esta compra venció. Revisá el estado del pago antes de iniciar otra.",
  },
  PAYMENT_STATUS_FORBIDDEN: {
    status: 404,
    code: "PAYMENT_STATUS_UNAVAILABLE",
    message: "El enlace de esta compra venció o no está disponible.",
  },
  PAYMENT_ACCOUNT_FORBIDDEN: {
    status: 403,
    code: "FORBIDDEN",
    message: "No tenés permisos para administrar esta cuenta.",
  },
  PAYMENT_ACCOUNT_CHANGE_REQUIRES_REVIEW: {
    status: 409,
    code: "PAYMENT_ACCOUNT_CHANGE_REQUIRES_REVIEW",
    message:
      "Hay compras vinculadas a la cuenta anterior. Reconectá esa cuenta para conservar la conciliación.",
  },
  PAYMENT_ENVIRONMENT_MISMATCH: {
    status: 409,
    code: "PAYMENT_ENVIRONMENT_MISMATCH",
    message:
      "La configuración de cobros cambió. Volvé a la tienda y revisá el estado de esta compra antes de iniciar otra.",
  },
  PAYMENT_ACCOUNT_ALREADY_CONNECTED: {
    status: 409,
    code: "PAYMENT_ACCOUNT_ALREADY_CONNECTED",
    message:
      "Esta cuenta de Mercado Pago ya está conectada a otro comercio. Conectá la cuenta que corresponde a este comercio.",
  },
  PAYMENT_ACCOUNT_RECONNECT_REQUIRED: {
    status: 409,
    code: "PAYMENT_ACCOUNT_RECONNECT_REQUIRED",
    message: "Reconectá Mercado Pago desde Medios de pago del comercio para habilitar los cobros.",
  },
  PAYMENT_ACCOUNT_NOT_CURRENT: {
    status: 409,
    code: "PAYMENT_ACCOUNT_NOT_CURRENT",
    message:
      "El comercio cambió su cuenta de cobro. Volvé a la tienda y revisá el estado de esta compra antes de iniciar otra.",
  },
  PAYMENT_ACCOUNT_NOT_FOUND: {
    status: 409,
    code: "PAYMENT_NOT_CONNECTED",
    message: "El comercio debe conectar Mercado Pago antes de recibir pagos online.",
  },
  PAYMENT_ACCOUNT_LOOKUP_AMBIGUOUS: {
    status: 409,
    code: "PAYMENT_ACCOUNT_REVIEW_REQUIRED",
    message: "No pudimos identificar la conexión de este pago. La plataforma debe revisar el caso.",
  },
  PAYMENT_ENVIRONMENT_REQUIRED: {
    status: 503,
    code: "PAYMENT_CONFIGURATION_ERROR",
    message: "La plataforma debe completar la configuración de cobros. Reintentá en unos minutos.",
  },
  PAYMENT_LEASE_CONFLICT: {
    status: 503,
    code: "PAYMENT_PREPARING",
    message: "El pago se está preparando. Reintentá esta misma compra.",
  },
  OAUTH_STATE_INVALID: {
    status: 400,
    code: "OAUTH_STATE_INVALID",
    message: "La conexión venció o ya se utilizó. Iniciala nuevamente desde el panel.",
  },
  INVENTORY_PAUSED: {
    status: 409,
    code: "INVENTORY_PAUSED",
    message: "El comercio pausó temporalmente la recepción de pedidos. Consultá al comercio.",
  },
  INVENTORY_CUTOVER: {
    status: 409,
    code: "INVENTORY_CUTOVER",
    message: "El comercio está actualizando sus existencias. Volvé a intentar en unos minutos.",
  },
  INVENTORY_NOT_INITIALIZED: {
    status: 409,
    code: "INVENTORY_NOT_INITIALIZED",
    message:
      "El comercio debe revisar las existencias antes de recibir este pedido. Consultá al comercio.",
  },
  INSUFFICIENT_STOCK: {
    status: 409,
    code: "INSUFFICIENT_STOCK",
    message:
      "No hay existencias suficientes para este pedido. Revisá las cantidades o consultá al comercio.",
  },
  ACCOUNT_DISABLED: {
    status: 403,
    code: "ACCOUNT_DISABLED",
    message: "Tu perfil está deshabilitado.",
  },
  RATE_LIMITED: {
    status: 429,
    code: "RATE_LIMITED",
    message: "Demasiados intentos. Esperá unos minutos y volvé a intentar.",
  },
  RESTAURANT_NOT_FOUND: {
    status: 404,
    code: "RESTAURANT_NOT_FOUND",
    message: "El restaurante no está disponible.",
  },
  RESTAURANT_NOT_AVAILABLE: {
    status: 404,
    code: "RESTAURANT_NOT_FOUND",
    message: "El restaurante no está disponible.",
  },
  RESTAURANT_NOT_ACTIVE: {
    status: 409,
    code: "RESTAURANT_NOT_ACTIVE",
    message: "El restaurante no está disponible para recibir pedidos.",
  },
  MENU_NOT_PUBLISHED: {
    status: 409,
    code: "MENU_NOT_PUBLISHED",
    message: "El menú no está publicado.",
  },
  RESTAURANT_CLOSED: {
    status: 409,
    code: "RESTAURANT_CLOSED",
    message: "El restaurante está cerrado en este momento.",
  },
  FULFILLMENT_UNAVAILABLE: {
    status: 422,
    code: "FULFILLMENT_UNAVAILABLE",
    message: "La modalidad elegida no está disponible.",
  },
  DELIVERY_ZONE_INVALID: {
    status: 422,
    code: "DELIVERY_ZONE_INVALID",
    message: "La zona de envío no está disponible.",
  },
  PAYMENT_METHOD_INVALID: {
    status: 422,
    code: "PAYMENT_METHOD_INVALID",
    message: "El medio de pago no está disponible.",
  },
  PRODUCT_UNAVAILABLE: {
    status: 422,
    code: "PRODUCT_UNAVAILABLE",
    message: "Uno de los productos ya no está disponible.",
  },
  OPTION_INVALID: {
    status: 422,
    code: "OPTION_INVALID",
    message: "Una opción seleccionada ya no es válida.",
  },
  OPTION_SELECTION_INVALID: {
    status: 422,
    code: "OPTION_SELECTION_INVALID",
    message: "Revisá las opciones requeridas de los productos.",
  },
  OPTION_GROUP_SELECTION_INVALID: {
    status: 422,
    code: "OPTION_SELECTION_INVALID",
    message: "Revisá las opciones requeridas de los productos.",
  },
  OPTION_NOT_VALID_FOR_PRODUCT: {
    status: 422,
    code: "OPTION_INVALID",
    message: "Una opción seleccionada no corresponde al producto.",
  },
  MINIMUM_ORDER_NOT_MET: {
    status: 422,
    code: "MINIMUM_ORDER_NOT_MET",
    message: "El pedido no alcanza el mínimo requerido.",
  },
  MINIMUM_ORDER_NOT_REACHED: {
    status: 422,
    code: "MINIMUM_ORDER_NOT_MET",
    message: "El pedido no alcanza el mínimo requerido.",
  },
  DELIVERY_ZONE_MINIMUM_NOT_REACHED: {
    status: 422,
    code: "MINIMUM_ORDER_NOT_MET",
    message: "El pedido no alcanza el mínimo de la zona de envío.",
  },
  DELIVERY_DISABLED: {
    status: 422,
    code: "FULFILLMENT_UNAVAILABLE",
    message: "El envío a domicilio no está disponible.",
  },
  PICKUP_DISABLED: {
    status: 422,
    code: "FULFILLMENT_UNAVAILABLE",
    message: "El retiro en el local no está disponible.",
  },
  IDEMPOTENCY_CONFLICT: {
    status: 409,
    code: "IDEMPOTENCY_CONFLICT",
    message: "La clave de reintento ya fue utilizada para otro pedido.",
  },
  SLUG_ALREADY_EXISTS: {
    status: 409,
    code: "SLUG_ALREADY_EXISTS",
    message: "Ese slug ya está en uso.",
  },
  MEMBERSHIP_NOT_ALLOWED: {
    status: 403,
    code: "FORBIDDEN",
    message: "No tenés permisos para realizar esta acción.",
  },
  SUPER_ADMIN_REQUIRED: {
    status: 403,
    code: "FORBIDDEN",
    message: "No tenés permisos para realizar esta acción.",
  },
  MEMBERSHIP_MANAGEMENT_FORBIDDEN: {
    status: 403,
    code: "FORBIDDEN",
    message: "No tenés permisos para administrar miembros.",
  },
  LAST_RESTAURANT_ADMIN_REQUIRED: {
    status: 422,
    code: "LAST_RESTAURANT_ADMIN_REQUIRED",
    message: "El comercio debe conservar al menos un administrador activo.",
  },
  MEMBERSHIP_INPUT_INVALID: {
    status: 400,
    code: "MEMBERSHIP_INPUT_INVALID",
    message: "Los datos de la membresía no son válidos.",
  },
  ROLE_ASSIGNMENT_FORBIDDEN: {
    status: 403,
    code: "FORBIDDEN",
    message: "No tenés permisos para asignar ese rol.",
  },
  CATALOG_IMPORT_FORBIDDEN: {
    status: 403,
    code: "FORBIDDEN",
    message: "No tenés permisos para importar el catálogo.",
  },
  TARGET_USER_INVALID: {
    status: 422,
    code: "TARGET_USER_INVALID",
    message: "El usuario invitado no está disponible.",
  },
  ADMIN_USER_MISMATCH: {
    status: 422,
    code: "ADMIN_USER_MISMATCH",
    message: "No se pudo verificar el usuario administrador.",
  },
  IMPORT_PRODUCT_CODE_EXISTS: {
    status: 409,
    code: "IMPORT_CONFLICT",
    message: "La importación contiene un código de producto que ya existe.",
  },
  IMPORT_IDEMPOTENCY_CONFLICT: {
    status: 409,
    code: "IMPORT_IDEMPOTENCY_CONFLICT",
    message:
      "Este lote ya se usó con otro contenido. Recuperá su resultado antes de iniciar otra importación.",
  },
  IMPORT_BATCH_ID_REQUIRED: {
    status: 400,
    code: "IMPORT_BATCH_ID_REQUIRED",
    message: "La importación necesita un identificador de reintento. Volvé a cargar la página.",
  },
  PRODUCT_CODE_INVALID: {
    status: 422,
    code: "PRODUCT_CODE_INVALID",
    message: "El código debe ser texto de hasta 80 caracteres, sin saltos de línea ni controles.",
  },
  PRODUCT_CODE_ALREADY_USED: {
    status: 409,
    code: "PRODUCT_CODE_ALREADY_USED",
    message: "Ese código ya pertenece o perteneció a otro producto de este comercio.",
  },
  IMPORT_PRODUCT_IDENTITY_CONFLICT: {
    status: 422,
    code: "IMPORT_PRODUCT_IDENTITY_CONFLICT",
    message: "El código y el identificador no corresponden al mismo producto.",
  },
  IMPORT_DUPLICATE_PRODUCT: {
    status: 422,
    code: "IMPORT_DUPLICATE_PRODUCT",
    message: "El lote contiene el mismo producto más de una vez.",
  },
  IMPORT_ROW_REFERENCE_INVALID: {
    status: 422,
    code: "IMPORT_ROW_REFERENCE_INVALID",
    message: "Revisá las referencias de fila: deben ser únicas dentro del archivo.",
  },
  IMPORT_PRODUCT_REFERENCE_INVALID: {
    status: 422,
    code: "IMPORT_PRODUCT_REFERENCE_INVALID",
    message: "Un grupo u opción no identifica de forma inequívoca un producto del lote.",
  },
  IMPORT_PRODUCT_NOT_FOUND: {
    status: 422,
    code: "IMPORT_PRODUCT_NOT_FOUND",
    message: "La importación intenta actualizar un producto inexistente.",
  },
  IMPORT_PAYLOAD_TOO_LARGE: {
    status: 413,
    code: "PAYLOAD_TOO_LARGE",
    message: "La importación es demasiado grande.",
  },
  IMPORT_LIMIT_EXCEEDED: {
    status: 422,
    code: "IMPORT_LIMIT_EXCEEDED",
    message: "La importación supera los límites permitidos.",
  },
  IMPORT_MODE_INVALID: {
    status: 422,
    code: "IMPORT_MODE_INVALID",
    message: "El modo de importación no es válido.",
  },
  IMPORT_CATEGORY_INVALID: {
    status: 422,
    code: "IMPORT_CATEGORY_INVALID",
    message: "La importación contiene una categoría inválida.",
  },
  IMPORT_VALUE_INVALID: {
    status: 422,
    code: "IMPORT_VALUE_INVALID",
    message: "La importación contiene valores inválidos.",
  },
  IMPORT_OPTION_GROUP_INVALID: {
    status: 422,
    code: "IMPORT_OPTION_GROUP_INVALID",
    message: "La importación contiene un grupo de opciones inválido.",
  },
  IMPORT_OPTION_INVALID: {
    status: 422,
    code: "IMPORT_OPTION_INVALID",
    message: "La importación contiene una opción inválida.",
  },
  IMPORT_PRODUCT_INVALID: {
    status: 422,
    code: "IMPORT_PRODUCT_INVALID",
    message: "La importación contiene un producto inválido.",
  },
};

type PostgrestErrorLike = {
  code: string;
  message: string;
  details?: string;
  hint?: string;
};

function extractDatabaseCode(error: PostgrestErrorLike): string | undefined {
  const combined = `${error.code} ${error.message} ${error.details ?? ""} ${error.hint ?? ""}`
    .toUpperCase();
  return Object.keys(DATABASE_ERROR_MAP).find((code) => combined.includes(code));
}

export function databaseApiError(error: PostgrestErrorLike): ApiError {
  const safeCode = extractDatabaseCode(error);
  if (safeCode) {
    const mapped = DATABASE_ERROR_MAP[safeCode];
    if (mapped) return new ApiError(mapped.status, mapped.code, mapped.message);
  }
  return new ApiError(500, "DATABASE_ERROR", "No se pudo completar la operación.");
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(500, "INTERNAL_ERROR", "Ocurrió un error inesperado.");
}
