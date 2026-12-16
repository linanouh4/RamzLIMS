import { supabase } from "@/lib/supabase";

const worker = "/ramz-notifications-sw.js";

export function supportsPush() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function currentPushDevice() {
  if (!supportsPush()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (registration?.active?.scriptURL !== new URL(worker, window.location.origin).href) return null;
  return registration.pushManager.getSubscription();
}

function pushKey(publicKey: string) {
  const encoded = publicKey.replace(/-/g, "+").replace(/_/g, "/");
  const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

function matchesPushKey(subscription: PushSubscription, key: Uint8Array) {
  const registered = subscription.options?.applicationServerKey;
  if (!registered) return true;
  const bytes = new Uint8Array(registered);
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index]);
}

export async function readyPushDevice(publicKey: string) {
  if (Notification.permission !== "granted") return null;
  const subscription = await currentPushDevice();
  return subscription && matchesPushKey(subscription, pushKey(publicKey)) ? subscription : null;
}

export async function enablePushDevice(publicKey: string) {
  if (await Notification.requestPermission() !== "granted") throw new Error("permission");
  await navigator.serviceWorker.register(worker, { scope: "/" });
  const registration = await navigator.serviceWorker.ready;
  if (registration.active?.scriptURL !== new URL(worker, window.location.origin).href) {
    throw new Error("worker");
  }
  const applicationServerKey = pushKey(publicKey);
  let existing = await registration.pushManager.getSubscription();
  if (existing && !matchesPushKey(existing, applicationServerKey)) {
    const { error } = await supabase.rpc("ramz_remove_push_device", { p_endpoint: existing.endpoint });
    if (error) throw error;
    await existing.unsubscribe();
    existing = null;
  }
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey,
  });
  const keys = subscription.toJSON().keys;
  if (!keys?.p256dh || !keys.auth) throw new Error("missing-keys");
  const { error } = await supabase.rpc("ramz_save_push_device", {
    p_endpoint: subscription.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
  });
  if (error) {
    if (!existing) await subscription.unsubscribe().catch(() => false);
    throw error;
  }
}

export async function disablePushDevice() {
  const subscription = await currentPushDevice();
  if (!subscription) return;
  const { error } = await supabase.rpc("ramz_remove_push_device", { p_endpoint: subscription.endpoint });
  if (error) throw error;
  await subscription.unsubscribe();
}
