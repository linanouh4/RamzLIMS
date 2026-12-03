BEGIN;

ALTER TABLE public.tasks
  ADD COLUMN task_number_branch_id bigint REFERENCES public.branches(id),
  ADD COLUMN branch_task_number bigint,
  ADD CONSTRAINT tasks_branch_number_valid CHECK (
    (task_number_branch_id IS NULL AND branch_task_number IS NULL)
    OR (task_number_branch_id IS NOT NULL AND branch_task_number IS NOT NULL
        AND branch_task_number > 0)
  );

CREATE UNIQUE INDEX tasks_branch_task_number_uidx
  ON public.tasks (task_number_branch_id, branch_task_number)
  WHERE branch_task_number IS NOT NULL;

CREATE TABLE public.branch_task_counters (
  branch_id bigint PRIMARY KEY REFERENCES public.branches(id),
  last_number bigint NOT NULL CHECK (last_number > 0)
);
ALTER TABLE public.branch_task_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.branch_task_counters FROM PUBLIC, anon, authenticated;

WITH task_branches AS (
  SELECT t.id, coalesce(p.branch_id, u.branch_id) AS branch_id
  FROM public.tasks AS t
  LEFT JOIN public.projects AS p ON p.id = t.project_id
  LEFT JOIN public.users AS u ON u.id = t.technician_id
), numbered AS (
  SELECT id, branch_id, row_number() OVER (PARTITION BY branch_id ORDER BY id) AS task_number
  FROM task_branches
  WHERE branch_id IS NOT NULL
)
UPDATE public.tasks AS t
SET task_number_branch_id = n.branch_id, branch_task_number = n.task_number
FROM numbered AS n
WHERE t.id = n.id;

INSERT INTO public.branch_task_counters (branch_id, last_number)
SELECT task_number_branch_id, max(branch_task_number)
FROM public.tasks
WHERE task_number_branch_id IS NOT NULL
GROUP BY task_number_branch_id;

CREATE FUNCTION public.assign_branch_task_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.branch_task_number IS NOT NULL THEN
      NEW.task_number_branch_id := OLD.task_number_branch_id;
      NEW.branch_task_number := OLD.branch_task_number;
      RETURN NEW;
    END IF;
  END IF;

  NEW.task_number_branch_id := coalesce(
    (SELECT p.branch_id FROM public.projects AS p WHERE p.id = NEW.project_id),
    (SELECT u.branch_id FROM public.users AS u WHERE u.id = NEW.technician_id)
  );
  NEW.branch_task_number := NULL;
  IF NEW.task_number_branch_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.branch_task_counters AS counter (branch_id, last_number)
  VALUES (NEW.task_number_branch_id, 1)
  ON CONFLICT (branch_id) DO UPDATE SET last_number = counter.last_number + 1
  RETURNING last_number INTO NEW.branch_task_number;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_branch_task_number() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER assign_branch_task_number
BEFORE INSERT OR UPDATE OF project_id, technician_id, task_number_branch_id, branch_task_number
ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.assign_branch_task_number();

COMMIT;

SELECT
  b.name AS branch_name,
  count(t.id) AS numbered_tasks,
  coalesce(max(c.last_number), 0) + 1 AS next_number,
  (SELECT count(*) FROM public.tasks WHERE branch_task_number IS NULL) AS tasks_without_branch
FROM public.branches AS b
LEFT JOIN public.tasks AS t ON t.task_number_branch_id = b.id
LEFT JOIN public.branch_task_counters AS c ON c.branch_id = b.id
GROUP BY b.id, b.name
ORDER BY b.id;
