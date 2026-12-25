import type { Json } from "../../../src/types/database.generated.ts";
import { hmacSha256Hex, sha256Hex } from "./crypto.ts";
import { ApiError, databaseApiError } from "./errors.ts";
import { readJson } from "./http.ts";
import { MAX_STORE_ACCOUNT_BYTES } from "./order-capacity.ts";
import { handleStoreAccount, storeAccountIp } from "./store-account.ts";
import { assert, assertEquals, assertRejects } from "./test-assert.ts";

const slug = "tienda-prueba";
const email = "ana+qa@example.com";
const secret = "synthetic-secret-for-deterministic-tests";
const actionId = "adaabbcc-1111-4444-8888-000000000001";
const proof = { actionId, recoveryToken: "r".repeat(43) };
const sessionToken = "s".repeat(43);
const profile = {
  id: "adaabbcc-1111-4444-8888-000000000002",
  email,
  firstName: null,
  lastName: null,
};
const expiry = new Date(Date.now() + 30 * 60_000).toISOString();
const item = { productId: actionId, quantity: 4, optionIds: [] };
const snapshot = { ...item, name: "Yerba", lineTotalCents: 14000 };
const habit = { name: "Semanal", items: [item] };
const draft = { ...habit, createKey: "adaabbcc-1111-4444-8888-000000000003" };

Deno.test("account quotas trust only a single valid X-Real-IP from the ingress", () => {
  const headers = new Headers({
    "cf-connecting-ip": "192.0.2.2",
    "x-forwarded-for": "192.0.2.3, 192.0.2.4",
  });
  const read = () => storeAccountIp(new Request("https://shop.example.test/", { headers }));
  assertEquals(read(), "unavailable");
  for (const address of ["192.0.2.1", "2001:db8::1", "::1"]) {
    headers.set("X-Real-IP", address);
    assertEquals(read(), address);
  }
  headers.append("x-real-ip", "192.0.2.1");
  assertEquals(read(), "unavailable");
  for (const invalid of ["", "not-an-ip", "192.0.2.1:444", "999.1.1.1", "1".repeat(65)]) {
    headers.set("x-real-ip", invalid);
    assertEquals(read(), "unavailable");
  }
});

function fixture(tenantSlug = slug) {
  const calls: { action: string; input: Json }[] = [];
  const messages: { email: string; code: string }[] = [];
  const quotas: string[] = [];
  const replies = new Map<string, unknown>([
    ["proof", {
      email,
      phone: "private",
      customerName: "Nombre de prueba",
      claimUntil: expiry,
      claimed: false,
    }],
    ["sendCode", { allowed: true }],
    ["verifyCode", { allowed: true, verified: true, profile, expiresAt: expiry }],
    ["me", { profile }],
    ["profile", { profile }],
  ]);
  const deps: Parameters<typeof handleStoreAccount>[1] = {
    ip: "192.0.2.1",
    rateLimitSecret: secret,
    account: (tenant, action, input) => {
      assertEquals(tenant, tenantSlug);
      calls.push({ action, input });
      return Promise.resolve(replies.get(action) ?? { ok: true });
    },
    limitProof: (hash) => {
      quotas.push(hash);
      return Promise.resolve();
    },
    sendCode: (request) => {
      messages.push(request);
      return Promise.resolve();
    },
  };
  const run = (action: string, fields: object) =>
    handleStoreAccount({ slug: tenantSlug, action, ...fields }, deps);
  return { run, calls, messages, replies, quotas };
}

Deno.test("delivery checks quotas with HMACs only and verification never transmits the OTP or session token", async () => {
  const { run, calls, messages, replies } = fixture();
  replies.set("sendCode", { allowed: false });
  await assertRejects(
    () => run("send", { email }),
    (error) => error instanceof ApiError && error.status === 429,
  );
  assertEquals(messages.length, 0);
  replies.set("sendCode", { allowed: true });
  assertEquals(await run("send", { email: "  ANA+QA@Example.Com " }), { sent: true });
  const otp = messages[0]?.code;
  assert(otp && /^\d{6}$/.test(otp));
  assertEquals(messages, [{ email, code: otp }]);
  replies.set("verifyCode", { allowed: true, verified: false });
  await assertRejects(
    () => run("verify", { email, code: otp }),
    (error) => error instanceof ApiError && error.code === "STORE_CODE_INVALID",
  );
  replies.set("verifyCode", { allowed: false, verified: true });
  await assertRejects(
    () => run("verify", { email, code: "012345" }),
    (error) => error instanceof ApiError && error.status === 429,
  );
  assertEquals(calls.map(({ action }) => action), [
    "sendCode",
    "sendCode",
    "verifyCode",
    "verifyCode",
  ]);
  const hashes = {
    ipHash: await hmacSha256Hex(secret, "store-account-ip:192.0.2.1"),
    emailHash: await hmacSha256Hex(secret, `store-account-email:${email}`),
    codeHash: await hmacSha256Hex(secret, `store-account-code:${slug}:${email}:login:${otp}`),
  };
  assertEquals(calls[1]?.input, hashes);
  assert(!JSON.stringify(calls.slice(0, 2)).includes(email));
  for (const [index, code] of [otp, "012345"].entries()) {
    const payload = calls[index + 2]?.input;
    assert(payload && typeof payload === "object" && "sessionHash" in payload);
    const sessionHash = payload.sessionHash;
    assert(typeof sessionHash === "string" && /^[a-f0-9]{64}$/.test(sessionHash));
    assertEquals(payload, {
      ...hashes,
      codeHash: await hmacSha256Hex(secret, `store-account-code:${slug}:${email}:login:${code}`),
      email,
      sessionHash,
    });
  }
});

Deno.test("a receipt discloses no contact details, verification signs in and a separate claim requires the session", async () => {
  const { run, calls, messages, quotas } = fixture();
  assertEquals(await run("proof", proof), {
    claimUntil: expiry,
    claimed: false,
    customerName: null,
  });
  const recoveryTokenHash = await sha256Hex(proof.recoveryToken);
  assertEquals(calls[0]?.input, { actionId, recoveryTokenHash });
  await run("send", { ...proof, email });
  const code = messages[0]!.code;
  const login = await run("verify", { ...proof, email: email.toUpperCase(), code });
  assert("sessionToken" in login && /^[A-Za-z0-9_-]{43}$/.test(login.sessionToken));
  assertEquals(login.profile, profile);
  assertEquals(messages, [{ email, code }]);
  assertEquals(calls.map((call) => call.action), [
    "proof",
    "proof",
    "sendCode",
    "proof",
    "verifyCode",
  ]);
  const challenge = calls[2]?.input;
  assert(challenge && typeof challenge === "object");
  const sessionHash = await sha256Hex(login.sessionToken);
  assertEquals(calls.at(-1), { action: "verifyCode", input: { ...challenge, email, sessionHash } });
  const auth = { ...proof, sessionToken: login.sessionToken };
  const result = await run("proof", auth);
  assert("customerName" in result && result.customerName === "Nombre de prueba");
  await run("claim", auth);
  assertEquals(calls.at(-1), {
    action: "claim",
    input: { sessionHash, actionId, recoveryTokenHash },
  });
  assertEquals(quotas.length, 5);
  assert(!JSON.stringify(calls).includes(login.sessionToken));
  assert(!JSON.stringify(calls).includes(proof.recoveryToken));
});

Deno.test("verification is scoped to the original store, email, and proof or sign-in context", async () => {
  const code = "012345";
  async function hashes(tenant: string, address: string, receipt = "") {
    const { calls, run, replies } = fixture(tenant);
    replies.set("verifyCode", { allowed: true, verified: false });
    await assertRejects(() =>
      run("verify", {
        code,
        email: address,
        ...(receipt ? { ...proof, actionId: receipt } : {}),
      }), (error) => error instanceof ApiError && error.code === "STORE_CODE_INVALID");
    const payload = calls.at(-1)?.input;
    assert(payload && typeof payload === "object" && "emailHash" in payload);
    return payload;
  }
  const signIn = await hashes(slug, email);
  const order = await hashes(slug, email, actionId);
  const anotherOrder = await hashes(slug, email, profile.id);
  const anotherStore = await hashes("otra-tienda", email, actionId);
  const anotherEmail = await hashes(slug, "other@example.com", actionId);
  assertEquals(signIn.emailHash, anotherStore.emailHash);
  assertEquals(signIn.emailHash, order.emailHash);
  assert(order.emailHash !== anotherEmail.emailHash);
  assertEquals(
    new Set([signIn, order, anotherOrder, anotherStore, anotherEmail].map((x) => x.codeHash)).size,
    5,
  );
});

Deno.test("expired or claimed receipts stop sending and verification before the OTP RPC", async () => {
  for (
    const data of [{ claimed: true, claimUntil: expiry }, {
      claimed: false,
      claimUntil: new Date(0).toISOString(),
    }]
  ) {
    const { calls, replies, run, messages } = fixture();
    replies.set("proof", data);
    const blocked = (error: unknown) =>
      error instanceof ApiError && error.code === "STORE_ORDER_UNAVAILABLE";
    await assertRejects(() => run("send", { email, ...proof }), blocked);
    await assertRejects(() => run("verify", { email, ...proof, code: "012345" }), blocked);
    assertEquals(messages, []);
    assertEquals(calls.map((x) => x.action), ["proof", "proof"]);
  }
});

Deno.test("sign-in fails closed on missing verification status or mismatched identity", async () => {
  const { calls, replies, run } = fixture();
  replies.set("verifyCode", { allowed: true });
  await assertRejects(() => run("verify", { email, code: "000000" }));
  assertEquals(calls.map((x) => x.action), ["verifyCode"]);
  replies.set("verifyCode", { allowed: true, verified: true });
  await assertRejects(() => run("verify", { email, code: "000000" }));
  replies.set("verifyCode", {
    allowed: true,
    verified: true,
    profile: { ...profile, email: "another@example.com" },
    expiresAt: expiry,
  });
  await assertRejects(() => run("verify", { email, code: "000000" }));
  assertEquals(calls.map((x) => x.action), ["verifyCode", "verifyCode", "verifyCode"]);
});

Deno.test("only an authenticated session and the public projection are used for profiles, lists and history", async () => {
  const { run, calls, replies } = fixture();
  const sessionHash = await sha256Hex(sessionToken);
  await run("profile", { sessionToken, firstName: "  Ana  María ", lastName: "López" });
  assertEquals(calls.at(-1)?.input, { firstName: "Ana María", lastName: "López", sessionHash });
  await run("saveHabit", { ...draft, sessionToken });
  assertEquals(calls.at(-1)?.input, { ...draft, sessionHash });
  await run("saveHabit", { ...habit, sessionToken, id: actionId, version: 1 });
  assertEquals(calls.at(-1)?.input, { ...habit, id: actionId, version: 1, sessionHash });
  replies.set("history", {
    orders: [],
    hasMore: false,
    address: "private",
    habits: [{
      id: actionId,
      name: habit.name,
      version: 1,
      items: [{ ...snapshot, notes: "private" }],
    }],
  });
  const page = await run("history", { sessionToken, offset: 0 });
  assert("habits" in page && page.habits.length === 1 && !JSON.stringify(page).includes("private"));
  replies.set("source", {
    actionId,
    items: [snapshot],
    stockCaps: [],
    serverNow: expiry,
    minimumOrderCents: 0,
    currencyCode: "ARS",
    locale: "es-AR",
  });
  await run("source", { sessionToken, habitId: actionId, cartProductIds: [item.productId] });
  assertEquals(calls.at(-1)?.input, {
    habitId: actionId,
    cartProductIds: [item.productId],
    sessionHash,
  });
  await run("deleteHabit", { sessionToken, id: actionId, version: 1 });
  await run("logout", { sessionToken });
  assertEquals(calls.at(-1)?.input, { sessionHash });
  assert(!JSON.stringify(calls).includes(sessionToken));
});

Deno.test("replenishment does not accept buyer identity or expose private storage fields", async () => {
  const { run, calls, replies } = fixture();
  const sessionHash = await sha256Hex(sessionToken);
  const response = {
    currencyCode: "ARS",
    locale: "es-AR",
    items: [],
    serverNow: expiry,
    minimumOrderCents: 0,
    stockCaps: [],
    version: 0,
    catalogRevision: 3,
  };
  replies.set("getList", {
    ...response,
    requestHash: "private",
    sessionHash,
    customerId: profile.id,
  });
  assertEquals(await run("getList", { sessionToken }), response);
  assertEquals(calls.at(-1), { action: "getList", input: { cartProductIds: [], sessionHash } });
  const review = { version: 0, subtotalCents: 14000, lines: [{ ...item, fromList: true }] };
  await assertRejects(() => run("getList", { sessionToken, review }));
  for (const reviewValid of [true, false]) {
    const expected = { ...response, reviewValid };
    replies.set("getList", { ...expected, customerId: profile.id });
    assertEquals(await run("getList", { sessionToken, review }), expected);
    assertEquals(calls.at(-1), {
      action: "getList",
      input: { cartProductIds: [], review, sessionHash },
    });
    assertEquals(await run("getList", { sessionToken }), response);
  }
  const stockCaps = [{ productId: item.productId, quantity: 0 }];
  const saved = { ...response, version: 1, items: [snapshot], stockCaps };
  replies.set("saveList", {
    ...saved,
    items: [{ ...snapshot, notes: "private" }],
    stockCaps: [{ ...stockCaps[0], reserved: 1, supplierCost: 2 }],
    requestId: actionId,
  });
  const input = {
    cartProductIds: [item.productId],
    version: 0,
    requestId: actionId,
    items: [item],
  };
  assertEquals(await run("saveList", { sessionToken, ...input }), saved);
  assertEquals(calls.at(-1), { action: "saveList", input: { ...input, sessionHash } });
  assert(!JSON.stringify(calls).includes(sessionToken));
  replies.set("getList", {
    ...response,
    stockCaps: [{ productId: item.productId, quantity: 901 }],
  });
  await assertRejects(() => run("getList", { sessionToken }));
  replies.set("getList", { ...response, catalogRevision: undefined });
  await assertRejects(() => run("getList", { sessionToken }));
});

Deno.test("100 independent usual quantities and 900 cart IDs fit a list, not an order or habit", async () => {
  const { run, replies } = fixture();
  const ids = Array.from({ length: 1000 }, () => crypto.randomUUID());
  const options = Array.from({ length: 30 }, () => crypto.randomUUID());
  const items = ids.slice(0, 100).map((productId) => ({
    productId,
    quantity: 900,
    optionIds: options,
  }));
  const input = {
    sessionToken,
    version: 0,
    requestId: actionId,
    items,
    cartProductIds: ids.slice(100),
  };
  const saved = {
    currencyCode: "ARS",
    locale: "es-AR",
    items: items.map((line) => ({ ...line, name: "Reference", lineTotalCents: 3000 })),
    serverNow: expiry,
    minimumOrderCents: 0,
    stockCaps: ids.map((productId) => ({ productId, quantity: 900 })),
    version: 1,
    catalogRevision: 9,
  };
  replies.set("saveList", saved);
  assertEquals(await run("saveList", input), saved);
  await assertRejects(
    () => run("saveHabit", { ...draft, sessionToken, items }),
    (error) => error instanceof ApiError && error.status === 422,
  );
  const cleared = { ...saved, version: 2, items: [], stockCaps: [] };
  replies.set("saveList", cleared);
  assertEquals(
    await run("saveList", { sessionToken, version: 1, requestId: crypto.randomUUID(), items: [] }),
    cleared,
  );
});

Deno.test("store accounts retain current store capacity on reads and reject injected settings", async () => {
  const { run, replies } = fixture();
  const current = {
    minimumOrderCents: 0,
    serverNow: expiry,
    currencyCode: "ARS",
    locale: "es-AR",
    items: [snapshot],
    stockCaps: [],
  };
  for (const maxOrderUnits of [null, 1, 900]) {
    replies.set("source", { ...current, actionId, maxOrderUnits });
    replies.set("getList", { ...current, version: 1, catalogRevision: 1, maxOrderUnits });
    const source = await run("source", { sessionToken, actionId });
    const list = await run("getList", { sessionToken });
    assert("maxOrderUnits" in source && "maxOrderUnits" in list);
    assertEquals(source.maxOrderUnits, maxOrderUnits);
    assertEquals(list.maxOrderUnits, maxOrderUnits);
  }
  for (const maxOrderUnits of [0, 2.5, 901]) {
    replies.set("source", { ...current, actionId, maxOrderUnits });
    await assertRejects(() => run("source", { sessionToken, actionId }));
  }
  await assertRejects(() => run("getList", { sessionToken, maxOrderUnits: 900 }));
  await assertRejects(() => run("saveHabit", { ...draft, sessionToken, maxOrderUnits: 900 }));
});

Deno.test("a fully configured 900-line review and named habit fit the account transport", async () => {
  const { run, replies, calls } = fixture();
  const cartProductIds = Array.from({ length: 900 }, () => crypto.randomUUID());
  const options = Array.from({ length: 30 }, () => crypto.randomUUID());
  const items = cartProductIds.map((productId) => ({ productId, optionIds: options, quantity: 1 }));
  const review = {
    version: 7,
    subtotalCents: 12345,
    lines: items.map((line, index) => ({ ...line, fromList: index === 0 })),
  };
  const body = JSON.stringify({ slug, action: "getList", sessionToken, cartProductIds, review });
  assert(new TextEncoder().encode(body).length > 1100 * 1024);
  const parsed = await readJson(
    new Request("https://account.invalid", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }),
    MAX_STORE_ACCOUNT_BYTES,
  );
  assert(parsed !== null && typeof parsed === "object");
  replies.set("getList", {
    minimumOrderCents: 0,
    serverNow: expiry,
    currencyCode: "ARS",
    locale: "es-AR",
    items: [snapshot],
    stockCaps: [],
    version: 7,
    catalogRevision: 1,
    reviewValid: true,
  });
  await run("getList", parsed);
  await run("saveHabit", { ...draft, sessionToken, items });
  await run("saveHabit", { ...draft, sessionToken, items: [{ ...item, quantity: 900 }] });
  assertEquals(calls.map((c) => c.action), ["getList", "saveHabit", "saveHabit"]);
});

Deno.test("invalid replenishment changes fail before the service boundary", async () => {
  const { run, calls, messages } = fixture();
  const fields = { sessionToken, version: 0, requestId: actionId, items: [item] };
  const invalidRows = [
    Array(101).fill(item),
    [{ ...item, quantity: 0 }],
    [{ ...item, quantity: 901 }],
    [{ ...item, quantity: 2.5 }],
    [{ ...item, notes: "private" }],
    [{ ...item, optionIds: Array(31).fill(actionId) }],
    [snapshot],
    [item, item],
    [{ ...item, optionIds: [actionId, profile.id] }, {
      ...item,
      optionIds: [profile.id, actionId.toUpperCase()],
    }],
  ];
  const invalid = (error: unknown) => error instanceof ApiError && error.status === 422;
  for (const items of invalidRows) {
    await assertRejects(() => run("saveList", { ...fields, items }), invalid);
  }
  const line = { ...item, fromList: true };
  const review = { version: 1, subtotalCents: 14000, lines: [line] };
  for (
    const overrides of [
      { version: -1 },
      { subtotalCents: -1 },
      { subtotalCents: 1.5 },
      { lines: [] },
      { lines: Array(901).fill({ ...line, quantity: 1 }) },
      { lines: [line, { ...line, quantity: 897, fromList: false }] },
      { lines: [item] },
      { lines: [{ ...line, fromList: false }] },
      { lines: [{ ...line, optionIds: Array(31).fill(actionId) }] },
      { lines: [{ ...line, notes: "private" }] },
      { lines: [{ ...line, unitPriceCents: 1 }] },
    ]
  ) {
    await assertRejects(
      () => run("getList", { sessionToken, review: { ...review, ...overrides } }),
      invalid,
    );
  }
  for (
    const overrides of [{ sessionToken: undefined }, { version: -1 }, { requestId: undefined }, {
      customerId: profile.id,
    }]
  ) {
    await assertRejects(() => run("saveList", { ...fields, ...overrides }), invalid);
  }
  for (
    const request of [{}, { sessionToken, customerId: profile.id }, {
      sessionToken,
      cartProductIds: Array(901).fill(actionId),
    }]
  ) {
    await assertRejects(() => run("getList", request), invalid);
  }
  assertEquals(calls, []);
  assertEquals(messages, []);
});

Deno.test("internal actions, ambiguous access, editable prices, metadata and oversized lists fail before service calls", async () => {
  const { run, calls, messages } = fixture();
  const invalidInputs = [
    ["login", { email, sessionHash: "h".repeat(64) }],
    ["sendCode", { email }],
    ["verifyCode", { email }],
    ["send", { ...proof, phone: "+5491100000000" }],
    ["send", { email, actionId }],
    ["send", { email, recoveryToken: proof.recoveryToken }],
    ["send", { email: "bad@\nexample.com" }],
    ["send", { email: "x".repeat(255) + "@example.com" }],
    ["send", { email, code: "123456" }],
    ["verify", { email, code: "0000" }],
    ["verify", { email, code: "123456", actionId }],
    ["verify", { email, code: "123456", recoveryToken: proof.recoveryToken }],
    ["verify", { ...proof, code: "123456" }],
    ["proof", { actionId }],
    ["claim", proof],
    ["history", { sessionToken, customerId: actionId }],
    ["source", { sessionToken, actionId, habitId: actionId }],
    ["source", { sessionToken, cartProductIds: [] }],
    ["source", { sessionToken, actionId, cartProductIds: Array(901).fill(item.productId) }],
    ["saveHabit", { sessionToken, ...habit }],
    ["saveHabit", { sessionToken, ...habit, id: actionId }],
    ["saveHabit", { sessionToken, ...habit, version: 1 }],
    ["saveHabit", { sessionToken, ...draft, createKey: "invalid" }],
    ["saveHabit", { sessionToken, ...draft, id: actionId, version: 1 }],
    ["saveHabit", { sessionToken, ...draft, version: 1 }],
    ["saveHabit", { sessionToken, ...draft, items: [snapshot] }],
    ["saveHabit", { sessionToken, ...draft, items: [{ ...item, notes: "private" }] }],
    ["saveHabit", { sessionToken, ...draft, items: [item, { ...item, quantity: 897 }] }],
    ["saveHabit", { sessionToken, ...draft, items: Array(901).fill(item) }],
    ["deleteHabit", { sessionToken, id: actionId }],
  ] as const;
  for (const [action, fields] of invalidInputs) {
    await assertRejects(
      () => run(action, fields),
      (error) => error instanceof ApiError && error.status === 422,
    );
  }
  assertEquals(calls, []);
  assertEquals(messages, []);
});

Deno.test("account failures are actionable without leaking private database details", () => {
  for (
    const [code, status] of [
      ["STORE_SESSION_INVALID", 401],
      ["STORE_ACCOUNT_DISABLED", 403],
      ["STORE_ACCOUNT_INVALID", 422],
      ["STORE_HABIT_CONFLICT", 409],
      ["STORE_HABIT_LIMIT", 422],
      ["STORE_HABIT_UNAVAILABLE", 404],
      ["STORE_LIST_DISABLED", 403],
      ["STORE_LIST_CONFLICT", 409],
      ["STORE_LIST_UNAVAILABLE", 422],
      ["STORE_ORDER_UNAVAILABLE", 404],
    ] as const
  ) {
    const safe = databaseApiError({ code: "22023", message: code, details: email });
    assertEquals(safe.code, code);
    assertEquals(safe.status, status);
    assert(!safe.message.includes(email));
  }
});
