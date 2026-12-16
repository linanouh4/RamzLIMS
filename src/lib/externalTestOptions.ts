import { quotationTests } from "@/app/quotations/quotationTestCatalog";
import { soilTestingName, soilTests } from "./soilTesting";

export const sampleCategories = ["تربة", "خرسانة", "أسفلت", "ركام", "مواد بناء"];
export const drillingService = "جسات تربة";
export const otherTest = "__other_test__";

export type ExternalCatalogTest = { test_name: string | null; category: string | null; standard?: string | null };

function normalize(value: string) {
  return value.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه")
    .replace(/[\u064b-\u065fـ]/g, "").replace(/\s+/g, " ").trim();
}

function inferCategory(value: string) {
  const label = normalize(value);
  if (/اسفلت|asphalt|مارشال|marshall/.test(label)) return "أسفلت";
  if (/ركام|aggregate/.test(label)) return "ركام";
  if (/مواد (?:ال)?بناء|building materials?|انترلوك|بردروات|حديد التسليح|interlock|rebar/.test(label)) return "مواد بناء";
  if (/خرسان|concrete/.test(label)) return "خرسانة";
  if (/تربه|soil|دمك|compaction|ساندكون|sand cone|بروكتور|proctor/.test(label)) return "تربة";
  return null;
}

export function externalTestOptions(sampleKind: string, catalog: ExternalCatalogTest[]) {
  const selected = normalize(sampleKind);
  if (!selected) return [];

  const tests = catalog.filter(row => {
    const category = normalize(row.category ?? "");
    return (Boolean(category) && category === selected)
      || (inferCategory(category) ?? inferCategory(row.test_name ?? "")) === sampleKind;
  }).map(row => row.test_name ?? "");

  const shared = quotationTests
    .filter(test => inferCategory(test.name) === sampleKind)
    .map(test => test.name);

  const seen = new Set<string>();
  const soilOptions = selected === normalize("تربة") ? [soilTestingName, ...soilTests.map(test => test.name)] : [];
  return [...soilOptions, ...tests, ...shared].map(name => name.trim()).filter(name => {
    const key = normalize(name);
    if (!key || /جسات|soil drilling/.test(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function externalTestMethods(name: string, catalog: ExternalCatalogTest[]) {
  const key = normalize(name);
  if (!key) return [];
  const registered = catalog.find(row => normalize(row.test_name ?? "") === key && row.standard?.trim());
  if (key === normalize(soilTestingName)) {
    return [...new Set([...(registered?.standard ? [registered.standard.trim()] : []), ...soilTests.map(test => test.method)])];
  }
  if (registered?.standard) return [registered.standard.trim()];
  const soilTest = soilTests.find(test => normalize(test.name) === key);
  if (soilTest) return [soilTest.method];
  return quotationTests.find(test => normalize(test.name) === key)?.methods ?? [];
}
