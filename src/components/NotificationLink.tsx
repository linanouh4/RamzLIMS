"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLanguage } from "@/components/LanguageProvider";
import { supabase } from "@/lib/supabase";

export default function NotificationLink({ branchId = null }: { branchId?: number | null }) {
  const { language } = useLanguage();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let active = true;
    let latestRequest = 0;
    setUnread(0);
    async function refreshCount() {
      const request = ++latestRequest;
      try {
        let query = supabase.from("ramz_notifications")
          .select("id", { count: "exact", head: true }).is("read_at", null);
        if (branchId !== null) query = query.eq("branch_id", branchId);
        const { count, error } = await query;
        if (active && request === latestRequest && !error) setUnread(count ?? 0);
      } catch {
        // The inbox can still be opened and refreshed directly.
      }
    }
    void refreshCount();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshCount();
    }, 60000);
    window.addEventListener("focus", refreshCount);
    window.addEventListener("ramz:notifications-read", refreshCount);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshCount);
      window.removeEventListener("ramz:notifications-read", refreshCount);
    };
  }, [branchId]);

  return (
    <Link href="/notifications" className="inline-flex items-center gap-2 rounded-md border px-3 py-2">
      <span aria-hidden="true">🔔</span>
      {language === "ar" ? "الإشعارات" : "Notifications"}
      {unread > 0 && <span className="rounded bg-sky-100 px-1.5 text-sm text-sky-900">{unread > 99 ? "99+" : unread}</span>}
    </Link>
  );
}
