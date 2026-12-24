import { sendStoreCode } from "../_shared/brevo-code.ts";
import { createAdminClient } from "../_shared/clients.ts";
import { getRateLimitSecret } from "../_shared/config.ts";
import { databaseApiError } from "../_shared/errors.ts";
import { serve } from "../_shared/http.ts";
import { assertOrderRateLimitAllowed } from "../_shared/rate-limit.ts";
import { handleStoreAccount, storeAccountIp } from "../_shared/store-account.ts";

serve({
  name: "store-account",
  // Up to 100 configurations with 30 option UUIDs each. The order and
  // named-habit limits remain separate and are checked before schema traversal.
  maxBodyBytes: 160 * 1024,
  handler: async (request, context) => {
    const body = await context.readJson();
    const admin = createAdminClient();
    return handleStoreAccount(body, {
      ip: storeAccountIp(request),
      rateLimitSecret: getRateLimitSecret(),
      sendCode: sendStoreCode,
      limitProof: async (ipHash) => {
        const { data, error } = await admin.rpc("check_order_recovery_rate_limit", {
          p_ip_hash: ipHash,
        });
        if (error) throw databaseApiError(error);
        assertOrderRateLimitAllowed(data);
      },
      account: async (slug, action, input) => {
        const rpc = action === "getList" || action === "saveList"
          ? "store_replenishment"
          : "store_account";
        const { data, error } = await admin.rpc(rpc, {
          p_action: action,
          p_restaurant_slug: slug,
          p_input: input,
        });
        if (error) throw databaseApiError(error);
        return data;
      },
    });
  },
});
