"use client";

import { getPreferredBranch, savePreferredBranch } from "@/lib/branchPreference";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BackButton from "@/components/BackButton";
import ProtectedRoute from "@/components/ProtectedRoute";
import { useLanguage } from "@/components/LanguageProvider";
import { getSavedUser } from "@/lib/auth";
import { disablePushDevice, enablePushDevice, readyPushDevice, supportsPush } from "@/lib/notificationDevice";
import { supabase } from "@/lib/supabase";
import { getQualityBranchView, hasQualityBranchView, setQualityBranchView } from "@/lib/qualityBranchView";

const kinds: Record<string, [string, string]> = {
  clients: ["عميل جديد", "New client"],
  projects: ["مشروع جديد", "New project"],
  samples: ["عينة جديدة", "New sample"],
  tests: ["اختبار جديد", "New test"],
  sample_tests: ["اختبار مرتبط بعينة", "Sample test added"],
  test_results: ["نتيجة اختبار جديدة", "New test result"],
  tasks: ["مهمة جديدة", "New task"],
  task_assigned: ["إسناد مهمة", "Task assignment"],
  task_completed: ["مهمة جاهزة للمراجعة الفنية", "Task ready for technical review"],
  task_quality_review: ["مهمة جاهزة لمراجعة الجودة", "Task ready for quality review"],
  task_final_review: ["مهمة جاهزة للاعتماد", "Task ready for final approval"],
  task_approved: ["تم اعتماد المهمة", "Task approved"],
  task_images: ["صور مرفقة بالمهمة", "Task photos added"],
  concrete_tests: ["فحص خرسانة جديد", "New concrete test"],
  concrete_test_results: ["نتائج خرسانة جديدة", "New concrete results"],
  field_density_tests: ["فحص كثافة حقلية جديد", "New field density test"],
  field_density_results: ["نتائج كثافة حقلية جديدة", "New field density results"],
  electrical_density_sheets: ["نموذج كثافة كهربائية جديد", "New electrical density form"],
  financial_claim_created: ["مطالبة مالية جديدة", "New financial claim"],
  financial_claim_updated: ["مطالبة مالية معدّلة بانتظار المراجعة", "Edited financial claim awaiting review"],
  push_test: ["إشعار تجريبي للجهاز", "Device notification test"],
  quotations: ["عرض سعر جديد", "New quotation"],
  quotation_items: ["بنود عرض سعر جديدة", "Quotation lines added"],
  quotation_approved: ["تم اعتماد عرض السعر", "Quotation approved"],
  contracts: ["عقد جديد", "New contract"],
  contract_signing: ["طلب توقيع عقد", "Contract signature requested"],
  contract_status: ["تغيّرت حالة توقيع العقد", "Contract signature status updated"],
  external_test_requests: ["طلب فحص خارجي جديد", "New external test request"],
  external_request_status: ["تغيّرت حالة طلب الفحص الخارجي", "External request status updated"],
  reports: ["تقرير جديد", "New report"],
  report_approvals: ["تقرير أُرسل للمراجعة", "Report sent for review"],
  drilling_ready: ["مهمة جسات جاهزة لإعداد المسودة", "Drilling task ready for drafting"],
  drilling_submitted: ["مسودة جسات جاهزة للمراجعة", "Drilling draft ready for review"],
  drilling_reviewed: ["تمت مراجعة مسودة الجسات", "Drilling draft reviewed"],
  revision_requested: ["معاملة تحتاج استكمالًا", "Changes requested"],
  revision_resubmitted: ["تمت إعادة إرسال المعاملة للمراجعة", "Item resubmitted for review"],
  branch_request_created: ["طلب فرع جديد", "New branch request"],
  branch_request_accountant_approved: ["وافق المحاسب على طلب الفرع", "Accountant approved the branch request"],
  branch_request_updated: ["تغيّرت حالة طلب الفرع", "Branch request status updated"],
  branch_advances: ["طلب عهدة جديد", "New branch advance"],
  advance_edited: ["طلب عهدة معدّل بانتظار توقيعك", "Edited advance awaiting your signature"],
  advance_resigned: ["طلب عهدة معدّل بانتظار مراجعتك", "Edited advance awaiting your review"],
  advance_accounted: ["تمت مراجعة طلب العهدة من المحاسب", "Advance reviewed by accounting"],
  advance_approved: ["تم اعتماد طلب العهدة", "Branch advance approved"],
  branch_expenses: ["مصروف جديد", "New branch expense"],
  branch_bank_expenses: ["مصروف بنكي جديد", "New bank expense"],
  qurayyat_custody: ["حركة جديدة في عهد القريات", "New Qurayyat custody transaction"],
  external_test_direct_payments: ["تم تحصيل طلب فحص خارجي", "External test payment collected"],
  customer_invoices: ["فاتورة جديدة", "New invoice"],
  customer_invoice_payments: ["دفعة فاتورة جديدة", "New invoice payment"],
};

type Notice = {
  id: number;
  branch_id: number;
  kind: string;
  link: string;
  created_at: string;
  read_at: string | null;
};

type BranchCount = { branch_id: number; unread_count: number };

const pageSize = 30;
const publicKey = process.env.NEXT_PUBLIC_RAMZ_VAPID_PUBLIC_KEY;

function Inbox() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const t = (a: string, e: string) => ar ? a : e;
  const router = useRouter();
  const qualityView = hasQualityBranchView(getSavedUser());
  const [branchCounts, setBranchCounts] = useState<BranchCount[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<number | null>(() =>
    getQualityBranchView(getSavedUser()) ?? (Number(getPreferredBranch()) || null));
  const [rows, setRows] = useState<Notice[]>([]);
  const [branches, setBranches] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [readError, setReadError] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState<"checking" | "enabled" | "disabled" | "unsupported">("checking");
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deviceError, setDeviceError] = useState(false);
  const [testResult, setTestResult] = useState<"queued" | "failed" | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const date = new Intl.DateTimeFormat(ar ? "ar-SA" : "en-GB", {
    calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short",
  });

  async function listBranchCounts() {
    const { data, error } = await supabase.rpc("ramz_notification_branch_counts");
    if (error) throw error;
    return (data ?? []) as BranchCount[];
  }

  async function load(branchId: number | null, before?: number) {
    setLoading(true);
    setLoadError(false);
    try {
      let activeBranch = branchId;
      if (before === undefined) {
        const counts = await listBranchCounts();
        setBranchCounts(counts);
        activeBranch ??= counts.find(item => Number(item.unread_count) > 0)?.branch_id ?? counts[0]?.branch_id ?? null;
        setSelectedBranch(activeBranch);
        if (activeBranch === null) {
          setRows([]);
          setMore(false);
          return;
        }
      }
      if (before === undefined) {
        setReadError(false);
        try {
          const { error } = await supabase.rpc("ramz_mark_inbox_read", { p_branch_id: activeBranch });
          if (error) throw error;
          window.dispatchEvent(new Event("ramz:notifications-read"));
          await listBranchCounts().then(setBranchCounts).catch(() => undefined);
        } catch {
          setReadError(true);
        }
      }
      let query = supabase.from("ramz_notifications")
        .select("id, branch_id, kind, link, created_at, read_at").order("id", { ascending: false }).limit(pageSize + 1);
      query = query.eq("branch_id", activeBranch);
      if (before !== undefined) query = query.lt("id", before);
      const { data, error } = await query;
      if (error) throw error;
      const page = (data ?? []) as Notice[];
      setRows(current => before === undefined ? page.slice(0, pageSize) : [...current, ...page.slice(0, pageSize)]);
      setMore(page.length > pageSize);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(selectedBranch);
    let active = true;
    void Promise.resolve(supabase.from("branches").select("id,name")).then(({ data }) => {
      if (active && data) setBranches(Object.fromEntries(data.map(branch => [branch.id, branch.name])));
    }).catch(() => undefined);
    async function checkDevice() {
      if (!supportsPush()) {
        if (active) setDeviceStatus("unsupported");
        return;
      }
      try {
        const subscription = publicKey ? await readyPushDevice(publicKey) : null;
        const result = subscription
          ? await supabase.rpc("ramz_has_push_device", { p_endpoint: subscription.endpoint })
          : null;
        if (active) setDeviceStatus(result?.data === true ? "enabled" : "disabled");
      } catch {
        if (active) setDeviceStatus("disabled");
      }
    }
    void checkDevice();
    return () => { active = false; };
  }, []);

  async function togglePush() {
    if (deviceBusy || !publicKey) return;
    setDeviceBusy(true);
    setDeviceError(false);
    setTestResult(null);
    try {
      if (deviceStatus === "enabled") {
        await disablePushDevice();
        setDeviceStatus("disabled");
      } else {
        await enablePushDevice(publicKey);
        setDeviceStatus("enabled");
      }
    } catch {
      setDeviceError(true);
    } finally {
      setDeviceBusy(false);
    }
  }

  async function testPush() {
    if (deviceBusy || deviceStatus !== "enabled") return;
    setDeviceBusy(true);
    setTestResult(null);
    try {
      const subscription = publicKey ? await readyPushDevice(publicKey) : null;
      if (!subscription) throw new Error("No active subscription");
      const { error } = await supabase.rpc("ramz_send_push_test", { p_endpoint: subscription.endpoint });
      if (error) throw error;
      setTestResult("queued");
    } catch {
      setTestResult("failed");
    } finally {
      setDeviceBusy(false);
    }
  }

  async function open(notice: Notice) {
    if (opening !== null) return;
    setOpening(notice.id);
    try {
      if (!notice.read_at) {
        const { error } = await supabase.rpc("ramz_mark_notice_read", { p_notice_id: notice.id });
        if (!error) window.dispatchEvent(new Event("ramz:notifications-read"));
      }
    } catch {
      // The record link stays available if updating the read receipt fails.
    } finally {
      const revisionLink = (notice.kind === "revision_requested" || notice.kind === "revision_resubmitted")
        && /^\/(?:branch-requests|branch-advances|contracts)\?revision=[1-9]\d*$/.test(notice.link);
      const claimLink = (notice.kind === "financial_claim_created" || notice.kind === "financial_claim_updated")
        && /^\/finance\/claims\?claim=[1-9]\d*$/.test(notice.link);
      if (revisionLink || claimLink || /^\/(?:[a-z0-9-]+\/)*[a-z0-9-]+$/.test(notice.link)) router.push(notice.link);
      else setOpening(null);
    }
  }

  return (
    <main dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-4xl space-y-5 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <BackButton href={getSavedUser()?.role === "technician" ? "/technician" : "/dashboard"} />
        <h1 className="text-2xl font-bold">{t("الإشعارات", "Notifications")}</h1>
        {(qualityView || selectedBranch !== null || branchCounts.length > 0) && <label className="flex items-center gap-2">
          {t("إشعارات الفرع", "Branch notifications")}
          <select className="rounded border p-2" value={selectedBranch ?? ""} disabled={loading}
            onChange={event => {
              const branch = Number(event.target.value);
              if (qualityView) {
                setQualityBranchView(getSavedUser(), branch);
                window.location.reload();
              } else {
                savePreferredBranch(event.target.value);
                setRows([]);
                void load(branch);
              }
            }}>
            {(qualityView ? [1, 4].map(branch_id => ({
              branch_id, unread_count: branchCounts.find(item => item.branch_id === branch_id)?.unread_count ?? 0,
            })) : selectedBranch !== null && !branchCounts.some(item => item.branch_id === selectedBranch)
              ? [{ branch_id: selectedBranch, unread_count: 0 }, ...branchCounts]
              : branchCounts).map(item => (
              <option key={item.branch_id} value={item.branch_id}>
                {branches[item.branch_id] ?? (item.branch_id === 1 ? t("القريات", "Al Qurayyat") : item.branch_id === 4 ? t("سكاكا", "Sakaka") : `${t("فرع", "Branch")} ${item.branch_id}`)}
                {Number(item.unread_count) > 0 ? ` (${item.unread_count})` : ""}
              </option>
            ))}
          </select>
        </label>}
        <button type="button" disabled={loading} onClick={() => void load(selectedBranch)}
          className="ms-auto rounded border px-3 py-2">{t("تحديث", "Refresh")}</button>
      </header>
      <section className="rounded-xl border bg-white p-4">
        <h2 className="font-semibold">{t("إشعارات الجوال", "Device notifications")}</h2>
        {deviceStatus === "unsupported" ? (
          <p>{t("استخدم متصفحًا يدعم الإشعارات. على الآيفون، افتح RamzLIMS من أيقونته على الشاشة الرئيسية.", "On iPhone, open RamzLIMS from its Home Screen icon to enable notifications.")}</p>
        ) : publicKey ? (
          <button type="button" onClick={() => void togglePush()} disabled={deviceBusy || deviceStatus === "checking"}
            className="mt-2 rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50">
            {deviceStatus === "enabled" ? t("إيقاف الإشعارات على هذا الجهاز", "Disable notifications on this device")
              : t("تفعيل الإشعارات على هذا الجهاز", "Enable notifications on this device")}
          </button>
        ) : <p>{t("إشعارات الجوال بانتظار إعداد النشر.", "Device notifications are awaiting deployment configuration.")}</p>}
        {deviceStatus === "enabled" && (
          <button type="button" onClick={() => void testPush()} disabled={deviceBusy}
            className="ms-2 mt-2 rounded border px-3 py-2">
            {t("جرّب إشعارًا على هذا الجهاز", "Test notifications on this device")}
          </button>
        )}
        {testResult === "queued" && <p role="status" className="mt-2">
          {t("الإشعار التجريبي في قائمة الإرسال. انتظر وصول تنبيه الجهاز.", "Test notification queued. Wait for the alert on this device.")}
        </p>}
        {testResult === "failed" && <p role="alert" className="mt-2 text-red-700">
          {t("تعذّر طلب الإشعار التجريبي. حدّث الصفحة وتحقّق من تفعيل هذا الجهاز.", "Could not queue the test. Refresh and check that this device is enabled.")}
        </p>}
        {deviceError && <p role="alert" className="mt-2 text-red-700">{t("تعذّر تغيير إعداد الإشعارات. تحقّق من إذن المتصفح ثم أعد المحاولة.", "Could not change device notifications. Check browser permission and try again.")}</p>}
      </section>
      {readError && <p role="alert" className="text-red-700">{t("تعذّر تصفير عدّاد الإشعارات. اضغطي تحديث للمحاولة مجددًا.", "Could not clear the unread count. Select Refresh to try again.")}</p>}
      {loadError && <p role="alert" className="text-red-700">{t("تعذّر تحميل الإشعارات.", "Could not load notifications.")}</p>}
      {loading && <p role="status">{t("جارٍ تحميل الإشعارات…", "Loading notifications…")}</p>}
      {!loading && !loadError && rows.length === 0 && <p>{t("لا توجد إشعارات.", "No notifications.")}</p>}
      <ul className="space-y-2">
        {rows.map(row => (
          <li key={row.id}>
            <button type="button" onClick={() => void open(row)} disabled={opening !== null}
              className={`w-full rounded-xl border p-4 text-start ${row.read_at ? "bg-white" : "bg-sky-50"}`}>
              <strong>{kinds[row.kind]?.[ar ? 0 : 1] ?? t("إشعار جديد", "New notification")}</strong>
              <span className="mt-1 block text-sm text-slate-600">{branches[row.branch_id] ?? `${t("فرع", "Branch")} ${row.branch_id}`} · {date.format(new Date(row.created_at))}</span>
            </button>
          </li>
        ))}
      </ul>
      {more && <button type="button" disabled={loading} onClick={() => void load(selectedBranch, rows.at(-1)?.id)}
        className="rounded border px-4 py-2">{t("إشعارات أقدم", "Older notifications")}</button>}
    </main>
  );
}

export default function NotificationsPage() {
  return <ProtectedRoute><Inbox /></ProtectedRoute>;
}
