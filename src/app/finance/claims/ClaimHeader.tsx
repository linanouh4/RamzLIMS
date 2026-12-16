import { claimApprovalStatus, type ClaimDocument } from "./claim-data";

const khobarJeddah = {
  registration: "2051248826", registrationArabic: "٢٠٥١٢٤٨٨٢٦",
  credential: "PLL 0008", label: "C.C No", labelArabic: "ترخيص رقم",
};

const qurayyatSakaka = {
  registration: "3452148120", registrationArabic: "٣٤٥٢١٤٨١٢٠",
  credential: "N-T-00399", label: "Accreditation No", labelArabic: "اعتماد رقم",
};

const letterheads: Readonly<Partial<Record<number, typeof khobarJeddah>>> = {
  1: qurayyatSakaka,
  2: khobarJeddah,
  3: khobarJeddah,
  4: qurayyatSakaka,
};

export default function ClaimHeader({ claim, branch, preview }: {
  claim: ClaimDocument;
  branch: string;
  preview: boolean;
}) {
  const status = preview ? "معاينة قبل الحفظ" : claimApprovalStatus(claim);
  const letterhead = letterheads[Number(claim.branch_id)];
  if (letterhead) {
    const displayDate = claim.issue_date.split("-").reverse().join("/");
    return <header className="break-inside-avoid">
      <div dir="ltr" className="grid grid-cols-[1fr_.66fr_1fr] items-center gap-2 border-b border-neutral-500 px-1 pb-1 text-center text-[10px] text-neutral-700 sm:gap-3 sm:text-xs print:gap-3 print:text-[10px]">
        <div>
          <p className="font-serif text-sm leading-tight sm:text-xl print:text-lg">RAMZ AL-EMARAT</p>
          <p className="font-semibold">Soil and Concrete Inspection Co.</p>
          <p className="mt-2 border-t border-neutral-500 pt-0.5">Soil, concrete and building materials tests</p>
          <p className="mt-1">C.R: <bdi>{letterhead.registration}</bdi><br className="sm:hidden print:hidden" />　 {letterhead.label}: <bdi>{letterhead.credential}</bdi></p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/quotation-assets/qf70103-logo.png" alt="شعار رمز الإمارات" className="mx-auto h-auto w-full max-w-40" />
        <div dir="rtl">
          <p className="font-serif text-sm font-bold leading-tight sm:text-2xl print:text-xl">شركة رمز الإمارات</p>
          <p className="font-serif font-semibold sm:text-lg print:text-base">لفحص التربة والخرسانة</p>
          <p className="border-t border-neutral-500 pt-0.5">اختبارات التربة والخرسانة ومواد البناء</p>
          <p className="mt-1">س. ت: <bdi>{letterhead.registrationArabic}</bdi><br className="sm:hidden print:hidden" />　 {letterhead.labelArabic}: <bdi>{letterhead.credential}</bdi></p>
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-2 text-xs text-neutral-700">
        <div><p>{branch}</p><p>{status}</p></div>
        <div dir="ltr" className="pe-3 text-left sm:pe-12">
          <h1 className="font-medium">File NO: <bdi className="text-red-700">مطالبة مالية رقم {claim.claim_number}</bdi></h1>
          <p>Date: <time dateTime={claim.issue_date} className="text-red-700">{displayDate}</time> G</p>
        </div>
      </div>
    </header>;
  }

  return <header className="flex break-inside-avoid flex-wrap items-center justify-between gap-3 border-b pb-4">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src="/ramz-company-logo.png" alt="شركة رمز الإمارات" className="h-16 w-32 object-contain" />
    <div>
      <p className="font-semibold">شركة رمز الإمارات لفحص التربة والخرسانة</p>
      <p>{branch}</p>
    </div>
    <div>
      <h1 className="font-bold">مطالبة مالية رقم <bdi>{claim.claim_number}</bdi></h1>
      <time dateTime={claim.issue_date} dir="ltr">{claim.issue_date}</time>
      <p>{status}</p>
    </div>
  </header>;
}
