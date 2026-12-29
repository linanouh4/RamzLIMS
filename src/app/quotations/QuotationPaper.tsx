import { saudiRiyalsInWords } from "./saudiRiyalsInWords";
import type { SavedQuote } from "./QuotationForm";
import { quotationAmounts, defaultCustomerResponsibilities, defaultQuotationConditions } from "./quotationPricing";
import { companyBankAccounts } from "@/lib/companyBankAccounts";

const khobarBranchId = 3;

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
  const amounts = quotationAmounts(total, quote.vat_mode);
  const totalInWords = saudiRiyalsInWords(amounts.total);
  const bank = Number(quote.branch_id) === khobarBranchId ? companyBankAccounts.bilad : companyBankAccounts.rajhi;
  const approved = quote.status === "Approved" && quote.approved_by != null;
  const signedBySaleh = approved && Number(quote.approved_by) === 4;
  const rows = quote.quotation_items;
  const branch = Number(quote.branch_id);
  const currentFormat = quote.vat_mode != null || quote.quotation_conditions != null;
  const certificates = currentFormat ? [
    ...(branch === 1 && rows.length > 0 &&
        rows.every(item => item.saac_scope_status === "ضمن نطاق الاعتماد")
      ? [{ src: "/quotation-assets/saac-qurayyat.webp", title: "شهادة اعتماد SAAC - القريات" }] : []),
    ...(branch === 3
      ? [{ src: "/quotation-assets/saso-khobar.webp", title: "ترخيص مختبر خاص SASO - الخبر" }] : []),
    ...(branch === 1 || branch === 3
      ? [{ src: "/quotation-assets/iso-9001.webp", title: "شهادة نظام إدارة الجودة ISO 9001:2015" }] : []),
  ] : [];
  const signature = approved ? printImageUrl(quote.approval_signature) : null;
  const seal = approved ? printImageUrl(quote.approval_company_stamp) : null;
  return (
    <article dir="rtl" className="qf-paper bg-white text-black">
      <style>{`
        .qf-paper {
          --qf-navy: #14324e;
          --qf-blue: #225881;
          --qf-ice: #edf5fb;
          --qf-rule: #adbfce;
          font-family: Tahoma, Arial, sans-serif;
          line-height: 1.55;
        }
        .qf-paper p { margin: .35em 0; }
        .qf-paper h2 { color: var(--qf-navy); font-weight: bold; margin-top: .8em; }
        .qf-paper .qf-head td { border-color: var(--qf-rule); }
        .qf-paper .qf-head td:nth-child(3) { color: var(--qf-navy); background: var(--qf-ice); }
        .qf-quote-meta {
          padding: 1mm 2mm;
          border-block: 1px solid var(--qf-rule);
          color: var(--qf-navy);
          background: var(--qf-ice);
        }
        .qf-recipient-band strong, .qf-approval-left strong { color: var(--qf-navy); }
        .qf-closing { margin-top: 2.5mm; }
        .qf-payment-details {
          padding: .8mm 2mm;
          margin-bottom: 1mm;
          width: max-content;
          max-width: 100%;
          border-inline-start: 2px solid var(--qf-blue);
          background: var(--qf-ice);
        }
        .qf-payment-accounts { display: flex; flex-wrap: wrap; gap: 0 3mm; }
        .qf-payment-details bdi { max-width: 100%; overflow-wrap: anywhere; }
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
          margin-top: 1.5mm;
        }
        .qf-approval-left-stamps img {
          display: block;
          width: auto;
          height: 24mm;
          max-width: min(42mm, 45%);
          object-fit: contain;
        }
        .qf-approval-left:has(.qf-approval-pair) {
          position: relative;
          isolation: isolate;
          min-width: min(76.4mm, 100%);
          min-height: 34mm;
        }
        .qf-approval-left-stamps.qf-approval-pair {
          position: absolute;
          top: 3mm;
          left: 14mm;
          display: grid;
          grid-template-columns: 6fr 30fr 12fr;
          width: min(62.4mm, calc(100% - 14mm));
          margin: 0;
          opacity: .66;
          mix-blend-mode: multiply;
          pointer-events: none;
        }
        .qf-approval-pair img {
          width: 100%;
          height: 31mm;
          max-width: none;
          grid-row: 1;
          mix-blend-mode: multiply;
        }
        .qf-approval-pair [data-quote-stamp] { grid-column: 1 / 3; z-index: 1; }
        .qf-approval-pair [data-quote-signature] { grid-column: 2 / 4; }
        .qf-approval-print-image { display: none; }
        .qf-paper .qf-approval-left p { margin: .35mm 0 0; }
        .qf-lines { width: 100%; border-collapse: collapse; margin: .85em 0; font-size: .88em; }
        .qf-lines th, .qf-lines td {
          border: 1px solid var(--qf-rule);
          padding: 4px;
          text-align: center;
          overflow-wrap: anywhere;
        }
        .qf-lines thead th { background: var(--qf-navy); color: white; }
        .qf-lines thead th:is(:nth-child(1), :nth-child(3), :nth-child(4)),
        .qf-lines tbody tr:not(.qf-total) td:first-child { white-space: nowrap; }
        .qf-lines tbody tr:nth-child(even) { background: #f7fafc; }
        .qf-lines tbody .qf-total { color: var(--qf-navy); background: var(--qf-ice); }
        .qf-lines .qf-total-amount { font-weight: bold; }
        .qf-stamped-document { width: 100%; border-collapse: collapse; }
        .qf-stamped-document > thead > tr > td,
        .qf-stamped-document > tbody > tr > td {
          padding: 0; border: 0; vertical-align: top; text-align: start;
        }
        .qf-recipient-band { padding: 1mm 0; overflow-wrap: anywhere; }
        .qf-recipient-line {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: .75em;
          padding-inline-end: 13%;
        }
        .qf-recipient-honorific { flex-shrink: 0; }
        @media screen and (max-width: 480px) {
          .qf-recipient-line { padding-inline-end: 0; }
        }
        .qf-certificates { margin-top: 6mm; }
        .qf-certificate-heading { text-align: center; }
        .qf-certificate-sheet {
          margin: 6mm auto;
          width: min(100%, 194mm);
          text-align: center;
        }
        .qf-certificate-sheet img {
          display: block;
          width: 100%;
          height: auto;
          object-fit: contain;
        }
        .qf-certificate-sheet figcaption { font-size: 9pt; margin: 2mm 0; }
        @media print {
          @page { size: A4 portrait; margin: 10mm 12mm; }
          @page ramzCertificatePortrait { size: A4 portrait; margin: 8mm; }
          @page ramzCertificateLandscape { size: A4 landscape; margin: 8mm; }
          .qf-paper .qf-certificates { margin: 0; padding: 0; }
          .qf-paper .qf-certificate-heading,
          .qf-paper .qf-certificate-sheet figcaption { display: none; }
          .qf-paper .qf-certificate-sheet {
            page: ramzCertificatePortrait;
            break-before: page;
            break-inside: avoid;
            box-sizing: border-box;
            margin: 0 auto;
            padding: 0;
            width: 193mm;
            max-width: 100%;
            height: 279mm;
          }
          .qf-paper .qf-certificate-sheet[data-orientation="landscape"] {
            page: ramzCertificateLandscape;
            width: 280mm;
            height: 192mm;
          }
          .qf-paper .qf-certificate-sheet img {
            width: 100%;
            height: 100%;
            object-fit: contain;
          }
          .qf-paper { font-size: 10pt; line-height: 1.22; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
          .qf-paper p { margin: .15em 0; }
          .qf-paper .qf-quote-meta { margin: 1.5mm 0; font-size: 10pt; }
          .qf-paper h2 { margin-top: .55em; break-after: avoid; }
          .qf-paper .qf-head td { padding: 2px 4px; }
          .qf-paper .qf-head img { width: 74px !important; }
          .qf-paper .qf-lines { margin: .55em 0; }
          .qf-paper .qf-lines th, .qf-paper .qf-lines td { padding: 2px 3px; }
          .qf-paper .qf-lines > thead { display: table-row-group; }
          .qf-paper .qf-lines tr, .qf-paper .qf-closing { break-inside: avoid; }
          .qf-stamped-document > thead { display: table-header-group; break-inside: avoid; }
          .qf-paper .qf-approval-left { margin-top: 3mm; }
          .qf-paper .qf-approval-left-stamps img { height: 20mm; }
          .qf-paper .qf-approval-left:has(.qf-approval-pair) { min-height: 29mm; }
          .qf-paper .qf-approval-pair img { height: 26mm; }
          .qf-approval-pair:has(.qf-approval-print-image) > img { display: none; }
          .qf-approval-pair .qf-approval-print-image {
            display: block;
            grid-area: 1 / 1 / 2 / -1;
            width: 100%;
            height: 26mm;
          }
        }
      `}</style>

      <div className="qf-quotation-document">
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
              <p className="qf-recipient-line">
                <span>السادة / <strong>{quote.customer_name}</strong></span>{" "}
                <span className="qf-recipient-honorific">المحترمين</span>
              </p>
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
              <td>{item.quantity}</td><td>{new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(item.unit_price)}</td>
              <td>{price.format(item.line_total)}</td><td className="whitespace-pre-line">{item.method_or_notes || "—"}</td>
              <td>{item.saac_scope_status || "لم تُحدّد"}</td>
            </tr>
          ))}
          {quote.vat_mode && <>
            <tr className="qf-total">
              <th colSpan={5}>
                {quote.vat_mode === "inclusive" ? "أسعار البنود شاملة الضريبة" : "أسعار البنود غير شاملة الضريبة"}
              </th>
              <td colSpan={3}>{price.format(total)}</td>
            </tr>
            <tr className="qf-total">
              <th colSpan={5}>الإجمالي قبل الضريبة</th>
              <td colSpan={3}>{price.format(amounts.subtotal)}</td>
            </tr>
            <tr className="qf-total">
              <th colSpan={5}>ضريبة القيمة المضافة (15%)</th>
              <td colSpan={3}>{price.format(amounts.vat)}</td>
            </tr>
          </>}
          <tr className="qf-total qf-total-amount">
            <th colSpan={5}>{quote.vat_mode ? "الإجمالي شامل الضريبة (ريال سعودي)" : "الإجمالي (ريال سعودي)"}</th>
            <td colSpan={3}>{price.format(amounts.total)}</td>
          </tr>
          {totalInWords && <tr className="qf-total"><th colSpan={2}>الإجمالي كتابةً</th><td colSpan={6} dir="rtl">{totalInWords}</td></tr>}
        </tbody>
      </table>

      {(quote.customer_responsibilities ?? defaultCustomerResponsibilities).trim() && <>
        <h2>مسؤوليات العميل</h2>
        <div className="whitespace-pre-line break-words">
          {quote.customer_responsibilities ?? defaultCustomerResponsibilities}
        </div>
      </>}

      {(quote.quotation_conditions ?? defaultQuotationConditions).trim() && <>
        <h2>الشروط والملاحظات</h2>
        <div className="whitespace-pre-line break-words">
          {quote.quotation_conditions ?? defaultQuotationConditions}
        </div>
      </>}

      <div className="qf-closing">
        <div className="qf-payment-details">
          <p>حساب المختبر البنكي ({bank.name}) للتحويل المالي عليه:</p>
          <p className="qf-payment-accounts" dir="ltr">
            <bdi>NO: {bank.account}</bdi>
            <bdi>IBAN: {bank.iban}</bdi>
          </p>
        </div>
        <p>نأمل أن نوفّق بخدمتكم في جميع الأعمال المخبرية لمشاريعكم الجارية، وفي حالة وجود أي استفسار يرجى الاتصال بنا على الأرقام الموضحة أدناه.</p>
        <p>وتفضلوا بقبول فائق الاحترام ،،،،،</p>
        <div className="qf-approval-left">
          <div>
            <strong>شركة رمز الإمارات لفحص التربة والخرسانة</strong>
            <p>{signedBySaleh ? "المدير الفني م. صالح" : "مدير المختبر م. لينا نوح"}</p>
            {approved && quote.approved_at && (
              <p>تم الاعتماد بتاريخ {new Date(quote.approved_at).toLocaleDateString("ar-SA", { timeZone: "Asia/Riyadh" })}</p>
            )}
          </div>
          {(seal || signature) && (
            <div className={seal && signature ? "qf-approval-left-stamps qf-approval-pair" : "qf-approval-left-stamps"}>
              {seal && <img data-quote-stamp src={seal} alt="ختم الشركة" />}
              {signature && <img data-quote-signature src={signature} alt="توقيع المعتمد" />}
            </div>
          )}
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
            border-top: 1px solid var(--qf-blue);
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
            margin: 2mm 0 0;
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
      </div>
      {certificates.length > 0 && (
        <section className="qf-certificates" aria-label="التراخيص والاعتمادات">
          <h2 className="qf-certificate-heading">التراخيص والاعتمادات | Licenses & Certifications</h2>
          {certificates.map(certificate => (
            <figure key={certificate.src} className="qf-certificate-sheet"
              data-orientation={certificate.src.endsWith("saac-qurayyat.webp") ? "landscape" : "portrait"}>
              <img src={certificate.src} alt={certificate.title} />
              <figcaption>{certificate.title}</figcaption>
            </figure>
          ))}
        </section>
      )}
    </article>
  );
}
