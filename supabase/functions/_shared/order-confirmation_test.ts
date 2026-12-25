import { randomToken } from "./crypto.ts";
import { ApiError } from "./errors.ts";
import { orderConfirmationResponse, parseRecoveryRequest } from "./order-confirmation.ts";
import { assert, assertEquals, assertRejects } from "./test-assert.ts";

const actionId = "d26095be-96d5-4cd5-aad4-4c8cb82d510a";
const expiry = "2026-10-25T02:00:00.000Z";
const canonical = {
  idempotentReplay: true,
  restaurant: {
    name: "Synthetic commerce",
    timezone: "America/Argentina/Buenos_Aires",
    locale: "es-AR",
    whatsappPhone: "+5491111111111",
  },
  order: {
    actionId,
    displayNumber: "SYN-000001",
    status: "generated",
    createdAt: "2026-10-25T01:30:00.000Z",
    customerName: "Synthetic customer",
    customerPhone: "+5492222222222",
    fulfillmentType: "pickup",
    subtotalCents: "1000",
    discountCents: "0",
    surchargeCents: "0",
    deliveryFeeCents: "0",
    totalCents: "1000",
    currencyCode: "ARS",
  },
  paymentMethod: { name: "Cash" },
  items: [{ name: "Synthetic product", quantity: 1, lineTotalCents: "1000", options: [] }],
  clientEventTokenStored: false,
  clientEventExpiresAt: expiry,
  recoveryTokenStored: true,
  recoveryExpiresAt: expiry,
};

Deno.test("confirmation recovery requires an opaque token as well as action ID", async () => {
  const token = randomToken(32);
  assertEquals(parseRecoveryRequest({ actionId, recoveryToken: token }), {
    actionId,
    recoveryToken: token,
  });
  for (
    const input of [
      { actionId },
      { actionId, recoveryToken: "" },
      { actionId, recoveryToken: actionId },
      { actionId: "invalid", recoveryToken: token },
      { actionId, recoveryToken: token, customerName: "unexpected" },
      { actionId, recoveryToken: "A".repeat(4096) },
    ]
  ) {
    await assertRejects(
      () => parseRecoveryRequest(input),
      (error) =>
        error instanceof ApiError && error.status === 404 &&
        error.code === "RECOVERY_NOT_AVAILABLE" &&
        error.message === "Esta confirmación no está disponible.",
    );
  }
});

Deno.test("recovery response preserves expiry and does not grant a telemetry token", () => {
  const token = randomToken(32);
  const response = orderConfirmationResponse(canonical, "https://menu.example.test", {
    clientEventToken: null,
    recoveryToken: token,
  });
  assertEquals(response.order.actionId, actionId);
  assertEquals(response.recoveryToken, token);
  assertEquals(response.recoveryExpiresAt, expiry);
  assertEquals(response.clientEventToken, null);
  assertEquals(response.idempotentReplay, true);
  assert(response.whatsapp.message.includes("Synthetic customer"));
  assert(!JSON.stringify(response.whatsapp).includes(token));
  assert(!("customerName" in response.order));
});

Deno.test("creation confirmation exposes only tokens confirmed stored by the database", () => {
  const telemetryToken = randomToken(32);
  const recoveryToken = randomToken(32);
  assert(telemetryToken !== recoveryToken);
  const response = orderConfirmationResponse(
    {
      ...canonical,
      idempotentReplay: false,
      clientEventTokenStored: true,
    },
    "https://menu.example.test",
    { clientEventToken: telemetryToken, recoveryToken },
  );
  assertEquals(response.clientEventToken, telemetryToken);
  assertEquals(response.recoveryToken, recoveryToken);
  assertEquals(response.idempotentReplay, false);
  const legacy = { ...canonical, recoveryTokenStored: false };
  const oldResponse = orderConfirmationResponse(legacy, "https://menu.example.test", {
    clientEventToken: telemetryToken,
    recoveryToken,
  });
  assert(!("recoveryToken" in oldResponse));
  assert(!("recoveryExpiresAt" in oldResponse));
});

Deno.test("invalid recovery expiry is rejected without emitting an unusable credential", async () => {
  await assertRejects(
    () =>
      orderConfirmationResponse(
        { ...canonical, recoveryExpiresAt: "invalid" },
        "https://menu.example.test",
        { clientEventToken: null, recoveryToken: randomToken(32) },
      ),
    (error) => error instanceof ApiError && error.code === "INVALID_DATABASE_RESPONSE",
  );
});

Deno.test("seller checkout uses the validated destination and keeps the estimated date", () => {
  const response = orderConfirmationResponse(
    {
      ...canonical,
      order: {
        ...canonical.order,
        fulfillmentType: "delivery",
        deliveryAddress: "Calle de prueba 123",
        sellerName: "Lucía",
        sellerWhatsappPhone: "+5493333333333",
        estimatedDeliveryDate: "2026-10-28",
      },
    },
    "https://menu.example.test",
    { clientEventToken: null, recoveryToken: randomToken(32) },
  );
  assertEquals(response.order.sellerName, "Lucía");
  assertEquals(response.order.estimatedDeliveryDate, "2026-10-28");
  assertEquals(new URL(response.whatsapp.url).pathname, "/5493333333333");
  assert(response.whatsapp.message.includes("Entrega estimada: 28/10/2026"));
  assert(!response.whatsapp.message.includes("TOMAR PEDIDO"));
});

Deno.test("a 900-line order and its recovery share a compact link and an intact full receipt", () => {
  const items = Array.from({ length: 900 }, (_, index) => ({
    ...canonical.items[0],
    name: "Artículo " + (index + 1),
    notes: "雪".repeat(500),
    options: Array.from({ length: 30 }, (_, i) => ({ name: "Opción " + i, priceDeltaCents: 0 })),
  }));
  const recoveryToken = randomToken(32);
  const clientEventToken = randomToken(32);
  const data = {
    ...canonical,
    items,
    order: { ...canonical.order, subtotalCents: 900000, totalCents: 900000 },
  };
  const created = orderConfirmationResponse(
    { ...data, idempotentReplay: false, clientEventTokenStored: true },
    "https://menu.example.test",
    { clientEventToken, recoveryToken },
  );
  const recovered = orderConfirmationResponse(data, "https://menu.example.test", {
    clientEventToken: null,
    recoveryToken,
  });
  assertEquals(created.whatsapp, recovered.whatsapp);
  const { message, summary, url } = recovered.whatsapp;
  assert(summary);
  assertEquals(new URL(url).searchParams.get("text"), summary);
  assert(url.length < 2000);
  assert(summary.includes("SYN-000001") && summary.includes("Synthetic customer"));
  assert(summary.includes("900 renglones") && summary.includes("900 unidades"));
  assert(
    summary.includes("Retiro en el local") && summary.includes("Cash") && summary.includes("TOTAL"),
  );
  assert(summary.includes("TOMAR PEDIDO"));
  assert(summary.includes("/admin/pedidos/tomar/" + actionId));
  assert(!summary.includes(clientEventToken) && !summary.includes(recoveryToken));
  assert(message.includes("Artículo 900") && message.includes("Opción 29"));
  assert(message.includes("TOMAR PEDIDO"));
  assertEquals((message.match(/1 x Artículo/g) ?? []).length, 900);
  assertEquals(recovered.clientEventToken, null);
});

Deno.test("a short 900-unit order and a legacy 25-line order preserve their original messages", () => {
  const line = canonical.items[0]!;
  for (
    const items of [
      [{ ...line, quantity: 900 }],
      Array(25).fill({ ...line, quantity: 4, notes: "x".repeat(100) }),
    ]
  ) {
    const { whatsapp } = orderConfirmationResponse(
      { ...canonical, items },
      "https://menu.example.test",
      { clientEventToken: null, recoveryToken: randomToken(32) },
    );
    assertEquals(whatsapp.summary, undefined);
    assertEquals(new URL(whatsapp.url).searchParams.get("text"), whatsapp.message);
  }
});

Deno.test("a long encoded seller checkout keeps the seller destination and omits private links", () => {
  const { whatsapp } = orderConfirmationResponse(
    {
      ...canonical,
      order: {
        ...canonical.order,
        sellerName: "Ventas",
        sellerWhatsappPhone: "+5493333333333",
        customerName: "🌱".repeat(60),
        fulfillmentType: "delivery",
      },
      items: [{ ...canonical.items[0], notes: "雪".repeat(400), quantity: 101 }],
    },
    "https://menu.example.test",
    { clientEventToken: null, recoveryToken: randomToken(32) },
  );
  assert(whatsapp.message.length < 2_000 && encodeURIComponent(whatsapp.message).length > 2_000);
  assert(whatsapp.summary && whatsapp.summary.includes("Envío a domicilio"));
  assertEquals(new URL(whatsapp.url).pathname, "/5493333333333");
  assertEquals(new URL(whatsapp.url).searchParams.get("text"), whatsapp.summary);
  assert(!whatsapp.message.includes("/admin/") && !whatsapp.summary.includes("/admin/"));
  assert(whatsapp.url.length <= 2_000);
});

Deno.test("an unavailable seller recovers a neutral contact message without customer details", () => {
  const response = orderConfirmationResponse(
    {
      ...canonical,
      clientEventTokenStored: true,
      order: { ...canonical.order, sellerName: "Lucía", sellerWhatsappPhone: null },
    },
    "https://menu.example.test",
    {
      clientEventToken: randomToken(32),
      recoveryToken: randomToken(32),
    },
  );
  assertEquals(response.sellerContactUnavailable, true);
  assertEquals(response.clientEventToken, null);
  assertEquals(new URL(response.whatsapp.url).pathname, "/5491111111111");
  assertEquals(response.whatsapp.message, "Hola, quisiera consultar por el pedido SYN-000001.");
});
