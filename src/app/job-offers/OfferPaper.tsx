import styles from "./offer.module.css";

export const fields = [
  { key: "offerDate", ar: "تاريخ العرض", en: "Offer date", type: "date" },
  { key: "candidate", ar: "اسم المرشح", en: "Candidate name", max: 60 },
  { key: "nationalityId", ar: "الجنسية / رقم الهوية", en: "Nationality / ID", max: 54 },
  { key: "jobTitle", ar: "المسمّى الوظيفي", en: "Job title", max: 54 },
  { key: "probation", ar: "فترة التجربة", en: "Probation", max: 42 },
  { key: "workingHours", ar: "عدد ساعات العمل", en: "Working hours", max: 42 },
  { key: "salary", ar: "الراتب الأساسي", en: "Monthly salary", max: 30 },
  { key: "transport", ar: "بدل النقل", en: "Transport allowance", max: 48 },
  { key: "housing", ar: "بدل السكن", en: "Housing allowance", max: 30 },
  { key: "insurance", ar: "الرعاية الطبية", en: "Medical insurance", max: 48 },
  { key: "vacation", ar: "الإجازة السنوية", en: "Annual vacation", max: 42 },
  { key: "duration", ar: "مدة العقد", en: "Contract duration", max: 42 },
  { key: "remarks", ar: "ملاحظات", en: "Remarks", max: 180, multiline: true },
  { key: "joiningDate", ar: "تاريخ المباشرة", en: "Joining date", type: "date" },
] as const;

export type OfferLanguage = "ar" | "en";
export type FieldKey = (typeof fields)[number]["key"];
export type Draft = Partial<Record<FieldKey, string>>;

export type SavedOffer = {
  id: string;
  token: string;
  language: OfferLanguage;
  terms: Draft;
  company_name: string;
  company_signature: string;
  company_signed_at: string;
  candidate_signature: string | null;
  candidate_signature_image: string | null;
  candidate_signed_at: string | null;
};

export function OfferPaper({ offerLanguage, values, offer }: {
  offerLanguage: OfferLanguage;
  values: Draft;
  offer?: SavedOffer;
}) {
  const arabic = offerLanguage === "ar";
  const title = arabic ? "عرض وظيفي" : "Job Offer";
  const company = arabic
    ? "شركة رمز الإمارات لفحص التربة والخرسانة"
    : "Ramz Al-Emarat Soil and Concrete Inspection Co.";

  function valueFor(key: FieldKey) {
    const value = values[key]?.trim();
    if (!value) return null;
    return key === "offerDate" || key === "joiningDate"
      ? value.replaceAll("-", "/")
      : value;
  }

  return (
      <article className={styles.paper} lang={offerLanguage} dir={arabic ? "rtl" : "ltr"}>
        <header className={styles.header}>
          <div className={styles.emblem} aria-hidden="true">
            <img src="/ramz-company-logo.png" alt="" />
          </div>
          <div>
            <p className={styles.company}>{company}</p>
            <h1>{title}</h1>
          </div>
        </header>
        <p className={styles.date}>
          <strong>{arabic ? "تاريخ العرض" : "Offer date"}</strong>
          <bdi>{valueFor("offerDate") ?? "____ / ____ / ________"}</bdi>
        </p>
        <table className={styles.table} aria-label={title}>
          <tbody>
            {fields.filter(({ key }) => key !== "offerDate" && key !== "joiningDate").map((field) => (
              <tr key={field.key} className={"multiline" in field ? styles.remarks : undefined}>
                <th scope="row">{field[offerLanguage]}</th>
                <td>{valueFor(field.key) && <bdi>{valueFor(field.key)}</bdi>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <footer className={styles.acceptance}>
          <p className={styles.acceptanceTitle}>{arabic ? "قبول العرض" : "Acceptance of offer"}</p>
          <div className={styles.signatureGrid}>
            <div><strong>{arabic ? "تاريخ المباشرة" : "Joining date"}</strong>
              <span><bdi>{valueFor("joiningDate") ?? "____ / ____ / ________"}</bdi></span>
            </div>
            <div><strong>{arabic ? "توقيع المرشح" : "Candidate signature"}</strong><span>{offer?.candidate_signature}</span>
              {offer?.candidate_signature_image && <img className={styles.signature} src={offer.candidate_signature_image} alt="" />}</div>
          </div>
          {offer && <div className={styles.signatureGrid}>
            <div><strong>{arabic ? "توقيع ممثّل الشركة" : "Company representative signature"}</strong>
              <p>{offer.company_name}</p>
              {/^data:image\/(png|jpeg|webp);base64,/i.test(offer.company_signature) &&
                <img className={styles.signature} src={offer.company_signature} alt="" />}
              <time>{offer.company_signed_at.slice(0, 10)}</time>
            </div>
            {offer.candidate_signed_at && <div><strong>{arabic ? "تاريخ توقيع المرشّح" : "Candidate signing date"}</strong>
              <p>{offer.candidate_signed_at.slice(0, 10)}</p>
            </div>}
          </div>}
        </footer>
      </article>
  );
}
