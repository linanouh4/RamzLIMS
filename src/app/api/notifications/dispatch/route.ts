import { createECDH, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import * as webPush from "web-push";

export const runtime = "nodejs";
export const maxDuration = 30;

type Delivery = {
  delivery_id: number;
  lease_id: string;
  endpoint: string;
  p256dh: string;
  secret_auth: string;
};

type VapidDetails = { subject: string; publicKey: string; privateKey: string };

const provider = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

function vapidIssue({ subject, publicKey, privateKey }: VapidDetails) {
  try {
    const url = new URL(subject);
    if ((url.protocol !== "https:" && url.protocol !== "mailto:") ||
        (url.protocol === "mailto:" && !url.pathname)) return "vapid_subject";
  } catch {
    return "vapid_subject";
  }

  if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey)) return "vapid_public_key";
  if (!/^[A-Za-z0-9_-]{43}$/.test(privateKey)) return "vapid_private_key";
  const curve = createECDH("prime256v1");
  try {
    curve.setPrivateKey(Buffer.from(privateKey, "base64url"));
  } catch {
    return "vapid_private_key";
  }
  if (curve.getPublicKey().toString("base64url") !== publicKey) return "vapid_key_mismatch";
  return null;
}

function authorized(request: Request, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function send(delivery: Delivery, vapidDetails: VapidDetails) {
  try {
    const endpoint = new URL(delivery.endpoint);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
        endpoint.port || !provider.test(endpoint.hostname)) return "expired";

    const payload = JSON.stringify({ title: "RamzLIMS", body: "عندك إشعار جديد في البرنامج.", delivery: delivery.delivery_id });
    await webPush.sendNotification({
      endpoint: delivery.endpoint,
      keys: { p256dh: delivery.p256dh, auth: delivery.secret_auth },
    }, payload, { TTL: 1800, timeout: 4500, vapidDetails });
    return "sent";
  } catch (error) {
    const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : 0;
    if (status === 404 || status === 410) return "expired";
    if (status === 400 || status === 413) return "failed";
    return "retry";
  }
}

export async function POST(request: Request) {
  const secret = process.env.RAMZ_NOTICE_CRON_SECRET;
  if (!secret || !authorized(request, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publicKey = process.env.NEXT_PUBLIC_RAMZ_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.RAMZ_VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.RAMZ_VAPID_SUBJECT?.trim();
  if (!url || !serviceKey || !publicKey || !privateKey || !subject) {
    return NextResponse.json({ error: "Push configuration is incomplete" }, { status: 503 });
  }

  const vapidDetails = { subject, publicKey, privateKey };
  const issue = vapidIssue(vapidDetails);
  if (issue) {
    return NextResponse.json({ error: "Push processing failed", stage: issue }, { status: 500 });
  }

  try {
    const supabase = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data, error } = await supabase.rpc("ramz_claim_push_deliveries");
    if (error) return NextResponse.json({ error: "Could not claim deliveries" }, { status: 500 });

    const deliveries = (data ?? []) as Delivery[];
    let failed = 0;
    for (let index = 0; index < deliveries.length; index += 10) {
      await Promise.all(deliveries.slice(index, index + 10).map(async (delivery) => {
        const result = await send(delivery, vapidDetails);
        const { error } = await supabase.rpc("ramz_finish_push_delivery", {
          p_id: delivery.delivery_id, p_lease: delivery.lease_id, p_result: result,
        });
        if (error) failed++;
      }));
    }
    await supabase.rpc("ramz_prune_push_deliveries");
    return NextResponse.json({ processed: deliveries.length, acknowledgementErrors: failed });
  } catch {
    return NextResponse.json({ error: "Push processing failed", stage: "dispatch_runtime" }, { status: 500 });
  }
}
