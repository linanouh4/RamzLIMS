BEGIN;

CREATE POLICY qurayyat_technical_manager_client_update
ON public.clients
FOR UPDATE TO authenticated
USING (
  branch_id = 1
  AND EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND lower(btrim(u.role)) = 'technical_manager'
      AND u.branch_id = 1
  )
)
WITH CHECK (
  branch_id = 1
  AND EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND lower(btrim(u.role)) = 'technical_manager'
      AND u.branch_id = 1
  )
);

COMMIT;