import { money } from "../finance-ui";
import { claimApproval, claimApprovalStatus, type ClaimDocument } from "./claim-data";

export default function ClaimPaper({ claim, branch, preview = false }: {
  claim: ClaimDocument;
  branch: string;
  preview?: boolean;
}) {
  return <article dir="rtl" className="space-y-5 bg-white p-4 text-slate-950 shadow-sm sm:p-8 print:p-0 print:shadow-none">
    <style>{`@media print {
      @page { size: A4; margin: 12mm }
      thead { display: table-header-group }
      tr { break-inside: avoid }
    }`}</style>

    <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/ramz-company-logo.png" alt="شركة رمز الإمارات" className="h-16 w-32 object-contain" />
      <div>
        <p className="font-semibold">شركة رمز الإمارات لفحص التربة والخرسانة</p>
        <p>{branch}</p>
      </div>
      <div>
        <h1 className="font-bold">مطالبة مالية رقم <bdi>{claim.claim_number}</bdi></h1>
        <time dateTime={claim.issue_date} dir="ltr">{claim.issue_date}</time>
        <p>{preview ? "معاينة قبل الحفظ" : claimApprovalStatus(claim)}</p>
      </div>
    </header>

    <section className="space-y-2 break-words">
      <p>السادة / {claim.client_name} المحترمين</p>
      {claim.attention && <p>عناية السيد / {claim.attention} المحترم</p>}
      <p>تحية طيبة وبعد،</p>
      {claim.project_name && <p><strong>المشروع</strong> {claim.project_name}</p>}
      <p><strong>الموضوع</strong> مطالبة مالية رقم (<bdi>{claim.claim_number}</bdi>) عن {claim.subject}</p>
    </section>

    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full border-collapse text-sm print:text-xs [&_td]:border [&_td]:p-1.5 [&_th]:border [&_th]:p-1.5">
        <thead className="bg-slate-100 text-start">
          <tr>{["رقم", "بيان الأعمال", "رقم الرخصة", "اسم الحي", "تاريخ الاختبار", "رقم التقرير", "عدد النقاط", "السعر بالريال"]
            .map(label => <th key={label} scope="col">{label}</th>)}</tr>
        </thead>
        <tbody>
          {claim.items.map((item, index) => <tr key={index} className="align-top">
            <td>{index + 1}</td><td className="whitespace-pre-wrap break-words">{item.description}</td>
            <td className="break-all"><bdi>{item.permit_number || "—"}</bdi></td><td>{item.district || "—"}</td>
            <td><bdi>{item.test_date || "—"}</bdi></td><td className="break-all"><bdi>{item.report_number || "—"}</bdi></td>
            <td>{item.points ?? "—"}</td><td className="text-end">{money.format(item.amount)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <section className="break-inside-avoid space-y-3">
      <dl className="ms-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-4 gap-y-2 border p-3 text-sm">
        <dt>الإجمالي بدون ضريبة</dt><dd>{money.format(claim.subtotal)}</dd>
        <dt>ضريبة القيمة المضافة ({claim.vat_rate}٪)</dt><dd>{money.format(claim.vat_amount)}</dd>
        <dt className="font-bold">الإجمالي شامل الضريبة</dt><dd className="font-bold">{money.format(claim.total)}</dd>
      </dl>
      {claim.total_in_words && <p><strong>الإجمالي كتابةً</strong> {claim.total_in_words}</p>}
    </section>

    <section className="break-inside-avoid space-y-2 text-sm">
      <p>يُسدّد كامل مبلغ المطالبة خلال {claim.payment_days} يومًا من تاريخ الإصدار.</p>
      {claim.terms && <p className="whitespace-pre-wrap break-words">{claim.terms}</p>}
      {claim.bank_details && <div>
        <h2 className="font-bold">بيانات الحساب البنكي للتحويل</h2>
        <p dir="auto" className="whitespace-pre-wrap break-words">{claim.bank_details}</p>
      </div>}
      <p className="pt-2">وتفضلوا بقبول فائق الاحترام.</p>
      {!preview && Object.values(claimApproval).map(approval => {
        const date = claim[approval.date];
        return date && <p key={approval.date}>
          موافقة {approval.label} · {claim[approval.name]} · {new Intl.DateTimeFormat("ar-SA", {
            calendar: "gregory", timeZone: "Asia/Riyadh", dateStyle: "medium",
          }).format(new Date(date))}
        </p>;
      })}
      <div className="grid grid-cols-2 gap-6 pt-4 text-center font-semibold">
        <div className="border-t pt-2">
          <p>إدارة الحسابات</p>
          {!preview && claim.accountant_approved_at && claim.accountant_approval_signature && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={claim.accountant_approval_signature} alt="توقيع المحاسب" className="mx-auto h-20 max-w-full object-contain" />
          )}
        </div>
        <div className="border-t pt-2">
          <p>مدير المختبر</p>
          {!preview && claim.admin_approved_at && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            {claim.admin_approval_signature && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={claim.admin_approval_signature} alt="توقيع مدير المختبر" className="h-20 max-w-full object-contain" />
            )}
            {claim.admin_approval_stamp && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={claim.admin_approval_stamp} alt="ختم الشركة" className="h-20 max-w-full object-contain" />
            )}
          </div>}
        </div>
      </div>
    </section>
  </article>;
}
