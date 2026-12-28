BEGIN;

CREATE POLICY accountant_read_clients
ON public.clients
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = auth.uid()
    AND lower(btrim(u.role)) = 'accountant'
  )
);

CREATE POLICY accountant_read_projects
ON public.projects
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = auth.uid()
    AND lower(btrim(u.role)) = 'accountant'
  )
);

CREATE POLICY accountant_read_contracts
ON public.contracts
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = auth.uid()
    AND lower(btrim(u.role)) = 'accountant'
  )
);

COMMIT;