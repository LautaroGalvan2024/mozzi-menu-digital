import { databaseApiError, toApiError } from "./errors.ts";
import { assertEquals } from "./test-assert.ts";

Deno.test("public inventory failures preserve safe actionable codes", () => {
  for (
    const code of [
      "INVENTORY_PAUSED",
      "INVENTORY_CUTOVER",
      "INVENTORY_NOT_INITIALIZED",
      "INSUFFICIENT_STOCK",
    ]
  ) {
    const mapped = databaseApiError({
      code: "P0001",
      message: code,
      details: "private quantities and product UUID",
      hint: "internal SQL",
    });
    assertEquals(mapped.status, 409);
    assertEquals(mapped.code, code);
    assertEquals(mapped.message.includes("private"), false);
    assertEquals(mapped.details, undefined);
  }
});

Deno.test("known rate-limit database failure maps to a sanitized 429", () => {
  const mapped = databaseApiError({
    code: "P0001",
    message: "RATE_LIMITED",
    details: "private.rate_limit_buckets key value and internal SQL detail",
    hint: "secret internal hint",
  });
  assertEquals(mapped.status, 429);
  assertEquals(mapped.code, "RATE_LIMITED");
  assertEquals(mapped.message.includes("private.rate_limit_buckets"), false);
});

Deno.test("unknown errors never expose stack traces or internal messages", () => {
  const mapped = toApiError(new Error("password=not-for-a-response"));
  assertEquals(mapped.status, 500);
  assertEquals(mapped.code, "INTERNAL_ERROR");
  assertEquals(mapped.message.includes("password"), false);
});

Deno.test("disabled accounts are rejected before privileged Edge work", () => {
  const mapped = databaseApiError({
    code: "42501",
    message: "ACCOUNT_DISABLED",
    details: "profile and membership internals",
  });
  assertEquals(mapped.status, 403);
  assertEquals(mapped.code, "ACCOUNT_DISABLED");
  assertEquals(mapped.message.includes("membership"), false);
});

Deno.test("capacity and amount rejections do not disclose database details", () => {
  for (const code of ["ORDER_CAPACITY_EXCEEDED", "ORDER_AMOUNT_EXCEEDED"]) {
    const mapped = databaseApiError({
      code: "22023",
      message: code,
      details: "private tenant configuration",
    });
    assertEquals(mapped.status, 422);
    assertEquals(mapped.code, code);
    assertEquals(mapped.message.includes("private"), false);
  }
});

Deno.test("invalid import categories map to a sanitized validation error", () => {
  const mapped = databaseApiError({
    code: "P0001",
    message: "IMPORT_CATEGORY_INVALID",
    details: "internal category slug value",
  });
  assertEquals(mapped.status, 422);
  assertEquals(mapped.code, "IMPORT_CATEGORY_INVALID");
  assertEquals(mapped.message.includes("internal"), false);
});

Deno.test("membership validation failures map to safe actionable responses", () => {
  for (
    const [code, status, message] of [
      [
        "LAST_RESTAURANT_ADMIN_REQUIRED",
        422,
        "El comercio debe conservar al menos un administrador activo.",
      ],
      [
        "MEMBERSHIP_INPUT_INVALID",
        400,
        "Los datos de la membresía no son válidos.",
      ],
    ] as const
  ) {
    const mapped = databaseApiError({
      code: "P0001",
      message: code,
      details: "private membership identifiers",
      hint: "internal query text",
    });
    assertEquals(mapped.status, status);
    assertEquals(mapped.code, code);
    assertEquals(mapped.message, message);
    assertEquals(mapped.details, undefined);
  }
});

Deno.test("payment environment and account changes return safe actionable conflicts", () => {
  for (
    const code of [
      "PAYMENT_ENVIRONMENT_MISMATCH",
      "PAYMENT_ACCOUNT_ALREADY_CONNECTED",
      "PAYMENT_ACCOUNT_RECONNECT_REQUIRED",
      "PAYMENT_ACCOUNT_NOT_CURRENT",
      "PAYMENT_ACCOUNT_NOT_FOUND",
      "PAYMENT_ACCOUNT_LOOKUP_AMBIGUOUS",
    ]
  ) {
    const mapped = databaseApiError({
      code: "22023",
      message: code,
      details: "private account IDs and encrypted credentials",
      hint: "internal SQL",
    });
    assertEquals(mapped.status, 409);
    assertEquals(mapped.message.includes("private"), false);
    assertEquals(mapped.details, undefined);
  }
  for (const code of ["PAYMENT_ACCOUNT_IDENTITY_IMMUTABLE", "PAYMENT_ATTEMPT_ACCOUNT_IMMUTABLE"]) {
    const mapped = databaseApiError({ code: "22023", message: code });
    assertEquals(mapped.code, "DATABASE_ERROR");
    assertEquals(mapped.details, undefined);
    assertEquals(mapped.message.includes(code), false);
  }
});
