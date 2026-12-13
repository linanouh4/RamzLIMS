"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const columnFor = { request: "branch_request_id", advance: "advance_id", contract: "contract_id" } as const;

export function useLinkedRevision(kind: keyof typeof columnFor) {
  const [target, setTarget] = useState<number | null>(null);
  const [linkError, setLinkError] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("revision");
    if (!value || !/^[1-9]\d*$/.test(value)) return;
    const column = columnFor[kind];
    let active = true;

    async function findTarget() {
      try {
        const result = await supabase.from("ramz_request_revisions")
          .select("branch_request_id, advance_id, contract_id").eq("id", value).maybeSingle();
        const record = result.data?.[column];
        if (result.error || !record) throw result.error ?? new Error("Revision has no visible record.");
        if (active) setTarget(Number(record));
      } catch {
        if (active) setLinkError(true);
      }
    }

    void findTarget();
    return () => { active = false; };
  }, [kind]);

  return { target, linkError };
}
