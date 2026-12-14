import { saudiRiyalsInWords } from "./saudiRiyalsInWords";
import type { SavedQuote } from "./QuotationForm";

const price = new Intl.NumberFormat("ar-SA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function QuotationHeader() {
  return (
    <table dir="ltr" className="qf-head w-full border-collapse text-center text-black"
      style={{ fontFamily: "Arial, sans-serif", fontSize: "12px" }}>
      <tbody>
        <tr>
          <td className="border border-black p-1 text-left">Document code: QF 701/03</td>
          <td rowSpan={3} className="w-1/5 border border-black p-1">
            <img src="/quotation-assets/qf70103-logo.png"
              alt="شركة رمز الإمارات لفحص التربة والخرسانة"
              width={110} height={75}
              style={{ width: "95px", height: "auto", margin: "0 auto" }} />
          </td>
          <td rowSpan={3} className="border border-black p-2 font-bold">
            Controlled document /Quote
          </td>
          <td className="border border-black p-1 text-left">Issue/Rev # 2/4</td>
        </tr>
        <tr>
          <td className="border border-black p-1 text-left">Issue Date: 31/12/2023</td>
          <td className="border border-black p-1 text-left">Copy #</td>
        </tr>
        <tr>
          <td className="border border-black p-1 text-left">Revision Date: 12/08/2026</td>
          <td className="border border-black p-1 text-left">Page</td>
        </tr>
      </tbody>
    </table>
  );
}

function printImageUrl(value: string | null | undefined) {
  const src = value?.trim();
  if (!src || /[<>"\\\r\n]/.test(src)) return null;
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(src)) return src;
  try {
    const url = new URL(src, window.location.origin);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export default function QuotationPaper({ quote, total }: { quote: SavedQuote; total: number }) {
  const totalInWords = saudiRiyalsInWords(total);
  const approved = quote.status === "Approved" && quote.approved_by != null;
  const signedBySaleh = approved && Number(quote.approved_by) === 4;
  const rows = quote.quotation_items;
  const signature = approved ? printImageUrl(quote.approval_signature) : null;
  const seal = approved ? printImageUrl(quote.approval_company_stamp) : null;
  return (
    <article dir="rtl" className="qf-paper bg-white text-black">
      <style>{`
        .qf-paper { font-family: Tahoma, Arial, sans-serif; line-height: 1.55; }
        .qf-paper p { margin: .35em 0; }
        .qf-paper h2 { font-weight: bold; margin-top: .8em; }
        .qf-approval-left {
          width: max-content;
          max-width: 100%;
          margin: 4mm auto 0 0;
          text-align: left;
          line-height: 1.35;
          break-inside: avoid;
        }
        .qf-approval-left-stamps {
          display: flex;
          direction: ltr;
          align-items: center;
          gap: 4mm;
          margin-bottom: 1.5mm;
        }
        .qf-approval-left-stamps img {
          display: block;
          width: auto;
          height: 24mm;
          max-width: min(42mm, 45%);
          object-fit: contain;
        }
        .qf-paper .qf-approval-left p { margin: .35mm 0 0; }
        .qf-lines { width: 100%; border-collapse: collapse; margin: .85em 0; font-size: .88em; }
        .qf-lines th, .qf-lines td { border: 1px solid #222; padding: 4px; text-align: center; overflow-wrap: anywhere; }
        .qf-lines th { background: #eee; }
        .qf-stamped-document { width: 100%; border-collapse: collapse; }
        .qf-stamped-document > thead > tr > td,
        .qf-stamped-document > tbody > tr > td {
          padding: 0; border: 0; vertical-align: top; text-align: start;
        }
        .qf-recipient-band { padding: 1mm 0; overflow-wrap: anywhere; }
        @media print {
          @page { size: A4 portrait; margin: 10mm 12mm 20mm; }
          .qf-paper { font-size: 9.5pt; line-height: 1.3; }
          .qf-paper p { margin: .2em 0; }
          .qf-paper .qf-quote-meta { margin: 1.5mm 0; font-size: 9pt; }
          .qf-paper h2 { margin-top: .55em; break-after: avoid; }
          .qf-paper .qf-head { font-size: 10px !important; }
          .qf-paper .qf-head td { padding: 2px 4px; }
          .qf-paper .qf-head img { width: 74px !important; }
          .qf-paper .qf-lines { margin: .55em 0; }
          .qf-paper .qf-lines th, .qf-paper .qf-lines td { padding: 3px; }
          .qf-paper .qf-lines > thead { display: table-row-group; }
          .qf-paper .qf-lines tr, .qf-paper .qf-closing { break-inside: avoid; }
          .qf-stamped-document > thead { display: table-header-group; break-inside: avoid; }
          .qf-paper .qf-approval-left {
            display: flex;
            flex-direction: row-reverse;
            align-items: center;
            gap: 4mm;
            margin-top: 3mm;
          }
          .qf-paper .qf-approval-left-stamps { margin-bottom: 0; }
          .qf-paper .qf-approval-left-stamps img { height: 20mm; }
        }
      `}</style>

      <table className="qf-stamped-document" dir="rtl">
        <thead><tr><td><QuotationHeader /></td></tr></thead>
        <tbody><tr><td>
          
      <div dir="ltr" className="qf-quote-meta my-2 flex flex-wrap justify-between gap-2 text-sm">
        <span>File NO: Quote No- <bdi>{quote.quote_no}</bdi></span>
        <span>Date: <bdi>{quote.quote_date}</bdi> G</span>
      </div>
      {!approved && <p className="text-center font-bold">مسودة</p>}

      
          <div className="qf-recipient-band">
            <div>
              <p>السادة / <strong>{quote.customer_name}</strong> المحترمين</p>
      <p>عناية المكرم / {quote.contact_person || "—"} المحترم</p>
      <p>إيميل: <bdi>{quote.email || "—"}</bdi>　 رقم جوال: <bdi>{quote.mobile || "—"}</bdi></p>
                  </div>
            
          </div>
      <p>تحية طيبة وبعد ،،،،</p>
      <h2 className="text-center">الموضوع: {quote.subject}</h2>
      <p>
        بناءً على طلبكم يسرنا أن نقدم لسعادتكم عرض أسعارنا لأعمال التربة والخرسانة
        للمشروع {quote.project_name || "المذكور أعلاه"} بمدينة {quote.city || "—"}، منطقة {quote.region || "—"}.
        نأمل أن ينال عرضنا هذا قبولكم، وفي حال وجود أية استفسارات بهذا الموضوع نرجو من سعادتكم عدم التردد في الاتصال بنا.
      </p>

      <table className="qf-lines">
        <thead><tr>
          {["م","نوع الاختبار","الوحدة","الكمية","السعر الإفرادي","إجمالي السعر (ريال سعودي)","ملاحظات أو طريقة الاختبار","حالة اعتماد الاختبار من الساك"].map(label =>
            <th key={label} scope="col">{label}</th>
          )}
        </tr></thead>
        <tbody>
          {rows.map(item => (
            <tr key={item.line_no}>
              <td>{item.line_no}</td><td>{item.test_name}</td><td>{item.unit}</td>
              <td>{item.quantity}</td><td>{price.format(item.unit_price)}</td>
              <td>{price.format(item.line_total)}</td><td className="whitespace-pre-line">{item.method_or_notes || "—"}</td>
              <td>{item.saac_scope_status || "لم تُحدّد"}</td>
            </tr>
          ))}
          <tr><th colSpan={5}>الإجمالي (ريال سعودي)</th><td colSpan={3}>{price.format(total)}</td></tr>
          {totalInWords && <tr><th colSpan={2}>الإجمالي كتابةً</th><td colSpan={6} dir="rtl">{totalInWords}</td></tr>}
        </tbody>
      </table>

      <h2>مسؤوليات العميل</h2>
      <p>توفير المخططات الهندسية للمباني والقرار المساحي إذا أمكن من طرفكم وتحديد مواقعها.</p>
      <p>توفير مساعد أو عامل أثناء الاختبار، مع إبلاغنا بموعد الاختبار قبل 24 ساعة.</p>
      <h2>بعض الشروط</h2>
      <p>مدة صلاحية هذا العرض خلال شهر من تاريخه.</p>
      <p>في حالة موافقتكم على هذا العرض يرجى التكرم بتزويدنا بأمر شراء من شركتكم الموقرة.</p>
      <p>تحتفظ شركة رمز الإمارات بحقها في الاحتفاظ بالتقارير أو إيقاف تقديم الخدمات إذا تأخر العميل في سداد الفواتير المستحقة خلال فترة السداد المتفق عليها في البند التالي.</p>
      <p>يجب تسديد 100% من الفاتورة في غضون 10 أيام كحد أقصى من تاريخ إصدار الفاتورة، ومبلغ تأمين عند البدء في تنفيذ الأعمال بنسبة 50% من قيمة الفاتورة.</p>
      <p>حساب المختبر البنكي (مصرف الراجحي) للتحويل المالي عليه:</p>
      <p dir="ltr" className="text-center">NO: 554608010658441　 IBAN: SA32 8000 0554 6080 1065 8441</p>
      <div className="qf-closing">
        <p>نأمل أن نوفّق بخدمتكم في جميع الأعمال المخبرية لمشاريعكم الجارية، وفي حالة وجود أي استفسار يرجى الاتصال بنا على الأرقام الموضحة أدناه.</p>
        <p>وتفضلوا بقبول فائق الاحترام ،،،،،</p>
        <div className="qf-approval-left">
              {approved && (
                <div className="qf-approval-left-stamps">
                  {seal && <img src={seal} alt="ختم الشركة" />}
                  {signature && <img src={signature} alt="توقيع المعتمد" />}
                </div>
              )}
              <div>
                <strong>شركة رمز الإمارات لفحص التربة والخرسانة</strong>
                <p>{signedBySaleh ? "المدير الفني م. صالح" : "مدير المختبر م. لينا نوح"}</p>
                {approved && quote.approved_at && (
                  <p>تم الاعتماد بتاريخ {new Date(quote.approved_at).toLocaleDateString("ar-SA", { timeZone: "Asia/Riyadh" })}</p>
                )}
              </div>
            </div>
      </div>
        </td></tr></tbody>
</table>
      <div className="qf-page-end">
      <footer className="qf-contact" dir="rtl">
        <style>{`
          .qf-paper .qf-contact {
            margin-top: 6mm;
            padding-top: 2mm;
            border-top: 1px solid #222;
            color: #111;
            font-size: 9pt;
            line-height: 1.65;
            break-inside: avoid;
          }
          .qf-footer-branches {
            display: grid;
            grid-template-columns: 1.05fr 1fr 1.15fr;
            gap: 1mm 3mm;
            text-align: right;
            align-items: baseline;
          }
          .qf-footer-address { grid-column: span 2; }
          .qf-footer-branches bdi { white-space: nowrap; }
          .qf-footer-branches a { color: inherit; text-decoration: none; }
          @media screen and (max-width: 640px) {
            .qf-footer-branches { grid-template-columns: 1fr; }
            .qf-footer-address { grid-column: auto; }
          }
        `}</style>
        <div className="qf-footer-branches">
          <div className="qf-footer-address">
            * المقر الرئيسي: مدينة القريات – مقابل البلدية القديمة – حي السديرية
          </div>
          <div>* الإدارة، ت: <bdi dir="ltr">0509982399 – 0509173884</bdi></div>

          <div>* الخبر والدمام، ت: <bdi dir="ltr">0554187910</bdi></div>
          <div>* مكة وجدة، ت: <bdi dir="ltr">0576120827</bdi></div>
          <div>* للتواصل: <a href="mailto:info@ramzalemarat.com"><bdi dir="ltr">info@ramzalemarat.com</bdi></a></div>

          <div>* سكاكا ودومة الجندل، ت: <bdi dir="ltr">0532720004</bdi></div>
          <div>* طريف وعرعر، ت: <bdi dir="ltr">0554596469</bdi></div>
          <div>* الموقع الإلكتروني: <a href="http://www.ramzalemarat.com"><bdi dir="ltr">www.ramzalemarat.com</bdi></a></div>
        </div>
      </footer>
      </div>
      <style>{`
        @media print {
          .qf-paper .qf-page-end {
            break-inside: avoid;
          }
          .qf-paper .qf-page-end footer.qf-contact {
            margin: 5mm 0 0;
            padding: 1mm 0 0;
            font-size: 8pt;
            line-height: 1.25;
          }
          .qf-page-end .qf-footer-branches {
            grid-template-columns: 1fr 1fr 1.2fr;
            gap: .5mm 2mm;
          }
        }
      `}</style>
    </article>
  );
}