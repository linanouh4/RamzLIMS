"use client";

import { createClient } from "@supabase/supabase-js";
import { useEffect, useState, type FormEvent } from "react";
import BackButton from "@/components/BackButton";
import { useLanguage } from "@/components/LanguageProvider";
import ProtectedRoute from "@/components/ProtectedRoute";
import { getSavedUser, saveUser } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

type Employee = { id: number; full_name: string | null; username: string };
type Profile = Employee & { role: string; signature: string | null; auth_linked: boolean };
type Translate = (arabic: string, english: string) => string;

async function readProfile(employeeId: number | null): Promise<Profile> {
  const { data, error } = await supabase.rpc("staff_account_profile", { p_employee_id: employeeId });
  if (error || !Array.isArray(data) || data.length !== 1) throw error ?? new Error("profile");
  return data[0];
}

async function prepareSignature(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
    throw new Error("format");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 900 / img.width, 450 / img.height);
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("image");
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const signature = canvas.toDataURL("image/png");
    if (signature.length > 700000) throw new Error("size");
    return signature;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function SignatureForm({ profile, own, t }: { profile: Profile; own: boolean; t: Translate }) {
  const [saved, setSaved] = useState(profile.signature);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  async function choose(file: File) {
    setBusy(true);
    setPreview("");
    setNotice("");
    try {
      setPreview(await prepareSignature(file));
    } catch {
      setFailed(true);
      setNotice(t("تعذّر فتح الصورة. يرجى اختيار صورة PNG أو JPG أو WebP أصغر.", "Could not open the image. Choose a smaller PNG, JPG or WebP file."));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.rpc("save_staff_account_signature", {
        p_signature: preview,
        p_employee_id: own ? null : profile.id,
      });
      if (error) throw error;
      setSaved(preview);
      setPreview("");
      if (own) {
        const user = getSavedUser();
        if (user && Number(user.id) === profile.id) saveUser({ ...user, signature: preview });
      }
      setFailed(false);
      setNotice(t("تم حفظ التوقيع.", "Signature saved."));
    } catch {
      setFailed(true);
      setNotice(t("تعذّر حفظ التوقيع. يمكن المحاولة مجددًا.", "Could not save the signature. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const image = preview || saved;
  return (
    <form onSubmit={save} className="space-y-4 rounded-xl border bg-white p-5">
      <h2 className="text-lg font-bold">{t("التوقيع", "Signature")}</h2>
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt={t("معاينة التوقيع", "Signature preview")} className="h-28 max-w-full rounded border object-contain p-2" />
      )}
      <label className="block">
        <span className="mb-1 block">{t("صورة التوقيع", "Signature image")}</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void choose(file);
          }} />
      </label>
      <button disabled={busy || !preview} className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
        {t("حفظ التوقيع", "Save signature")}
      </button>
      {notice && <p role={failed ? "alert" : "status"}>{notice}</p>}
    </form>
  );
}

async function changeOwnPassword(current: string, password: string) {
  const { data: { user }, error: accountError } = await supabase.auth.getUser();
  if (accountError || !user?.email) throw new Error("unlinked");

  const verifier = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
      storageKey: "ramz-password-verification",
    } },
  );
  const { data, error } = await verifier.auth.signInWithPassword({ email: user.email, password: current.trim() });
  if (error || !data.session) throw new Error(
    error?.code === "invalid_credentials" ? "current" : "failed"
  );
  try {
    if (data.user?.id !== user.id) throw new Error("current");
    const result = await verifier.auth.updateUser({ password });
    if (result.error) throw new Error(result.error.code || "failed");
  } finally {
    await verifier.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
}

async function resetEmployeePassword(employeeId: number, password: string) {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error("failed");
  const response = await fetch("/api/staff-password", {
    method: "POST",
    headers: { Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ employeeId, password }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(result?.code || "failed");
  }
}

function PasswordForm({ profile, own, t }: { profile: Profile; own: boolean; t: Translate }) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const input = new FormData(form);
    const current = String(input.get("current") ?? "");
    const password = String(input.get("password") ?? "");
    const confirm = String(input.get("confirm") ?? "");
    setFailed(true);
    if (password !== confirm) {
      setNotice(t("كلمتا المرور غير متطابقتين.", "The passwords do not match."));
      return;
    }
    if (password !== password.trim() || password.length < 8 || new TextEncoder().encode(password).length > 72) {
      setNotice(t("يرجى استخدام 8 أحرف على الأقل، بلا مسافات في البداية أو النهاية.", "Use at least 8 characters, with no leading or trailing spaces."));
      return;
    }
    setPending(true);
    setNotice("");
    try {
      if (own) await changeOwnPassword(current, password);
      else await resetEmployeePassword(profile.id, password);
      form.reset();
      setFailed(false);
      setNotice(t("تم تغيير كلمة المرور.", "Password changed."));
    } catch (error) {
      const code = error instanceof Error ? error.message : "failed";
      const messages: Record<string, string> = {
        current: t("كلمة المرور الحالية غير صحيحة.", "The current password is incorrect."),
        same_password: t("يرجى اختيار كلمة مرور مختلفة عن الحالية.", "Choose a password different from the current one."),
        weak_password: t("كلمة المرور لا تستوفي شروط الأمان.", "The password does not meet the security requirements."),
        configuration: t("إعادة التعيين تحتاج إلى إعداد صلاحيات الخادم.", "The server must be configured to reset passwords."),
        unlinked: t("يجب ربط الموظف بحساب دخول صالح أولًا.", "Link the employee to a valid sign-in account first."),
      };
      setNotice(messages[code] ?? t("تعذّر تغيير كلمة المرور. يرجى المحاولة مجددًا.", "Could not change the password. Try again."));
    } finally {
      setPending(false);
    }
  }

  const passwordInput = "block w-full rounded border p-2";
  return (
    <form onSubmit={update} className="space-y-4 rounded-xl border bg-white p-5">
      <h2 className="text-lg font-bold">{own ? t("تغيير كلمة المرور", "Change password") : t("إعادة تعيين كلمة مرور الموظف", "Reset employee password")}</h2>
      {profile.auth_linked ? (
        <fieldset disabled={pending} className="space-y-3">
          {own && <label className="block">{t("كلمة المرور الحالية", "Current password")}
            <input required name="current" type="password" autoComplete="current-password" className={passwordInput} />
          </label>}
          <label className="block">{t("كلمة المرور الجديدة", "New password")}
            <input required name="password" type="password" minLength={8} autoComplete="new-password" className={passwordInput} />
          </label>
          <label className="block">{t("تأكيد كلمة المرور الجديدة", "Confirm new password")}
            <input required name="confirm" type="password" minLength={8} autoComplete="new-password" className={passwordInput} />
          </label>
          <button className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
            {own ? t("تغيير كلمة المرور", "Change password") : t("تعيين كلمة مرور جديدة", "Set new password")}
          </button>
        </fieldset>
      ) : <p>{t("حساب الموظف غير مرتبط بتسجيل الدخول.", "This employee has no linked sign-in account.")}</p>}
      {notice && <p role={failed ? "alert" : "status"}>{notice}</p>}
    </form>
  );
}

function Account() {
  const { language } = useLanguage();
  const t: Translate = (ar, en) => language === "ar" ? ar : en;
  const [own, setOwn] = useState<Profile | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [employee, setEmployee] = useState<Profile | null>(null);
  const [error, setError] = useState<"account" | "list" | "employee" | "">("");

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const profile = await readProfile(null);
        if (!active) return;
        setOwn(profile);
        if (profile.id === 1 && profile.role?.trim().toLowerCase() === "admin") {
          const result = await supabase.rpc("staff_account_employees");
          if (!active) return;
          if (result.error) setError("list");
          else setEmployees(result.data ?? []);
        }
      } catch {
        if (active) setError("account");
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (selectedId === null) return;
    let active = true;
    void readProfile(selectedId).then(profile => {
      if (active) setEmployee(profile);
    }).catch(() => {
      if (active) setError("employee");
    });
    return () => { active = false; };
  }, [selectedId]);

  const isAdmin = own?.id === 1 && own.role?.trim().toLowerCase() === "admin";
  const selected = selectedId === null ? own : employee;

  return (
    <main dir={language === "ar" ? "rtl" : "ltr"} className="mx-auto w-full min-w-0 max-w-5xl space-y-5 p-4 sm:p-6">
      <header className="flex items-center gap-4">
        <BackButton href={own?.role === "technician" ? "/technician" : "/dashboard"} />
        <h1 className="text-2xl font-bold">{t("إدارة الحساب", "Account settings")}</h1>
      </header>
      {isAdmin && (
        <label className="block max-w-md">
          {t("الحساب", "Account")}
          <select value={selectedId ?? ""} className="block w-full rounded border bg-white p-2"
            onChange={event => {
              setEmployee(null);
              setError("");
              setSelectedId(event.target.value ? Number(event.target.value) : null);
            }}>
            <option value="">{t("حسابي", "My account")}</option>
            {employees.map(item => <option key={item.id} value={item.id}>{item.full_name || item.username}</option>)}
          </select>
        </label>
      )}
      {error && <p role="alert">{t("تعذّر تحميل بيانات الحساب المطلوبة.", "Could not load the requested account details.")}</p>}
      {!selected && !error && <p role="status">{t("جارٍ تحميل الحساب…", "Loading account…")}</p>}
      {selected && (
        <section key={selected.id} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <h2 className="font-semibold md:col-span-2">{selected.full_name || selected.username}</h2>
          <SignatureForm profile={selected} own={selectedId === null} t={t} />
          <PasswordForm profile={selected} own={selectedId === null} t={t} />
        </section>
      )}
    </main>
  );
}

export default function AccountPage() {
  return <ProtectedRoute><Account /></ProtectedRoute>;
}
