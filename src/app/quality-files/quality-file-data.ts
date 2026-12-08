export const qualityBucket = "ramz-quality-files";
export const maxQualityFileBytes = 20 * 1024 * 1024;

export const qualityFileRoles = ["admin", "quality_manager", "technical_manager"];

export const qualityCategories = {
  procedures: "الوثائق والإجراءات والنماذج",
  audit: "التدقيق والإجراءات التصحيحية",
  competence: "التدريب والكفاءة",
  equipment: "المعايرة والأجهزة",
  management: "مراجعة الإدارة ورضا العملاء",
} as const;

export const qualityMimeTypes: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

export type QualityCategory = keyof typeof qualityCategories;

export type QualityVersion = {
  title: string;
  category: QualityCategory;
  revision: string;
  effective_on: string;
  object_path: string;
  original_name: string;
  uploaded_at: string;
};
export type QualityDocument = QualityVersion & {
  id: number;
  branch_id: number;
  code: string;
  version_id: number;
};

export function qualityFileError(error: unknown, fallback: string) {
  return error && typeof error === "object" && "message" in error
    ? String(error.message) : fallback;
}
