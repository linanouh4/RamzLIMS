"use client";

import ProtectedRoute from "@/components/ProtectedRoute";
import ProjectWorkflowView from "@/app/projects/[id]/ProjectWorkflowView";
import { projectWorkflowRoles, type ProjectWorkflowMode } from "@/lib/projectWorkflowAccess";

export default function ProjectWorkflowDetail({ mode }: { mode: ProjectWorkflowMode }) {
  return <ProtectedRoute allowedRoles={[...projectWorkflowRoles]}><ProjectWorkflowView mode={mode} /></ProtectedRoute>;
}
