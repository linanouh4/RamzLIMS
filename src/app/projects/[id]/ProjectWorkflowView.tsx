"use client";

import BackButton from "@/components/BackButton";
import { hasSalehKhobarAccess } from "@/lib/branchManagerEdits";
import { useUiText } from "@/lib/uiText";
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { canOpenProjectWorkflows, loadProjectWorkflowScope, workflowPath, type ProjectWorkflowMode } from "@/lib/projectWorkflowAccess";
import ProtectedRoute from "@/components/ProtectedRoute";
import { riyadhDate } from "../../finance/finance-ui";
import { externalPaymentLabels, formatExternalAmount, loadExternalDirectPayments, loadExternalTestPayments, type ExternalPayment } from "@/lib/externalTestPayments";
import { supabase } from "@/lib/supabase";
import { deleteAssignedTask } from "@/lib/deleteAssignedTask";
import { getSavedUser } from "@/lib/auth";
import ExternalTestRequestForm, { RequestFields, requestFields, reviewFields, approvalFields, toDraft, toPayload, validateReview, printExternalForm, type RequestDraft } from "@/components/ExternalTestRequestForm";
import { permissions } from "@/lib/permissions";
import { supplementaryFieldTests } from "@/lib/fieldTaskTypes";
import { soilTaskType, soilTestingName, soilTests } from "@/lib/soilTesting";
import { drillingService, externalTestMethods, externalTestOptions, otherTest, sampleCategories, type ExternalCatalogTest } from "@/lib/externalTestOptions";

const approvalBucket = "ramz-external-approval";
const approvalFileTypes: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
  "application/pdf": "pdf", "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

type TaskEdit = {
  id: number;
  task_name: string | null;
  task_description: string | null;
  priority: string | null;
  technician_id: number | null;
  started: boolean;
};

type RequestEdit = { id: number; updated_at: string | null; sampleCode: string };

export default function ProjectWorkflowView({ mode = "project" }: { mode?: "project" | ProjectWorkflowMode }) {
  const ui = useUiText();
  const { language } = useLanguage();
  const t = (a: string, e: string) => language === "ar" ? a : e;
  const params = useParams();
  const router = useRouter();

  const id = params.id as string;
  const openedIntent = useRef("");

  const [project, setProject] = useState<any>(null);
  const [client, setClient] = useState<any>(null);
  const [samples, setSamples] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [externalRequests, setExternalRequests] = useState<any[]>([]);
  const [externalPayments, setExternalPayments] = useState<ExternalPayment[]>([]);
  const [directPayments, setDirectPayments] = useState<Record<number, number>>({});
  const [externalCollection, setExternalCollection] = useState<{ payment: ExternalPayment; directPaid: number } | null>(null);
  const [collecting, setCollecting] = useState(false);

  const [loading, setLoading] = useState(true);
  const [savingRequest, setSavingRequest] = useState(false);
  const [approvingTechnicalManager, setApprovingTechnicalManager] = useState<number | null>(null);
  const [approvingLabManager, setApprovingLabManager] = useState<
    number | null
  >(null);
  const [deletingTasks, setDeletingTasks] = useState(false);

  const [showTaskModal, setShowTaskModal] = useState(false);
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [taskEdit, setTaskEdit] = useState<TaskEdit | null>(null);
  const [requestEdit, setRequestEdit] = useState<RequestEdit | null>(null);

  const [loadedTechnicians, setTechnicians] = useState<{ id: number; full_name: string; branch_id: number }[]>([]);
  const technicians = loadedTechnicians.filter(technician => Number(technician.branch_id) === Number(project?.branch_id));

  const [technicianId, setTechnicianId] = useState("");
  const [taskName, setTaskName] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [priority, setPriority] = useState("عادي");
  const [testType, setTestType] = useState("");
  const [soilTaskMethod, setSoilTaskMethod] = useState("");

  // =========================
  // Optional link to a specific test on a project sample.
  const [linkTaskId, setLinkTaskId] = useState<number | null>(null);
  const [sampleTestId, setSampleTestId] = useState("");
  const [choices, setChoices] = useState<{ id: string; label: string }[]>([]);
  const [choiceMessage, setChoiceMessage] = useState("");
  const [savingTask, setSavingTask] = useState(false);

  useEffect(() => {
    if ((!showTaskModal || taskEdit) && linkTaskId === null) return;
    let active = true;
    setSampleTestId("");
    setChoices([]);
    setChoiceMessage("جارٍ تحميل فحوصات المشروع...");
    async function loadChoices() {
      const samplesResponse = await supabase.from("samples")
        .select("id,sample_number").eq("project_id", Number(id));
      if (samplesResponse.error) throw samplesResponse.error;
      const projectSamples = samplesResponse.data || [];
      if (!projectSamples.length) return [];
      const rows = await supabase.from("sample_tests").select("id,sample_id,test_id")
        .in("sample_id", projectSamples.map(s => s.id)).order("id");
      if (rows.error) throw rows.error;
      if (!rows.data?.length) return [];
      const names = await supabase.from("tests").select("id,test_name")
        .in("id", Array.from(new Set(rows.data.map(r => r.test_id))));
      if (names.error) throw names.error;
      return rows.data.map(r => ({
        id: String(r.id),
        label: ui("عينة ") + (projectSamples.find(s => s.id === r.sample_id)?.sample_number || r.sample_id)
          + " — " + (names.data?.find(t => t.id === r.test_id)?.test_name || ui("فحص ") + r.test_id)
          + " (#" + r.id + ")",
      }));
    }
    loadChoices().then(items => {
      if (!active) return;
      setChoices(items);
      setChoiceMessage(items.length ? "" : "لا توجد فحوصات عينات متاحة لهذا المشروع.");
    }).catch(() => {
      if (active) setChoiceMessage("تعذّر تحميل فحوصات المشروع. يرجى إعادة فتح النافذة للمحاولة.");
    });
    return () => { active = false; };
  }, [id, showTaskModal, taskEdit, linkTaskId, ui]);

  const sampleTestPicker = (
    <div className="mb-4">
      <label className="block mb-2" htmlFor="task-sample-test">{ui("فحص العينة")}</label>
      <select id="task-sample-test" className="w-full border rounded-lg p-3"
        value={sampleTestId} onChange={e => setSampleTestId(e.target.value)}>
        <option value="">{linkTaskId === null ? ui("ربط الفحص لاحقًا") : ui("اختيار فحص العينة")}</option>
        {choices.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
      {choiceMessage && <p className="mt-1 text-sm">{ui(choiceMessage)}</p>}
    </div>
  );

  // CURRENT USER
  // =========================

  const currentUser = getSavedUser() as
    | {
        id: number;
        username: string;
        full_name: string;
        role: string;
        branch_id?: number | null;
        signature?: string | null;
      }
    | null;

  const userRole = currentUser?.role;
  // Existing roles that reach the project through another feature retain the original view.
  const separateWorkflows = mode === "project" && canOpenProjectWorkflows(userRole);
  const showRequests = mode === "external" || (mode === "project" && !separateWorkflows);
  const showTasks = mode === "tasks" || (mode === "project" && !separateWorkflows);

  const userPermissions =
    userRole && userRole in permissions
      ? permissions[userRole as keyof typeof permissions]
      : null;

  const isAdmin = userRole === "admin";
  const khobarReadOnly = mode === "external" && hasSalehKhobarAccess(currentUser) && Number(project?.branch_id) === 3;

  const canCreateContract = !khobarReadOnly && (userRole === "technical_manager" || userPermissions?.createContract === true);

  const canAssignTask =
    userPermissions?.assignTask === true;

  const isLabManager = Number(currentUser?.id) === 1 && currentUser?.role === "admin";
  const isQurayyatTechnicalManager = userRole === "technical_manager" && Number(currentUser?.branch_id) === 1;
  const canRegisterPayment = !khobarReadOnly && (isLabManager || userRole === "accountant" || userRole === "branch_manager" || isQurayyatTechnicalManager);
  const canEditExternalRequest = isAdmin || (isQurayyatTechnicalManager && Number(project?.branch_id) === 1);

  // =========================
  // EXTERNAL TEST REQUEST
  // =========================

  const [orderNo, setOrderNo] = useState("");

  const [requestDate, setRequestDate] = useState(
    new Date().toISOString().split("T")[0]
  );
  const [requestContactPerson, setRequestContactPerson] =
    useState("");

  const [requestTelephone, setRequestTelephone] =
    useState("");

  const [sampleKind, setSampleKind] = useState("");
  const [sampleQuantity, setSampleQuantity] = useState("");
  const [requestedTest, setRequestedTest] = useState("");
  const [customRequestedTest, setCustomRequestedTest] = useState(false);
  const requestBranch = Number(project?.branch_id);
  const canSelectDrilling = [2, 3].includes(requestBranch) && (!sampleKind || sampleKind === "تربة");
  const isDrillingRequest = !customRequestedTest && requestedTest === drillingService;

  const [externalTests, setExternalTests] = useState<ExternalCatalogTest[]>([]);
  const [externalTestsMessage, setExternalTestsMessage] = useState("");
  const availableExternalTests = externalTestOptions(sampleKind, externalTests);

  useEffect(() => {
    if (!showRequestModal || !Number.isSafeInteger(requestBranch) || requestBranch <= 0) return;

    let active = true;
    setExternalTests([]);
    setExternalTestsMessage("جارٍ تحميل الاختبارات...");

    void (async () => {
      try {
        const { data, error } = await supabase
          .from("tests")
          .select("test_name,category,standard,branch_id")
          .or(`branch_id.is.null,branch_id.eq.${requestBranch}`)
          .order("branch_id", { ascending: false, nullsFirst: false })
          .order("test_name");

        if (!active) return;
        if (error) throw error;

        setExternalTests(data ?? []);
        setExternalTestsMessage("");
      } catch {
        if (active) setExternalTestsMessage("تعذّر تحميل الاختبارات. يرجى إغلاق النموذج وفتحه مجددًا.");
      }
    })();

    return () => { active = false; };
  }, [showRequestModal, requestBranch]);
  const [testMethod, setTestMethod] = useState("");
  const requestedMethods = customRequestedTest ? [] : externalTestMethods(requestedTest, externalTests);
  const standardOptions = [...new Set([
    ...requestedMethods,
    ...(sampleKind === "تربة" ? soilTests.map(test => test.method) : []),
    "ASTM C39", "ASTM C805", "ASTM D1556", "ASTM D1557", "ASTM D1883", "ASTM D2216", "ASTM D7830", "AASHTO T 191",
  ])];
  const [paymentMethod, setPaymentMethod] = useState("");
  const [requestExtras, setRequestExtras] = useState<RequestDraft>({});
  const [creationReview, setCreationReview] = useState<RequestDraft>({});
  const [reviewRequest, setReviewRequest] = useState<any>(null);
  const [reviewDraft, setReviewDraft] = useState<RequestDraft>({});
  const [decisionRequest, setDecisionRequest] = useState<any>(null);
  const [executionDecision, setExecutionDecision] = useState("");
  const [consentRequest, setConsentRequest] = useState<any>(null);
  const [consentDraft, setConsentDraft] = useState<RequestDraft>({});
  const [consentName, setConsentName] = useState("");
  const [savingConsent, setSavingConsent] = useState(false);
  const [consentFile, setConsentFile] = useState<File | null>(null);

  // =========================
  // LOAD
  // =========================

  useEffect(() => {
    if (id) {
      loadProject();
    }
  }, [id]);

  // =========================
  // CONTRACT STATUS
  // =========================

  const approvedCustomerContract = externalRequests.find(
    (request) =>
      request.customer_approval_status === "Approved"
  );

  const hasApprovedCustomerContract =
    !!approvedCustomerContract;

  // =========================
  // SAVE TASK
  // =========================

  function openTaskEditor(task: any) {
    setTaskEdit({
      id: task.id,
      task_name: task.task_name,
      task_description: task.task_description,
      priority: task.priority,
      technician_id: task.technician_id,
      started: Boolean(task.arrival_time || task.started_at || task.completed_at
        || (task.status && task.status !== "بانتظار البدء")),
    });
    setTechnicianId(String(task.technician_id ?? ""));
    setTaskName(task.task_name ?? "");
    setTaskDescription(task.task_description ?? "");
    setPriority(task.priority ?? "عادي");
    setShowTaskModal(true);
  }

  function closeTaskModal() {
    setShowTaskModal(false);
    setTaskEdit(null);
    setTechnicianId("");
    setTaskName("");
    setTaskDescription("");
    setPriority("عادي");
    setTestType("");
    setSoilTaskMethod("");
  }

  async function saveTask() {
    if (savingTask) return;
    if (taskEdit) {
      if (!isAdmin || !taskName.trim()) {
        alert(ui("الرجاء إدخال اسم المهمة"));
        return;
      }
      setSavingTask(true);
      try {
        const { id: taskId, started, ...expected } = taskEdit;
        const { data, error } = await supabase.rpc("admin_update_assigned_task", {
          p_task_id: taskId,
          p_expected: expected,
          p_changes: {
            task_name: taskName.trim(),
            task_description: taskDescription.trim() || null,
            priority,
            technician_id: started || !technicianId ? expected.technician_id : Number(technicianId),
          },
        });
        if (error) throw error;
        if (data !== true) throw new Error(ui("المهمة غير موجودة. يرجى تحديث قائمة المهام."));
        closeTaskModal();
        await loadTasks();
      } catch (error: any) {
        alert(error?.message || ui("تعذر تأكيد حفظ المهمة. يرجى تحديث القائمة قبل إعادة المحاولة."));
      } finally {
        setSavingTask(false);
      }
      return;
    }
    if (!canAssignTask) {
      alert(ui("ليس لديك صلاحية إسناد المهام."));
      return;
    }

    if (!hasApprovedCustomerContract) {
      alert(
        ui("لا يمكن إسناد المهمة قبل إنشاء عقد العميل واعتماده من العميل.")
      );
      return;
    }

    if (!technicians.some(technician => String(technician.id) === technicianId)) {
      alert(ui("يرجى اختيار فني تابع لفرع المشروع."));
      return;
    }

    if (!taskName.trim()) {
      alert(ui("الرجاء إدخال اسم المهمة"));
      return;
    }

    if (!testType) {
      alert(ui("الرجاء اختيار نوع الفحص"));
      return;
    }

    setSavingTask(true);
    try {
    const { error } = await supabase.from("tasks").insert([
      {
        project_id: Number(id),
        technician_id: Number(technicianId),
        sample_test_id: testType !== "soil-drilling" && sampleTestId ? Number(sampleTestId) : null,
        task_name: taskName,
        task_description: testType === soilTaskType
          ? [soilTaskMethod, taskDescription.trim()].filter(Boolean).join("\n")
          : taskDescription,
        priority,
        test_type: testType,
        is_test: false,
      },
    ]);

    if (error) {
      console.error("SAVE TASK ERROR:", error);
      alert(error.message);
      return;
    }

    alert(ui("تم إسناد المهمة بنجاح"));

    closeTaskModal();

    await loadTasks();
    } catch {
      alert(ui("تعذر تأكيد حفظ المهمة. يرجى تحديث القائمة قبل إعادة المحاولة."));
    } finally {
      setSavingTask(false);
    }
  }

  async function linkExistingTask() {
    if (savingTask || !canAssignTask || !linkTaskId || !sampleTestId) return;
    setSavingTask(true);
    try {
      const { data, error } = await supabase.from("tasks")
        .update({ sample_test_id: Number(sampleTestId) })
        .eq("id", linkTaskId).eq("project_id", Number(id))
        .is("sample_test_id", null).select("id").maybeSingle();
      if (error) throw error;
      if (!data) {
        alert(ui("تعذّر الربط. يرجى التحقق من الصلاحية وتحديث قائمة المهام."));
        return;
      }
      setLinkTaskId(null);
      await loadTasks();
    } catch {
      alert(ui("تعذّر تأكيد ربط الفحص. يرجى تحديث قائمة المهام."));
    } finally {
      setSavingTask(false);
    }
  }

  // =========================
  // GENERATE UNIQUE REQUEST NO
  // =========================

  function generateRequestNumber() {
    const year = new Date().getFullYear();

    const timestamp = Date.now()
      .toString()
      .slice(-8);

    const random = Math.floor(
      100 + Math.random() * 900
    );

    return `ETR-${year}-${timestamp}${random}`;
  }

  // =========================
  // GENERATE APPROVAL TOKEN
  // =========================

  function generateApprovalToken() {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }

    return `${Date.now()}-${Math.random()
      .toString(36)
      .substring(2, 15)}`;
  }

  // =========================
  // SAVE CLIENT CONTRACT
  // =========================

  function openRequestEditor(request: any) {
    if (!canEditExternalRequest) return;
    setRequestEdit({ id: request.id, updated_at: request.updated_at, sampleCode: request.sample_code ?? "" });
    setOrderNo(request.order_no ?? "");
    setRequestDate(request.request_date ?? "");
    setRequestContactPerson(request.contact_person ?? "");
    setRequestTelephone(request.telephone ?? "");
    setSampleKind(request.sample_kind ?? "");
    setSampleQuantity(String(request.quantity ?? ""));
    setRequestedTest(request.requested_test ?? "");
    setCustomRequestedTest(false);
    setTestMethod(request.test_method ?? "");
    setPaymentMethod(request.payment_method ?? "");
    setRequestExtras(toDraft(request, requestFields));
    setShowRequestModal(true);
  }

  async function deleteExternalRequest(request: any) {
    if (!isAdmin || savingRequest || !window.confirm(
      ui("حذف طلب الفحص نهائيًا وإيقاف رابط الموافقة؟") + "\n" + request.request_no
    )) return;
    setSavingRequest(true);
    try {
      const { data, error } = await supabase.rpc("admin_manage_external_test_request", {
        p_request_id: request.id,
        p_expected_updated_at: request.updated_at,
        p_delete: true,
        p_changes: null,
      });
      if (error) throw error;
      if (data !== true) throw new Error(ui("طلب الفحص غير موجود. يرجى تحديث الصفحة."));
      await loadExternalRequests();
    } catch (error: any) {
      alert(error?.message || ui("تعذّر حذف طلب الفحص."));
    } finally {
      setSavingRequest(false);
    }
  }

 async function saveExternalRequest() {
  if (savingRequest) return;
  if (requestEdit ? !canEditExternalRequest : !canCreateContract) {
    alert(ui("ليس لديك صلاحية إنشاء عقد العميل."));
    return;
  }

  if (!requestedTest.trim()) {
    alert(ui("الرجاء إدخال الاختبار المطلوب"));
    return;
  }

  if (!isDrillingRequest && requestedTest.trim() === drillingService) {
    alert(ui("يمكن اختيار جسات تربة من قائمة الخدمات إذا كانت متاحة لهذا الفرع."));
    return;
  }

  if (!isDrillingRequest && !sampleKind.trim()) {
    alert(ui("الرجاء إدخال نوع العينة"));
    return;
  }

  if (!isDrillingRequest && sampleQuantity && (!Number.isInteger(Number(sampleQuantity)) || Number(sampleQuantity) < 1)) {
    alert(ui("عدد العينات يجب أن يكون عددًا صحيحًا موجبًا."));
    return;
  }
  const price = requestExtras.price_sar?.trim();
  if (price && !/^(?:\d{1,9}(?:\.\d{1,2})?|\.\d{1,2})$/.test(price)) {
    alert(ui("يرجى إدخال سعر إجمالي صالح بمنزلتين عشريتين كحد أقصى."));
    return;
  }
  if (requestEdit) {
    if (!requestDate) { alert(ui("يرجى تحديد تاريخ الطلب.")); return; }
    if (!window.confirm(ui("إذا تغيّرت بيانات الطلب، ستُلغى الموافقات السابقة ويصدر رابط جديد للعميل. متابعة؟"))) return;
    setSavingRequest(true);
    try {
      const { data, error } = await supabase.rpc("admin_manage_external_test_request", {
        p_request_id: requestEdit.id,
        p_expected_updated_at: requestEdit.updated_at,
        p_delete: false,
        p_changes: {
          ...toPayload(requestExtras, requestFields),
          ...(isDrillingRequest ? { sample_type: null, sample_receiving_date: null, sample_quantity_or_weight: null } : {}),
          order_no: orderNo.trim() || null,
          request_date: requestDate,
          contact_person: requestContactPerson.trim() || null,
          telephone: requestTelephone.trim() || null,
          sample_kind: isDrillingRequest ? "تربة" : sampleKind.trim(),
          quantity: !isDrillingRequest && sampleQuantity ? Number(sampleQuantity) : null,
          requested_test: requestedTest.trim(),
          test_method: isDrillingRequest ? null : testMethod.trim() || null,
          payment_method: paymentMethod || null,
        },
      });
      if (error) throw error;
      if (data !== true) throw new Error(ui("طلب الفحص غير موجود. يرجى تحديث الصفحة."));
      setShowRequestModal(false);
      setRequestEdit(null);
      await loadExternalRequests();
    } catch (error: any) {
      alert(error?.message || ui("تعذّر حفظ طلب الفحص."));
    } finally {
      setSavingRequest(false);
    }
    return;
  }

  setSavingRequest(true);

  try {
    // ==========================================
    // جلب أحدث بيانات المشروع
    // ==========================================

    const {
      data: freshProject,
      error: freshProjectError,
    } = await supabase
      .from("projects")
      .select("id, project_name, client_id")
      .eq("id", Number(id))
      .single();

    if (freshProjectError || !freshProject) {
      console.error(
        "FRESH PROJECT ERROR:",
        freshProjectError
      );

      alert(
        ui("تعذر تحميل المشروع من قاعدة البيانات.\n\n") +
          (freshProjectError?.message || ui("المشروع غير موجود"))
      );

      return;
    }

    console.log("FRESH PROJECT:", freshProject);

    // ==========================================
    // التأكد أن المشروع مرتبط بعميل
    // ==========================================

    if (
      freshProject.client_id === null ||
      freshProject.client_id === undefined
    ) {
      alert(
        ui("هذا المشروع غير مرتبط بعميل.\n\n") +
          ui("يرجى ربط المشروع بعميل أولًا.")
      );

      return;
    }

    // ==========================================
    // Client ID يؤخذ تلقائيًا من المشروع
    // ==========================================

    const clientId = Number(freshProject.client_id);

    console.log("CLIENT ID FROM PROJECT:", clientId);

    // ==========================================
    // جلب العميل المرتبط بالمشروع
    // ==========================================

    const {
      data: freshClient,
      error: freshClientError,
    } = await supabase
      .from("clients")
      .select("*")
      .eq("id", clientId)
      .single();

    if (freshClientError || !freshClient) {
      console.error(
        "FRESH CLIENT ERROR:",
        freshClientError
      );

      alert(
        ui("المشروع مرتبط بالعميل رقم ") +
          clientId +
          ui(" لكن تعذر تحميل بيانات العميل.\n\n") +
          (freshClientError?.message || ui("العميل غير موجود"))
      );

      return;
    }

    console.log("FRESH CLIENT:", freshClient);

    // ==========================================
    // إنشاء رقم العقد والتوكن
    // ==========================================

    const requestNo = generateRequestNumber();
    const approvalToken = generateApprovalToken();

    // ==========================================
    // حفظ العقد
    // ==========================================

    const {
      data,
      error,
    } = await supabase
      .from("external_test_requests")
      .insert([
        {
          project_id: Number(freshProject.id),

          // Client ID الحقيقي من المشروع
          client_id: clientId,

          request_no: requestNo,

          approval_token: approvalToken,

          order_no: orderNo || null,

          request_date: requestDate,

          contact_person:
            requestContactPerson ||
            freshClient.contact_person ||
            null,

          telephone:
            requestTelephone ||
            freshClient.phone ||
            null,

          ...toPayload(requestExtras, requestFields),
          ...(isDrillingRequest ? { sample_type: null, sample_receiving_date: null, sample_quantity_or_weight: null } : {}),
          project_name: freshProject.project_name || null,
          sample_kind: isDrillingRequest ? "تربة" : sampleKind,

          quantity: !isDrillingRequest && sampleQuantity ? Number(sampleQuantity)
            : null,

          requested_test: requestedTest.trim(),

          test_method: isDrillingRequest ? null : testMethod || null,

          payment_method: paymentMethod || null,

          status: "Draft",

          technical_review_status: "Pending",

          technical_review_notes: null,

          customer_name:
            freshClient.client_name ||
            "العميل المرتبط بالمشروع",

          customer_approval_status: "Pending",

          customer_approved_by: null,

          customer_approved_at: null,

          customer_signature: null,

          lab_manager_approval_status: "Pending",

          lab_manager_approved_by: null,

          lab_manager_approved_at: null,

          lab_manager_signature: null,

          lab_manager_approved_by_name: null,
        },
      ])
      .select()
      .single();

    if (error) {
      console.error(
        "SAVE CLIENT CONTRACT ERROR:",
        error
      );

      alert(
        ui("حدث خطأ أثناء حفظ عقد العميل:\n\n") +
          `Code: ${error.code || "-"}\n` +
          `Message: ${error.message || "-"}\n` +
          `Details: ${error.details || "-"}\n` +
          `Hint: ${error.hint || "-"}`
      );

      return;
    }

    console.log(
      "CLIENT CONTRACT CREATED:",
      data
    );

    alert(
      ui("تم إنشاء طلب الفحص بنجاح") + "\n\n" +
        ui("رقم العقد") + ": " + (data?.request_no || requestNo) + "\n\n" +
        ui("تم إصدار رابط موافقة العميل.")
    );

    if (currentUser?.role === "technical_manager" && data) {
      setReviewRequest(data);
      setReviewDraft({ ...toDraft(data, reviewFields), ...creationReview });
    }
    resetExternalRequestForm();

    setShowRequestModal(false);

    await loadExternalRequests();

  } catch (error: any) {
    console.error(
      "UNEXPECTED CLIENT CONTRACT ERROR:",
      error
    );

    alert(
      ui("حدث خطأ غير متوقع:\n\n") +
        (error?.message || ui("خطأ غير معروف"))
    );

  } finally {
    setSavingRequest(false);
  }
}

  // =========================
  // RESET FORM
  // =========================

  function resetExternalRequestForm() {
    setOrderNo("");

    setRequestDate(
      new Date().toISOString().split("T")[0]
    );

    setRequestContactPerson(
      client?.contact_person || ""
    );

    setRequestTelephone(
      client?.phone || ""
    );

    setSampleKind("");
    setSampleQuantity("");
    setRequestedTest("");
    setCustomRequestedTest(false);
    setTestMethod("");
    setPaymentMethod("");
    setRequestExtras({});
    setCreationReview({});
  }

  
  // TECHNICAL MANAGER REVIEW
  async function approveTechnicalManager(request: any, draft: RequestDraft) {
    if (khobarReadOnly || approvingTechnicalManager !== null) return;
    const validation = validateReview(draft, ui);
    if (validation) { alert(validation); return; }
    if (currentUser?.role !== "technical_manager") {
      alert(ui("هذه الصلاحية مخصصة للمدير الفني."));
      return;
    }

    if (!currentUser?.id || request.technical_review_status === "Approved") {
      alert(ui("تعذر إتمام المراجعة أو أن الطلب معتمد فنيًا مسبقًا."));
      return;
    }

    if (!window.confirm(ui("هل تؤكد المراجعة الفنية للطلب") + " " + request.request_no + ui("؟"))) {
      return;
    }

    setApprovingTechnicalManager(request.id);

    try {
      // جلب بيانات المدير الفني الحالية من قاعدة البيانات
      const { data: reviewer, error: reviewerError } = await supabase
        .from("users")
        .select("id, full_name, username, signature")
        .eq("id", Number(currentUser.id))
        .single();

      if (reviewerError) throw reviewerError;

      if (!reviewer) {
        throw new Error(ui("تعذر العثور على بيانات المدير الفني."));
      }

      const reviewerName =
        reviewer.full_name || reviewer.username || "المدير الفني";

      if (!reviewer.signature) {
        alert(ui("لا يوجد توقيع محفوظ لهذا المستخدم. يجب إضافة التوقيع من صفحة الموظفين أولًا."));
        return;
      }

      // التحقق من حالة الطلب الحالية
      const { data: latest, error: readError } = await supabase
        .from("external_test_requests")
        .select("technical_review_status, lab_manager_approval_status")
        .eq("id", request.id)
        .single();

      if (readError) throw readError;

      if (latest.lab_manager_approval_status === "Approved") {
        throw new Error(ui("الطلب معتمد من مدير المختبر ولا يمكن تغيير مراجعته الفنية."));
      }
      if (latest.technical_review_status === "Approved") {
        alert(ui("تم اعتماد الطلب فنيًا مسبقًا."));
        await loadExternalRequests();
        return;
      }

      // حفظ الاعتماد الفني والاسم والتوقيع
      const { data: updatedRequest, error: updateError } = await supabase
        .from("external_test_requests")
        .update({
          ...toPayload(draft, reviewFields),
          technical_review_status: draft.technical_review_decision === "رفض" ? "Rejected" : "Approved",
          reviewed_by: Number(reviewer.id),
          reviewed_at: new Date().toISOString(),
          technical_reviewed_by_name: reviewerName,
          technical_manager_signature: reviewer.signature,
          status: draft.technical_review_decision === "رفض" ? "Rejected" : "Pending",
        })
        .eq("id", request.id)
        .neq("technical_review_status", "Approved")
        .neq("lab_manager_approval_status", "Approved")
        .select("id");

      if (updateError) throw updateError;

      if (!updatedRequest || updatedRequest.length === 0) {
        throw new Error(ui("لم يُحفظ الاعتماد؛ ربما اعتمد مستخدم آخر الطلب."));
      }

      setReviewRequest(null);
      alert(ui("تم حفظ نتيجة المراجعة الفنية والاسم والتوقيع."));
      await loadExternalRequests();
    } catch (error: any) {
      console.error("TECHNICAL REVIEW ERROR:", error);
      alert(
        ui("تعذرت المراجعة الفنية: ") +
          (error?.message || ui("خطأ غير معروف"))
      );
    } finally {
      setApprovingTechnicalManager(null);
    }
  }


  // APPROVE LAB MANAGER
  async function approveLabManager(request: any) {
    if (approvingLabManager !== null) return;
    if (!isLabManager || !currentUser?.id) { alert(ui("هذه الصلاحية مخصصة لمدير المختبر.")); return; }
    if (!["مقبول للتنفيذ", "مرفوض", "معلق حتى استكمال بيانات"].includes(executionDecision)) {
      alert(ui("يرجى اختيار قرار التنفيذ.")); return;
    }
    if (request.lab_manager_approval_status === "Approved") {
      alert(ui("الطلب معتمد مسبقًا.")); return;
    }
    if (executionDecision === "مقبول للتنفيذ" && request.technical_review_status !== "Approved") {
      alert(ui("يلزم قبول المراجعة الفنية قبل قبول الطلب للتنفيذ.")); return;
    }
    if (executionDecision === "مقبول للتنفيذ" && request.customer_approval_status !== "Approved") {
      alert(ui("يلزم تسجيل موافقة العميل قبل قبول الطلب للتنفيذ.")); return;
    }
    if (!window.confirm(ui("هل تؤكد تسجيل القرار: ") + ui(executionDecision) + ui("؟"))) return;
    setApprovingLabManager(request.id);
    try {
      const { data: manager, error: profileError } = await supabase.from("users")
        .select("id,full_name,username,signature").eq("id", Number(currentUser.id)).single();
      if (profileError) throw profileError;
      if (!manager?.signature) throw new Error(ui("يلزم توقيع محفوظ لمدير المختبر."));
      const accepted = executionDecision === "مقبول للتنفيذ";
      const rejected = executionDecision === "مرفوض";
      let query = supabase.from("external_test_requests").update({
        execution_decision: executionDecision,
        lab_manager_approval_status: accepted ? "Approved" : rejected ? "Rejected" : "Pending",
        lab_manager_approved_by: Number(manager.id),
        lab_manager_approved_at: new Date().toISOString(),
        lab_manager_signature: manager.signature,
        lab_manager_approved_by_name: manager.full_name || manager.username,
        status: accepted ? "Approved" : rejected ? "Rejected" : "Pending",
      }).eq("id", request.id).neq("lab_manager_approval_status", "Approved");
      if (accepted) query = query.eq("technical_review_status", "Approved").eq("customer_approval_status", "Approved");
      const { data, error } = await query.select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(ui("لم يحفظ القرار. ربما تغيرت حالة الطلب. يرجى تحديث الصفحة."));
      setDecisionRequest(null);
      await loadExternalRequests();
      alert(ui("تم حفظ قرار مدير المختبر."));
    } catch (error: any) {
      alert(ui("تعذر حفظ القرار: ") + (error?.message || ui("خطأ غير معروف")));
    } finally { setApprovingLabManager(null); }
  }

  async function saveDocumentedConsent() {
    if (!canCreateContract || !consentRequest || savingConsent) return;
    if (!["واتساب/بريد موثق", "أمر شراء"].includes(consentDraft.customer_approval_method) ||
        (!consentDraft.customer_approval_evidence?.trim() && !consentFile) || !consentName.trim()) {
      alert(ui("يلزم اسم ممثل العميل وطريقة الموافقة ومرجعها أو مرفق يثبتها."));
      return;
    }
    const extension = consentFile ? approvalFileTypes[consentFile.type] : undefined;
    if (consentFile && (!extension || !consentFile.size || consentFile.size > 10485760)) {
      alert(ui("يرجى اختيار صورة أو ملف PDF أو Word بحجم لا يتجاوز 10 ميغابايت."));
      return;
    }

    setSavingConsent(true);
    let uploadedPath: string | null = null;
    let approvalSaved = false;
    try {
      if (consentFile && extension) {
        const { data: session, error } = await supabase.auth.getUser();
        if (error || !session.user) throw error ?? new Error(ui("تعذّر التحقق من حساب الموظف."));
        const path = `${consentRequest.id}/${session.user.id}/${crypto.randomUUID()}.${extension}`;
        const result = await supabase.storage.from(approvalBucket)
          .upload(path, consentFile, { contentType: consentFile.type, upsert: false });
        if (result.error) throw result.error;
        uploadedPath = path;
      }

      const { data, error } = await supabase.from("external_test_requests").update({
        ...toPayload(consentDraft, approvalFields),
        customer_approval_attachment_path: uploadedPath,
        customer_approval_status: "Approved", customer_approved_by: consentName.trim(),
        customer_approved_at: new Date().toISOString(),
        status: consentRequest.technical_review_status === "Rejected" || consentRequest.lab_manager_approval_status === "Rejected" ? "Rejected" : "Customer Approved",
      }).eq("id", consentRequest.id).eq("updated_at", consentRequest.updated_at).eq("customer_approval_status", "Pending")
        .neq("lab_manager_approval_status", "Approved").select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(ui("تغيرت حالة الطلب أو تعذر حفظ الموافقة."));
      approvalSaved = true;
      setConsentRequest(null);
      setConsentFile(null);
      await loadExternalRequests();
      alert(ui("تم تسجيل موافقة العميل."));
    } catch (error: any) {
      if (uploadedPath && !approvalSaved) {
        await supabase.storage.from(approvalBucket).remove([uploadedPath]).catch(() => undefined);
      }
      alert(error?.message || ui("تعذر حفظ الموافقة."));
    } finally { setSavingConsent(false); }
  }

  async function downloadConsentEvidence(request: { id: number; customer_approval_attachment_path: string }) {
    try {
      const path = request.customer_approval_attachment_path;
      const { data, error } = await supabase.storage.from(approvalBucket).download(path);
      if (error) throw error;
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `customer-approval-${request.id}.${path.split(".").pop()}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      alert(ui("تعذّر تنزيل مرفق الموافقة."));
    }
  }
  // =========================
  // LOAD PROJECT
  // =========================

async function loadProject() {
  setLoading(true);

  try {
    // =========================
    // LOAD PROJECT
    // =========================

    let query = supabase.from("projects").select("*").eq("id", Number(id));
    let salehExternal = false;
    if (mode !== "project") {
      const scope = await loadProjectWorkflowScope(mode);
      salehExternal = scope.salehExternal;
      if (salehExternal) query = query.in("branch_id", [1, 3]);
      else if (scope.role !== "admin" && !scope.centralAccountant) query = query.eq("branch_id", scope.branch_id);
    } else if (hasSalehKhobarAccess(currentUser)) {
      // Extra project rows exist only to open external requests, not the Projects area.
      query = query.eq("branch_id", 1);
    }
    const { data: projectData, error: projectError } = await query.maybeSingle();

    if (projectError) {
      console.error("PROJECT LOAD ERROR:", projectError);

      alert(
        ui("حدث خطأ أثناء تحميل المشروع:\n\n") +
          `Code: ${projectError.code || "-"}\n` +
          `Message: ${projectError.message || "-"}\n` +
          `Details: ${projectError.details || "-"}\n` +
          `Hint: ${projectError.hint || "-"}`
      );

      setProject(null);
      return;
    }

    if (!projectData) {
      console.warn("لم يتم العثور على المشروع:", id);

      alert(ui("لم يتم العثور على بيانات المشروع."));

      setProject(null);
      return;
    }

    console.log("PROJECT FOUND:", projectData);

    // =========================
    // LOAD CLIENT BY client_id
    // =========================

    let clientData: any = null;

    if (
      projectData.client_id !== null &&
      projectData.client_id !== undefined
    ) {
      console.log(
        "LOADING CLIENT ID:",
        projectData.client_id
      );

      const {
        data,
        error,
      } = await supabase
        .from("clients")
        .select("*")
        .eq("id", Number(projectData.client_id))
        .maybeSingle();

      if (error) {
        console.error("CLIENT LOAD ERROR:", error);

        alert(
          ui("المشروع مرتبط بالعميل رقم ") +
            projectData.client_id +
            ui(" لكن حدث خطأ أثناء تحميل بيانات العميل:\n\n") +
            error.message
        );
      } else if (data) {
        clientData = data;

        console.log("CLIENT FOUND:", {
          clientId: data.id,
          clientName: data.client_name,
          phone: data.phone,
          contactPerson: data.contact_person,
        });
      } else {
        console.warn(
          "لم يتم العثور على العميل المرتبط بالمشروع.",
          {
            projectId: projectData.id,
            clientId: projectData.client_id,
          }
        );

        alert(
          ui("المشروع مرتبط بالعميل رقم ") +
            projectData.client_id +
            ui(" لكن لم يتم العثور على بياناته في جدول العملاء.")
        );
      }
    } else {
      console.warn(
        "المشروع لا يحتوي على client_id.",
        {
          projectId: projectData.id,
          projectName: projectData.project_name,
        }
      );

      alert(
        ui("هذا المشروع غير مرتبط بعميل.\n\n") +
          ui("Project ID: ") +
          projectData.id
      );
    }

    // =========================
    // LOAD SAMPLES
    // =========================

    if (salehExternal && Number(projectData.branch_id) === 3) {
      setProject(projectData);
      setClient(clientData);
      setSamples([]);
      setTasks([]);
      setTechnicians([]);
      await loadExternalRequests(true);
      return;
    }

    const {
      data: samplesData,
      error: samplesError,
    } = await supabase
      .from("samples")
      .select(
        "id, sample_number, sample_type, status, received_date"
      )
      .eq("project_id", Number(id))
      .order("id", {
        ascending: false,
      });

    if (samplesError) {
      console.error(
        "SAMPLES LOAD ERROR:",
        samplesError
      );
    }

    // =========================
    // DEBUG
    // =========================

    console.log("PROJECT CLIENT CHECK:", {
      projectId: projectData.id,
      projectName: projectData.project_name,
      projectClientId: projectData.client_id,
      clientId: clientData?.id ?? null,
      clientName: clientData?.client_name ?? null,
      clientData: clientData,
    });

    // =========================
    // SET DATA
    // =========================

    setProject(projectData);
    setClient(clientData);
    setSamples(samplesData || []);

    // =========================
    // LOAD TASKS
    // =========================

    await loadTasks();

    // =========================
    // LOAD EXTERNAL REQUESTS
    // =========================

    await loadExternalRequests();

    // =========================
    // LOAD TECHNICIANS
    // =========================

    setTechnicians([]);
    const technicianBranch = Number(projectData.branch_id);
    if (!Number.isSafeInteger(technicianBranch) || technicianBranch <= 0) return;

    const { data: techData, error: techError } = await supabase
      .from("users")
      .select("id, full_name, branch_id")
      .eq("role", "technician")
      .eq("branch_id", technicianBranch)
      .order("full_name");

    if (techError) {
      console.error(
        "TECHNICIANS LOAD ERROR:",
        techError
      );
    } else {
      setTechnicians(techData || []);
    }

  } catch (error: any) {
    console.error(
      "UNEXPECTED LOAD PROJECT ERROR:",
      error
    );

    alert(
      ui("حدث خطأ غير متوقع أثناء تحميل المشروع:\n\n") +
        (error?.message || ui("خطأ غير معروف"))
    );
  } finally {
    setLoading(false);
  }
}
  // =========================
  // LOAD CONTRACTS
  // =========================

  async function loadExternalRequests(readOnly = khobarReadOnly) {
    const {
      data,
      error,
    } = await supabase
      .from("external_test_requests")
      .select(`
        id,
        project_id,
        client_id,
        request_no,
        order_no,
        request_date,
        customer_name,
        contact_person,
        telephone,
        sample_kind,
        quantity,
        requested_test,
        test_method,
        payment_method,
        price_sar,
        status,
        technical_review_status,
        reviewed_by,
        reviewed_at,
        technical_reviewed_by_name,
        technical_manager_signature,
        technical_manager_stamp,
        approval_token,
        customer_approval_status,
        customer_approved_by,
        customer_approved_at,
        customer_signature,
        created_at,
        lab_manager_approval_status,
        lab_manager_approved_by,
        lab_manager_approved_at,
        lab_manager_signature,
        lab_manager_approved_by_name,
        project_name,
        updated_at,
        execution_decision,
        sample_type,sample_quantity_or_weight,sample_receiving_date,sample_code,results_delivery_date,results_delivery_method,saac_scope_status,sample_status,rejection_reason,customer_requirements_clear,method_suitable_and_current,laboratory_sampling_required,conformity_statement_requested,customer_method_unsuitable,technical_review_decision,technical_review_notes,customer_approval_method,customer_approval_evidence,customer_approval_attachment_path
      `)
      .eq("project_id", Number(id))
      .order("id", {
        ascending: false,
      });

    if (error) {
      console.error(
        "CONTRACTS ERROR:",
        error
      );

      return;
    }

    setExternalRequests(data || []);
    if (readOnly || !data?.length) {
      setExternalPayments([]);
      setDirectPayments({});
      return;
    }
    try {
      const [payments, direct] = await Promise.all([
        loadExternalTestPayments(null, Number(id)),
        loadExternalDirectPayments(Number(id)),
      ]);
      const byRequest: Record<number, number> = {};
      for (const entry of direct) {
        byRequest[entry.request_id] = (byRequest[entry.request_id] ?? 0) + Math.round(Number(entry.amount) * 100);
      }
      setExternalPayments(payments);
      setDirectPayments(byRequest);
    } catch (error) {
      setExternalPayments([]);
      setDirectPayments({});
      console.error("EXTERNAL PAYMENT STATUS ERROR:", error);
    }
  }

  async function registerExternalPayment(payment: ExternalPayment, paid: boolean, directPaid: number, paymentDate: string | null) {
    if (!canRegisterPayment || collecting || (isQurayyatTechnicalManager && (!paid || Number(payment.branch_id) !== 1))) return;
    if (!paid && !window.confirm(ui("إلغاء التحصيل المسجّل من طلب الفحص وإعادة حساب المديونية؟"))) return;
    setCollecting(true);
    try {
      const { error } = await supabase.rpc("set_external_test_payment", {
        p_request_id: payment.request_id,
        p_paid: paid,
        p_expected_price: payment.price_sar,
        p_expected_direct_paid: directPaid / 100,
        p_expected_remaining: payment.remaining_sar,
        p_payment_date: paymentDate,
      });
      if (error) throw error;
      setExternalCollection(null);
      await loadExternalRequests();
    } catch (error: any) {
      alert(error?.message || ui("تعذّر تحديث حالة الدفع."));
    } finally {
      setCollecting(false);
    }
  }

  // =========================
  // COPY APPROVAL LINK
  // =========================

  async function copyApprovalLink(
    request: any
  ) {
    if (!request.approval_token) {
      alert(
        ui("لا يوجد رابط موافقة لهذا العقد.")
      );
      return;
    }

    const approvalUrl =
      `${window.location.origin}/customer-approval/${request.approval_token}`;

    try {
      await navigator.clipboard.writeText(
        approvalUrl
      );

      alert(
        ui("تم نسخ رابط موافقة العميل.")
      );
    } catch (error) {
      console.error(
        "COPY APPROVAL LINK ERROR:",
        error
      );

      window.prompt(
        "انسخ رابط موافقة العميل:",
        approvalUrl
      );
    }
  }

  // =========================
  // OPEN APPROVAL LINK
  // =========================

  function openApprovalLink(
    request: any
  ) {
    if (!request.approval_token) {
      alert(
        ui("لا يوجد رابط موافقة لهذا العقد.")
      );
      return;
    }

    const approvalUrl =
      `${window.location.origin}/customer-approval/${request.approval_token}`;

    window.open(
      approvalUrl,
      "_blank"
    );
  }

  // =========================
  // PRINT CONTRACT
  // =========================

  async function handleTechnicalManagerStampUpload(
    request: any,
    event: any
  ) {
    const file = event.target.files?.[0];

    if (!file) return;

    event.target.value = "";

    if (!isLabManager) {
      alert(ui("رفع ختم الشركة مخصص لمسؤول النظام فقط."));
      return;
    }

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      alert(ui("يرجى اختيار صورة PNG أو JPG أو WEBP."));
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      alert(ui("يجب ألا يتجاوز حجم صورة الختم 5 ميجابايت."));
      return;
    }

    try {
      const stampDataUrl: string = await new Promise(
        (resolve, reject) => {
          const reader = new FileReader();

          reader.onload = () => {
            const result = String(reader.result || "");

            if (!result) {
              reject(new Error(ui("تعذرت قراءة صورة الختم.")));
              return;
            }

            resolve(result);
          };

          reader.onerror = () =>
            reject(new Error(ui("حدث خطأ أثناء قراءة صورة الختم.")));

          reader.readAsDataURL(file);
        }
      );

      const { error } = await supabase
        .from("external_test_requests")
        .update({
          technical_manager_stamp: stampDataUrl,
        })
        .eq("id", request.id);

      if (error) throw error;

      alert(ui("تم حفظ ختم الشركة بنجاح."));
      await loadExternalRequests();
    } catch (error: any) {
      console.error("TECHNICAL MANAGER STAMP ERROR:", error);
      alert(
        ui("تعذر حفظ الختم: ") +
          (error?.message || ui("خطأ غير معروف"))
      );
    }
  }

  function printExternalRequest(request: any) {
    printExternalForm(request.id, ui);
  }

  // =========================
  // LOAD TASKS
  // =========================

  async function loadTasks() {
    const {
      data,
      error,
    } = await supabase
      .from("tasks")
      .select(`
        id,
        branch_task_number,
        project_id,
        technician_id,
        task_name,
        task_description,
        priority,
        status,
        test_type,
        sample_test_id,
        is_test,
        arrival_time,
        started_at,
        completed_at,
        users:technician_id (
          id,
          full_name,
          username
        )
      `)
      .eq("project_id", Number(id))
      .order("id", {
        ascending: false,
      });

    if (error) {
      console.error(
        "TASKS ERROR:",
        error
      );

      return;
    }

    setTasks(data || []);
  }

  // =========================
  // DELETE TEST TASKS
  // =========================

  async function deleteProjectTask(taskId: number, taskName: string) {
    if (!isAdmin || deletingTasks) return;
    setDeletingTasks(true);
    try {
      if (await deleteAssignedTask(taskId, taskName, ui)) {
        setTasks((previous) => previous.filter((task) => task.id !== taskId));
      }
    } finally {
      setDeletingTasks(false);
    }
  }

  async function deleteTestTasks() {
    if (!isAdmin) {
      alert(
        ui("ليس لديك صلاحية حذف المهام التجريبية.")
      );
      return;
    }

    const testTasks = tasks.filter(
      (task) => task.is_test === true
    );

    if (testTasks.length === 0) {
      alert(
        ui("لا توجد مهام تجريبية لحذفها.")
      );
      return;
    }

    const confirmed = window.confirm(
      ui("سيتم حذف المهام التجريبية نهائيًا. العدد") + " " + testTasks.length + ui("؟")
    );

    if (!confirmed) {
      return;
    }

    setDeletingTasks(true);

    try {
      const {
        error,
      } = await supabase
        .from("tasks")
        .delete()
        .eq("project_id", Number(id))
        .eq("is_test", true);

      if (error) {
        alert(
          ui("حدث خطأ أثناء حذف المهام:\n") +
            error.message
        );
        return;
      }

      alert(
        ui("تم حذف جميع المهام التجريبية بنجاح.")
      );

      await loadTasks();
    } finally {
      setDeletingTasks(false);
    }
  }

  // =========================
  // LOADING
  // =========================

  useEffect(() => {
    if (loading || !project || mode === "project") return;
    const hash = window.location.hash.slice(1);
    const intent = mode + ":" + id + ":" + hash;
    if (openedIntent.current === intent) return;
    openedIntent.current = intent;
    if (mode === "external" && hash === "new-request" && canCreateContract) {
      setRequestEdit(null);
      resetExternalRequestForm();
      setShowRequestModal(true);
    } else if (mode === "tasks" && hash === "new-task" && canAssignTask && hasApprovedCustomerContract) {
      setTaskEdit(null);
      setShowTaskModal(true);
    } else if (/^(request|task)-[0-9]+$/.test(hash)) {
      document.getElementById(hash)?.scrollIntoView({ block: "start" });
    }
  }, [loading, project, mode, id, canCreateContract, canAssignTask, hasApprovedCustomerContract]);

  if (loading) {
    return (
      <ProtectedRoute>
        <div className="p-8 text-center">
          {ui("Loading project...")}
        </div>
      </ProtectedRoute>
    );
  }

  if (!project) {
    return (
      <ProtectedRoute>
        <div className="p-8 text-center">
          {ui("Project not found")}
        </div>
      </ProtectedRoute>
    );
  }

  // =========================
  // MAIN
  // =========================

  return (
    <ProtectedRoute>

      <div className="min-h-screen bg-gray-100 p-4 sm:p-8">

        {/* HEADER */}

        <div className="flex items-center gap-3 mb-6">

          <BackButton onClick={() => router.push(mode === "project" ? "/dashboard" : workflowPath(mode))} />

          <h1 className="text-3xl font-bold text-blue-900">
            {mode === "external" ? t("طلبات الاختبارات الخارجية", "External test requests")
              : mode === "tasks" ? t("إسناد ومتابعة المهام", "Assign & track tasks")
              : ui("Project Details")}
          </h1>
          {mode !== "project" && !khobarReadOnly && <Link href={"/projects/" + id} className="ms-auto rounded-lg border bg-white px-4 py-2 text-blue-700">{t("تفاصيل المشروع", "Project details")}</Link>}

        </div>

        {khobarReadOnly && <p className="mb-4 rounded-lg bg-blue-50 p-3 text-blue-900">
          {t("فرع الخبر — عرض طلبات الاختبارات الخارجية فقط.", "Al Khobar — external requests are read-only.")}
        </p>}
        {/* PROJECT */}

        <div className="bg-white rounded-xl shadow p-6 mb-6">

          <div className="flex flex-wrap items-start justify-between gap-3">

            <div>

              <h2 className="text-2xl font-bold">
                {project.project_name}
              </h2>

              <p className="text-gray-500 mt-2">
                {project.description ||
                  ui("No description provided")}
              </p>

              {project.client_name && (
  <div className="mt-4 text-sm">
    <span className="text-gray-500">
      {ui("العميل:")}
    </span>{" "}

    <span className="font-semibold">
      {client?.client_name || project.client_name}
    </span>
  </div>
)}

            </div>

            <span className="px-3 py-1 rounded-full text-sm text-white bg-green-600">
              {ui(project.project_status)}
            </span>

          </div>

          <div className="grid md:grid-cols-3 gap-4 mt-6">

            <div className="border rounded-lg p-4">

              <p className="text-sm text-gray-500">
                {ui("Project Number")}
              </p>

              <p className="font-semibold">
                {project.project_number || "-"}
              </p>

            </div>

            <div className="border rounded-lg p-4">

              <p className="text-sm text-gray-500">
                {ui("Location")}
              </p>

              <p className="font-semibold">
                {project.location || "-"}
              </p>

            </div>

            {!khobarReadOnly && <div className="border rounded-lg p-4">

              <p className="text-sm text-gray-500">
                {ui("Samples Count")}
              </p>

              <p className="font-semibold">
                {samples.length}
              </p>

            </div>}

          </div>

        </div>

        {separateWorkflows && <div className="mb-6 grid gap-3 sm:grid-cols-2">
          <Link href={"/external-test-requests/" + id} className="rounded-xl bg-white p-5 text-blue-800 shadow hover:bg-blue-50">
            <strong>{t("طلبات الاختبارات الخارجية", "External test requests")}</strong>
            <span className="mt-2 block text-sm text-gray-600">{externalRequests.length} {t("طلب", "requests")}</span>
          </Link>
          <Link href={"/task-assignment/" + id} className="rounded-xl bg-white p-5 text-blue-800 shadow hover:bg-blue-50">
            <strong>{t("إسناد ومتابعة المهام", "Assign & track tasks")}</strong>
            <span className="mt-2 block text-sm text-gray-600">{tasks.length} {t("مهمة", "tasks")}</span>
          </Link>
        </div>}

        {mode === "tasks" && !hasApprovedCustomerContract && <Link href={"/external-test-requests/" + id} className="mb-4 block rounded-lg border border-blue-200 bg-blue-50 p-3 text-blue-800 underline">
          {t("فتح طلبات الاختبار والموافقة على العقد لهذا المشروع", "Open test requests and contract approval for this project")}
        </Link>}

        {/* =========================
            CLIENT CONTRACT
        ========================= */}
        {showRequests && (

        <div className="bg-white rounded-xl shadow p-6 mb-6">

          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">

            <div>

              <h3 className="text-xl font-bold text-blue-900">
                {mode === "external" ? t("طلبات الاختبار وعقود العميل", "Test requests and client contracts") : ui("📝 عقد العميل")}
              </h3>

              <p className="text-sm text-gray-500 mt-1">
                {ui("عقد العميل وطلب الفحص والموافقة والتوقيع الإلكتروني")}
              </p>

            </div>

            {canCreateContract && (
              <button
                onClick={() => {
                  setRequestEdit(null);
                  resetExternalRequestForm();
                  setShowRequestModal(true);
                }}
                className="bg-blue-700 hover:bg-blue-800 text-white px-5 py-2 rounded-lg"
              >
                {mode === "external" ? t("+ إنشاء طلب اختبار خارجي", "+ New external test request") : ui("+ إنشاء عقد عميل")}
              </button>
            )}

          </div>

          {!client && (
  <div className="border border-yellow-300 bg-yellow-50 text-yellow-800 rounded-lg p-4 mb-4">
    {project.client_name
      ? `المشروع مرتبط بالعميل: ${project.client_name}، لكن لم يتم العثور على بيانات العميل في جدول العملاء.`
      : ui("لا يمكن إنشاء عقد لأن المشروع غير مرتبط بعميل.")}
  </div>
)}
          {externalRequests.length === 0 ? (

            <div className="border border-dashed rounded-lg p-8 text-center">

              <p className="text-gray-500 mb-2">
                {ui("لم يتم إنشاء عقد للعميل لهذا المشروع.")}
              </p>

              <p className="text-sm text-gray-400">
                {ui("يجب إنشاء العقد وإرسال رابط الموافقة للعميل قبل إسناد المهام.")}
              </p>

            </div>

          ) : (

            <div className="space-y-4">

              {externalRequests.map((request) => {

                const customerApproved =
                  request.customer_approval_status ===
                  "Approved";

                const labApproved =
                  request.lab_manager_approval_status ===
                  "Approved";

                const approvalDate =
                  request.customer_approved_at
                    ? new Date(
                        request.customer_approved_at
                      ).toLocaleString("ar-SA")
                    : null;

                const labApprovalDate =
                  request.lab_manager_approved_at
                    ? new Date(
                        request.lab_manager_approved_at
                      ).toLocaleString("ar-SA")
                    : null;

                return (

                  <div
                    key={request.id}
                    id={"request-" + request.id}
                    className={`scroll-mt-4 border-2 rounded-xl p-5 ${
                      customerApproved
                        ? "border-green-300 bg-green-50"
                        : "border-yellow-300 bg-yellow-50"
                    }`}
                  >

                    <div className="flex justify-between items-start gap-4 flex-wrap">

                      <div>

                        <div className="flex items-center gap-2 flex-wrap">

                          <span className="font-bold text-xl">
                            {request.request_no}
                          </span>

                          {customerApproved ? (

                            <span className="bg-green-600 text-white text-xs px-3 py-1 rounded-full">
                              {ui(request.customer_signature ? "🟢 العميل وافق ووقّع" : "تم تسجيل موافقة العميل")}
                            </span>

                          ) : (

                            <span className="bg-yellow-500 text-white text-xs px-3 py-1 rounded-full">
                              {ui("🟡 بانتظار العميل")}
                            </span>

                          )}

                          {labApproved ? (

                            <span className="bg-purple-700 text-white text-xs px-3 py-1 rounded-full">
                              {ui("🧪 معتمد من مدير المختبر")}
                            </span>

                          ) : (

                            <span className="bg-purple-100 text-purple-800 text-xs px-3 py-1 rounded-full">
                              {ui("🧪 بانتظار مدير المختبر")}
                            </span>

                          )}

                        </div>

                        <div className="mt-4 grid md:grid-cols-2 gap-x-8 gap-y-2 text-sm">

                          <p>
                            {ui("العميل:")}{" "}
                            <strong>
                              {request.customer_name || "-"}
                            </strong>
                          </p>

                          <p>
                            {ui("المشروع:")}{" "}
                            <strong>
                              {project.project_name}
                            </strong>
                          </p>

                          <p>
                            {ui("الاختبار:")}{" "}
                            <strong>
                              {request.requested_test || "-"}
                            </strong>
                          </p>

                          <p>
                            {ui("نوع العينة:")}{" "}
                            <strong>
                              {request.sample_kind || "-"}
                            </strong>
                          </p>

                          <p>
                            {ui("العدد:")}{" "}
                            <strong>
                              {request.quantity ?? "-"}
                            </strong>
                          </p>

                          <p>{ui("السعر الإجمالي بالريال")} <strong>{formatExternalAmount(request.price_sar)}</strong></p>
                          {externalPayments.filter(payment => Number(payment.request_id) === Number(request.id)).map(payment => {
                            const directPaid = directPayments[payment.request_id] ?? 0;
                            return <div key={payment.request_id} className="space-y-2">
                              <p>{ui("حالة الدفع")} <strong>{ui(externalPaymentLabels[payment.payment_status])}</strong></p>
                              {canRegisterPayment && (!isQurayyatTechnicalManager || Number(payment.branch_id) === 1) && <div className="flex flex-wrap gap-2">
                                {Number(payment.remaining_sar ?? 0) > 0 && request.status !== "Rejected" && (
                                  <button type="button" disabled={collecting} className="rounded border bg-white px-3 py-2"
                                    onClick={() => setExternalCollection({ payment, directPaid })}>{ui(isQurayyatTechnicalManager ? "تم التحصيل" : "تسجيل كمدفوع")}</button>
                                )}
                                {directPaid > 0 && !isQurayyatTechnicalManager && <button type="button" disabled={collecting} className="rounded border bg-white px-3 py-2"
                                  onClick={() => void registerExternalPayment(payment, false, directPaid, null)}>
                                  {ui("إلغاء التحصيل المباشر")}
                                </button>}
                              </div>}
                            </div>;
                          })}

                          <p>
                            {ui("طريقة الاختبار:")}{" "}
                            <strong>
                              {request.test_method || "-"}
                            </strong>
                          </p>

                        </div>

                      </div>

                    </div>

                    {canEditExternalRequest && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button type="button" disabled={savingRequest} onClick={() => openRequestEditor(request)}
                          className="rounded border bg-white px-4 py-2">{ui("تعديل طلب الفحص")}</button>
                        {isAdmin && <button type="button" disabled={savingRequest} onClick={() => void deleteExternalRequest(request)}
                          className="rounded border border-red-300 bg-white px-4 py-2 text-red-700">{ui("حذف طلب الفحص")}</button>}
                      </div>
                    )}

                    {/* CUSTOMER APPROVAL */}

                    <div className="mt-5 border-t pt-4">

                      <h4 className="font-bold mb-2">
                        {ui("موافقة العميل")}
                      </h4>

                      {customerApproved ? (

                        <div className="text-sm space-y-1">

                          <p className="text-green-700 font-semibold">
                            {ui("🟢 تم اعتماد العقد وتوقيعه من العميل")}
                          </p>

                          <p>
                            {ui("اسم المعتمد:")}{" "}
                            <strong>
                              {request.customer_approved_by ||
                                "-"}
                            </strong>
                          </p>

                          <p>
                            {ui("تاريخ الاعتماد:")}{" "}
                            <strong>
                              {approvalDate || "-"}
                            </strong>
                          </p>

                          {request.customer_signature && (
                            <div className="mt-3">

                              <p className="text-xs text-gray-500 mb-2">
                                {ui("توقيع العميل:")}
                              </p>

                              <img
                                src={
                                  request.customer_signature
                                }
                                alt={ui("توقيع العميل")}
                                className="max-w-[250px] max-h-[100px] object-contain border rounded-lg bg-white p-2"
                              />

                            </div>
                          )}

                        </div>

                      ) : (

                        <p className="text-yellow-700 font-medium">
                          {ui("🟡 لم يوافق العميل على العقد حتى الآن.")}
                        </p>

                      )}

                    </div>
                    <details className="mt-5 border-t pt-4">
                      <summary className="cursor-pointer font-bold">{ui("عرض نموذج طلب الفحص QF 701/02 كاملًا")}</summary>
                      <ExternalTestRequestForm request={request} projectName={request.project_name || project.project_name} />
                    </details>
                    {request.customer_approval_attachment_path &&
                      ["admin", "technical_manager", "branch_manager", "reception", "accountant", "quality_manager", "lab_manager"].includes(userRole ?? "") && (
                      <button type="button" className="mt-4 rounded-lg border px-4 py-2"
                        onClick={() => void downloadConsentEvidence(request)}>{ui("تنزيل مرفق الموافقة")}</button>
                    )}
                    {canCreateContract && request.customer_approval_status === "Pending" && !labApproved && (
                      <button type="button" className="mt-4 rounded-lg border px-4 py-2" onClick={() => {
                        setConsentRequest(request);
                        setConsentDraft(toDraft(request, approvalFields));
                        setConsentName(request.customer_approved_by || "");
                        setConsentFile(null);
                      }}>{ui("تسجيل موافقة موثقة أو أمر شراء")}</button>
                    )}
                    {/* TECHNICAL MANAGER */}
                    <div className="mt-5 border-t pt-4">
                      <h4 className="font-bold mb-2">
                        {ui("اعتماد المدير الفني")}
                      </h4>

                      {request.technical_review_status === "Approved" ? (
                        <div className="text-sm space-y-2">
                          <p className="text-green-700 font-semibold">
                            {ui("تم اعتماد الطلب فنيًا")}
                          </p>

                          <p>
                            {ui("الاسم:")}{" "}
                            <strong>
                              {request.technical_reviewed_by_name || "-"}
                            </strong>
                          </p>

                          <p>
                            {ui("تاريخ الاعتماد:")}{" "}
                            <strong>
                              {request.reviewed_at
                                ? new Date(request.reviewed_at).toLocaleString(
                                    "ar-SA"
                                  )
                                : "-"}
                            </strong>
                          </p>

                          {request.technical_manager_signature && (
                            <img
                              src={request.technical_manager_signature}
                              alt={ui("توقيع المدير الفني")}
                              className="max-w-[250px] max-h-[100px] object-contain border rounded-lg bg-white p-2"
                            />
                          )}
                        </div>
                      ) : (
                        <div>
                          <p className="text-amber-700 mb-3">
                            {request.technical_review_status === "Rejected" ? ui("المراجعة الفنية مرفوضة") : ui("بانتظار المراجعة الفنية")}
                          </p>

                          {!khobarReadOnly && currentUser?.role === "technical_manager" && (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewRequest(request);
                                setReviewDraft(toDraft(request, reviewFields));
                              }}
                              disabled={
                                approvingTechnicalManager === request.id
                              }
                              className="bg-green-700 hover:bg-green-800 disabled:bg-gray-400 text-white px-4 py-2 rounded-lg"
                            >
                              {approvingTechnicalManager === request.id
                                ? ui("جارٍ الاعتماد الفني...")
                                : ui("اعتماد المدير الفني")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {/* LAB MANAGER */}

                    <div className="mt-5 border-t pt-4">

                      <h4 className="font-bold mb-2">
                        {ui("اعتماد مدير المختبر")}
                      </h4>

                      {labApproved ? (

                        <div className="text-sm space-y-1">

                          <p className="text-purple-700 font-semibold">
                            {ui("🧪 تم اعتماد العقد من مدير المختبر")}
                          </p>

                          <p>
                            {ui("الاسم:")}{" "}
                            <strong>
                              {request.lab_manager_approved_by_name ||
                                "-"}
                            </strong>
                          </p>

                          <p>
                            {ui("التاريخ:")}{" "}
                            <strong>
                              {labApprovalDate || "-"}
                            </strong>
                          </p>

                        </div>

                      ) : (

                        <div>

                          <p className="text-purple-700 mb-3">
                            {ui(request.execution_decision || "بانتظار قرار مدير المختبر")}
                          </p>

                          {isLabManager && (

                            <button
                              type="button"
                              onClick={() => {
                                setDecisionRequest(request);
                                setExecutionDecision(request.execution_decision || "");
                              }}
                              disabled={
                                approvingLabManager ===
                                request.id
                              }
                              className="bg-purple-700 hover:bg-purple-800 disabled:bg-gray-400 text-white px-4 py-2 rounded-lg"
                            >
                              {approvingLabManager ===
                              request.id
                                ? ui("جاري الاعتماد...")
                                : ui("🧪 اعتماد العقد")}
                            </button>

                          )}

                        </div>

                      )}

                    </div>

                    {/* ACTIONS */}

                    <div className="flex flex-wrap gap-2 mt-5">

                      {!khobarReadOnly && !customerApproved &&
                        request.approval_token && (

                          <>
                            <button
                              type="button"
                              onClick={() =>
                                copyApprovalLink(
                                  request
                                )
                              }
                              className="bg-blue-700 hover:bg-blue-800 text-white px-4 py-2 rounded-lg text-sm"
                            >
                              {ui("🔗 نسخ رابط موافقة العميل")}
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                openApprovalLink(
                                  request
                                )
                              }
                              className="border border-blue-700 text-blue-700 hover:bg-blue-50 px-4 py-2 rounded-lg text-sm"
                            >
                              {ui("🌐 فتح رابط الموافقة")}
                            </button>
                          </>

                        )}

                      <button
                        type="button"
                        onClick={() =>
                          printExternalRequest(
                            request
                          )
                        }
                        className="bg-gray-800 hover:bg-gray-900 text-white px-4 py-2 rounded-lg text-sm"
                      >
                        {ui("🖨️ طباعة العقد")}
                      </button>

                      {isLabManager && (
                        <label className="border border-purple-700 text-purple-700 hover:bg-purple-50 px-4 py-2 rounded-lg text-sm cursor-pointer">
                          {ui("رفع ختم الشركة")}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(event) =>
                              handleTechnicalManagerStampUpload(
                                request,
                                event
                              )
                            }
                          />
                        </label>
                      )}

                      {customerApproved &&
                        request.customer_signature && (

                          <button
                            type="button"
                            onClick={() => {
                              const popup = window.open("", "_blank");
                              if (!popup) { alert(ui("يرجى السماح بالنوافذ المنبثقة.")); return; }
                              popup.opener = null;
                              const title = popup.document.createElement("h2");
                              title.textContent = ui("توقيع العميل");
                              const name = popup.document.createElement("p");
                              name.textContent = request.customer_approved_by || "";
                              const image = popup.document.createElement("img");
                              const source = String(request.customer_signature || "");
                              if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(source) || /^https:\/\//i.test(source)) {
                                image.src = source;
                              }
                              image.alt = "توقيع العميل";
                              image.style.cssText = "max-width:100%;max-height:400px;object-fit:contain";
                              popup.document.documentElement.dir = "rtl";
                              popup.document.body.style.cssText = "font-family:Tahoma,Arial;text-align:center;padding:30px";
                              popup.document.body.append(title, name, image);
                            }}
                            className="border border-green-600 text-green-700 hover:bg-green-100 px-4 py-2 rounded-lg text-sm"
                          >
                            {ui("✍️ عرض توقيع العميل")}
                          </button>

                        )}

                    </div>

                  </div>

                );
              })}

            </div>

          )}

        </div>

        )}

        {/* =========================
            TASK BUTTONS
        ========================= */}
        {showTasks && <>

        <div className="flex justify-end gap-3 mb-4">

          {canAssignTask && (

            <button
              onClick={() => {

                if (!hasApprovedCustomerContract) {
                  alert(
                    ui("يجب أولًا إنشاء عقد العميل وإرسال الرابط والحصول على موافقته وتوقيعه.")
                  );
                  return;
                }

                setShowTaskModal(true);
              }}
              className={`text-white px-5 py-2 rounded-lg ${
                hasApprovedCustomerContract
                  ? "bg-blue-700 hover:bg-blue-800"
                  : "bg-gray-400"
              }`}
            >
              {ui("📋 إسناد مهمة")}
            </button>

          )}

          {isAdmin && (

            <button
              onClick={deleteTestTasks}
              disabled={deletingTasks}
              className="bg-red-600 hover:bg-red-700 disabled:bg-gray-400 text-white px-4 py-2 rounded-lg"
            >
              {deletingTasks
                ? ui("جاري الحذف...")
                : ui("🗑️ حذف المهام ")}
            </button>

          )}

        </div>

        {/* =========================
            TASKS
        ========================= */}

        <div className="bg-white rounded-xl shadow p-6 mb-6">

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">

            <h3 className="text-xl font-bold">
              {ui("المهام المسندة")}
            </h3>

            <span className="text-sm text-gray-500">
              {ui("عدد المهام:")} {tasks.length}
            </span>

          </div>

          {!hasApprovedCustomerContract && (

            <div className="mb-4 border border-yellow-300 bg-yellow-50 text-yellow-800 rounded-lg p-4">
              {ui("🔒 إسناد المهام مقفول حتى تتم موافقة العميل وتوقيعه على العقد.")}
            </div>

          )}

          {tasks.length === 0 ? (

            <p className="text-gray-500">
              {ui("لا توجد مهام مسندة لهذا المشروع.")}
            </p>

          ) : (

            <div className="space-y-3">

              {tasks.map((task) => {

                const technician =
                  Array.isArray(task.users)
                    ? task.users[0]
                    : task.users;

                return (

                  <div
                    key={task.id}
                    id={"task-" + task.id}
                    className={`scroll-mt-4 border rounded-lg p-4 ${
                      task.is_test
                        ? "border-orange-300 bg-orange-50"
                        : "border-gray-200"
                    }`}
                  >

                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">

                      <div>

                        <div className="flex items-center gap-2">

                          <p className="font-bold text-lg">
                            {task.task_name}
                          </p>

                          {task.is_test && (

                            <span className="text-xs bg-orange-500 text-white px-2 py-1 rounded-full">
                              {ui("تجريبية")}
                            </span>

                          )}

                        </div>

                        {isAdmin && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" disabled={deletingTasks} onClick={() => openTaskEditor(task)}
                              className="rounded-lg border bg-white px-4 py-2">{ui("تعديل المهمة")}</button>
                            <button type="button" disabled={deletingTasks}
                              onClick={() => void deleteProjectTask(task.id, task.task_name)}
                              className="rounded-lg bg-red-600 px-4 py-2 text-white hover:bg-red-700 disabled:opacity-60"
                            >{ui("🗑️ حذف المهمة")}</button>
                          </div>
                        )}

                        <p className="text-sm text-gray-600 mt-1">
                          {task.task_description ||
                            ui("لا يوجد وصف")}
                        </p>

                        <div className="mt-2 text-sm space-y-1">

                          <p>
                            {ui("👨‍🔬 الفني:")}{" "}
                            <span className="font-semibold">
                              {technician?.full_name ||
                                technician?.username ||
                                ui("غير محدد")}
                            </span>
                          </p>

                          <p>
                            {ui("🧪 نوع الفحص:")}{" "}
                            {task.test_type === soilTaskType ? ui(soilTestingName) : task.test_type || "-"}
                          </p>

                          <p>
                            {ui("الأولوية:")}{" "}
                            {ui(task.priority || "عادي")}
                          </p>

                          <p>
                            {ui("الحالة:")}{" "}
                            {ui(task.status || "بانتظار البدء")}
                          </p>

                          <p className="text-xs text-gray-400">
                            {ui("رقم المهمة:")} {task.branch_task_number ?? "—"}
                          </p>
                          {task.sample_test_id ? (
                            <p>{ui("رقم سجل فحص العينة:")} {task.sample_test_id}</p>
                          ) : canAssignTask && (
                            <button type="button" className="text-blue-700 underline"
                              onClick={() => { setSampleTestId(""); setLinkTaskId(task.id); }}>
                              {ui("ربط فحص عينة")}
                            </button>
                          )}

                        </div>

                      </div>

                    </div>

                  </div>

                );
              })}

            </div>

          )}

        </div>

        </>}

        {/* =========================
            SAMPLES
        ========================= */}
        {mode === "project" && (

        <div className="bg-white rounded-xl shadow p-6">

          <h3 className="text-xl font-bold mb-4">
            {ui("Associated Samples")}
          </h3>

          {samples.length === 0 ? (

            <p className="text-gray-500">
              {ui("No samples linked to this project yet.")}
            </p>

          ) : (

            <div className="space-y-3">

              {samples.map((sample) => (

                <div
                  key={sample.id}
                  className="flex items-center justify-between border rounded-lg p-4"
                >

                  <div>

                    <p className="font-semibold">
                      {sample.sample_number ||
                        `Sample #${sample.id}`}
                    </p>

                    <p className="text-sm text-gray-500">
                      {sample.sample_type ||
                        ui("Unknown type")}
                    </p>

                  </div>

                  <div className="text-end">

                    <p className="text-sm font-medium">
                      {ui(sample.status || "Pending")}
                    </p>

                    <p className="text-xs text-gray-400">
                      {sample.received_date ||
                        "-"}
                    </p>

                  </div>

                </div>

              ))}

            </div>

          )}

        </div>

        )}
      </div>

      {/* =========================
          TASK MODAL
      ========================= */}

      {showTaskModal && (

        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">

          <div className="bg-white rounded-xl p-6 w-full max-w-lg">

            <h2 className="text-2xl font-bold mb-6">
              {ui(taskEdit ? "تعديل المهمة" : "📋 إسناد مهمة لفني")}
            </h2>

            <div className="mb-4">

              <label className="block mb-2 font-medium">
                {ui("الفني")}
              </label>

              <select
                value={technicianId}
                disabled={taskEdit?.started || savingTask}
                onChange={(e) =>
                  setTechnicianId(e.target.value)
                }
                className="w-full border rounded-lg p-3"
              >

                <option value="">
                  {ui("اختر الفني")}
                </option>

                {taskEdit && technicianId && !technicians.some(tech => String(tech.id) === technicianId) && (
                  <option value={technicianId}>{ui("الفني الحالي")}</option>
                )}
                {technicians.map((tech) => (

                  <option
                    key={tech.id}
                    value={tech.id}
                  >
                    {tech.full_name}
                  </option>

                ))}

              </select>

            </div>

            {!taskEdit && <>
            <div className="mb-4">

              <label className="block mb-2 font-medium">
                {ui("نوع الفحص")}
              </label>

              <select
                value={testType}
                onChange={e => {
                  const nextType = e.target.value;
                  const previous = supplementaryFieldTests[testType as keyof typeof supplementaryFieldTests];
                  const next = supplementaryFieldTests[nextType as keyof typeof supplementaryFieldTests];
                  const previousName = testType === soilTaskType ? soilTestingName : previous?.name;
                  const nextName = nextType === soilTaskType ? soilTestingName : next?.name;
                  if (!taskName.trim() || taskName === previousName) setTaskName(nextName ?? "");
                  if (!taskDescription.trim() || taskDescription === previous?.method) setTaskDescription(next?.method ?? "");
                  setSoilTaskMethod("");
                  setTestType(nextType);
                }}
                className="w-full border rounded-lg p-3"
              >

                <option value="">
                  {ui("اختر نوع الفحص")}
                </option>

                <option value="concrete-strength">
                  {ui("فحص قوة عينات الخرسانة الأسمنتية")}
                </option>
                <option value={soilTaskType}>{ui(soilTestingName)}</option>

                <option value="electrical-density">ASTM D7830 · Electrical Density Gauge / الكثافة بالجهاز الكهربائي</option>
                {[2, 3].includes(Number(project.branch_id)) && (
                  <option value="soil-drilling">جسات تربة / Soil drilling</option>
                )}
                <option value="field-density">
                  {ui("اختبار الكثافة الحقلية بطريقة المخروط الرملي")}
                </option>
                {Object.entries(supplementaryFieldTests).map(([value, test]) => (
                  <option key={value} value={value}>{ui(test.name)} · {test.method}</option>
                ))}

              </select>

            </div>

            {testType === soilTaskType && <label className="mb-4 block font-medium">
              {ui("مواصفة الاختبار")}
              <select className="mt-2 w-full rounded-lg border p-3" value={soilTaskMethod}
                onChange={event => setSoilTaskMethod(event.target.value)}>
                <option value="">{ui("اختيار مواصفة فحص التربة")}</option>
                {soilTests.map(test => (
                  <option key={test.method} value={test.method}>{ui(test.name)} · {test.method}</option>
                ))}
              </select>
            </label>}
            {testType !== "soil-drilling" && sampleTestPicker}
            </>}

            <div className="mb-4">

              <label className="block mb-2 font-medium">
                {ui("اسم المهمة")}
              </label>

              <input
                type="text"
                value={taskName}
                onChange={(e) =>
                  setTaskName(e.target.value)
                }
                className="w-full border rounded-lg p-3"
                placeholder={ui("مثال: أخذ عينات تربة")}
              />

            </div>

            <div className="mb-4">

              <label className="block mb-2 font-medium">
                {ui("وصف المهمة")}
              </label>

              <textarea
                value={taskDescription}
                onChange={(e) =>
                  setTaskDescription(
                    e.target.value
                  )
                }
                className="w-full border rounded-lg p-3"
                rows={4}
                placeholder={ui("اكتب تفاصيل المهمة...")}
              />

            </div>

            <div className="mb-6">

              <label className="block mb-2 font-medium">
                {ui("الأولوية")}
              </label>

              <select
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value)
                }
                className="w-full border rounded-lg p-3"
              >

                {priority && !["منخفضة", "عادي", "عالية"].includes(priority) && (
                  <option value={priority}>{ui(priority)}</option>
                )}
                <option value="منخفضة">
                  {ui("منخفضة")}
                </option>

                <option value="عادي">
                  {ui("عادي")}
                </option>

                <option value="عالية">
                  {ui("عالية")}
                </option>

              </select>

            </div>

            <div className="flex justify-end gap-3">

              <button
                onClick={closeTaskModal}
                disabled={savingTask}
                className="border border-gray-300 px-5 py-2 rounded-lg"
              >
                {ui("إلغاء")}
              </button>

              <button
                disabled={savingTask}
                onClick={saveTask}
                className="bg-blue-700 hover:bg-blue-800 text-white px-5 py-2 rounded-lg"
              >
                {ui("حفظ المهمة")}
              </button>

            </div>

          </div>

        </div>

      )}

      {linkTaskId !== null && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-full max-w-lg">
            <h2 className="font-bold text-xl mb-4">{ui("ربط فحص بالمهمة رقم")} {linkTaskId}</h2>
            {sampleTestPicker}
            <div className="flex gap-3">
              <button type="button" disabled={savingTask || !sampleTestId}
                onClick={linkExistingTask} className="bg-blue-700 text-white rounded-lg px-4 py-2 disabled:opacity-50">{ui("حفظ الربط")}</button>
              <button type="button" disabled={savingTask} onClick={() => setLinkTaskId(null)}>{ui("إلغاء")}</button>
            </div>
          </div>
        </div>
      )}

      {/* =========================
          CLIENT CONTRACT MODAL
      ========================= */}

      {showRequestModal && (

        <div role="dialog" aria-modal="true" aria-labelledby="qf-create-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl bg-white p-6">
            <header className="mb-5 flex items-start justify-between border-b pb-3">
              <div><h2 id="qf-create-title" className="text-xl font-bold">{ui(requestEdit ? "تعديل طلب الفحص" : "إنشاء طلب فحص خارجي")}</h2>
                <p dir="ltr">{ui("External Test Request · QF 701/02")}</p>
                <small>{ui("الإصدار/المراجعة 2/4 · تاريخ المراجعة 12/08/2026")}</small></div>
              <button aria-label={ui("إغلاق")} disabled={savingRequest} onClick={() => setShowRequestModal(false)}>✕</button>
            </header>
<fieldset disabled={savingRequest} className="mb-5 rounded-lg border p-4"><legend className="px-2 font-bold">{ui("العميل والمشروع")}</legend><div className="grid gap-3 sm:grid-cols-2"><label>{ui("اسم العميل")}<input className="mt-1 block w-full rounded border p-2" type="text" value={client?.client_name || ""} readOnly /></label>
<label>{ui("اسم المشروع أو رقم القطعة")}<input className="mt-1 block w-full rounded border p-2" type="text" value={project.project_name || ""} readOnly /></label>
<label>{ui("مسؤول الاتصال")}<input className="mt-1 block w-full rounded border p-2" type="text" value={requestContactPerson} onChange={e => setRequestContactPerson(e.target.value)} /></label>
<label>{ui("الهاتف")}<input className="mt-1 block w-full rounded border p-2" type="tel" value={requestTelephone} onChange={e => setRequestTelephone(e.target.value)} /></label>
<label>{ui("رقم طلب العميل")}<input className="mt-1 block w-full rounded border p-2" type="text" value={orderNo} onChange={e => setOrderNo(e.target.value)} /></label>
<label>{ui("تاريخ الطلب")}<input className="mt-1 block w-full rounded border p-2" type="date" value={requestDate} onChange={e => setRequestDate(e.target.value)} /></label>
</div></fieldset>
<fieldset disabled={savingRequest} className="mb-5 rounded-lg border p-4"><legend className="px-2 font-bold">{ui("العينات والفحص المطلوب")}</legend><div className="grid gap-3 sm:grid-cols-2">{!isDrillingRequest && (
  <>
    <div className="sm:col-span-2"><RequestFields fields={requestFields.filter(field => ["sample_receiving_date"].includes(field.key))} value={requestExtras} onChange={setRequestExtras} /></div><label>{ui("فئة العينات / Sample kind *")}<select className="mt-1 block w-full rounded border p-2" required
  value={sampleCategories.includes(sampleKind) ? sampleKind : sampleKind ? "__other__" : ""}
  onChange={e => {
    setSampleKind(e.target.value === "__other__" ? "أخرى" : e.target.value);
    setRequestedTest("");
    setCustomRequestedTest(false);
    setTestMethod("");
  }}>
  <option value="">اختيار فئة العينات</option>
  {sampleCategories.map(value => <option key={value}>{value}</option>)}
  <option value="__other__">أخرى</option>
</select>
{sampleKind && !sampleCategories.includes(sampleKind) &&
  <input className="mt-1 block w-full rounded border p-2" aria-label="تحديد فئة العينات"
    value={sampleKind} onChange={e => setSampleKind(e.target.value || "أخرى")} />}</label>
<label>{ui("عدد العينات")}<input className="mt-1 block w-full rounded border p-2" type="number" value={sampleQuantity} onChange={e => setSampleQuantity(e.target.value)} /></label>

  </>
)}<label>{ui("الخدمة أو الاختبار المطلوب *")}<select required className="mt-1 block w-full rounded border p-2"
  value={customRequestedTest ? otherTest : requestedTest} onChange={e => {
    const choice = e.target.value;
    setCustomRequestedTest(choice === otherTest);
    setRequestedTest(choice === otherTest ? "" : choice);
    setTestMethod(choice === otherTest || choice === soilTestingName ? "" : externalTestMethods(choice, externalTests)[0] ?? "");
    if (choice === drillingService) setSampleKind("تربة");
  }}>
  <option value="" disabled>{ui(sampleKind ? "اختيار الخدمة أو الاختبار" : "يرجى اختيار فئة العينات أولًا")}</option>
  {(canSelectDrilling || isDrillingRequest) && <option value={drillingService}>جسات تربة / Soil drilling</option>}
  {requestedTest && !customRequestedTest && !isDrillingRequest && !availableExternalTests.includes(requestedTest) && (
    <option value={requestedTest}>{requestedTest}</option>
  )}
  {availableExternalTests.map(name => <option key={name} value={name}>{ui(name)}</option>)}
  {sampleKind && <option value={otherTest}>{ui("اختبار آخر")}</option>}
</select>
{customRequestedTest && <input className="mt-1 block w-full rounded border p-2" required
  aria-label={ui("اسم الاختبار المطلوب")} value={requestedTest} onChange={e => setRequestedTest(e.target.value)} />}
{externalTestsMessage && <small className="block">{ui(externalTestsMessage)}</small>}
</label>
{!isDrillingRequest && (
  <>
    <label>{ui("مواصفة الاختبار")}<select className="mt-1 block w-full rounded border p-2"
  value={standardOptions.includes(testMethod) ? testMethod : testMethod ? "__other__" : ""}
  onChange={e => setTestMethod(e.target.value === "__other__" ? "أخرى" : e.target.value)}>
  <option value="">اختيار مواصفة الاختبار</option>
  {standardOptions.map(value => <option key={value}>{value}</option>)}
  <option value="__other__">أخرى</option>
</select>
{testMethod && !standardOptions.includes(testMethod) &&
  <input className="mt-1 block w-full rounded border p-2" aria-label="تحديد مواصفة الاختبار"
    value={testMethod} onChange={e => setTestMethod(e.target.value || "أخرى")} />}</label>
<div className="sm:col-span-2"><label>نوع العينات
  <select className="mt-1 block w-full rounded border p-2"
    value={["تربة ردم", "تربة طبيعية", "رمل", "مكعبات خرسانية", "أسطوانات خرسانية", "لبّات خرسانية", "خلطة أسفلتية", "لبّات أسفلتية", "ركام ناعم", "ركام خشن"].includes(requestExtras.sample_type ?? "") ? requestExtras.sample_type : requestExtras.sample_type ? "__other__" : ""}
    onChange={e => setRequestExtras(previous => ({ ...previous, sample_type: e.target.value === "__other__" ? "أخرى" : e.target.value }))}>
    <option value="">اختيار نوع العينات</option>
    {["تربة ردم", "تربة طبيعية", "رمل", "مكعبات خرسانية", "أسطوانات خرسانية", "لبّات خرسانية", "خلطة أسفلتية", "لبّات أسفلتية", "ركام ناعم", "ركام خشن"].map(value => <option key={value}>{value}</option>)}
    <option value="__other__">أخرى</option>
  </select>
  {requestExtras.sample_type && !["تربة ردم", "تربة طبيعية", "رمل", "مكعبات خرسانية", "أسطوانات خرسانية", "لبّات خرسانية", "خلطة أسفلتية", "لبّات أسفلتية", "ركام ناعم", "ركام خشن"].includes(requestExtras.sample_type) &&
    <input className="mt-1 block w-full rounded border p-2" aria-label="تحديد نوع العينات"
      value={requestExtras.sample_type}
      onChange={e => setRequestExtras(previous => ({ ...previous, sample_type: e.target.value || "أخرى" }))} />}
</label>
<RequestFields fields={requestFields.filter(field => field.key === "sample_quantity_or_weight")} value={requestExtras} onChange={setRequestExtras} /></div>
  </>
)}
<label>{ui("كود العينة")}
  <input className="mt-1 block w-full rounded border bg-gray-100 p-2" type="text"
    value={requestEdit?.sampleCode ?? ""} readOnly aria-describedby="external-sample-code-help" />
  <small id="external-sample-code-help" className="mt-1 block text-gray-600">
    {ui("يعبّئ المدير الفني كود العينة أثناء المراجعة الفنية.")}
  </small>
</label>
</div></fieldset>
{!requestEdit && <fieldset disabled={savingRequest} className="mb-5 rounded-lg border p-4"><legend className="px-2 font-bold">{ui("المراجعة الفنية عند الاستلام")}</legend><div className="grid gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><p className="mb-3 text-sm">{ui("يستكمل المدير الفني هذه البيانات ويوقّع المراجعة بعد حفظ الطلب.")}</p>
<RequestFields fields={reviewFields.filter(field => field.key !== "sample_code")} value={creationReview} onChange={setCreationReview} disabled={savingRequest || currentUser?.role !== "technical_manager"} /></div></div></fieldset>}
<fieldset disabled={savingRequest} className="mb-5 rounded-lg border p-4"><legend className="px-2 font-bold">{ui("تسليم النتائج والمسائل المالية")}</legend><div className="grid gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><RequestFields fields={requestFields.filter(field => ["results_delivery_date", "results_delivery_method", "price_sar"].includes(field.key))} value={requestExtras} onChange={setRequestExtras} /></div><label>{ui("طريقة الدفع")}<select className="mt-1 block w-full rounded border p-2" value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)}><option value="">{ui("يرجى الاختيار")}</option><option value="Cash">{ui("نقدي")}</option><option value="Check">{ui("شيك")}</option><option value="Bank Transfer">{ui("تحويل بنكي")}</option><option value="Account">{ui("على الحساب")}</option></select></label></div></fieldset>
<fieldset disabled={savingRequest} className="mb-5 rounded-lg border p-4"><legend className="px-2 font-bold">{ui("موافقة العميل وقرار مدير المختبر")}</legend><div className="grid gap-3 sm:grid-cols-2"><p>{ui("موافقة العميل أو ممثله المخوّل")}<br/><small>{ui("توقيع من الرابط، أو توثيق موافقة واتساب/بريد أو أمر شراء بعد حفظ الطلب.")}</small></p><p>{ui("قرار مدير المختبر")}<br/><small>{ui("مقبول للتنفيذ / مرفوض / معلق حتى استكمال البيانات.")}</small></p></div></fieldset>
            {/* BUTTONS */}

            <div className="flex justify-end gap-3">

              <button
                onClick={() =>
                  setShowRequestModal(false)
                }
                disabled={savingRequest}
                className="border border-gray-300 px-5 py-2 rounded-lg"
              >
                {ui("إلغاء")}
              </button>

              <button
                onClick={saveExternalRequest}
                disabled={savingRequest}
                className="bg-blue-700 hover:bg-blue-800 disabled:bg-gray-400 text-white px-6 py-2 rounded-lg"
              >
                {savingRequest
                  ? ui("جارٍ حفظ طلب الفحص...")
                  : ui(requestEdit ? "حفظ التعديل" : "حفظ طلب الفحص وإصدار الرابط")}
              </button>

            </div>

          </div>

        </div>

      )}


      {externalCollection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog" aria-modal="true" aria-labelledby="external-collection-title">
          <form className="w-full max-w-sm space-y-4 rounded-xl bg-white p-5" onSubmit={event => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            void registerExternalPayment(externalCollection.payment, true, externalCollection.directPaid, String(values.get("receivedOn")));
          }}>
            <h2 id="external-collection-title" className="text-lg font-bold">{ui("تسجيل تحصيل طلب الفحص")}</h2>
            <p><bdi>{externalCollection.payment.request_no}</bdi> · {formatExternalAmount(externalCollection.payment.remaining_sar)}</p>
            <label className="block">{ui("تاريخ التحصيل")}
              <input className="mt-1 block w-full rounded border p-2" name="receivedOn" type="date" required
                defaultValue={riyadhDate()} max={riyadhDate()} disabled={collecting} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50" disabled={collecting}>
                {ui("تأكيد التحصيل")}
              </button>
              <button type="button" className="rounded border px-4 py-2" disabled={collecting}
                onClick={() => setExternalCollection(null)}>{ui("إلغاء")}</button>
            </div>
          </form>
        </div>
      )}

      {reviewRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="review-title">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6">
            <h2 id="review-title" className="mb-5 text-xl font-bold">{ui("المراجعة الفنية للطلب")} {reviewRequest.request_no}</h2>
            <RequestFields fields={reviewFields} value={reviewDraft} onChange={setReviewDraft} disabled={approvingTechnicalManager !== null} />
            <div className="mt-5 flex gap-3">
              <button disabled={approvingTechnicalManager !== null} onClick={() => approveTechnicalManager(reviewRequest, reviewDraft)} className="rounded-lg bg-green-700 px-5 py-2 text-white disabled:opacity-50">{approvingTechnicalManager !== null ? ui("جارٍ الحفظ...") : ui("حفظ المراجعة والتوقيع")}</button>
              <button disabled={approvingTechnicalManager !== null} onClick={() => setReviewRequest(null)} className="rounded-lg border px-5 py-2">{ui("إلغاء")}</button>
            </div>
          </div>
        </div>
      )}
      {decisionRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="decision-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-6">
            <h2 id="decision-title" className="mb-5 text-xl font-bold">{ui("قرار مدير المختبر —")} {decisionRequest.request_no}</h2>
            <label className="block">{ui("قرار التنفيذ")}
              <select value={executionDecision} disabled={approvingLabManager !== null} onChange={e => setExecutionDecision(e.target.value)} className="mt-2 w-full rounded-lg border p-3">
                <option value="">{ui("اختيار القرار")}</option>
                <option value="مقبول للتنفيذ">{ui("مقبول للتنفيذ")}</option><option value="مرفوض">{ui("مرفوض")}</option><option value="معلق حتى استكمال بيانات">{ui("معلق حتى استكمال بيانات")}</option>
              </select>
            </label>
            <div className="mt-5 flex gap-3">
              <button disabled={approvingLabManager !== null} onClick={() => approveLabManager(decisionRequest)} className="rounded-lg bg-purple-700 px-5 py-2 text-white disabled:opacity-50">{approvingLabManager !== null ? ui("جارٍ الحفظ...") : ui("تسجيل القرار والتوقيع")}</button>
              <button disabled={approvingLabManager !== null} onClick={() => setDecisionRequest(null)} className="rounded-lg border px-5 py-2">{ui("إلغاء")}</button>
            </div>
          </div>
        </div>
      )}
      {consentRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="consent-title">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6">
            <h2 id="consent-title" className="mb-5 text-xl font-bold">{ui("توثيق موافقة العميل —")} {consentRequest.request_no}</h2>
            <label className="mb-4 block">{ui("اسم العميل أو ممثله المخول")}
              <input value={consentName} disabled={savingConsent} onChange={e => setConsentName(e.target.value)} className="mt-1 w-full rounded-lg border p-3" />
            </label>
            <RequestFields fields={approvalFields.map(field => field.key === "customer_approval_method" ? { ...field, options: ["واتساب/بريد موثق", "أمر شراء"] } : field)} value={consentDraft} onChange={setConsentDraft} disabled={savingConsent} />
            <p className="mt-3 text-sm">{ui("يُسجَّل مرجع رسالة الموافقة وتاريخها أو رقم أمر الشراء، أو يُرفق ملف يثبت الموافقة.")}</p>
            <label className="mt-3 block">
              {ui("مرفق موافقة العميل")}
              <input type="file" accept={Object.keys(approvalFileTypes).join(",")} disabled={savingConsent}
                onChange={event => setConsentFile(event.target.files?.[0] ?? null)}
                className="mt-1 block w-full rounded-lg border p-2" />
              <span className="mt-1 block text-sm text-slate-600">{ui("صورة أو ملف PDF أو Word، حتى 10 ميغابايت.")}</span>
            </label>
            <div className="mt-5 flex gap-3">
              <button disabled={savingConsent} onClick={saveDocumentedConsent} className="rounded-lg bg-blue-700 px-5 py-2 text-white disabled:opacity-50">{savingConsent ? ui("جارٍ الحفظ...") : ui("تسجيل موافقة العميل")}</button>
              <button disabled={savingConsent} onClick={() => setConsentRequest(null)} className="rounded-lg border px-5 py-2">{ui("إلغاء")}</button>
            </div>
          </div>
        </div>
      )}
    </ProtectedRoute>
  );
}
