import { createHmac, timingSafeEqual } from "node:crypto";
import { recordWhatsAppStatus } from "@/lib/whatsapp";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (!token || params.get("hub.mode") !== "subscribe" || params.get("hub.verify_token") !== token) {
    return new Response(null, { status: 403 });
  }
  return new Response(params.get("hub.challenge"), { headers: { "Content-Type": "text/plain" } });
}

export async function POST(request: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  const signature = request.headers.get("x-hub-signature-256");
  if (!secret || !signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) return new Response(null, { status: 403 });
  const raw = Buffer.from(await request.arrayBuffer());
  const expected = createHmac("sha256", secret).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"))) return new Response(null, { status: 403 });

  const payload = JSON.parse(raw.toString("utf8"));
  for (const entry of payload.entry ?? []) {
    for (const { value } of entry.changes ?? []) {
      if (!process.env.WHATSAPP_PHONE_NUMBER_ID || value?.metadata?.phone_number_id !== process.env.WHATSAPP_PHONE_NUMBER_ID) continue;
      for (const item of value.statuses ?? []) {
        if (typeof item.id === "string" && typeof item.status === "string") {
          await recordWhatsAppStatus(item.id, item.status, item.errors?.[0]?.code);
        }
      }
    }
  }
  return new Response("OK");
}
