import type { Json } from "../../../src/types/database.generated.ts";
import type { SendCode } from "./brevo-code.ts";
import { hmacSha256Hex, randomToken, sha256Hex } from "./crypto.ts";
import { z } from "./deps.ts";
import { ApiError } from "./errors.ts";
import { normalizeEmail } from "./normalize.ts";
import { MAX_STORE_UNITS, totalUnits } from "./order-capacity.ts";
import {
  orderItemSchema,
  parseInput,
  precheckAccountCollections,
  singleLine,
  storeToken,
} from "./schemas.ts";

const uuid = z.uuid();
const slug = z.string().min(3).max(63).regex(/^[a-z0-9](?:[a-z0-9-]+[a-z0-9])$/);
const proof = { actionId: uuid, recoveryToken: storeToken };
const session = { slug, sessionToken: storeToken };
const email = z.string().trim().max(254).pipe(z.email()).transform(normalizeEmail);
const code = z.string().regex(/^\d{6}$/);
const version = z.int().positive();
const MAX_LIST_ITEMS = 100;
const proxyAddress = z.union([z.ipv4(), z.ipv6()]);

// Our ingress overwrites X-Real-IP. Other forwarding headers can come from the
// shopper, so they must never select an OTP or receipt recovery quota bucket.
export function storeAccountIp(request: Request): string {
  const value = request.headers.get("x-real-ip")?.trim();
  return value && value.length <= 64 && proxyAddress.safeParse(value).success
    ? value
    : "unavailable";
}

const cartProductIds = z.array(uuid).max(MAX_STORE_UNITS).default([]);
const merchandise = orderItemSchema.omit({ notes: true });
const listReview = z.strictObject({
  version: z.int().nonnegative(),
  subtotalCents: z.int().nonnegative(),
  lines: z.array(merchandise.extend({ fromList: z.boolean() })).min(1).max(MAX_STORE_UNITS)
    .refine((lines) =>
      lines.some((line) => line.fromList) &&
      totalUnits(lines) <= MAX_STORE_UNITS
    ),
});
const habitItems = z.array(merchandise).min(1).max(MAX_STORE_UNITS)
  .refine((items) => totalUnits(items) <= MAX_STORE_UNITS);
const listItems = z.array(merchandise).max(MAX_LIST_ITEMS).refine((items) => {
  const keys = items.map(({ productId, optionIds }) =>
    [productId.toLowerCase(), ...optionIds.map((id) => id.toLowerCase()).sort()].join(":")
  );
  return new Set(keys).size === keys.length;
}, "Revisá las opciones de los productos duplicados.");
const habit = {
  action: z.literal("saveHabit"),
  ...session,
  name: singleLine(80),
  items: habitItems,
};

const createHabit = z.strictObject({ ...habit, createKey: uuid });
const updateHabit = z.strictObject({ ...habit, id: uuid, version });
const saveList = z.strictObject({
  action: z.literal("saveList"),
  ...session,
  cartProductIds,
  version: z.int().nonnegative(),
  requestId: uuid,
  items: listItems,
});

const accountRequest = z.union([
  z.strictObject({ action: z.literal("send"), slug, email }),
  z.strictObject({ action: z.literal("send"), slug, email, ...proof }),
  z.strictObject({ action: z.literal("verify"), slug, email, code }),
  z.strictObject({ action: z.literal("verify"), slug, email, ...proof, code }),
  z.strictObject({
    action: z.literal("proof"),
    slug,
    sessionToken: storeToken.optional(),
    ...proof,
  }),
  z.strictObject({ action: z.literal("claim"), ...session, ...proof }),
  z.strictObject({ action: z.literal("me"), ...session }),
  z.strictObject({ action: z.literal("logout"), ...session }),
  z.strictObject({
    action: z.literal("profile"),
    ...session,
    firstName: singleLine(60),
    lastName: singleLine(60),
  })
    .refine(({ firstName, lastName }) => firstName.length + lastName.length < 120),
  z.strictObject({ action: z.literal("history"), ...session, offset: z.int().min(0).max(10_000) }),
  z.strictObject({
    action: z.literal("source"),
    ...session,
    actionId: uuid.optional(),
    habitId: uuid.optional(),
    cartProductIds,
  }).refine((input) => Boolean(input.actionId) !== Boolean(input.habitId)),
  z.strictObject({
    action: z.literal("getList"),
    ...session,
    cartProductIds,
    review: listReview.optional(),
  }),
  z.strictObject({ action: z.literal("deleteHabit"), ...session, id: uuid, version }),
]);

// Project only the fields visible to the customer, even if SQL adds new data.
const timestamp = z.iso.datetime({ offset: true });
const profile = z.object({
  id: uuid,
  email,
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
});
const orderProof = z.object({
  claimUntil: timestamp,
  claimed: z.boolean(),
  customerName: z.string().nullish(),
});
const login = z.object({ profile, expiresAt: timestamp });
const ok = z.object({ ok: z.literal(true) });
const amount = z.int().nonnegative();
const items = z.array(z.object({
  productId: uuid.nullable(),
  name: z.string(),
  quantity: z.int().positive(),
  optionIds: z.array(uuid.nullable()),
  lineTotalCents: amount,
}));
const snapshot = { actionId: uuid, currencyCode: z.string(), locale: z.string(), items };
const source = z.object({
  ...snapshot,
  serverNow: timestamp,
  minimumOrderCents: amount,
  maxOrderUnits: z.int().min(1).max(MAX_STORE_UNITS).nullish(),
  stockCaps: z.array(z.object({ productId: uuid, quantity: amount })),
});
const replenishment = source.omit({ actionId: true }).extend({
  version: z.int().nonnegative(),
  catalogRevision: z.int().positive(),
  items: z.array(z.object({
    ...merchandise.shape,
    name: z.string().min(1).max(160),
    lineTotalCents: amount,
  })).max(MAX_LIST_ITEMS),
  stockCaps: z.array(z.object({ productId: uuid, quantity: amount.max(MAX_STORE_UNITS) }))
    .max(MAX_LIST_ITEMS + MAX_STORE_UNITS),
});
const reviewedList = replenishment.extend({ reviewValid: z.boolean() });
const history = z.object({
  orders: z.array(z.object({
    ...snapshot,
    displayNumber: z.string(),
    createdAt: timestamp,
    totalCents: amount,
    status: z.string(),
  })),
  habits: z.array(z.object({ id: uuid, name: z.string(), version, items })),
  hasMore: z.boolean(),
});

type AccountDependencies = {
  ip: string;
  rateLimitSecret: string;
  limitProof: (ipHash: string) => Promise<void>;
  sendCode: SendCode;
  account: (slug: string, action: string, input: Json) => Promise<unknown>;
};

function generateCode(): string {
  // Only use complete sets of 1,000,000 values to avoid modulo bias.
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  const word = new Uint32Array(1);
  do {
    crypto.getRandomValues(word);
  } while (word[0]! >= limit);
  return String(word[0]! % 1_000_000).padStart(6, "0");
}

type AccountRequest = z.output<
  typeof accountRequest | typeof createHabit | typeof updateHabit | typeof saveList
>;

function parseAccountRequest(body: unknown): AccountRequest {
  precheckAccountCollections(body, MAX_LIST_ITEMS);
  // A habit may carry 27,000 option IDs. Validate it once, without walking
  // each item in unrelated save schemas or collecting their validation errors.
  if (body && typeof body === "object" && "action" in body) {
    if (body.action === "saveList") return parseInput(saveList, body);
    if (body.action === "saveHabit") {
      return parseInput("createKey" in body ? createHabit : updateHabit, body);
    }
  }
  return parseInput(accountRequest, body);
}

export async function handleStoreAccount(body: unknown, deps: AccountDependencies) {
  const input = parseAccountRequest(body);
  const call = (action: string, payload: Json) => deps.account(input.slug, action, payload);
  const ipHash = await hmacSha256Hex(deps.rateLimitSecret, `store-account-ip:${deps.ip}`);

  async function lookupProof(
    reference: { actionId: string; recoveryToken: string },
    sessionToken?: string,
  ) {
    await deps.limitProof(ipHash);
    const payload = {
      actionId: reference.actionId,
      recoveryTokenHash: await sha256Hex(reference.recoveryToken),
      ...(sessionToken ? { sessionHash: await sha256Hex(sessionToken) } : {}),
    };
    return orderProof.parse(await call("proof", payload));
  }

  if (input.action === "proof") {
    const data = await lookupProof(input, input.sessionToken);
    return {
      claimUntil: data.claimUntil,
      claimed: data.claimed,
      customerName: input.sessionToken ? data.customerName ?? null : null,
    };
  }
  if (input.action === "send" || input.action === "verify") {
    if ("actionId" in input) {
      const order = await lookupProof(input);
      if (order.claimed || Date.parse(order.claimUntil) <= Date.now()) {
        throw new ApiError(
          404,
          "STORE_ORDER_UNAVAILABLE",
          "Este pedido no está disponible o el acceso venció.",
        );
      }
    }
    const recipient = input.email;
    const otp = input.action === "send" ? generateCode() : input.code;
    const purpose = "actionId" in input ? input.actionId.toLowerCase() : "login";
    // The email quota is shared across stores. Codes only verify for the
    // issuing store and the original sign-in or order-saving flow.
    const emailHash = await hmacSha256Hex(deps.rateLimitSecret, `store-account-email:${recipient}`);
    const codeHash = await hmacSha256Hex(
      deps.rateLimitSecret,
      `store-account-code:${input.slug}:${recipient}:${purpose}:${otp}`,
    );
    // Supply only the token digest to PostgreSQL. A single transaction checks
    // the tenant, consumes the OTP and issues a session, or records a rejection.
    const sessionToken = input.action === "verify" ? randomToken(32) : null;
    const quota = await call(input.action === "send" ? "sendCode" : "verifyCode", {
      ipHash,
      emailHash,
      codeHash,
      ...(sessionToken ? { email: recipient, sessionHash: await sha256Hex(sessionToken) } : {}),
    });
    if (!z.object({ allowed: z.boolean() }).parse(quota).allowed) {
      throw new ApiError(429, "RATE_LIMITED", "Esperá unos minutos para volver a intentar.");
    }
    if (input.action === "send") {
      await deps.sendCode({ email: recipient, code: otp });
      return { sent: true };
    }
    if (!sessionToken || !z.object({ verified: z.boolean() }).parse(quota).verified) {
      throw new ApiError(
        422,
        "STORE_CODE_INVALID",
        "El código no es válido o venció. Revisalo o pedí otro.",
      );
    }
    const data = login.parse(quota);
    if (data.profile.email !== recipient) throw new Error("Invalid shopper identity");
    return { sessionToken, ...data };
  }

  const sessionHash = await sha256Hex(input.sessionToken);
  if (input.action === "claim") {
    await deps.limitProof(ipHash);
    return ok.parse(
      await call("claim", {
        sessionHash,
        actionId: input.actionId,
        recoveryTokenHash: await sha256Hex(input.recoveryToken),
      }),
    );
  }
  const { action, sessionToken: _token, slug: _slug, ...args } = input;
  const result = await call(action, { ...args, sessionHash });
  switch (input.action) {
    case "me":
    case "profile":
      return z.object({ profile }).parse(result);
    case "history":
      return history.parse(result);
    case "source":
      return source.parse(result);
    case "getList":
      return input.review ? reviewedList.parse(result) : replenishment.parse(result);
    case "saveList":
      return replenishment.parse(result);
    default:
      return ok.parse(result);
  }
}
