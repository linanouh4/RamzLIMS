# RamzLIMS — Quality and compliance module

## Review / deployment status

The new Arabic workspace lives at `/compliance`, in the Quality navigation group. It uses the existing Supabase authenticated session, branch registry, one independent state table and a private evidence bucket. It does not change existing quality-file, customer, laboratory, or finance tables. No new hosting or Supabase project is required. The migration is **not** to be applied to production until the release is approved and the database backup is checked. Vercel preview builds cannot save until the migration is deployed on their connected database.

### Role and branch access

- Principal administrator: read/write across branches.
- Quality manager: read/write assigned branch, including the existing special two-branch quality manager assignment.
- Branch manager, technical manager and laboratory manager: read/export within their own branch only.
- Other users: denied.
- Database role and branch are checked on each API operation using the authenticated user identity; UI is not the security boundary. Attachments are private and immutable; canceled/unlinked uploads remain stored for retention and need administrator-managed cleanup under the documented retention policy.

### Records and controls

The module seeds editable checklists for ISO/IEC 17025 and SAAC, the technical audit matrix and reusable forms. Seeds are working aids, not a substitute for the licensed standard, current SAAC policies, approved accreditation scope or approved QP documents. Real cases, evidence, auditor competency and controlled documents start empty. Export/import existing standalone Site data separately if needed; do not put real records, attachments or secrets in GitHub. Case sequence is branch-specific, assigned in original import order, cannot be deleted or renumbered, and is retained after archiving. NCR numbers are not used as identifiers. Import only the original case titles and descriptions in the order of the approved file (one case per line, title | description).

Closing a case requires immediate correction, root cause, corrective action, owner, target date, effectiveness check, verifier, closure date and evidence. Revision-based optimistic concurrency prevents silent overwrites. Word and Excel export runs in the browser; downloaded files should be stored and distributed under existing document-control rules. File uploads are limited to 10 MiB and PDF/Word/Excel/PNG/JPEG. Each workspace state is capped at 1.5 MiB (attachments stored separately); monitor growth before expanding this limit. Updates track the last author/time, not a complete immutable field-by-field audit trail.

### Before production release

1. Confirm current production deployment and review code changes; keep the existing Site intact and ensure current Supabase backup is restorable.
2. Verify auth policies, branch assignment, storage policies/limits and current Supabase/Vercel spend. No new project, paid branch or plan change.
3. Run the migration `20270102132454_compliance_workspaces.sql` against the existing project only after approval. Test with authorized user accounts, cross-branch denial, concurrent updates, attachment retention, exports, and case closure before enabling use.
4. Merge only once checks pass; if reverting interface, leave the independent new table and private bucket intact so real records are not accidentally deleted. Revert the code commit, not the data.

For the optional isolated database test, install `@electric-sql/pglite` in a disposable local directory (not in production) and run `scripts/compliance-db-test.mjs` with the SQL migration file as its argument.

Local validation: TypeScript/Next build and a disposable PostgreSQL-compatible test of schema, sequence, closure, revision, role and branch isolation, including an existing broad storage policy. The production database has not been modified; production sign-in and storage API need acceptance tests before release.
