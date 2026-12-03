import { safeFetch } from "./http";
import { fail, pass, skip, warn, type ScanContext } from "./types";

/** Common gateways can be monitored with an availability URL when none is supplied. */
const KNOWN_GATEWAYS: { match: RegExp; name: string; url: string }[] = [
  { match: /razorpay/i, name: "Razorpay", url: "https://api.razorpay.com/v1/" },
  { match: /payu/i, name: "PayU", url: "https://secure.payu.in/" },
  { match: /paypal/i, name: "PayPal", url: "https://www.paypal.com/" },
  { match: /stripe/i, name: "Stripe", url: "https://status.stripe.com/" },
  { match: /cashfree/i, name: "Cashfree", url: "https://api.cashfree.com/" },
  { match: /phonepe/i, name: "PhonePe", url: "https://api.phonepe.com/" },
  { match: /instamojo/i, name: "Instamojo", url: "https://www.instamojo.com/" },
];

function resolveGateway(ctx: ScanContext): { name: string; url: string } | null {
  const configuredName = ctx.target.paymentGatewayName?.trim() ?? "";
  const configuredUrl = ctx.target.paymentGatewayUrl?.trim() ?? "";
  if (configuredUrl) return { name: configuredName || "Payment gateway", url: configuredUrl };
  if (!configuredName) return null;
  const known = KNOWN_GATEWAYS.find((gateway) => gateway.match.test(configuredName));
  return known ? { name: known.name, url: known.url } : { name: configuredName, url: "" };
}

/**
 * Read-only reachability check for a payment gateway. No credentials are sent
 * and no transaction is created. A 401/403 response is healthy for APIs that
 * require authentication; 5xx, 404/410 or a network error is not.
 */
export async function checkPaymentGateway(ctx: ScanContext): Promise<void> {
  const gateway = resolveGateway(ctx);
  if (!gateway) {
    skip(
      ctx,
      "payments.gateway",
      "payments",
      "Payment gateway",
      "No payment gateway is configured for this website. Add one in website settings to monitor checkout availability."
    );
    return;
  }

  if (!gateway.url) {
    warn(
      ctx,
      "payments.gateway",
      "payments",
      "Payment gateway",
      `No monitoring URL is configured for ${gateway.name}. Add its status or API URL to monitor checkout availability.`,
      "MEDIUM",
      { gateway: gateway.name }
    );
    return;
  }

  const result = await safeFetch(gateway.url, { timeoutMs: 20_000, maxRedirects: 2, readBody: false });
  const details = {
    gateway: gateway.name,
    url: gateway.url,
    status: result.status,
    responseTimeMs: result.timeMs,
    finalUrl: result.finalUrl,
    error: result.error ?? null,
  };

  if (result.error || result.status === 0) {
    fail(
      ctx,
      "payments.gateway",
      "payments",
      "Payment gateway availability",
      `${gateway.name} could not be reached (${result.error ?? "network error"}). Checkout may be unavailable.`,
      "CRITICAL",
      details,
      gateway.url
    );
    return;
  }

  if (result.status >= 500) {
    fail(
      ctx,
      "payments.gateway",
      "payments",
      "Payment gateway availability",
      `${gateway.name} returned HTTP ${result.status}. Checkout may be unavailable.`,
      "CRITICAL",
      details,
      gateway.url
    );
    return;
  }

  if (result.status === 404 || result.status === 410) {
    fail(
      ctx,
      "payments.gateway",
      "payments",
      "Payment gateway availability",
      `${gateway.name} returned HTTP ${result.status}. Verify the gateway monitoring URL.`,
      "HIGH",
      details,
      gateway.url
    );
    return;
  }

  pass(
    ctx,
    "payments.gateway",
    "payments",
    "Payment gateway availability",
    `${gateway.name} responded with HTTP ${result.status} in ${result.timeMs} ms.`,
    details
  );
}
