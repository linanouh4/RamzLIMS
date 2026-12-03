import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

function failure(code: string, status: number) {
  return NextResponse.json({ code }, { status });
}

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token) return failure("unauthorized", 401);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const primaryAdminId = process.env.RAMZ_PRIMARY_ADMIN_AUTH_USER_ID;
  if (!url || !publicKey || !serviceKey || !primaryAdminId) {
    return failure("configuration", 503);
  }

  const options = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
  const verifier = createClient(url, publicKey, options);
  try {
    const { data: { user }, error: authError } = await verifier.auth.getUser(token);
    if (authError || !user) return failure("unauthorized", 401);
    if (user.id !== primaryAdminId) return failure("forbidden", 403);

    const admin = createClient(url, serviceKey, options);
    const { data: actor, error: actorError } = await admin.from("users")
      .select("id, role").eq("id", 1).eq("auth_user_id", user.id).maybeSingle();
    if (actorError) return failure("lookup", 500);
    if (!actor || actor.role?.trim().toLowerCase() !== "admin") return failure("forbidden", 403);

    const body = await request.json().catch((): null => null);
    const employeeId = body?.employeeId;
    const password = body?.password;
    if (typeof employeeId !== "number" || !Number.isSafeInteger(employeeId) || employeeId <= 1
        || typeof password !== "string" || password !== password.trim()
        || password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
      return failure("invalid", 400);
    }

    const { data: employee, error: employeeError } = await admin.from("users")
      .select("auth_user_id").eq("id", employeeId).maybeSingle();
    if (employeeError) return failure("lookup", 500);
    if (!employee?.auth_user_id) return failure("unlinked", 409);
    if (employee.auth_user_id === primaryAdminId) return failure("forbidden", 403);

    const { count, error: linkError } = await admin.from("users")
      .select("id", { count: "exact", head: true }).eq("auth_user_id", employee.auth_user_id);
    if (linkError) return failure("lookup", 500);
    if (count !== 1) return failure("unlinked", 409);

    const { error } = await admin.auth.admin.updateUserById(employee.auth_user_id, { password });
    if (error) {
      if (error.code === "weak_password" || error.code === "same_password") {
        return failure(error.code, 400);
      }
      return failure("update", 502);
    }
    return NextResponse.json({ ok: true });
  } catch {
    return failure("update", 502);
  }
}
