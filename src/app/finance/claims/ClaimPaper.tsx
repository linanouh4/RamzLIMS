import { money } from "../finance-ui";
import { claimApproval, type ClaimDocument } from "./claim-data";
import ClaimHeader from "./ClaimHeader";

import { saudiRiyalsInWords } from "../../quotations/saudiRiyalsInWords";
const lineMoney = new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR", minimumFractionDigits: 2, maximumFractionDigits: 4 });

export default function ClaimPaper({ claim, branch, preview = false }: {
  claim: ClaimDocument;
  branch: string;
  preview?: boolean;
}) {
  const accountantSignature = !preview && claim.accountant_approved_at ? claim.accountant_approval_signature : null;
  const labSignature = !preview && claim.admin_approved_at ? claim.admin_approval_signature : null;
  const companyStamp = !preview && claim.admin_approved_at ? claim.admin_approval_stamp : null;
  const totalInWords = saudiRiyalsInWords(Number(claim.total)) ?? claim.total_in_words;
  const labelRow = accountantSignature || labSignature || companyStamp ? "row-start-2" : "row-start-1";

  return <article dir="rtl" className="space-y-5 bg-white p-4 text-slate-950 shadow-sm sm:p-8 print:p-0 print:shadow-none">
    <style>{`
      .claim-approval-pair {
        direction: ltr;
        display: grid;
        grid-template-columns: 1fr 3fr 1fr;
        isolation: isolate;
      }
      .claim-approval-pair img {
        grid-row: 1;
        width: 100%;
        mix-blend-mode: multiply;
      }
      .claim-approval-pair [data-claim-signature] { grid-column: 2 / 4; }
      .claim-approval-pair [data-claim-stamp] { grid-column: 1 / 3; z-index: 1; }

      @media print {
      @page { size: A4; margin: 12mm }
      thead { display: table-header-group }
      tr { break-inside: avoid }
    }`}</style>

    <ClaimHeader claim={claim} branch={branch} preview={preview} />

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
          <tr>{["رقم", "بيان الأعمال", "رقم الرخصة", "اسم الحي", "تاريخ الاختبار", "رقم التقرير", "عدد النقاط", claim.vat_included ? "السعر شامل الضريبة (ر.س)" : "السعر بدون ضريبة (ر.س)"]
            .map(label => <th key={label} scope="col">{label}</th>)}</tr>
        </thead>
        <tbody>
          {claim.items.map((item, index) => <tr key={index} className="align-top">
            <td>{index + 1}</td><td className="whitespace-pre-wrap break-words">{item.description}</td>
            <td className="break-all"><bdi>{item.permit_number || "—"}</bdi></td><td>{item.district || "—"}</td>
            <td><bdi>{item.test_date || "—"}</bdi></td><td className="break-all"><bdi>{item.report_number || "—"}</bdi></td>
            <td>{item.points ?? "—"}</td><td className="text-end">{lineMoney.format(item.amount)}</td>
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
      {totalInWords && <p><strong>الإجمالي كتابةً: </strong>{totalInWords}</p>}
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
      <div className="grid grid-cols-2 items-end gap-x-6 gap-y-1 pt-4 text-center font-semibold">
        {accountantSignature && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={accountantSignature} alt="توقيع المحاسب"
            className="col-start-1 row-start-1 mx-auto h-20 max-w-full object-contain" />
        )}
        {(labSignature || companyStamp) && (
          <div className={`col-start-2 row-start-1 mx-auto w-full max-w-52 ${labSignature && companyStamp ? "claim-approval-pair" : "flex justify-center"}`}>
            {labSignature && (
              // eslint-disable-next-line @next/next/no-img-element
              <img data-claim-signature src={labSignature} alt="توقيع مدير المختبر" className="h-20 max-w-full object-contain" />
            )}
            {companyStamp && (
              // eslint-disable-next-line @next/next/no-img-element
              <img data-claim-stamp src={companyStamp} alt="ختم الشركة" className="h-20 max-w-full object-contain" />
            )}
          </div>
        )}
        <p className={`col-start-1 ${labelRow} border-t pt-2`}>إدارة الحسابات</p>
        <p className={`col-start-2 ${labelRow} border-t pt-2`}>مدير المختبر</p>
      </div>
    </section>
  </article>;
}
