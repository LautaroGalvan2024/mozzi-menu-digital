import type { Json } from "../../../src/types/database.generated.ts";
import { hmacSha256Hex, sha256Hex } from "./crypto.ts";
import { ApiError, databaseApiError } from "./errors.ts";
import { handleStoreAccount } from "./store-account.ts";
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
    ["verifyCode", { allowed: true, verified: true }],
    ["login", { profile, expiresAt: expiry }],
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

Deno.test("delivery uses the normalized email after quotas and only HMACs are sent before verification", async () => {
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
  assertEquals(calls[2]?.input, hashes);
  assertEquals(calls[3]?.input, {
    ...hashes,
    codeHash: await hmacSha256Hex(secret, `store-account-code:${slug}:${email}:login:012345`),
  });
  assert(!JSON.stringify(calls).includes(email));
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
    "login",
  ]);
  assertEquals(calls[2]?.input, calls[4]?.input);
  const sessionHash = await sha256Hex(login.sessionToken);
  assertEquals(calls.at(-1), { action: "login", input: { email, sessionHash } });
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

Deno.test("expired or claimed receipts stop sending and verification before the OTP or login RPC", async () => {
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
  replies.set("login", {
    profile: { ...profile, email: "another@example.com" },
    expiresAt: expiry,
  });
  await assertRejects(() => run("verify", { email, code: "000000" }));
  assertEquals(calls.map((x) => x.action), ["verifyCode", "verifyCode", "login"]);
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
    ["source", { sessionToken, actionId, cartProductIds: Array(26).fill(item.productId) }],
    ["saveHabit", { sessionToken, ...habit }],
    ["saveHabit", { sessionToken, ...habit, id: actionId }],
    ["saveHabit", { sessionToken, ...habit, version: 1 }],
    ["saveHabit", { sessionToken, ...draft, createKey: "invalid" }],
    ["saveHabit", { sessionToken, ...draft, id: actionId, version: 1 }],
    ["saveHabit", { sessionToken, ...draft, version: 1 }],
    ["saveHabit", { sessionToken, ...draft, items: [snapshot] }],
    ["saveHabit", { sessionToken, ...draft, items: [{ ...item, notes: "private" }] }],
    ["saveHabit", { sessionToken, ...draft, items: [item, { ...item, quantity: 97 }] }],
    ["saveHabit", { sessionToken, ...draft, items: Array(26).fill(item) }],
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
      ["STORE_HABIT_UNAVAILABLE", 404],
      ["STORE_ORDER_UNAVAILABLE", 404],
    ] as const
  ) {
    const safe = databaseApiError({ code: "22023", message: code, details: email });
    assertEquals(safe.code, code);
    assertEquals(safe.status, status);
    assert(!safe.message.includes(email));
  }
});
