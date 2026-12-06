import { supabase } from "@/lib/supabase";

export async function loadQualitySamples(branchId: number) {
  const pageSize = 100;
  const branchSamples = [];
  let before: number | undefined;

  while (true) {
    let query = supabase.from("samples").select("*").order("id", { ascending: false }).limit(pageSize);
    if (before !== undefined) query = query.lt("id", before);
    const { data, error } = await query;
    if (error) throw error;
    if (!data.length) return branchSamples;
    const projects = [...new Set(data.flatMap(sample => sample.project_id == null ? [] : [sample.project_id]))];
    const clients = [...new Set(data.flatMap(sample =>
      sample.project_id == null && sample.client_id != null ? [sample.client_id] : []
    ))];
    const [projectRows, clientRows] = await Promise.all([
      projects.length ? supabase.from("projects").select("id").in("id", projects).eq("branch_id", branchId) : null,
      clients.length ? supabase.from("clients").select("id").in("id", clients).eq("branch_id", branchId) : null,
    ]);
    if (projectRows?.error) throw projectRows.error;
    if (clientRows?.error) throw clientRows.error;
    const projectIds = new Set(projectRows?.data?.map(row => Number(row.id)));
    const clientIds = new Set(clientRows?.data?.map(row => Number(row.id)));
    branchSamples.push(...data.filter(sample => sample.project_id != null
      ? projectIds.has(Number(sample.project_id))
      : clientIds.has(Number(sample.client_id))));
    if (data.length < pageSize) return branchSamples;
    before = Number(data[data.length - 1].id);
  }
}
