import { sendStoreCode } from "../_shared/brevo-code.ts";
import { createAdminClient } from "../_shared/clients.ts";
import { getRateLimitSecret } from "../_shared/config.ts";
import { databaseApiError } from "../_shared/errors.ts";
import { serve } from "../_shared/http.ts";
import { assertOrderRateLimitAllowed } from "../_shared/rate-limit.ts";
import { clientIp } from "../_shared/request-meta.ts";
import { handleStoreAccount } from "../_shared/store-account.ts";

serve({
  name: "store-account",
  maxBodyBytes: 48 * 1024,
  handler: async (request, context) => {
    const body = await context.readJson();
    const admin = createAdminClient();
    return handleStoreAccount(body, {
      ip: clientIp(request),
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
        const { data, error } = await admin.rpc("store_account", {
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
