# Decision record — resolutions R-1 … R-18

Companion to [`ARCHITECTURE.md`](./ARCHITECTURE.md) and [`STACK.md`](./STACK.md), the
Stack Decision Record.

These resolutions settle points where the two source documents disagreed or were silent.
They are **binding** and carry the same weight as the decisions in `ARCHITECTURE.md` §1.4.
Where a resolution changes something in `ARCHITECTURE.md`, the affected section is named.

| # | Subject | Status |
| --- | --- | --- |
| R-1 | Document precedence | Settled |
| R-2 | Job enqueue mechanism | Settled |
| R-3 | Scope resolver enforcement | Settled |
| R-4 | Mobile local storage encryption | Settled |
| R-5 | Evidence redaction | Settled — **build before the append-only triggers ship** |
| R-6 | Source-file reconciliation | Settled |
| R-7 | What the importer settled against the real workbook | Settled |
| R-8 | What the audit engine settled | Settled |
| R-9 | Presigning under the filesystem driver | Settled |
| R-10 | Evidence append-only after completion | Settled |
| R-11 | Camera: `expo-camera` | Settled |
| R-12 | Phase 5: walk-by constraints and the media worker | Settled |
| R-13 | Phase 6: corrective actions and notifications | Settled |
| R-14 | Phase 7: what the reporting engine settled | Settled |
| R-15 | Phase 8: weighted analytics, own activity and rollup identity | Settled |
| R-16 | Phase 9: dead letters, retention, drain and the PDF clock | Settled |
| R-17 | Phase 9: how a data-integrity finding reaches a Super Admin | Settled |
| R-18 | A Super Admin is refused nothing | Settled |
| R-19 | The auditor names the Zone | Settled |
| R-20 | Access to the Unit is enough for an external audit | Settled |
| R-21 | A session has no time limit | Settled |
| R-22 | Anyone holding a corrective-action link may answer it | Settled |
| R-23 | An after-photo closes a finding; regenerating picks up the answers | Settled; (b) withdrawn 2026-10-04 |
| R-24 | A Coordinator uses the field app too | Settled |
| R-25 | Removing a user is archiving them | Settled |
| R-26 | An audit may be assigned to anyone who can conduct one | Settled |
| R-39 | Coordinator: no reports; Zone Leader created with a Zone; closures named | Settled |
| R-40 | Any after-photo may come from the gallery; a Super Admin may delete a response | Settled |
| R-41 | A corrective-action link has no time limit | Settled |
| R-42 | A Coordinator's last tab is My Unit; the audit board leads with the auditor | Settled |
| R-43 | A closure is closed, not verified; a Coordinator reviews; boards filter by Zone | Settled |
| R-44 | A checklist serves many industries; an import names them | Settled |
| R-45 | UX audit follow-ups: one-decimal scores, never rounded up; 12-hour times; Devanagari font; who to chase | Settled |
| R-46 | No sign-in cap per login ID; the lockout stays | Settled |
| R-47 | A Coordinator copies a Zone Leader link; a Consultant sees "All my Units" | Settled |
| R-48 | Leanstack hosts two modules, 5S and Kaizen | Settled |
| R-52 | Zones are selected, not made up; a Coordinator audits; a rename reaches history | Settled |
| R-53 | Starting an audit is the selfie, then the Zone — no start screen | Settled |
| R-54 | Photos from the gallery in the audit too; a Coordinator closes nonconformities | Settled |
| R-55 | A called cross audit has a deadline and stands until anyone does it | Settled |
| R-56 | A cross audit covers several Zones; the Coordinator moves its date and completes it | Settled |
| R-59 | A Unit's Zone list is imported from Excel or PDF; until it is, a Consultant adds Zones | Settled |
| R-60 | An audit keeps the Zone label it was taken under; a rename or import never relabels it | Settled |
| R-62 | A photo survives the app being removed, and may join a finished audit | Settled |
| R-61 | A Zone Leader may correct their own completed audit | Settled |
| R-63 | An imported Zone list makes its leaders' accounts; two leaders make subzones | Settled |
| R-76 | The Gemba Board is retired; Ledger is the design system | Settled |
| R-83 | A Zone's past audits are compared by the name they were taken under | Settled |
| R-84 | Kaizen testing has a temporary staging beside production | Settled; temporary |
| R-85 | A Super Admin records a Kaizen for any Unit, and sets up Units and people from Kaizen | Settled |
| R-86 | A phone opening the portal goes to the field app, with a way back | Settled |
| R-88 | A Kaizen has a Zone, a department or both; a Coordinator may record one; photos can be edited | Settled |

| R-85 | Motion in admin-web, for exits and layout only | Settled |
| R-91 | A Zone's summary photo may be added at the end, linked to no question | Settled |

---

## R-1 — Document precedence

**`STACK.md` wins on any technology name. `ARCHITECTURE.md` wins on any behaviour.**

This replaces the topic split in `STACK.md` §10 ("infrastructure → `STACK.md`, domain →
`ARCHITECTURE.md`"), which
could not be applied cleanly because several rules in `ARCHITECTURE.md` are stated in terms of
a specific technology.

The complete list of superseded technology choices is the **Superseded technology choices**
table at the top of `ARCHITECTURE.md`. Anything not on that table stands as written.

Both documents are now in the repository, so the rule resolves without outside context:
`STACK.md` is the stack, `ARCHITECTURE.md` is the design, this file is the tie-breaker.

One consequence worth stating separately, because it is a rule rather than a name:
`ARCHITECTURE.md` §6.1 rule **AZ-1** is restated as —

> No repository method may execute without a scope predicate. A base repository requires an
> explicit `ScopeContext` argument, and a lint rule forbids constructing a Drizzle query
> outside a repository class.

The intent of AZ-1 is unchanged; only the ORM it names is.

---

## R-2 — Job enqueue: pg-boss only

**pg-boss is the only enqueue mechanism.** The `domain_event` transactional-outbox table
(`ARCHITECTURE.md` §5.9) is **removed** from the schema, and the "transactional outbox
dispatcher" line item in the Phase 6 roadmap (§14) is removed with it.

Rationale: pg-boss stores its jobs in the same PostgreSQL database as the domain writes, so a
second outbox table and dispatcher would be a duplicate mechanism doing one job.

**Verification required at build step 3.** The guarantee this depends on is that a job
enqueued inside a domain transaction does not become visible to workers if that transaction
rolls back. The test is one assertion:

```
BEGIN → enqueue job → ROLLBACK → assert no worker ever receives the job
```

This test goes in the API skeleton's suite and stays there permanently. If it cannot be made
to pass with the pinned pg-boss version, that is a finding to raise — not a reason to
silently reintroduce a second mechanism.

---

## R-3 — Scope resolver enforcement

`ARCHITECTURE.md` §6.2's `own_unit` resolver uses `LIMIT 1` against `unit_membership`. This is
deterministic **because of** invariant M-1 (§5.2), which permits a `COORDINATOR` or
`ZONE_LEADER` at most one `ACTIVE` membership, and `own_unit` is used only by those two roles.

Two requirements follow.

**R-3a — the invariant must be migrated, not just documented.** The partial unique index

```sql
CREATE UNIQUE INDEX unit_membership_one_active_admin
  ON unit_membership (user_id)
  WHERE status = 'ACTIVE' AND role IN ('COORDINATOR','ZONE_LEADER');
```

ships in the **first** migration, and the authorization suite contains a test that inserts a
second `ACTIVE` membership for a Coordinator and asserts a unique violation. An invariant that
exists only in prose is not an invariant, and every `own_unit` predicate depends on this one.

**R-3b — the `assigned_actions` widening is intentional.** The resolver reads

```
corrective_action.assigned_zone_leader_user_id = :actor OR corrective_action.unit_id = :actorUnit
```

The `OR` clause means **any Zone Leader of a Unit may act on any corrective action belonging to
that Unit**, not only those assigned to them. This is deliberate: assigned leaders take leave,
and corrective actions must not stall. Do not "fix" it. If it is ever narrowed, that is a
product decision requiring a replacement for the stall case.

---

## R-4 — Mobile local storage is not encrypted at rest

SQLCipher is **not** used. The mobile local database is plain `expo-sqlite`. This supersedes
the SQLCipher line item in the Phase 4 roadmap (`ARCHITECTURE.md` §14).

Unchanged by this decision, and still required: credentials and the offline unlock verifier
live in the OS keystore (`expo-secure-store`), never in SQLite; and local rows are deleted once
the server confirms the corresponding server-side row is committed, on the same rule that
already governs local media files.

---

## R-5 — Evidence redaction

Evidence photos contain identifiable people. `ARCHITECTURE.md` §12 already records that a
retention policy, a lawful basis and a subject-access/erasure process are required before
go-live. Invariant E-4 (§5.6) blocks evidence deletion after audit completion, and D8 (§1.4)
forbids hard deletion outright. Redaction is how both hold at once.

**Erasure is redaction, never deletion.** The private S3 object is overwritten with a placeholder; the
row, its `checksum_sha256` and the audit trail survive, and the record states plainly that a
photo was present and was removed.

**Schema.** `evidence` gains three columns:

| Column | Type | Notes |
| --- | --- | --- |
| `redacted_at` | `timestamptz` NULL | Set when the object has been overwritten |
| `redacted_by_user_id` | `uuid` FK→`user.id` NULL | Super Admin only |
| `redaction_reason` | `text` NULL | Free text; recorded in `audit_log` as `evidence.redacted` |

**Trigger exception.** The append-only `BEFORE UPDATE` trigger on `evidence` must permit an
update whose only changed columns are these three. **This exception is carved when the trigger
is first written, in build step 1** — not later. Once the trigger is live over real audit data,
altering it becomes a migration nobody wants to run.

**Also required before go-live**, and cheap now:

- A consent line on the mobile capture screen stating that photos may include people and are
  retained as audit records.
- The retention period from assumption A12 (evidence originals ≥ 7 years) written down as
  stated policy rather than an S3 lifecycle side effect.
- A named data-fiduciary contact.

**Not built now:** no erasure request queue, no admin UI, no self-service flow. A Super Admin
endpoint plus the schema above is the whole scope. The workflow comes when someone asks.

---

## R-6 — Source-file reconciliation

`ARCHITECTURE.md` was written before the department workbook and the two sample report PDFs
were available; its assumptions A1–A6 stood in for them. All three files are now in
`docs/requirements/`, the blueprint has been reconciled against them, and
`ARCHITECTURE.md` §1.6, §8.5 and §11.6 have been rewritten to match. This entry records the
outcome so the tie-breaker file carries it.

**Every fact below was verified against the real files**, not carried over on trust.

### R-6a — Nine departments, from the sheet names

One `ChecklistTemplate` per workbook sheet, in workbook order:

| Template `name` (= sheet name) | `code` |
| --- | --- |
| Shop Floor | `SHOP_FLOOR` |
| Office | `OFFICE` |
| Stores (RM) | `STORES_RM` |
| Production | `PRODUCTION` |
| FG Stores | `FG_STORES` |
| Packing Area | `PACKING_AREA` |
| Boiler & Utility | `BOILER_UTILITY` |
| Maintenance | `MAINTENANCE` |
| Premises | `PREMISES` |

The workbook's first three sheets — `5S Audit Team`, `Audit Schedule`, `Monthly Zone Scores` —
are legacy planning sheets. They are **not** imported, and the platform replaces them
(analytics, assignments and Zone master data respectively). A sheet is a checklist only if its
cell `A1` matches `^5S AUDIT CHECK SHEET [–—-] (.+)$`.

A1 is confirmed unchanged: every sheet is exactly 5 sections × 10 questions, numbered globally
1–50.

### R-6b — The rating scale is four bands at 90 / 75 / 60

| Band token | Range | Label | Colour | Tint |
| --- | --- | --- | --- | --- |
| `band-outstanding` | ≥ 90 % | Outstanding | `#1B7F4B` | `#E2F4E9` |
| `band-on-track` | 75 – 89.99 % | On Track | `#2A7097` | `#E2EEF7` |
| `band-improving` | 60 – 74.99 % | Improving | `#BE7D0F` | `#FDF3DB` |
| `band-needs-support` | < 60 % | Needs Support | `#B3261E` | `#FCE7E5` |

The placeholder in `ARCHITECTURE.md` §11.6 had the wrong labels and put the third boundary at
50. Response colours are `SCORE_2` `#1B7F4B` "Well implemented", `SCORE_1` `#BE7D0F`
"Progressing well", `SCORE_0` `#B3261E` "Needs improvement", `NA` neutral grey. Brand tokens:
maroon `#5C1816`, orange `#F46A00`, table border `#E8D7D1`, row tints `#FFFAF7` / `#FFF7F3`.

The sample reports contain no `NA` row, so the neutral grey is the one value here that is a
house choice rather than a measurement; it is marked as such in the token file.

### R-6c — The tokens live in `packages/domain`

`ARCHITECTURE.md` §11.6 named `packages/config/rating-scale.ts`, but `packages/config` does not
exist in the PART 13 layout. The file is **`packages/domain/src/rating-scale.ts`**:
`percentage → band` is a scoring rule, and `domain` is already imported by the API, the web app
and the mobile app. It exports `RATING_BANDS`, `RESPONSE_TOKENS`, `BRAND_TOKENS` and
`bandFor(pct: number | null)`, where `null` (a fully-`NA` section, D4) is not a band. Nothing
else in the codebase hard-codes a colour.

### R-6d — The import profile is sheet-per-department

The workbook is not a flat one-row-per-question table. `ChecklistImportProfile` implements a
sheet-per-department, section-header-row layout: a merged section header above each block of
ten questions, a sub-total row after each block, and trailing total / percentage / rating /
signature rows that are skipped. Sections are detected by regex on column A, never by row
number. The sheet's `Yes / No` and `Marks` columns are legacy and are not imported — the
application scale is `2 / 1 / 0 / NA` (D3). The parse rules are written out in
`ARCHITECTURE.md` §8.5.

**This changes the PARSE stage's column mapping only.** The six-stage pipeline and the commit
semantics are unchanged, which is what A4 predicted would happen. VALIDATE gains one row-level
check that the corrected layout makes checkable — that `Sr.` runs contiguously 1–50 across a
sheet and agrees with each question's position in its section.

### R-6e — Precedence

These facts sit at precedence level 2: above the business brief and the
brainstorm, below `STACK.md` on technology names and `ARCHITECTURE.md` on behaviour. They
supersede the placeholders they replace and nothing else. The workbook and the sample PDFs are
data and styling truth, never architecture.

---

## R-7 — What building the importer against the real workbook settled

`R-6` recorded the facts the workbook revealed. Implementing the import against it surfaced two
consequences that the documents leave implicit; both are recorded here rather than decided
again in a later phase.

### R-7a — One import job, many sheets

`ARCHITECTURE.md` §5.4 gives `checklist_import_job` a single `template_id` and a single
`committed_version_id`, which reads as one job per checklist. The real file is **nine
department sheets in one workbook** (R-6a), the seed imports all nine through the pipeline,
and §8.5's PARSE stage says "read sheets" in the plural. One job per
sheet would mean uploading the same file nine times.

So a job fans out to **`checklist_import_sheet`**, one row per detected sheet, carrying that
sheet's content hash, its duplicate verdict and the version it committed.
`checklist_version.source_import_job_id` — which §5.4 already defines as "provenance back to
the Excel file" — remains the link in the other direction. `checklist_import_row` gains a
`sheet_id`, so a row-level error names the sheet as well as the row.

Nothing else about the pipeline changes: the six stages, the dry-run guarantee (nothing is
written to `checklist_version` before COMMIT) and the per-sheet commit transaction are exactly
as §8.5 describes them.

### R-7b — VALIDATE normalizes whitespace and smart quotes, and nothing else

§8.5 stage 3 auto-normalizes "trailing whitespace / smart quotes". Read more broadly — to
include en and em dashes — it rewrites the business's own wording: the workbook punctuates with
en dashes throughout ("Shop floor is clean – free of dust", "retrieval within 2–3 minutes"), so
normalising them produced fifteen warnings on a file with nothing wrong with it, and would have
stored questions the auditor never wrote.

Normalisation is therefore exactly two rules: collapse whitespace, and straighten curly quotes.
Dashes are content. The section labels keep their en dash for the same reason (R-6d), and the
end-to-end suite asserts that the real workbook imports with **zero** errors and **zero**
warnings — which is the assertion that would have caught this.

---

## R-8 — What building the audit engine settled

`R-7` recorded what implementing the importer against the real workbook revealed. Phase 3
turned up three points where the sources are each individually right and jointly need a
decision. All three are recorded here rather than being decided again in a later phase.

### R-8a — One `POST /audits`, three PART 6 cells

`ARCHITECTURE.md` §8.6 gives audit creation **one** endpoint carrying an `auditType` in the
body. PART 6 gives it **three** permissions — `audit:create_external`, `create_walk_by` and
`create_cross` — whose scope resolvers differ by role: a Consultant holds `assigned_units`
on the first two, a Zone Leader `own_unit` on the third.

A statically declared `@RequirePermission` has to name one cell, and whichever it names is
wrong for somebody: a Zone Leader starting a cross audit would be refused by
`create_external`, a cell that was never meant to judge them. Splitting the route into three
would contradict §8.6, which is binding on behaviour (R-1).

So the route declares a **dynamic requirement**: it lists the three candidate cells and a
selector that picks the one the request's `auditType` names. The guards are otherwise
untouched — same matrix, same resolver derivation, same `PermissionGuard` refusal for a role
holding no grant. Nothing widens: an actor naming a type they lack is refused exactly as
before, and an absent or unrecognised type falls through to `create_external`, the narrowest
of the three, so a malformed body cannot select the most permissive cell.

This is the **only** dynamic requirement in the codebase, and adding a second one needs a
reason as specific as this one.

### R-8b — A-2 needs its own trigger and a named carve-out

Invariant A-2 is conditional: `audit`, `audit_zone` and `question_response` become
append-only **after** `COMPLETED`, not from insert. The generic `enforce_append_only()`
written in `0001` cannot express that — it freezes a table from its first row, which is
correct for `audit_log` and wrong here, because until completion the auditor is still
answering.

Migration `0006` therefore carries `enforce_completed_audit_append_only()`, in the shape of
`0005`'s `enforce_published_version_immutable()`: a status-aware trigger with its exception
written beside the rule it bends. Two details are deliberate.

The **carve-out is named, not implicit**: the Super Admin override endpoint sets
`app.post_completion_override = 'on'` inside the transaction that also writes the
`AuditLog` entry, and `app_post_completion_override()` additionally requires the actor to be
a Super Admin — so the flag alone opens nothing. Without a path like this the override
happens in a DBA's psql session and leaves no trail at all, which is the outcome A-2 exists
to prevent.

The **audit's own lifecycle stays open**: corrective actions move a completed audit through
`CORRECTIVE_ACTION_OPEN`, `PARTIALLY_CLOSED` and `CLOSED`, so `status`, `closed_at`,
`updated_at` and `version` remain writable on the `audit` row. Those are status changes, not
edits to what was audited. Every other column, and both child tables, are frozen.

`DELETE` has no carve-out at any level, for anyone, under any flag (A-1, D8).

### R-8c — The `selfie_captured` guard is a seam, not a stub

`ARCHITECTURE.md` §7.1 guards `ASSIGNED → READY` on a captured selfie. The `evidence` table
arrives in Phase 4, so in Phase 3 there is no row a selfie could be and
`audit.selfie_evidence_id` has no referent to point at.

Both obvious readings are wrong. A guard written to require a row that cannot exist refuses
every start; a guard quietly omitted has to be remembered back into existence three phases
later, and the state machine would meanwhile say something untrue.

`SelfieRequirement` is therefore an injectable with one method and one named constant,
`EVIDENCE_ENFORCED`, in the shape `ObjectStorage` and `zone_has_in_progress_audit()` already
use in this repository: Phase 4 replaces the implementation with one that reads `evidence`
and flips the constant, and every caller stays as it is. A grep for the constant finds the
whole of what Phase 4 has to change.

---

## R-9 — What "presigned" means under the filesystem driver

`ObjectStorage` has two drivers (STACK.md §2): S3 for the deployed environment, and a
filesystem driver for development and CI. Phase 4 needs `presignPut` and `presignGet`
(§9.4, §12.6) — and a filesystem has no signing authority, so the port's two newest verbs
have no literal meaning under it. MinIO would have supplied one; it cannot be pulled here
(Docker Hub answers 403 under this session's egress policy), and in any case pinning the
development path to a container that CI may not be able to fetch trades one problem for
another.

Three readings were available, and two are worse than they look.

**Refuse to presign, and upload through the API instead.** The device would then POST its
bytes to an authenticated endpoint in development and PUT them to a signed URL in
production. That is not one protocol with two drivers; it is two protocols, and the one the
tests exercise is the one that never ships. Every bug specific to the presigned flow —
a header the signature covers, a checksum the store enforces, a session the PUT must *not*
carry — would be invisible until deployment.

**Return an unsigned URL to a public route.** One line of code, and it makes the
development environment a file server with no access control, which is exactly the shape of
mistake that reaches production by being convenient.

**What was built.** The filesystem driver mints a real URL with a real expiry, signed with
HMAC-SHA256 over the method, the object key and every query parameter, and serves it from a
`@Public()` route this application hosts under `/api/v1/__local-object-storage/`. Every
property the calling code depends on is genuine:

* the URL expires — `expires` is inside the signature, and a stale link is refused as
  `EXPIRED`, not merely ignored;
* the signature is the only authority — the route carries no session, so a test that
  accidentally authenticates the PUT fails the same way it would against S3;
* the PUT's declared content type and byte size are signed, and the route enforces both, so
  an oversized or mistyped body is rejected before `commit` ever runs;
* the SHA-256 is verified where §9.4 puts it, at `commit`, from a `head()` both drivers
  implement. S3 additionally signs `ChecksumSHA256` so the provider refuses a mismatched
  body at the edge; the filesystem driver computes the digest on read instead. That is the
  one asymmetry, and it fails *closed* — the weaker driver is the one used only in
  development, and `commit` catches what it lets through;
* the TTL caps of §12.6 (GET ≤ 300 s, PUT ≤ 900 s) are applied in the port, above both
  drivers, so neither can exceed them.

What is *not* genuine is the one thing a filesystem cannot do: the bytes transit the API
process rather than going straight to object storage. The port says so out loud rather than
hiding it — `presignsOffProcess` is `false` on this driver and `true` on S3 — and the API
logs a warning at every boot naming the driver, the directory and this decision. The route
prefix is `__local-object-storage` precisely so that a request to it in an access log from a
deployed environment is unmistakable; there, `S3_ENDPOINT` is set, the S3 driver is
selected, and the route answers 404.

The signing secret defaults to 32 random bytes per process, so a restart invalidates
outstanding links. That is the right default for a driver that is not a production path:
`OBJECT_STORAGE_SIGNING_SECRET` exists for the one case that needs stability, which is a
test run spanning a restart.

This branch is not untested. `local-object-storage.test.ts` covers the signature, the
tamper cases, expiry, the size and type enforcement and the key encoding; the evidence e2e
suite drives intent → PUT → commit through it; and both browser walkthroughs fetch evidence
back through a presigned GET, out of process, with no session.

One implementation detail is worth recording because the obvious version is a hazard. The
object key contains slashes, and a Fastify wildcard route declared inside a controller
prefix registers as a **root-level** `*` — which would have matched every unmatched path in
the API and turned a storage route into a catch-all. The key is therefore base64url-encoded
into a single path segment.

---

## R-10 — Evidence is append-only after completion, not from insert

D8 freezes "post-completion Evidence", and `0001`'s generic `enforce_append_only()` cannot
express that: it freezes a table from its first row. Evidence has a life before completion —
`commit` fills in the object key and the checksum, E-2 reclassifies it when the answer
changes, the auditor flags it for the summary, and E-4 allows a soft delete — so an
unconditional trigger would break the capture flow it is meant to protect.

`0007` therefore carries `enforce_completed_evidence_append_only()` in the shape R-8b
established for A-2: status-aware, reading the parent audit's status, and refusing both
`UPDATE` and `DELETE` once it is `COMPLETED`. It takes its carve-out from `TG_ARGV` the way
`0001` parameterised the generic trigger, and the three columns named there are exactly
R-5's redaction fields — `redacted_at`, `redacted_by_user_id`, `redaction_reason`. Naming
them in the `CREATE TRIGGER` rather than inside the function keeps the exception visible at
the point the rule is attached.

R-5 is why the carve-out exists at all: redaction replaces the object and records who
replaced it and why. It never deletes the row, so `DELETE` has no carve-out here either.

---

## R-11 — Camera: `expo-camera`, superseding `react-native-vision-camera`

The two source documents disagreed:

* `STACK.md` §2: *Camera — react-native-vision-camera (in-app live capture only, no gallery path)*
* `ARCHITECTURE.md` §12.10: *Custom camera view (`expo-camera`)*

**Settled: `ARCHITECTURE.md` §12.10 is right.** `STACK.md` §2 has been corrected and the
change recorded in `ARCHITECTURE.md`'s header table. The library is `expo-camera`.

This is the one case where R-1's precedence rule is overridden rather than applied, and it
is worth being explicit about why, because R-1 is otherwise binding: R-1 gives `STACK.md`
the technology name so that a *behavioural* document does not quietly re-pick a dependency.
Here the disagreement is not behavioural at all — both libraries can open a camera, and
§12.10's requirement is about what the capture surface must *not* offer. The row was simply
stale.

Everything §12.10 actually asks for is unchanged by the choice:

* **In-app live capture only.** The capture component is the sole path to a photograph.
* **No gallery picker** in the corrective-action or walk-by flows — `expo-image-picker` is
  not a dependency of `apps/field-mobile`, so there is nothing to reach for.
* **`is_live_capture = true` is set by the capture component and nowhere else**, and §12.10
  is already explicit that this is deterrence plus evidence, not prevention: a modified
  build or a rooted device can inject frames, and no library choice changes that.

The practical argument that made the decision easy: the app is a managed Expo project
pinned to React Native 0.86.3 with `expo-router`, and `expo-camera` runs there with no
custom dev client. `react-native-vision-camera` needs a config plugin and a prebuilt client,
which means a capture component that cannot be executed in CI or in this environment — and
`is_live_capture` is not a property worth asserting from code nobody has run.

The seam is narrow either way, which is why reopening this later would be cheap:
`src/components/camera-capture.tsx` is the only importer of the library in the workspace,
and everything downstream of it — the capture contract, the object key, `is_live_capture`,
E-1's classification, the outbox row — is library-agnostic.

`expo-location` was never in dispute; both documents name it.

---

## Related: migrations

There is one environment. Migrations are files in git, applied by CI — never
`drizzle-kit push` against production — and the deploy step takes a pgBackRest snapshot
immediately before applying.

---

## R-12 — Phase 5: the walk-by constraints, the media worker, and a wider R-10 carve-out

Four decisions Phase 5 had to make that the source documents left open. Recorded together
because they are one change to one table's rules.

### (a) What "walk-by-specific constraints" means

`ARCHITECTURE.md` PART 14's Phase 5 migration row reads *"Walk-by-specific constraints;
thumbnail key column"*. The second half was already done — `thumbnail_object_key` shipped
with the table in `0007`, beside the object key it describes — and the first half turned
out to be the opposite of what it sounds like.

`checklist_version_id` is already nullable on both `audit` and `audit_zone`, so a walk-by
Zone needs no schema change to *have* no questionnaire. Nothing was missing to permit a
walk-by. What was missing was anything to **refuse** one that contradicts §2.7's opening
four words, "No questionnaire, no score":

* nothing stopped a `WALK_BY` audit from pinning a checklist version, and
* nothing stopped a `question_response` from being written against a Zone that pinned none.

Either would make a walk-by look like a scored audit to Phase 7's renderer and Phase 8's
metrics, which is the failure PART 11's *"walk-by audits are excluded from every score
metric"* exists to prevent. `0008` therefore carries a CHECK on `audit`, a trigger on
`audit_zone` (which does not carry the audit type, and denormalising one onto the row to
make a CHECK possible would create a second copy of a fact that could then disagree with
the first), and a trigger on `question_response`.

The third is stated type-agnostically — *an answer needs its Zone's pinned version* (QR-2)
— rather than as *a walk-by has no answers*. The two are the same rule here, and the
type-agnostic form costs one primary-key lookup on the hottest write in the system rather
than two, on a row the INSERT's own foreign key is already touching.

### (b) The image codec: a structural strip plus `jimp`

The Phase 5 media-worker row asks for "thumbnails, EXIF". A thumbnail needs a decoder; the
EXIF strip does not, and should not use one.

**The strip is structural, in `packages/domain`.** `stripImageMetadata` walks the
container's own segment or chunk list and omits the metadata ones: `APPn`/`COM` in a JPEG,
`eXIf`/`tEXt`/`iTXt`/`zTXt` in a PNG, `EXIF`/`XMP ` in a WebP. No pixel is decoded, nothing
is recompressed, and §12.8's *"EXIF stripped except orientation"* is honoured by rebuilding
a minimal `APP1` carrying nothing but `Orientation`. A decode-and-re-encode would have been
three lines and would have recompressed a photograph the reports print at full size (§4.1
asks for print quality), lost the orientation §12.8 explicitly keeps, and put a decoder in
front of every object. Being pure and IO-free, it lives in `domain` beside `sniffImageType`
and is tested against hand-built adversarial files.

**The thumbnail uses `jimp`.** A resample needs a real codec, and `jimp` is pure
JavaScript: no native toolchain and no per-platform prebuilt binaries to go wrong in the
image the deploy builds. (This argument was originally written against `linux/arm64` on an
Ampere A1, where `sharp`'s prebuilts were the weaker case; the host is now x86-64, so the
platform half of the reasoning is thinner, and the decision rests on the volume below.)
`sharp` is
faster and is the obvious choice at volume; the volume here is ~200 photographs a day
(`STACK.md` §5 sizes the whole queue at ~200 jobs/day), which is three orders of magnitude
short of making the difference matter. **The trigger for revisiting it** is the media queue
becoming the worker's bottleneck — a sustained backlog, or thumbnailing measurably
lengthening a batch. An image codec is not on `STACK.md` §6's do-not-add table; the phase
row cannot be built without one.

`readImageDimensions` reads width and height from the header so the worker can refuse an
oversized decode *before* allocating the bitmap. That is §12.8's *"images decoded only in
the sandboxed media worker with resource limits"* made checkable: a 40 kB file declaring
30000 × 30000 is refused on its header rather than after 3.6 GB of allocation.

### (c) `stored_checksum_sha256` — why the sanitised object needs its own checksum

`checksum_sha256` is §12.8's tamper control: *"recorded at capture and verified at
commit"*. If the worker sanitises an object in place, the bytes in storage stop matching
it — and `commit` is idempotent by contract, because §9.6 makes replaying it the recovery
path for an app killed between the PUT and the confirmation. With one checksum column that
replay would answer `409 CHECKSUM_MISMATCH` for a photograph that is perfectly fine, and
the device would retry until it dead-lettered a good upload.

So `0008` adds `stored_checksum_sha256`, and `commit` verifies against
`stored_checksum_sha256 ?? checksum_sha256`. The capture checksum is never overwritten: it
is a historical fact about what the device sent, and it has already been verified.

The column carries a second meaning for free. Null is the normal case — the device strips
at capture (§9.4), so there is nothing to remove. Non-null therefore *reports* that a
device sent metadata it should not have, which is the diagnostic worth keeping and the
reason the worker logs what it removed by name.

### (d) R-10's carve-out is now six columns, not three

`0007` attached `enforce_completed_evidence_append_only()` with R-5's three redaction
columns as its `TG_ARGV`, and the carve-out **is** that argument list. The media worker
writes `thumbnail_object_key`, `media_processed_at` and `stored_checksum_sha256`, and it
runs asynchronously: a device that pushes the last photograph and the audit's completion in
one batch (the ordinary case — §9.3 batches up to 100 items) has the audit `COMPLETED`
before the job is picked up. Without those three names the job fails on every attempt and
dead-letters, leaving a completed audit's photographs with no thumbnails and a failure that
looks like a worker bug.

`0008` therefore **drops and recreates the trigger** with a six-name carve-out. The
function body is untouched; only the arguments change, which is what parameterising it was
for. Three properties make this a widening rather than a hole in D8:

* All three columns are **server-derived**. No API shape accepts any of them; one worker
  writes them, from the object's own bytes.
* None is an audited fact. A thumbnail is a smaller copy of an image the row already names;
  a processed-at is bookkeeping; a stored checksum describes the object rather than the
  finding. Nothing a report asserts or a corrective action answers changes when any of them
  is written.
* Everything the rule exists to freeze still refuses an UPDATE after completion —
  `classification`, `score_at_capture`, `is_summary_flagged`, `remark`, `object_key`,
  `checksum_sha256`, `captured_at`, the location columns, `deleted_at` — and `DELETE` still
  has no carve-out at any level, for anyone, under any flag.

`walk-by-schema.test.ts` asserts both halves: that the worker can write its three columns
after completion, and that each frozen column is still refused.

### (e) `evidence:patch` — a seventh sync operation

§9.3 lists five entity/operation pairs and does not name a patch, because at the time
nothing changed an evidence row after it existed. Phase 5 does: the summary flag and a
walk-by's classification are both decided *after* the photograph, often with the radio off.

`POST /evidence/upload-intent` cannot carry them. §8.7 makes it idempotent on the id — "same
`id` returns the same intent" — which is exactly what makes a retried upload safe and
exactly what makes it unable to change anything. So a flag toggled offline reaches the
server as `PATCH /evidence/{id}` through the outbox, or not at all; without this operation
the mobile flag toggle is a local-only preference that silently never syncs.

It sorts in the structure phase **after** `commit`, because E-3 refuses a flag on a
`NEUTRAL` photo and `commit` is where E-1 writes the authoritative classification — and
before every `complete`, because A-2 and R-10 freeze evidence the moment the audit lands on
`COMPLETED`.

---

## R-13 — What building corrective actions and notifications settled

Phase 6 had to decide six things the sources leave open or state in two voices. They are
recorded together because they are one phase's reading of §2.8, §5.7, §5.9 and §7.3.

### (a) "Resolved" means VERIFIED — a submission is not a resolution

§2.8 rolls an audit `→ PARTIALLY_CLOSED` "when some are resolved" and `→ CLOSED` "when
every action is `VERIFIED` or `NOT_POSSIBLE`-accepted", and §5.7 defines `resolved_at` as
"`VERIFIED` or accepted `NOT_POSSIBLE`". §7.3's worked case then says the audit rolls to
`PARTIALLY_CLOSED` on the Monday three submissions arrive — before anybody has reviewed
them.

**Settled: resolved is VERIFIED**, as the column and both prose statements define it. The
audit stays `CORRECTIVE_ACTION_OPEN` while attempts await review, becomes
`PARTIALLY_CLOSED` when at least one action is verified, and `CLOSED` when all are.
`rollupAuditStatus` in `packages/domain` is the one implementation, and the acceptance
suite asserts the whole Monday-to-Friday sequence against it.

The worked case's sentence is read as shorthand for the progress it describes rather than
as a third definition of `resolved_at`. **If the business wants submission alone to move
the audit**, this is the one line to change — and it is a product decision, not a fix.

The state machine has no `CLOSED → CORRECTIVE_ACTION_OPEN` edge, which a single-action
audit needs when its only action is reopened. `rollupPath` walks §7.1's edges instead of
inventing one: `CLOSED → PARTIALLY_CLOSED → CORRECTIVE_ACTION_OPEN`, each asserted.

### (b) Materialisation is part of completing, not a job

§4.2 lists `AUDIT_COMPLETED`'s consumers as "CorrectiveActions (materialize),
Notifications, Analytics", which reads as three asynchronous handlers. Notifications and
analytics are; materialisation is not.

It runs **inside the completing transaction**: the status write, one action per
nonconformity photograph, and the audit's roll onward to `CORRECTIVE_ACTION_OPEN` or
`CLOSED` commit together, and the event is enqueued on that same transaction (R-2). A
completed audit whose actions have not been raised yet is not a state the system can be
observed in — which matters because §7.1 gives `COMPLETED` two outgoing edges and nothing
that would tell a reader an audit is *between* them.

The asynchronous alternative needs an actor: this schema has no system bypass, so the job
would have to become somebody to insert rows RLS admits. The completing auditor is already
that somebody, in a transaction that is already open.

Two consequences worth stating. An audit rarely rests on `COMPLETED`, so
`isAuditCompleted()` — not `status === 'COMPLETED'` — is what "is it finished" means
everywhere. And a replayed `complete` is still idempotent: `UNIQUE(evidence_id)` with
`ON CONFLICT DO NOTHING` raises nothing twice.

### (c) An after-photo is scoped by its action, not by its audit

`CORRECTIVE_AFTER` evidence hangs off an audit that is completed by definition — that is
what "after" means — so three rules written for audit evidence contradict it: R-10 freezes
the row before `commit` can confirm it, `evidence:create`'s `own_audits` hides it from the
Zone Leader who took it, and §5.6's `corrective_action_submission_id` FK points at a row
that does not exist yet, because the device mints the attempt id when the form opens.

So, in `0009`:

* `evidence.corrective_action_id` is added. It is the only way from an after-photo to the
  scope that governs it before an attempt exists, and PART 6's own words are the rule it
  implements — `evidence:create` is `own_audits` "**or `assigned_actions`, for
  `CORRECTIVE_AFTER` evidence**".
* `corrective_action_submission_id` carries the client-minted id and takes **no** foreign
  key; the link is enforced from the other side, by a trigger on the submission insert,
  which is also where CA-2's live-capture requirement is checked.
* R-10 reaches an after-photo **once an attempt cites it**, through a `SECURITY DEFINER`
  predicate so the permissive answer never comes from an RLS policy hiding the row that
  would have said otherwise. Before that it is the photographer's; after it, it is the
  record of what was submitted, and it freezes like any other evidence.

### (d) The notification worker becomes each recipient

`worker-general` has no actor of its own, and the rows it must write and read belong to
people it is not: every Super Admin, a Unit's Coordinator, another user's preferences.

Two mechanisms, both narrow. `app_notification_targets()` is a `SECURITY DEFINER` lookup
returning ids, roles and two switches for active accounts — no names, no phone numbers, no
login ids. Then each notification is written **as its recipient**, so `notification`,
`notification_delivery` and `notification_preference` keep ordinary own-record policies
rather than an insert policy wide enough for a worker.

Delivery happens after those rows commit, never inside the transaction (STACK.md §5), and
every attempt is recorded — including the ones that could not be made.

### (e) WhatsApp and SMS are a port, and SKIPPED is an answer

STACK.md §2 keeps both behind an interface "not wired at MVP"; §5.9 specifies a fallback
between them. Both hold: `MessageChannel` has one unwired implementation, so a delivery on
either channel is recorded `SKIPPED` with its reason rather than quietly not happening. A
WhatsApp failure — or an unconfigured provider — writes the SMS fallback as a second
`notification_delivery` row pointing at the first, so §5.9's "auditable rather than
invisible" is true before any provider exists. Binding a real BSP is one provider in
`MessagingModule`.

§5.9's "verified phone" has no column behind it: `user.phone_e164` is required and there is
no verification flow, so an active account's phone is treated as reachable. A real
verification step would add the column and one condition here.

### (f) Two columns the schema needed, and one default

`notification.event_id` makes a redelivered job idempotent — pg-boss may deliver twice, and
a Zone Leader must not be told twice; with the recipient it is unique.
`notification_delivery.fallback_of_delivery_id` is what makes the fallback in (e) legible.
`corrective_action.due_at` has no rule anywhere: `CORRECTIVE_ACTION_DUE_DAYS` defaults to
seven days from completion and `0` disables it. **That seven is a house default, not a
business requirement** — the first person to state a real deadline policy should change it.

---

## R-14 — What building the reporting engine settled

Phase 7 had to decide five things the sources state in an order the schema cannot follow,
or leave open. They are recorded together because four of the five are consequences of one
requirement: **the PDF prints a link**.

### (a) Tokens are minted before the render, not after it

§10.2's pipeline sketch ends

```
→ worker: HTML template + payload → headless Chromium → PDF
→ upload to S3, compute checksum
→ mint ReportAccessToken rows
→ status = READY
```

That ordering cannot produce the document §10.3-A describes. It
requires a **"View / Submit Corrective Action" button per nonconformity, linking to the
signed `/ca/{token}` route** — and a link minted after the render cannot appear in it.

So minting happens in the freeze, and the URLs are frozen into the payload. Two properties
follow, and the second is why this is the better ordering rather than merely the possible
one:

* the payload stays **self-contained**, which is §10.1's first principle. A renderer that
  had to go and fetch a link would make the document depend on something outside the
  snapshot, and §10.5's "a two-year-old snapshot still renders with the layout it was
  designed for" would stop being true of its *content*;
* **the same payload renders the same document**: its content is frozen, and PART 15.7
  checks the HTML and PDF structure. R-35 records why fresh PDF bytes may differ. An
  already issued v1 stays byte-identical because RS-1 preserves its stored PDF.

One ordering detail the schema forced, recorded because the obvious code is wrong:
`report_access_token.snapshot_id` references the snapshot, so the token rows cannot be
written before it exists — while the snapshot's payload must already contain the links. The
minting is therefore two halves on one transaction: `prepareForSnapshot` generates the
secrets and URLs and writes nothing, then the snapshot is inserted, then `persist` writes
the rows. A link never outlives a report that rolled back.

A token is **not** minted for an already-verified finding. The right half of its row
already carries the outcome; a live door on a closed item is not something to hand out.

### (b) Photographs are embedded, not fetched at render time

Report images were specified as "fetched by the worker through short-TTL presigned
GETs". The worker does fetch them from object storage — through the `ObjectStorage` port —
but it does so **before Chromium starts**, and embeds them as `data:` URIs.

Resolving a presigned GET *inside* the page would put the network in the middle of the
render, and with it: request timing, a provider's latency, and a five-minute TTL that can
expire between the first image and the fiftieth. Determinism is not a nicety here — it is
the property the byte-stability test checks and the property RS-1 depends on. The
requirement's substance is honoured more strongly by embedding: the photograph does not
travel as a URL at all, and the document does not depend on a live link.

The same reasoning rules out a web font. The stylesheet is system fonts only.

### (c) The commit moves inside the public submission

§9.4's second phase — `POST /evidence/{id}/commit` — is authenticated, and the live
corrective-action page has no session. §10.4 is explicit that the link "authorizes exactly
two operations and grants no other API access", and §8.8 gives the public surface three
routes; a fourth to carry the commit would widen the one surface that is meant to be narrow.

So `POST /public/corrective-actions/{token}/submissions` commits the after-photo on the way
in. Nothing is skipped — the HEAD, the size, the checksum and §12.8's magic-byte sniff all
run, because they are server work and the server is already there. It is idempotent (§9.6),
so a submission retried after a dropped connection commits nothing twice and finds its own
attempt rather than making a second.

### (d) A signed link narrows; it never widens

`signed_token` is a scope resolver like any other, and the route declares it in place of the
matrix's own — the only place in the codebase where those differ. It is not an exception to
PART 6 but a reading of it: the Zone Leader cells this surface reaches say
`assigned_actions` / `own_unit` **"or via a valid signed token"**, and `signed_token` is
strictly the narrower of the two. It resolves to one corrective action in one Unit, against
a resolver that would otherwise admit every action of that Unit (R-3b). **A link cannot
reach further than the person holding it already could.**

`SignedTokenGuard` runs before `JwtAuthGuard`, which skips a route carrying its metadata.
The two guards after it run unchanged. These routes are deliberately **not** `@Public()`:
a public route has no actor and no scope, and these have both.

The actor is the Zone Leader the token was issued to, and that is not a convenience.
`corrective_action_submission.submitted_by_user_id` is `NOT NULL` and its RLS insert policy
requires it to be the acting user, so a page with no identity could not write an attempt at
all. A link bound to nobody — an action whose Zone has no leader — therefore authorizes
reading the finding and not answering it, and says so: `403` naming the Coordinator as the
person who can assign one. The alternative, making the column nullable, would have put an
unattributed row in an append-only table to save a Coordinator one click.

Validating a link is a pre-authentication read, and it reuses the mechanism `/auth/login`
already has — `app_in_auth_phase()` — rather than inventing a second one. The lookup key is
a 256-bit secret, exactly as the login lookup is a login ID plus a verifier.

### (e) Two display names need a definer function, and one column did not need to change

A report records who generated it, always a Super Admin (N5) — and the Coordinator and Zone
Leader who read it cannot see a Super Admin's `user` row. Joining `"user"` for that one
string hid the whole report from exactly the people it is for: an inner join under RLS
returns nothing, and the report came back `404`. The public page's auditor name had the same
fault. Both now go through narrow `SECURITY DEFINER` functions in the shape 0008 established
for `app_zone_leader_name` — one column, for one row, and only where the caller could
already reach the report or the audit.

This is worth stating as a rule rather than two fixes: **a display name is not a reason to
join a table the reader cannot see.** Every future read that prints somebody's name across
a scope boundary has this shape.

### (f) A version belongs to the Zone, not to the kind

§5.8 indexes `UNIQUE(audit_zone_id, kind, version)`, which reads as a version sequence per
kind. §10.5's chain is explicit that it is not:

```
audit_zone X
 ├── ReportSnapshot v1  INITIAL_ZONE         [immutable]
 ├── ReportSnapshot v2  AFTER_EVIDENCE_ZONE  supersedes v1
 └── ReportSnapshot v3  AFTER_EVIDENCE_ZONE  supersedes v2
```

An after-evidence report of a Zone is **v2 of that Zone's report**, not v1 of a separate
after-evidence series. Behaviour wins (R-1), and it is the reading the phase's own
acceptance criterion requires — "regenerates an After-Evidence report as version 2" — and
the one an external certification body reading "version 2" expects. It is also what makes
`supersedes_snapshot_id` a single chain rather than two that happen to share a Zone.

The index stands as §5.8 writes it; it is simply wider than the sequence needs.

This also settles what `regenerate` means. It re-issues **the same kind** of document as
the next version — "generate this again, now that something has changed". Producing an
after-evidence report is a different act and goes through `generate` with that kind, which
lands on the same chain. A `regenerate` that inferred a new kind from the audit's state
would make one button mean two things.

Finally, `expires_at` is fixed at minting by a trigger, along with the hash and the
audience. §10.4 makes the expiry a property of the link; extending one would change what a
document already in somebody's hands means. The remedy is to mint another, which costs
nothing, and the error message says so.

---

## R-15 — What building analytics settled

### (a) Every aggregate score remains `Σraw / Σmax`

PART 11 calls Unit and organization scores a mean and its illustrative queries use
`avg(score_percentage)`. That conflicts with §10.3-C, D4 and the one
shared scoring implementation: scores with different applicable denominators may not carry
equal weight. Behaviour therefore remains `Σraw_score / Σmax_score`, through
`packages/domain`'s `sumTotals`; a fully-NA aggregate remains `null`.

The three rollup tables store `raw_score` and `max_score` in addition to the display
percentage named by §5.9. Without those two derived columns, combining daily rows into a
month would force a mean of percentages and silently reintroduce the disagreement.

### (b) Mobile own activity has one narrow route

PART 6 grants `analytics:own_activity` and Phase 8 requires the Consultant mobile summary,
but §8.10 lists only organization and Unit analytics routes. `GET /analytics/activity/me`
is the missing transport. It uses the existing `own_record` resolver and returns only the
acting Consultant's or Zone Leader's row; it is not a filter on the organization-wide
activity endpoint.

### (c) The nightly job rebuilds the last complete local day

Each Unit has one pg-boss schedule on `maintenance.sweep` at 02:00 in that Unit's IANA
timezone. The job identity is stable per Unit, and the worker rebuilds the previous local
calendar day with idempotent upserts. Derived-table writes run under the narrow system
Super-Admin database context already admitted by their RLS policies; every source read
still carries the Unit predicate. No rollup row is authoritative, and rerunning a day does
not change an already-identical row.

---

## R-16 — What hardening the queue settled

Phase 9's first slice. Four findings, recorded together because three of them are one
mistake: a policy that was written down, believed, and never actually in force.

### (a) A failed job needs somewhere to go, and it had nowhere

`STACK.md` §5 asks for "one retry, then a visible dead-letter" for the report worker, and
two workers carry comments saying a failed job "dead-letters where a human can see it".
None of that was true: `createQueue` was called with no options, so no queue had a dead
letter, and a job that exhausted its retries stopped at pg-boss's `failed` state and was
deleted with the rest of the queue's history. The payload that could not be processed was
gone by the time anyone asked what had happened.

Every queue now has a `<queue>.dlq` companion, and the retry policy is set **on the queue**
rather than at each `send`. That distinction is the point: queue options are inherited by
every job, so a job enqueued by code that passed no options is still retried and still
dead-lettered. Before this, only two call sites set anything, which left the media pipeline
and the nightly rollup on pg-boss's bare defaults — two immediate retries, no dead letter.

`create_queue` is `ON CONFLICT DO NOTHING`, so a policy change is applied with
`updateQueue` after it. Without that second call the new policy would reach a fresh
database and no deployed one, which is the only case that matters after the first boot.

### (b) The retention policy named a mechanism pg-boss no longer has

`STACK.md` §5: "Set a pg-boss archive-retention policy on day one, or completed jobs become
the largest table in the database." It was set — with `archiveCompletedAfterSeconds` and
`deleteAfterDays`, which are pg-boss 9 constructor options. Version 12 has no archive stage
and no such options; retention is a queue option, `deleteAfterSeconds`. The two settings
were silently ignored, and a `as unknown as ConstructorParameters<…>` cast is what stopped
the compiler from saying so.

The two environment variables are replaced by one, `PGBOSS_JOB_RETENTION_DAYS`, applied
where pg-boss reads it. **A cast that exists to make configuration compile is a bug report
in waiting**; this one hid a rule `STACK.md` §5 calls out by name.

### (c) `/health` reports `degraded`, and reads the count live

§16.12 puts dead-lettered jobs in the warning band, not the paging one, and `/health` is
the only surface BetterStack polls. So the check answers **200 with `degraded`**: the API
is serving every request correctly, and paging on lost background work would train the
on-call to ignore the page. `error` stays for a dependency the API cannot reach.

The count is a query, not `getQueues()`. Those are pg-boss's *cached* per-queue counters,
refreshed by its monitor every sixty seconds — so a health check reading them is zero for
the first minute of every incident. The Super Admin dashboard's `deadLetterCount` had the
same fault, from the same call, and now shares the live read.

The paging half of §16.12 — "queue stalled >15 min" — is **not** built. It needs the age of
the oldest ready job, which neither cached counters nor the health surface currently carry.

### (d) The PDF clock: a real defect wearing a flaky test's clothes

PART 15.7's byte-stability test failed roughly one run in four, on a clean tree, with no
other explanation. The cause is not the test. Skia stamps the wall clock into the PDF's
`/CreationDate` and `/ModDate`, to the second, so two renders inside one second agree and
two that straddle a boundary do not. R-14's "the same payload renders to the same bytes"
was simply false, and the renderer's own "no clock" comment named three clocks it had
switched off and missed the fourth.

`freezePdfDates` rewrites both fields to the payload's frozen `generatedAt`, in place and
at exactly the same width so every cross-reference offset stays valid. A separate test
asserts the metadata specifically, so a regression names the cause instead of reappearing
as intermittent failure. R-35 later found that Chromium's image-object sharing can still
change fresh PDF bytes, even with frozen dates.

### (e) Draining is now allowed to finish

pg-boss's `stop` already waited for in-flight handlers; `docker compose` did not. Its
default `stop_grace_period` is ten seconds, so SIGTERM was followed by SIGKILL well inside
a 120-second report render. The grace period is now 180s on all three application services,
above the 150s drain the application asks for, so the timeout that expires first is the
application's own.

---

## R-17 — How §16.4's data-integrity findings reach a Super Admin

Phase 9's second slice. §16.4 asks for four nightly checks and says twice that what they
find is "surfaced to Super Admin", without saying through what. Two candidate transports
were left open deliberately, because they are not equivalent and the choice is not
reversible cheaply.

### (a) The notification fan-out, because the notification *is* the record

The alternative was a read endpoint — `GET /ops/integrity`, or similar. It looks like the
smaller idea and is not, for a reason that only shows up when you ask where the finding
lives between the sweep and the read:

- A read endpoint has to read something. The sweep runs at 02:00 and the Super Admin looks
  at 09:00, so the findings must be **stored**, which is a new domain table and therefore
  migration `0012` — for rows that are pure derived observation and that nothing else joins.
- PART 6 has no `ops` and no `system` resource. A route needs one, plus a permission, plus
  a scope rule, plus `role_permission` seed rows, plus authorization-matrix entries and
  their tests. That is a PART 6 change, and PART 6 is the document the authorization suite
  is written against.
- It is a **pull** surface. Nobody opens a page that is empty 364 nights a year. §16.4 says
  "surfaced", not "queryable", and §16.12 puts every one of these findings in the warning
  band — a band that only exists because something is pushed into it.

The notification path needs none of that. `notification.event_type` is `text`, and
migration 0009 says why in a comment on the column: *"a new event type must not need a
migration."* The fan-out already resolves every Super Admin organisation-wide through
`app_notification_targets`, already writes each row as its recipient, already dedupes on
`(event_id, recipient_user_id)`, already has a centre to read it in and a preference grid
to tune it. The notification row is both the delivery and the durable record, so the
storage question disappears rather than being answered.

**Cost of the choice, stated plainly:** one new value in `NOTIFICATION_EVENT_TYPES` — a
`packages/contracts` change — and one row each in `RECIPIENT_ROLES` and
`renderNotification`. No migration, no route, no permission, no matrix entry.

### (b) One event type, not four

`DATA_INTEGRITY_ALERT` carries all four checks' counts in `data` and names the non-zero
ones in its body. Four types would put four rows in the centre on a bad night, four rows ×
three channels into every preference grid, and four near-identical cases in the renderer —
to distinguish findings that arrive together, from one job, about one Unit, and that a
Super Admin acts on in one sitting.

It is **in-app only**: not in `WHATSAPP_EVENTS`, because a 02:00 WhatsApp about an orphan
photograph is how a person learns to mute the channel that also carries §2.5's assignments.

The event is emitted **only when at least one count is non-zero**. A nightly "nothing
wrong" notification is a nightly notification, and the health of the sweep itself is
already visible: §16.1's per-job log line covers every run, and a sweep that stops running
dead-letters (R-16a).

### (c) What the four checks can honestly mean

The server sees its own side of the sync boundary and no more, so two of §16.4's phrasings
need a definition rather than a query:

- **"Evidence rows with no object after 24 h"** is `sync_state <> 'SYNCED'` — the row is
  inserted at intent and only `commit` sets `SYNCED` and `uploaded_at`, so the state
  already means "no object". It is not a `head()` per row against S3; that would be a
  bucket request per orphan candidate to re-derive what the column records.
- **"Devices with unsynced data (>48 h)"** cannot be data the server has not received. Its
  one honest proxy is a device that still **owns** an audit in `IN_PROGRESS` or `PAUSED`
  and whose `last_sync_at` is older than the threshold: the lock says work is on that
  phone, and the silence says it is not coming back on its own.
- **Score reconciliation** compares the stored `raw_score`/`max_score` against a
  recomputation through `ScoringService.summarise` — the same `packages/domain` path the
  write used. Integers are compared, never the rounded percentage, so a drift is a drift
  and not a rounding artefact. It is a sample (the 20 most recently completed per Unit per
  night), as §16.4 asks.
- **Stale in-progress audits** is the one that needs nothing: `status IN
  ('IN_PROGRESS','PAUSED')` and `started_at` older than 7 days.

The thresholds are constants in the worker rather than environment variables. §16.4 fixes
all four numbers, nothing deployment-specific moves them, and four knobs nobody turns are
four more rows in `.env.example` to keep true.

### (d) The orphan-**object** sweep is deliberately not built

§16.4 lists it and answers it in the same line: *"objects with no evidence row (should be
empty by design)"*. The design it refers to is this one, and it holds in both directions:
the evidence row is inserted **before** the key is presigned, and nothing is ever
hard-deleted (`STACK.md` §5, R-5 — erasure overwrites the object and keeps the row). So
there is no path from a committed object to a missing row.

The one leftover the code can actually produce is a thumbnail written by the media worker
whose row update then failed. Its key is derived deterministically from the original's, so
the next attempt overwrites it rather than adding a second one; it is bounded, not
accumulating.

Building the check anyway would mean a `list(prefix)` method on the `ObjectStorage` port,
an implementation in both drivers, and a nightly `ListObjectsV2` per Unit against S3 — to
re-verify a guarantee that `BEFORE DELETE` triggers hold and that has its own tests.
**Build it when either half of the design above stops being true:** a hard-delete path
appears, or anything other than the API writes into the bucket.

### (e) §16.4's outbox lag alert has no subject

"Outbox dispatcher lag alert" is the last box in §16.4 and there is no outbox to lag:
R-2 removed `domain_event` and made pg-boss the only enqueue mechanism. The checkbox is
**not applicable**, not outstanding. The nearest live concern — a queue that has stopped
being consumed — is §16.12's paging condition, still open and still recorded in R-16(c).

---

## R-18 — A Super Admin is refused nothing

**Changes `ARCHITECTURE.md` §6.3 (the SA column), §7.1–§7.3 (the actor lists) and §8.11.**
Settled 2026-09-13 by the product owner: *"a super admin shouldn't be refused … he must not
be refused anything in the app."*

Before this, sixteen cells of §6.3 withheld from the Super Admin everything a device does —
starting, answering and completing an audit, capturing evidence, answering a corrective
action, and `sync` itself — so he could not use the field app at all.

### (a) One rule, not sixteen cells

`PERMISSION_MATRIX` grants `SUPER_ADMIN` every permission any role holds, under
`organization`. It is written as a rule over the definitions, so a permission added later
cannot lock him out, and the matrix test asserts it. It is still a resolver through the same
code path — **AZ-4 stands**; nothing became a bypass flag. His own inbox keeps `own_record`.

### (b) What followed from the rule

- **State machines.** `canTransition` admits a Super Admin on every edge a person may take.
  Edges with no actors remain the system's.
- **Row-level security (migration 0013).** `audit_insert` required a Unit membership he
  cannot hold, and `app_may_answer_corrective_action()` named Zone Leaders only. Both gain
  him beside their existing clauses; neither widens for any other role.
- **Assignments.** `audit:create_external`'s "an active assignment must exist" is a
  condition on the Consultant's cell. A Super Admin is never assigned work, so he starts an
  external audit unassigned.
- **The catalogue.** A device signed in as a Super Admin carries every unverified corrective
  action, because he may answer any of them.

### (c) What did not change

- **One device owns an in-progress audit (D7).** The organization grant lets him *reach* any
  audit; it does not let him write to one another device holds. He runs his own audits, and
  frees a lost phone's lock with `release-device` as before.
- **Nobody deletes an audit (D8).** There is no such permission to grant.
- **Guards still apply.** A selfie, every question answered, a reason on a reopen — the
  rule removes role refusals, not the conditions of a move.
- **He may verify his own answer.** Submitting and verifying a corrective action were
  separate roles; they now meet in one person when a Super Admin does both. Accepted with
  the rule; every step is still audit-logged.

---

## R-19 — The auditor names the Zone

**Changes `ARCHITECTURE.md` §2.3 (step 8), §2.7 (steps 2 and 4) and the Zones rows of §6.3.**
Settled 2026-09-15 by the product owner. When a Super Admin assigns a Unit to a Consultant,
the Consultant opens that Unit and the first thing they do is take a selfie. Next they
create the Zone: a Zone number from a dropdown of Zone 1 to Zone 100, an optional
description, and the Zone leader's name. Then they select the department, and that
department's fifty questions are the ones asked.

That is `brainstorm.md`'s own flow. The build had drifted from it in two ways. The auditor
could only pick from Zones a Coordinator had already created, so a Unit with no Zones could
not be audited at all. And the department was never offered: the device pinned the first
published checklist, alphabetically, to every Zone.

### (a) A Zone number finds the Zone, or adds it

`PUT /audits/{id}/zones/{auditZoneId}` accepts `zoneNumber` (1–100) in place of `zoneId`.
The server uses that Zone of the audit's Unit — code `Z-07`, as `zoneCodeForNumber` has
always generated — and adds it, named "Zone 7", if the Unit has never used the number.
From then on it is master data like any other Zone. It appears on the web Zones page, a
Coordinator may rename it or assign its leader, and its score history accumulates across
audits, because `audit_zone.zone_id` still points at one row.

The number travels rather than an id because a device that is offline cannot know the id of
a Zone that does not exist yet. `zoneId` is still accepted, so payloads queued by an older
build still sync.

### (b) Narrower than `zone:create`

PART 6 still grants Consultants and Zone Leaders no `zone:create`, and `zone_insert` is
unchanged. The one new path is `app_ensure_zone_for_audit()` (migration 0014), a
`SECURITY DEFINER` function in the shape of R-12's and R-14(e)'s. It adds a Zone only to
the Unit of an open audit the caller is conducting, only by code, and returns nothing
otherwise. Each addition is written to `audit_log` as `zone.created`, naming the audit that
added it.

### (c) The leader is a name, not an account

The auditor types the Zone leader's name. It is snapshotted and printed on the reports, and
it grants nothing (C2 is unchanged). `zoneLeaderSnapshot` in `packages/domain`, used by both
the server and the device, keeps the Zone's leader account in the snapshot only when the
typed name is that person's; otherwise the snapshot would print one person and point at
another.

**Consequence, accepted with the decision.** Corrective actions still route from
`zone.zone_leader_id` (§5.7). A Zone added by number has no leader account, so nobody can
answer its nonconformities until a Coordinator or Super Admin assigns a Zone Leader to it.
Until then its signed links let people read the finding but not answer it (R-14(d)).

### (d) Description on every audit type; department per Zone

The optional description is now honoured on scored audits as well as walk-bys. The
department is chosen per Zone, and its checklist version is the one that Zone pins (QR-2).
Nothing else about the questionnaire changes.

### (e) What did not change

- **The selfie gate (§7.1).** The device now asks for the selfie as soon as the Unit is
  opened, which is where it always sat in the state machine.
- **D6.** Snapshots are still taken on the first write only.
- **A walk-by may still name a leader account** (§2.7 step 4); the device no longer offers
  it, but the API keeps it.
- **The web app does not conduct audits.** *(Withdrawn by R-51, 2026-10-12: it does.)* Its audit detail and the reports already print
  the snapshotted description, leader name and department.

---

## R-20 — Access to the Unit is enough for an external audit

**Changes `ARCHITECTURE.md` §6.3 (`Audit` · create `EXTERNAL_5S`, the Consultant cell).**
Settled 2026-09-15 by the product owner. The first audit run in the field was refused
with `ASSIGNMENT_REQUIRED`: the Super Admin had added the Consultant to the Unit but had not
also created an `AuditAssignment`. Given the choice, the owner chose the flow R-19 describes —
once a Consultant is added to a Unit, they may run a 5S audit there.

- **The resolver is unchanged:** `assigned_units`. Only the condition "and an active
  assignment exists" is dropped. A Consultant still cannot audit a Unit they have no
  membership in.
- **Assignments still mean something.** When an open assignment exists it is linked to the
  audit and moves through its statuses with it, so due dates and the assignment board keep
  working. Without one the audit starts unassigned, as a Super Admin's always has (R-18).
- **Found alongside it:** the phone dead-lettered the refused audit, and nothing on screen
  offered to send it again, so everything queued behind it was stuck too. "Sync now"
  now resets dead letters before syncing — `STACK.md` §5's "N failed — tap to retry" — so
  once the cause of a refusal is fixed, the work can go.

---

## R-21 — A session has no time limit

**Changes `STACK.md` §2 (Authentication) and `ARCHITECTURE.md` §2.1 step 1.** Settled
2026-09-15 by the product owner: *"make it unlimited, remove the 30 day limit."*

The web sign-in was reported as too short-lived. Two causes, fixed together:

- **A refresh race, which was the real complaint.** When the 15-minute access token lapsed
  under several requests at once, each refreshed with the same single-use token; invariant
  R-1 read the duplicates as theft and revoked the family, so users were signed out about
  every fifteen minutes. Both clients now share one refresh in flight, and the web holds a
  Web Lock across tabs.
- **The 30-day refresh lifetime.** `REFRESH_TOKEN_TTL_DAYS` now defaults to `0`, meaning no
  limit. Because `refresh_token.expires_at` is `NOT NULL`, "no limit" is stored as
  9999-12-31 — no migration. A positive value still restores a limit (at most 90 days).

**What did not change.** Refresh tokens are still single-use and rotating, and reuse still
revokes the whole family (R-1). A session still ends on sign-out, on a password change, and
when the account is disabled. Access tokens are still 15 minutes, so revoking a Unit or a
role still takes effect on the next request. The mobile offline unlock (`STACK.md` §5's 7-day
window without network) is a separate rule and is unchanged.

**Cost, accepted with the decision.** A stolen refresh token no longer expires on its own.
It is still stopped by the legitimate device's next refresh (reuse detection), by signing
out, or by a password change.

---

## R-22 — Anyone holding a corrective-action link may answer it

**Changes R-14(d) and R-19(c), and `ARCHITECTURE.md` §10.4's "bound to a Zone Leader".**
Settled 2026-09-15 by the product owner: *"once he generates the report he will send the
report via any media to a concerned person who might or might not be in the user list of
app so any person irrespective of the role assigned should be able to upload the after
evidence. basically anyone with the report and link can upload corrective action."*

Before this, a link acted as the Zone Leader it was issued to, and a link with none — every
finding in a Zone the auditor added by number (R-19) — could be read but not answered.

### (a) The link acts as its issuer when it names no Zone Leader

`corrective_action_submission.submitted_by_user_id` is `NOT NULL`, and its RLS insert policy
requires the acting user to be one who may answer the action. So a link still needs an
actor, and there are two candidates:

- the **Zone Leader it was issued to**, when there is one and the account is active —
  unchanged from R-14(d);
- otherwise the **Super Admin who generated the report** (`report_access_token.created_by_user_id`),
  who may answer any corrective action (R-18).

No migration and no new RLS policy were needed. Links already issued work at once, because
every token has always recorded its issuer.

### (b) The typed name is the author

A link's answer now always carries the name the person typed, for both options. The
`NOT_POSSIBLE` request gains an optional `submittedByName` (a `packages/contracts` change);
the public route requires it, while a signed-in user may still omit it and have their
account's name recorded. `submitted_by_user_id` therefore means *on whose authority*;
`submitted_by_name`, `submitted_via = WEB_TOKEN` and `access_token_id` say who answered and how.

### (c) What did not change

- **The link's reach.** Still `signed_token`: one corrective action, in one Unit, through
  the three public routes. It never becomes a session. Every use is still recorded.
- **Review.** Every answer still waits for a Super Admin to verify or reopen it.
- **Revocation.** A link sent to the wrong person is revoked from the Reports page.
- A link whose issuer has been disabled, and which names no active Zone Leader, is refused.

**Notification.** A submission through a link is raised with no actor, so the Super Admin is
told an answer arrived even when the link acted as them.

**Cost, accepted with the decision.** Whoever holds the PDF can answer its findings. The
control is who the report is sent to, the Super Admin's review, and revoking a link.

---

## R-23 — An after-photo closes a finding; regenerating picks up the answers

**Changes R-13(a), R-14(f), `ARCHITECTURE.md` §2.8 and §7.3.** Settled 2026-09-15 by the
product owner: *"this after evidence once uploaded by the person should be immediately
updated and the super admin get the notification and when he clicks on regenerate report he
get the updated version the one with the after evidence photo."*

### (a) No review step for an after-photo

An Option A answer (a description and a live after-photo) now moves the corrective action
straight to `VERIFIED`, from `OPEN` or `REOPENED`, on the submitting transaction. Two edges
are added to the state machine; `submissionTarget('COMPLETED')` is `VERIFIED`. The audit
rolls on (`PARTIALLY_CLOSED`, `CLOSED`) in the same transaction, as a verification rolls it.

- `resolved_at` is set (the table's CHECK requires it); `verified_by_user_id` stays null,
  because no person verified it. The attempt carries no review outcome for the same reason.
- The Super Admin is notified that the item was completed and closed, and may still reopen
  it with a reason — the `VERIFIED → REOPENED` edge is unchanged. The Unit's Coordinator gets
  the `CORRECTIVE_ACTION_VERIFIED` notification they had before (§2.8), raised by the
  closing submission with no actor, since there is no longer a verification to raise it.
- The audit roll-up runs as the system actor for that one step. Its edges have no human
  actor (§7.1), and the `audit` row's RLS admits only a Super Admin or the auditor, which a
  Zone Leader answering in the app is not.
- **Option B is unchanged.** "Not possible" still waits for a Super Admin to accept or
  reopen it, because nothing was fixed. Rows already in `ACTION_SUBMITTED` keep their edges
  and are reviewed as before.

### (b) A Zone report of an answered Zone is the after-evidence report

> **Withdrawn 2026-10-04 by the product owner:** *"Every time, I should be able to choose
> whether I want an initial audit report or an after-evidence report."* The server issues
> the edition asked for and never rewrites it; the admin web and the field app offer both,
> however many findings have been answered or closed. What follows is kept as history.

`generate` and `regenerate` for `INITIAL_ZONE` produce `AFTER_EVIDENCE_ZONE` once any
corrective action of that audit Zone has an answer, so Regenerate returns the version with
the after photos. It is still the next version of the same Zone's chain (R-14(f)); the
earlier versions stay exactly as issued.

---

## R-24 — A Coordinator uses the field app too

**Changes `ARCHITECTURE.md` §1.1 (the Coordinator authenticates on the admin web only).**
Settled 2026-09-15 by the product owner: *"please solve the coordinator login from mobile …
so that i can access the coordinator function from the mobile."*

- **Same screens as a Super Admin, narrowed.** A Coordinator gets the management tab set
  (Overview · Audits · Actions · Units · People). The server already scopes every list to the
  Coordinator's own Unit (`own_unit`), and each screen hides what `scope.permissions` does not
  list: no Unit creation, archiving or access grants, no audit assignment or starting, no
  report generation, no verify or reopen, and only Zone Leaders can be added or managed.
  Overview shows the Unit's score rather than the organization's.
- **§6.3 is unchanged.** Nothing is granted that the matrix did not already grant; the phone
  only stops refusing the role at the door. A hidden control is a courtesy — the API still
  refuses the request.
- **No sync.** A Coordinator holds no `sync:*` permission and records nothing offline, so the
  field app runs no sync cycle for the role; every screen is live server data.

---

## R-25 — Removing a user is archiving them

**Refines D8 for the admin UI.** Asked for 2026-09-16: *"the super admin only has one option
to revoke access not of delete so i want that the super admin should also have an option to
delete that user from the system."*

The intent is granted; the word cannot be. Every audit, photograph, submission and audit-log
row names the person who made it, with `ON DELETE RESTRICT` behind it, so a real delete
either fails or takes the record with it — and a 5S record that can be erased is not a
record. D8 says so outright, and it is the invariant the whole schema leans on.

So `user:archive` (Super Admin, `organization`) sets `archived_at` and `DISABLED` in one
statement and revokes every session and device. The account then leaves every list, every
picker and every search, exactly as a deletion would look from the outside, while what it
did stays intact. `POST /users/{id}/archive`, logged as `user.archived`.

- **Not self.** A Super Admin cannot archive their own account, as with `disable`.
- **Revoke access** stays: it stops sign-in and leaves the person in the list, which is what
  a suspension is. Archiving is for somebody who has left.
- **Memberships are left as they are.** They grant nothing to an account that cannot sign in,
  and cancelling their open assignments is `AA-1`'s path, reached by revoking the membership.

---

## R-26 — An audit may be assigned to anyone who can conduct one

**Changes the Auditor picker of `ARCHITECTURE.md` §2.1 step 10, not invariant AA-1.**
Asked for 2026-09-16: *"when the super admin is creating a new assignment and choosing the
auditor it shows the list of only active member in that unit … the super admin should be able
to choose any user who has been created by super admin."*

AA-1 stands: an assignee with no access to the Unit gets work their device never sees, and
the server still refuses such an assignment. What changes is that the Super Admin no longer
has to go and arrange the access first. The picker lists every active Consultant and Zone
Leader, marks those outside the Unit, and assigning one **grants the membership first, in the
same action**.

- **The server is unchanged.** Both steps are things a Super Admin may already do; the screen
  simply stops making them a two-place errand.
- **M-1 still binds.** A Zone Leader may hold one active Unit, so assigning one to a second
  Unit is refused — by the database, with its own message, which the form shows as it stands.

---

## R-27 — Self-host the complete production service on the existing VPS

The owner chose to remove Cloudflare entirely and use the already-paid Hostinger KVM 2
disk for media as well as PostgreSQL. Caddy serves the Vite SPA and terminates HTTPS on
the VPS. A private, single-node MinIO AIStor Free S3 service stores evidence, reports and
imports in one bucket; the existing presigned PUT/GET contract remains binding. The
filesystem driver's API-hosted signed URLs remain development-only.

pgBackRest now writes an encrypted POSIX repository to a separate volume on the same
VPS. Hostinger's included weekly VPS backup is the only separate copy at launch. The
owner explicitly accepted that a complete VPS loss can lose up to a week of changes;
the former less-than-five-minute disaster RPO and four-hour RTO do not apply to this
topology. A local database failure may still be recovered to the latest archived WAL.
The weekly copy depends on Hostinger account availability and is not independent
offsite storage. A second backup destination is required before reinstating the former
recovery objectives.

The 100 GB disk is a launch capacity, not a relaxation of the seven-year evidence
retention rule. Alert at 70% use and expand before 80%; do not prune evidence for space.
The Android field app remains installed on devices, and its release APK is served
privately from the VPS. Application code still does not name the hosting provider.

---

## R-28 — Consultants and Units are independent masters

**Replaces AA-1 for Consultants and supersedes R-26's automatic membership grant.**
Settled 2026-09-19 by the product owner: Consultants must be maintained as a separate list
from Units, and creating or assigning a Consultant must not manufacture a permanent Unit
membership.

- A Consultant may be created with no `unit_id` and no `UnitMembership`.
- Creating an open `AuditAssignment` for a Consultant grants temporary access to that
  assignment's Unit. The existing catalogue response remains unchanged: it contains the
  Unit, Zones, assignment and checklists the released APK already understands.
- Cancelling or completing the assignment removes that temporary grant. Explicit permanent
  Consultant memberships remain supported, but revoking one does not cancel an otherwise
  valid audit assignment.
- Coordinator and Zone Leader tenancy is unchanged. Those roles still require a permanent
  Unit membership; a Zone Leader may only be assigned an audit in their own Unit.
- The field app already pulls its catalogue when the Units screen opens. A fresh login or
  app relaunch therefore needs no manual Catalogue Sync; refreshing while the app remains
  open still uses the existing pull-to-refresh control.

## R-29 — One Zone, one open audit

**Settled 2026-09-20 by the product owner**, after R-28 made it routine for one Unit to be
assigned to two Consultants: if two people are auditing the same Unit at the same time,
they must not be able to audit the same Zone.

- A Zone is **claimed** by an audit from the moment that audit's first write of it, and
  stays claimed until the audit completes or is cancelled. `audit_zone.audit_open` carries
  the claim; only the database writes it.
- A claimed Zone cannot be added to another audit of that Unit. `audit_zone`'s BEFORE
  INSERT trigger is the control (migration 0021) and a partial unique index closes the
  concurrent-insert window. Both refuse with `ZONE_LOCKED_BY_ANOTHER_AUDIT`.
- Finishing a Zone does **not** release it. A Consultant who completed Zone 1 this morning
  has audited it today; a second reading the same day is the duplicate this prevents.
- `GET /audits/{auditId}/zone-locks` tells a device which Zones are taken, and by whom, so
  the picker greys them out. It is a courtesy. The device is offline by design and a claim
  may be made hours after it last saw the server, so a refusal must survive arriving in a
  sync batch three days late — where it becomes a quarantined item with a readable reason
  (§9.5), never a silent second score.
- This does not relax D7. One device still owns one audit; this is about two audits.
- **Scored 5S audits only (owner, 2026-10-24; migration 0053).** A `WALK_BY` audit neither
  claims a Zone nor is refused one, and its picker shows nothing as taken. An auditor is
  often accompanied by a senior person who walks the same Zones at the same time, and a
  walk-by has no score to duplicate. `EXTERNAL_5S` and `CROSS_5S` still lock each other out.

## R-30 — An auditor may correct their own completed audit

**Settled 2026-09-20 by the product owner**, after the Review button was found to be
saving corrections that never reached anyone: a Consultant who finds a wrong mark in an
audit they conducted must be able to fix it themselves, not queue behind a Super Admin.

**A-2 is not relaxed.** The invariant was never "only a Super Admin may change a completed
audit" — it is "a completed audit changes only through a door that records who changed
what, from what, to what, and why". R-30 widens who holds a key to that door; it does not
prop the door open.

- `audit:edit_after_completion` is granted to `CONSULTANT` with the **`own_audits`**
  resolver. Their own audits, never a colleague's — a Consultant handed another auditor's
  completed audit gets a 404, like any other out-of-scope read (AZ-3).
- The route is unchanged: `PATCH /audits/{id}/post-completion`, justification required
  (≥10 characters), and one `audit.changed_after_completion` log entry per override
  carrying the before and the after. The actor on that entry is now sometimes a Consultant.
- The database carve-out `app_post_completion_override()` widens to match (migration 0022):
  the flag plus *either* Super Admin *or* the auditor of the audit the transaction named.
  `app.post_completion_audit_id` is that name, set by `inOverrideTransaction` alongside the
  flag; both are transaction-local. The trigger re-derives the auditor from
  `audit.auditor_user_id` rather than trusting the application.
- The field app carries it offline. A correction is the sync operation `audit:override`,
  one outbox row per audit, merged by response id so a second correction cannot discard the
  first. It is **not** `question_response:upsert`: that write is refused on a completed
  audit and carries no reason to log.
- What an override still does **not** do is reclassify evidence or reopen the corrective
  actions materialised at completion. A mark corrected from 0 to 2 leaves its nonconformity
  photograph and that photograph's action where they are, for a person to decide. This was
  already true of the Super Admin path and is unchanged here; revisit it if the flow proves
  to need it.

## R-31 — A correction cascades to the corrective actions

**Settled 2026-09-20 by the product owner**, completing R-30. A mark does not sit alone: a
photograph filed under a 0 is a nonconformity, a nonconformity is a corrective action, and
somebody is being chased for it. Correcting the 0 to a 2 and leaving the action open asks a
Zone Leader to go and fix something that, on the record, is no longer wrong.

A post-completion override now carries its consequences, on its own transaction:

1. **The photograph is reclassified.** E-2 has always done this when an answer changed; it
   now does it after completion too, inside A-2's carve-out.
2. **A finding that appeared gets an action.** `materialize` already skipped evidence that
   had one (`ON CONFLICT (evidence_id) DO NOTHING`), so running it again opens exactly what
   is missing. Its due date runs from the correction, not from the audit's completion — an
   action raised today and already overdue is one nobody could have answered in time.
3. **A finding that went is WITHDRAWN**, a sixth corrective-action status.
4. **The audit rolls up** through §7.1's edges, as every other path does.

**Withdrawn is not verified.** VERIFIED means somebody fixed it, or said why they could not
and was believed. WITHDRAWN means there was nothing to fix. Both set `resolved_at` — the
column means "settled" and now has two ways to get there — and both count as settled for
the roll-up, because neither asks anything of anyone. They are kept apart everywhere a
closure *rate* is computed: `closed_nc` and the average closure time count VERIFIED alone,
or the number would measure how often an auditor mistypes.

- There is no `VERIFIED → WITHDRAWN`. Somebody went and fixed that one and somebody checked
  it; the mark being wrong afterwards does not unmake the work.
- The withdrawal edges have **no actor** — the system takes them. There is no "withdraw"
  button, because a finding you may dismiss without correcting the mark behind it is a
  finding you may dismiss. `reason_given` is still required, and it is the override's own
  justification.
- The cascade runs as the system for the same reason, which needed `corrective_action`'s
  INSERT policy widened to admit a Super Admin (migration 0024). Previously it admitted only
  the audit's auditor, which was every caller it had until now.
- Two notification events, `CORRECTIVE_ACTION_OPENED` and `CORRECTIVE_ACTION_WITHDRAWN`,
  both naming the auditor whose correction caused them. A finding raised on an audit
  everyone was told was finished, and a finding withdrawn from under someone who was
  planning a walk to the Zone, are both things people have to hear about.
- A withdrawn action leaves the device catalogue and the report: `listUnverified` asks for
  "not settled" rather than "not VERIFIED", and the report builds its nonconformities from
  the photographs' classification, which the cascade has already corrected.


## R-32 — Field app: 25 audit photographs per Zone

Settled 2026-09-20 by the owner. The updated Android app permits at most 25 active
question-evidence or walk-by photographs per audit Zone, shared across all five Ss
and all 50 questions. This replaces the field app's former configurable soft-cap
expectation. Auditor selfies and corrective-action after-photos are separate.

The camera checks capacity before taking a picture; SQLite also rejects a 26th insert
atomically. Deleted photos do not count; synced photos still count. At the limit,
the app asks the auditor to remove an existing photo before taking another. Existing
photos are never automatically deleted. Unfinished Zones already above the limit
must be reduced to 25 before submission. Completed historical audits are preserved.
This is enforced in the updated field app; older APKs and the API are unchanged so
already queued evidence can still sync without being quarantined by a new server cap.

## R-33 — An auditor may restart their own finished audit, twice

**Settled 2026-09-22 by the product owner**, after a Consultant tapped *Finish audit* by
mistake and had no way back: §7.1 had no edge out of `COMPLETED`, so a slip of the thumb
ended the audit and froze its score.

Two controls, not one. The first is a confirmation before finishing, because the cheapest
fix for an accidental tap is not to accept it. The second is this: the audit can be
restarted, and it is **capped at two restarts**. The cap is the point — an audit that can
be reopened without limit is not a finished audit, and its score is never settled.

- **`audit.restart_count`**, an integer that only rises. A third restart is refused with
  `RESTART_LIMIT_REACHED`, and the count is visible on the audit so the app can say how
  many chances are left rather than discovering the limit at the moment of use.
- **It goes through A-2's door, unchanged.** Restarting is a change to a completed audit,
  so it is `POST /audits/{id}/restart` with a justification, inside the same override
  transaction R-30 opened, writing an `audit.restarted` log entry with the count before and
  after. `app_post_completion_override()` already admits the auditor of the named audit; no
  new carve-out is cut, and the append-only trigger is not touched.
- **The audit returns to `IN_PROGRESS`** and its Zones keep their own statuses. The auditor
  reopens the Zones they need through the edge that already exists, corrects them, and
  finishes again — `all_zones_completed` still guards the way out, so an audit cannot be
  left half-restarted.
- **Restarting restores the auditor's ordinary powers**, because every one of them is
  gated on the audit's status rather than on a separate flag: evidence may be added and
  soft-deleted again (E-4 reads `audit.status`), marks and remarks are written by the
  ordinary upsert rather than the override, and R-34's Zone corrections apply.

**The corrective actions it already raised are withdrawn, then re-raised.** This is R-31's
cascade, run on a different trigger:

1. On restart, every **OPEN** corrective action of that audit moves to `WITHDRAWN`, with
   the restart's justification as its reason. A Zone Leader stops being chased for a
   finding the auditor is in the middle of reconsidering.
2. **`VERIFIED` actions are left alone.** Somebody went and fixed that one and somebody
   checked it; restarting the audit does not unmake the work. This is R-31's rule, in its
   own words, and it holds here for the same reason.
3. On the next completion, `materialize` runs as it always does. A finding still present is
   raised again, with a due date running from that completion; a finding the auditor
   corrected away simply is not, and stays withdrawn.

**A report already issued is not recalled.** Report snapshots are immutable (RS-1) and a
restart does not reach back into one. A summary generated before a restart states the score
as it stood when it was generated, which is what a frozen document is for; regenerating
after the audit is finished again produces v2 beside it.

## R-34 — The auditor may correct the Zone they named, while the audit is open

**Settled 2026-09-22 by the product owner.** R-19 let the auditor name the Zone — code,
description and the Zone leader's name, typed on the phone. What it did not allow was
fixing a typo: the D6 snapshot was taken on the first write and never re-taken, so a Zone
entered as "Zone 4 — Dispatch" stayed that way for the life of the audit.

**D6 is unchanged, because D6 is about somebody else's edits.** Its guarantee is that a
Coordinator renaming a Zone in master data months later does not move history — and that
still holds exactly as before, enforced by the same snapshot columns. What this settles is
the narrower question D6 never addressed: whether the auditor may correct their own data
entry on their own audit before they finish it.

- The snapshot columns of `audit_zone` may be **re-taken while the audit is open**, by the
  auditor conducting it: `zone_code_snapshot`, `zone_name_snapshot`,
  `zone_description_snapshot`, `zone_leader_user_id_snapshot` and `zone_leader_name`.
- **Once the audit is finished, they freeze** with everything else, and change only through
  A-2's door — or after an R-33 restart, which puts the audit back in the open state where
  this applies.
- The live `zone` row is updated alongside, through `app_ensure_zone_for_audit`, so the
  correction reaches the Unit's Zone master the auditor created it in rather than leaving
  the two disagreeing.

## R-35 — A frozen payload renders the same document; issued PDFs keep their bytes

**Settled 2026-09-22; revised 2026-09-25** after the same PDF byte assertion failed twice
on CI for commit `13eff8d`, once with two image objects in the first render and three in
the second, then in the opposite order on rerun. Both renders used one browser.

The original decision allowed different PDF bytes after a browser restart while still
requiring byte identity inside one browser. The new failures disprove that boundary.
Chromium decides whether several draws of the same JPEG become shared or separate image
XObjects, and that decision can vary between consecutive renders in one browser. The
resulting PDFs differ by about 825 bytes without a change to the frozen payload.

**What is asserted:** two renders of one frozen payload produce identical HTML, the same
page count and image tier, and PDFs with the same page and font counts and with images
present. The PDF's creation and modification dates are still frozen to `generatedAt`, and
each PDF's checksum must match its own bytes. A changed payload must still change the
rendered artifact. These checks apply both within one browser and after a restart.

**What is not asserted:** byte identity between two newly rendered PDFs. Neither an image
XObject count nor a checksum comparison between fresh renders measures a document change.

**Why RS-1 is untouched.** RS-1 guarantees that a *stored* v1 never changes its bytes. It
does not rest on fresh renders agreeing byte for byte: v1 is never re-rendered, and the
database enforces that. Regeneration creates v2 beside v1. Each issued PDF keeps its own
checksum and remains downloadable exactly as issued.

PART 15.7 and R-14's earlier fresh-byte wording are superseded by this revision. The
content and stored-byte guarantees remain separate, testable properties.

## R-36 — Report photographs are encoded with `sharp`

**Settled 2026-09-28**, at the request of the product owner, after Super Admins reported
that reports and unit summaries took minutes to arrive.

Measured on one machine with the test suite's own fixtures, the old `jimp` path took 7.7 s
for a 6-photo Zone report, 33.7 s for 20 photos and 75.1 s for 50. Almost all of it was
`jimp` decoding and re-encoding photographs in pure JavaScript (about 3 s to decode one
1920 px photo), several times over while the renderer searched for the sharpest tier that
fits under the 1 MB cap. The same reports with `sharp` took 1.8 s, 3.7 s and 4.8 s.

That is the trigger decision (b) of the Phase 5 notes set for revisiting the codec: image
work measurably lengthening a job. The platform half of the original argument no longer
applies — the host is x86-64 and the image is Alpine, for which `sharp` ships a prebuilt
`linuxmusl-x64` binary pinned by the lockfile.

**The summary's blurred photographs.** The renderer used to budget the 1 MB cap across
every photograph in the payload, but a summary prints only each Zone's flagged ones
(§10.3-C). A 5-Zone summary with 20 photos per Zone was therefore sized for 100 photos
and printed its 5 at 420 px, quality 50. The images fetched are now exactly the ones the
template asks for, so that summary prints at tier 0.

**Scope.** `apps/api/src/modules/reports/report-images.ts` only. Photographs are
downloaded and encoded four at a time. The media worker's thumbnails stay on `jimp`: they
are one photo per job and nobody waits on them.

**What still holds.** The 1 MB hard cap and the tier table are unchanged. The pinned `sharp`
version gives identical bytes for identical input on one platform, and R-35 already
separates content determinism from byte identity between fresh renders. EXIF orientation is
applied into the pixels rather than carried as metadata.

## R-37 — A report can be cancelled before it renders, or removed after

**Settled 2026-09-28**, at the request of the product owner. A double tap on Generate
queued the same render twice, and a report issued by mistake stayed in every list.

1. **A second Generate joins the first.** When a report of the same kind, target and
   selection is already `QUEUED` or `RENDERING`, `POST /reports/generate` and
   `/regenerate` return that snapshot. A transaction-scoped advisory lock on the target
   keeps two simultaneous presses from both missing each other.
2. **Cancel** (`POST /reports/{id}/cancel`): `QUEUED | RENDERING → CANCELLED`. The worker
   skips a cancelled snapshot, and one cancelled mid-render discards its PDF.
3. **Remove** (`POST /reports/{id}/remove`, shown to users as *Delete*):
   `READY | FAILED → REMOVED`. The PDF object is deleted from storage; the row stays with its
   payload, version and checksum as the record that the report was issued. This was chosen
   over hiding only, to free the space.

Both are `report:generate` (Super Admin), both are audit-logged (`report.cancelled`,
`report.removed`), both record who and when (`withdrawn_at`, `withdrawn_by_user_id`), and
both are final. Lists leave `CANCELLED` and `REMOVED` rows out; the download route refuses
them.

**The RS-1 carve-out.** Migration 0035 lets a `READY` row move to `REMOVED`, changing only
`status`, `pdf_object_key` (to NULL) and the withdrawal columns. Everything else about an
issued report — payload, version, target and checksum — is still frozen by the database.
D8 still holds: nothing is deleted from Postgres. What changed is that a Super Admin may
now destroy an issued PDF. Version numbers are never reused, so a chain may show a gap
where a removed version was.

**Corrective-action links** printed in a removed report keep working. A Zone Leader may
already be using one, and revoking a link stays a separate, deliberate act (§10.4).

## R-38 — Overall corrective-action suggestions for a Zone

**Settled 2026-09-30 by the product owner.** **Changes §2.8 and §5.7** ("one action per
nonconformity photograph"), **§10.4 and §12.10** (live capture only on the corrective-action
page) **for this one kind of action**, and **R-11**'s "no gallery picker in the
corrective-action flow" likewise. In the owner's words: an auditor finds things no
photograph can show — *"if there is stink in that room … that photo cannot be taken of
stink"* — so after the fiftieth question, beside the overall remark, the auditor may add any
number of **overall corrective action suggestions** for the Zone. None is required to
complete the Zone.

### (a) A suggestion becomes a corrective action, like a photograph does

Each suggestion is a `corrective_action` row, raised by `materialize` on the completing
transaction exactly as a nonconformity's is — same routing to the Zone's leader, same due
date, same notifications, same audit roll-up, same place in the Zone Leader's list, and the
same signed link in the report. A second table would have been a second implementation of
all of that. Migration `0038`:

- `audit_zone.overall_action_suggestions text[]`, at most 20 (a CHECK; the contract adds
  1,000 characters each). The device sends the whole list on the Zone upsert, beside
  `zoneRemark`; every Zone upsert carries it, because the outbox replaces an unsynced
  payload whole.
- `corrective_action.evidence_id` becomes nullable, and a row carries exactly one of
  `evidence_id` (a finding) or `suggestion` + `suggestion_no` (an overall action) — a CHECK.
  `(audit_zone_id, suggestion_no)` is unique, which makes a replayed completion raise nothing
  twice, as `UNIQUE(evidence_id)` does for findings.
- **Identity is the place in the list.** A restart (R-33) withdraws overall actions with
  everything else; the next completion revives the ones whose place still holds a
  suggestion, with its current wording, and leaves a deleted one withdrawn. A mark
  correction (R-30/R-31) does not touch them: they answer no mark.

### (b) Answered in words; the photograph is optional and may come from the gallery

The answer is Option A with a description of the corrective action taken. For an overall
action — and only for one:

- **The after-photo is optional.** CA-2's "Option A needs an after-photo" moves from a CHECK
  into `enforce_submission_after_evidence()`, which can see the action: a finding still
  needs one, an overall action does not. The description stays a CHECK for both.
- **A photo may come from the gallery.** The live-capture rule is kept for findings at all
  three places it is enforced (upload intent, submission, trigger) and waived for overall
  actions. The record stays honest: `is_live_capture` is stored as the client declared it,
  so a gallery photo is `false`.
- **No "not possible" branch** on the page for an overall action; the owner described one
  form. The shared schema still accepts Option B, so the rule is the page's.
- **It closes on submission** (R-23), and a Super Admin may reopen it.

The link page (`/ca/{token}`) offers *Open the camera* and *Choose from gallery*. The gallery
file is decoded and redrawn as a ≤1920 px JPEG before upload, like a camera frame, which
also strips its EXIF. The field app offers the same two on a Zone Leader's overall action —
see (e).

### (c) Where it prints

The Zone report (template 1.6.0) moves the auditor's overall remark **after the photo
evidence**, and follows it with *Overall corrective action suggestions*: each numbered, in
the auditor's words, with its link, laid out as a nonconformity row — the right half blank
in the initial report and carrying the answer in the after-evidence one. A payload frozen
before this carries no `overallActions`; it defaults to empty and renders as issued (RS-1).
The closure summary still counts nonconformities only.

**Analytics** count overall actions wherever they count corrective actions (open per Zone,
per-leader throughput, closure time): they are work a Zone Leader owes, and the audit's own
roll-up already waits on them.

### (d) Phones on an older build

An app built before this keeps the cached `corrective_action.before_evidence_id` NOT NULL,
and a single photo-less row would fail its whole catalogue write. `GET /sync/catalogue`
therefore sends overall actions only when asked (`?overallActions=true`), which this build
always does after its local v9 migration. An older phone simply does not list them; whoever
holds it answers through the report's link until the over-the-air update lands.

### (e) The gallery in the field app

**Added 2026-09-30 at the product owner's request**, superseding R-11's "`expo-image-picker`
is not a dependency of `apps/field-mobile`". The Zone Leader's screen offers *Choose from
gallery* and *Remove photograph* on an overall action, and on nothing else.

- `src/lib/capture/gallery.ts` is the only importer of `expo-image-picker`, as
  `camera-capture.tsx` is of `expo-camera`. A chosen photo goes through the camera's own
  `processCapturedPhoto` — ≤1920 px, JPEG, EXIF gone, hashed after the re-encode — and is
  recorded `is_live_capture = false`.
- It is Android's system photo picker, which needs **no permission**: the app receives the
  one photo chosen. The storage and media-read permissions the library's manifest brings are
  blocked in `app.config.ts`.
- A removed or replaced after-photo has its pending upload cancelled and nothing more. The
  server refuses deletes on a completed audit's evidence (E-4), so a delete item would only
  fail in the queue; an uploaded, uncited photo is harmless.
- **A native change.** Phones need a new APK; the deploy's OTA step refuses to publish until
  `native-baseline.txt` names the commit that APK was built from.

## R-39 — Coordinator and Zone Leader: no reports, a Zone on creation, closures named

**Settled 2026-09-30 by the product owner.** **Changes `ARCHITECTURE.md` §6.3** (the
Coordinator cells of `report:read_snapshot` and `report:download`), **§10.2**
(`REPORT_GENERATED`'s recipient) and **R-24** ("a Coordinator reads audits and opens
reports"). Four requests, in the owner's words:

> coordinator shouldnt be able to see the pdf reports · coordinator must add for the zone
> leader the zone to which that zone leader belongs to. but no need to restrict them to
> their specific zone … any zone leader can resolve nonconformities and audit any other
> zone · add a nonconformities tab for the zone leader in the mobile app · upon fixing
> non-conformities … the coordinator should be able to view who close it and when

### (a) A Coordinator reads no report

`report:read_snapshot` and `report:download` no longer name the role, so every report route
refuses a Coordinator with 403 — including their own Unit's. Migration `0039` narrows
`report_snapshot_select` to match (defence in depth; a Zone Leader still passes it).
`REPORT_GENERATED` reached only Coordinators and now reaches nobody: the Super Admin who
generated it is the actor. The web hides Reports from `can()` as it always did; the field
app's audit screen now hides its Reports card the same way. Audits, scores, findings and
their photographs are unchanged for the role.

### (b) A Zone Leader is created with the Zone they lead

`POST /users` accepts an optional `zoneId` (a `packages/contracts` change). For a Zone
Leader it must be an active Zone of the new user's Unit, checked **before** the account is
created; the Zone is then pointed at them through `zones.assignLeader`, so it is logged as
`zone.leader_assigned` like any other. It is refused for every other role.

The web and field forms require it of a Coordinator and offer it to a Super Admin, whose
Unit may have no Zones yet (R-19). The server does not require it, because the Create Zone
form makes a leader for a Zone that does not exist yet and points the new Zone at them.

**It grants nothing.** "No need to restrict them to their specific zone" is already the
rule: `audit:create_cross` is any active Zone of the Unit (D9), and `assigned_actions`
admits every corrective action of the Unit (R-3b). Neither was changed. As before, "any
other zone" means any Zone of the leader's own Unit (M-1: one active Unit per Zone Leader).

### (c) The Zone Leader's Nonconformities tab

The field app gives a Zone Leader a fifth tab, between Units and History: the same list
`/actions` shows, now with pull-to-refresh. The bar reads **NCs** — "Nonconformities" does
not fit a fifth of a phone's width — and the header spells it out. `/actions` stays, for
the Units tab's slip and a signed link.

### (d) Who closed it, and when

`CorrectiveAction` gains `closedByName`: on a VERIFIED action, the name on the latest
response, as its author gave it (R-22); null otherwise. With `resolvedAt` it answers "who
closed it and when" without opening the item. The web list has a Closed column and the
detail panel a *Closed by* / *Closed at* pair — the date and the time to the
minute ("30 Sept 2026, 2:05 PM", 12-hour since R-45(b)), in the same format the field app prints; the field app's Actions tab gains a
**Closed** filter, newest first, and both item screens print the line.

Since R-23 an after-photo closes a finding on submission, so the name is the Zone Leader's
(or the link-holder's) in the common case. An accepted "not possible" is closed by a Super
Admin's verification; it still names the person who answered, and the full history —
verifier included — is on the item. The field is optional in the contract, so a response
from an older API still parses.

---

## R-40 — Any after-photo may come from the gallery; a Super Admin may delete a response

**Settled 2026-09-30 by the product owner.** **Changes §10.4, §12.10 and CA-2's
live-capture half** for every corrective action, widening what R-38 did for overall
actions; **R-11**'s "no gallery picker in the corrective-action flow" is withdrawn for the
link page. In the owner's words:

> the page only has one option to take a photo but now i want it should also show the
> option to upload a photo from the device … the pdf are already with the unit people so i
> cant regenerate the pdf … the links in the pdf they already have should also have this
> change · also let the super admin delete a corrective action if at all needed and the
> zone leader would be able to upload the action again … nothing should malfunction with
> the links in the already generated pdfs

### (a) The gallery, for a finding too

The link page (`/ca/{token}`) offers *Open the camera* and *Choose from gallery* on a
finding, as it already did on an overall action. A chosen file is redrawn as a ≤1920 px
JPEG on a canvas before upload (EXIF, GPS included, gone). The photograph stays
**required** for a finding and optional for an overall action.

The live-capture check is removed at all three places that enforced it — the public
upload intent, the evidence service's after-photo intent, and the submission's
`checkAfterPhoto` — and from `enforce_submission_after_evidence()` by migration `0040`.
Everything else CA-2 checks stands: a cited photo must be a `CORRECTIVE_AFTER` taken for
this action and this attempt. `evidence.is_live_capture` is still stored as the client
declared it, so the record shows which photographs came from the gallery.

**Links already printed.** Nothing about a link changes — not the route, the token, its
expiry or the three public endpoints. The page is the SPA's current build, so a link in a
PDF issued before this opens the new page. The field app is unchanged: a Zone Leader there
still uses the camera for a finding, and can use the link for the gallery.

### (b) Deleting a response is the reopen edge

*Delete response* on the admin web is the existing Super Admin `→ REOPENED` edge with its
required reason — **not** a new state and **not** a deletion, because nothing is
hard-deleted (CA-1). The attempt stays in the history, marked *Deleted* with the reason;
the item waits for an answer again; the **same link** in the PDF, and the field app, take
the new one. A link is not revoked by this, and has no use limit.

One behaviour changes with it: a report frozen while an item **awaits a response**
(`OPEN`/`REOPENED`) prints that row's right half blank, rather than the latest attempt.
Before this, a reopened item regenerated into an after-evidence report still showed the
rejected photograph as its outcome. Reports already issued keep their bytes (R-35).

---

## R-41 — A corrective-action link has no time limit

**Settled 2026-09-30 by the product owner.** **Changes §10.4**'s "default 30 days" and
`.env.example`'s "the remedy for a link that has run out is to mint another". The owner
asked for the links to work forever. The PDFs are already with the Units and cannot be
reissued.

- `REPORT_TOKEN_TTL_DAYS` accepts `0`, meaning no limit, and `0` is the default, as
  `REFRESH_TOKEN_TTL_DAYS=0` is for a session (R-21). A new link is minted with the last
  possible day (`9999-12-31`), because `expires_at` is NOT NULL.
- **Retroactive, without touching a row.** `report_access_token_audience_fixed` makes a
  link's `expires_at` immutable, and that trigger stays. Under no limit, `isUsable` ignores
  the stored date, so a link printed under the old 30-day limit works again, even one that
  had already run out. Setting a limit again enforces the stored dates again.
- The Reports page shows such a link as expiring *Never*. The contract's `expiresAt` is
  the effective date, not the stored one.
- **What still ends a link:** revoking it on the Reports page. A link to an item that is
  already answered stays read-only (R-40 reopens it for a new answer). A link is a 256-bit
  secret that reaches one item, so a leaked PDF is dealt with by revoking its link.

---

## R-42 — A Coordinator's last tab is My Unit; the audit board leads with the auditor

**Settled 2026-10-01 by the product owner.** **Refines R-24** ("same screens as a Super
Admin, narrowed") for the field app. Nothing in §6.3 changes: every control below is one the
matrix already grants the role, and the API refuses the rest as before.

### (a) My Unit instead of Units

A Coordinator holds exactly one active Unit (M-1), so the Units tab was a list of one row.
Their bar is now **Overview · Audits · Actions · People · My Unit**, and My Unit *is* that
Unit's page, with the tab bar still under it. A Super Admin's bar is unchanged.

The page is the one a Super Admin opens from Units, gated on `can()`:

- **Details** — editable, the name excepted (U-1).
- **Zones** — add (by number, as on the web), edit, change the leader, archive
  (`zone:create`, `zone:update`, `zone:archive`). The default checklist stays on the web.
- **People** — *+ Zone leader* adds one with their Zone (R-39); each person opens their page
  to edit, reset the password or disable them. Archiving a user and granting or revoking a
  membership stay the Super Admin's (R-25, §6.3).

### (b) The audit board

- For a role whose scope is one Unit, the cards lead with the **auditor**, and the Unit is
  named once, in the section head. A Super Admin's cards still lead with the Unit.
- **Active** is what is being run: `IN_PROGRESS` and `PAUSED`. `ASSIGNED` and `READY`
  (selfie taken, nothing answered) are not started, and are on **Assigned**; an assignment
  whose audit has started is on Active instead. The API's `?active=true` is unchanged —
  the field app narrows it on the device.
- A card is one block — name, type, date, with the status chip and any score beside it —
  rather than a ruled header over a one-line footer.

---

## R-43 — A closure is closed, not verified; a Coordinator reviews; boards filter by Zone

**Settled 2026-10-02 by the product owner.** **Refines R-23** (an after-photo closes a
finding) and **R-24 / §6.3** (the Coordinator's grants). R-23's behaviour stands — the
after-photo still closes the item on submission, with no review step in front of it — but
the words, the reviewer and the report change.

> The zone leader, when submitting an action, it automatically comes as verified, which is
> incorrect … it should be known as closed, and you give the verification option to the
> coordinator … don't make it a compulsion … The super admin and the coordinator should
> have the powers to disapprove. Once it is disapproved, then after report generation it
> will not be shown.

### (a) Closed is not verified

A Zone Leader's closure is still status `VERIFIED` in the database and still settled for
every rollup and closure figure. Every screen and the report now call it **Closed**. It is
*approved* only when `verified_by_user_id` is set — which, since R-23, only a reviewer
does. `isUnapprovedClosure()` in `packages/domain` is the one test of the difference.

### (b) Review: approve or disapprove, optional for a closure

- **Approve** a closure: `POST /corrective-actions/{id}/verify` on a `VERIFIED` action nobody
  has approved records the reviewer on the action and on the latest attempt (CA-1's review
  columns, once). The status does not move, so the table has no edge for it. A second
  approval is `409`.
- **Disapprove** is the existing reopen edge (`→ REOPENED`, reason required) — the same edge
  R-40 calls *Delete response*. The attempt is marked, the item waits for a new answer, the
  Zone Leader answers again from the field app or the same PDF link, as attempt 2.
- A **"not possible"** still needs a decision before it settles: approve (`→ VERIFIED`) or
  disapprove (`→ REOPENED`). Nothing about that changes but who may take it.
- A closure **need not be reviewed**. Unreviewed, it counts as closed and is printed.

### (c) The Coordinator reviews their own Unit

`corrective_action:verify` and `:reopen` now grant the Coordinator `own_unit`, and the
corrective-action review edges name the role. Migration `0041` widens
`corrective_action_submission_update` to a Coordinator of the action's Unit (CA-1's
triggers still allow only the four review columns, once) and adds `app_reviewer()`, a
scoped definer function for the reviewer's name and role. Disapproving the last closure of
a `CLOSED` audit walks the audit back, so `CLOSED → PARTIALLY_CLOSED` names the
Coordinator too — their only audit edge; the rollup writes the audit row as the system,
as R-23's submission path already does. Answering an action stays the Zone Leader's.

### (d) The after-evidence report

Each item carries `review` (optional in the payload, so a payload frozen before this still
renders): who approved or disapproved the latest answer, in which role, and when.

- An unreviewed closure prints **✓ CLOSED** and *Not reviewed*; an approved one *Approved
  by {name} ({role}), {date}*. A "not possible" prints *Awaiting review* or its approval.
- A **disapproved** answer is not printed. The right half reads **✕ DISAPPROVED**, who,
  when and why, and *Awaiting a new answer* with the deadline. Once the Zone Leader answers
  again, the new attempt is printed, unreviewed.
- An attempt reopened *after* it was approved keeps its approval (CA-1 records a verdict
  once), so that row prints blank, as R-40 has it.

### (e) Filtering a Coordinator's boards by Zone (field app)

On **Actions** and **Audits**, a role holding one Unit gets a **Zone** button in the header
("Zone ▾", or "Zones · 2" with two chosen). It opens a sheet of the Unit's Zones from the
bottom edge, each with its count on the current board; ticking applies at once. Each
chosen Zone shows as a removable chip under the board switch, the board counts follow the
filter, and the list is **grouped by Zone** — in the Unit's Zone order, newest first within
each. An audit covering two chosen Zones is listed under both; an assignment is placed by
its suggested Zones. `GET /audits` returns each audit's `zoneIds` for this. A Super Admin's
boards span Units, whose Zone numbers repeat, and are not filtered.

**Review** on Actions now holds the "not possible" answers (first) and the closures nobody
has approved. Overview's *Auditing now* is the Audits tab's Active board in brief, worn by
the same card (`AuditCard`): auditor first for one Unit, `IN_PROGRESS` and `PAUSED` only,
and the *Auditing* count is that list's.

---

## R-44 — A checklist serves many industries; an import names them

**Settled 2026-10-02 by the product owner.** **Changes 0018**'s one `industry_id` per
checklist template. Migration `0042`.

- **One checklist, many industries.** `checklist_template_industry` links a template to
  each industry it is offered to. No live link means every industry, as a NULL column did.
  Unticking sets `removed_at`; the table has a no-delete trigger (D8). The Industries
  screen ticks the whole set for one industry (`PUT /industries/:id/checklist-templates`),
  and ticking a checklist for one industry never unticks it from another.
- **An import names its industries** on `POST /checklist-imports/:jobId/validate`
  (`{ industryIds }`; none means every industry), stored on the job because stage 4 runs
  in the worker.
- **Importing for one industry never changes another's questions.** A sheet is a new
  version of a template only when its sheet code (`checklist_template.sheet_code`, no longer
  unique) **and** its exact set of industries both match. Otherwise it becomes a new
  template. `code` stays unique: a new template whose sheet code is taken gets the industry
  codes appended (`OFFICE_HOSPITAL`). Two templates matching the same sheet and set make the
  sheet an ERROR until one is unticked.
- **The seed imports the department workbook for Engineering**, so a re-deploy finds the
  existing Engineering templates instead of making untagged copies.
- **What a Unit is offered:** templates ticked for its industry, plus those ticked for
  none. A Unit with no industry is offered everything. Applied to the web Zone setup's
  default-checklist picker and the field app's department picker (local schema v10). Still
  never an access decision; the server does not refuse a checklist from another industry.
- **Translations are editable** by a Super Admin (`PUT /checklist-translations`, keyed by
  the English as 0036 is). The English, the version and anything an audit answered are
  untouched. `GET /checklist-versions/:id` is therefore no longer `immutable`: its ETag
  covers the content hash and the wording, and it is served `no-cache`.

## R-45 — UX audit follow-ups: one-decimal scores, never rounded up; 12-hour times; Devanagari font; who to chase

**Settled 2026-10-03 and 2026-10-04 by the product owner** (answers D1–D17 to the
2026-10-03 UX audit). **Changes R-39's 24-hour time and GEMBA-BOARD.md §2.4 and §3.**

- **(a) Every score tile shows one decimal**, the Unit score tile included. Supersedes the
  GEMBA §3 note that held the tile to `score2`.
- **(b) Dates and times read "30 Sept 2026, 2:05 PM"** everywhere: web, field app and newly
  rendered PDFs. 12-hour with AM/PM, to the minute, no seconds, no time-zone suffix in
  lists. One formatter in `packages/domain`. Supersedes R-39's 24-hour "14:05". Issued PDFs
  keep their bytes (R-35).
- **(c) Noto Sans Devanagari is a third family, for Devanagari text only** (GEMBA §2.4).
- **(d) An overdue corrective action shows its Zone's leader**, user or typed name, grouped
  by Zone and leader, so someone knows whom to chase. It grants nothing: any Zone Leader of
  the Unit may still answer any action (R-39(b)).
- **(e) A displayed score is truncated, never rounded up** (`formatScore`): 59.994 shows
  "59.9", so the number and its band always agree. Bands still read the exact score. Applies
  on screen and to new PDF renders.
- **Kept as they are:** reports are downloaded, not sent from the app; a first password is
  still the mobile number (accepted risk, §12.1); audits keep assignments, no rounds; the
  auditor's selfie stays in the client PDF; On Track stays blue in PDFs (R-6b); the public
  corrective-action page names no Coordinator (R-22, R-41).
- **Added on the owner's go:** a cross-Unit trend for a Super Admin
  (`GET /analytics/organization/unit-trends`); overdue notifications bundled per Zone, with
  one nightly data-check summary; phone uploads (received / held / applied) in the Activity
  log, whose IP addresses show only when a row is opened; an in-app checklist editor beside
  the Excel template and upload.

## R-46 — No sign-in cap per login ID; the lockout stays

**Settled 2026-10-06 by the product owner.** **Changes ARCHITECTURE.md §12.11**'s
"5 attempts / 15 min per login ID", which was a default written into the blueprint, never
an owner decision. An auditor who mistypes a password on a phone in the plant should not be
locked out of the app for 15 minutes after five tries.

- **Removed:** the in-process 5-per-15-minutes cap on `POST /auth/login` per login ID.
- **Kept:** the lockout after 10 failed attempts on one login ID within 15 minutes (counted
  from `login_attempt`, so a restart does not reset it), and 20 attempts / 15 min per IP.

## R-47 — A Coordinator copies a Zone Leader link; a Consultant sees "All my Units"

**Settled 2026-10-06 by the product owner.** **Changes R-39** (in part), **ARCHITECTURE.md
§6.3** (a new `CorrectiveAction · link` row) and **§8**'s `POST /corrective-actions/{id}/link`.
Two answers to the UX audit's last questions (CA9, and the Unit scope of G4):

> Coordinators too. But only links. No pdfs

- **A Coordinator may copy a Zone Leader link** for an open corrective action of their own
  Unit, for when the PDF with the printed link is lost — the same "Copy Zone Leader link" a
  Super Admin has. It is its own permission, `corrective_action:link` (Super Admin
  `organization`, Coordinator `own_unit`), not `report_access_token:mint`: the PDF, the
  report's list of links and revoking a link all stay the Super Admin's, as R-39 settled.
  Migration 0043 is the database's half: a Coordinator may read and add corrective-action
  links of their own Unit, never a report-level one, and never revoke.
- **Whom such a link acts as** (R-22): the Zone Leader it is issued to, as before; with no
  Zone Leader account, the Super Admin who generated its report — not the Coordinator, who
  answers no finding.
- **"All my Units".** Where a Super Admin may view Audits, Corrective actions and Reports
  across "All Units", anyone else who holds more than one Unit — a Consultant — gets the same
  combined view, named "All my Units". The server already narrows every list to the caller's
  own Units, so this is the portal's choice alone. A Coordinator holds one Unit and is
  unchanged.
- **Kept:** checklists carry English, Hindi and Marathi only (CL5 stays as it is).

## R-48 — Leanstack hosts two modules, 5S and Kaizen

**Settled 2026-10-07 by the product owner** (plans/kaizen-module.md). **Changes R-24**'s
landing screen for roles holding Kaizen, and **adds ARCHITECTURE.md PART 17**. The product is
Leanstack: the 5S audit platform and a Kaizen module on the same database, API, phones and
portal. Nothing is renamed — not the packages, the repository, the Android package or the
EAS slug — because a rename breaks installed APKs and their signing.

- **(a) A Zone Leader records a Kaizen; their Unit's Coordinator decides it.** The Kaizen Sheet
  is the client's own (`docs/requirements/kaizen/kaizen-sheet-format.xlsx`). States:
  `DRAFT → SUBMITTED → APPROVED | SENT_BACK | REJECTED`, and `SENT_BACK → SUBMITTED`; APPROVED
  and REJECTED are final (`KAIZEN_TRANSITIONS`). A reason is required to send back or reject.
  Each transition writes `kaizen_review` (decisions only, append-only) and `audit_log` in the
  same transaction. Nothing is hard-deleted.
- **(b) Existing roles, no new ones.** Three permissions, `kaizen:create`, `kaizen:read`,
  `kaizen:review`, in `PERMISSION_MATRIX`:

  | Role | Kaizen |
  | --- | --- |
  | ZONE_LEADER | Creates, edits DRAFT / SENT_BACK, submits; sees **only their own** (owner, 2026-10-07) |
  | COORDINATOR | Reviews SUBMITTED Kaizens of their Unit; reads and analyses the Unit's |
  | CONSULTANT | Reads and analyses Kaizens in assigned Units (R-19/R-28 scoping) |
  | SUPER_ADMIN | Everything (R-18) |

  **A Coordinator or Consultant also sees their Units' DRAFTs** (owner, 2026-10-08): the
  list shows them like any other status, and only the author may edit or submit one. The
  dashboard and the analysis never count a DRAFT.

- **(c) The module picker.** After sign-in, a role holding `kaizen:read` picks **5S Audit** or
  **Kaizen** (the "Split" design chosen in Phase 0): two tiles, each with what waits there,
  counted from the phone's own database so it opens offline. The choice is remembered per
  person on a shared phone, like the language, and "⇄ Switch" on every tab header goes back.
  A role without Kaizen lands on Overview as R-24 says. In the portal the module is the
  address: anything under `/kaizen` is Kaizen, with a 5S | Kaizen switch on the rail.
- **(d) Offline-first, like an audit.** A Kaizen is written to SQLite per field and synced through
  the existing outbox (`kaizen:upsert`, `kaizen_photo:upsert|commit|delete`,
  `kaizen_submission:submit`), not a second sync path. A Submit carries its own id, so a replay
  arriving late cannot resubmit a Kaizen the Coordinator has since sent back. After each
  successful push, the phone pulls the leader's own Kaizens (`GET /kaizens?mine=true`) so their
  numbers, statuses and the Coordinator's reasons are there offline. A pull never overwrites a
  Kaizen with anything unsent. A Coordinator reviews online only (R-24).
- **(e) The server numbers a Kaizen.** `KZ-{zone code}-{NNN}`, counted per Unit, assigned on first
  receipt (migration 0044), so two phones offline at once can never mint the same number. Until
  it syncs, the phone shows "Number on sync". The id is the device's (UUIDv7), which is what
  makes the create idempotent.
- **(f) Kaizen photos may come from the gallery.** A "before" photo is often already on the phone,
  taken before anyone thought of a Kaizen, so the before and after photos may be live or picked
  (`isLiveCapture` records which). Both go through the evidence pipeline: downscaled, EXIF
  stripped, hashed, a presigned PUT, then `commit`. One live photo per kind. Gallery use stays
  where R-38 and R-40 allow it elsewhere.
- **(g) The export is a redesigned one-page A4 PDF, not the client's Excel filled in** (owner,
  2026-10-07). The "A3 Reimagined" theme (`apps/api/assets/kaizen-sheet.css`), named
  `{Unit} - Zone {n} {Zone name} - {date}.pdf`. `POST /kaizens/{id}/export` queues
  `kaizen.export` and answers 202; it prints in `worker-report`, on the same Chromium as the 5S
  reports, prints serialised so the container's peak memory is unchanged; the file is a
  short-TTL presigned GET. The workbook stays as the reference for which fields the sheet has.
- **(h) In Kaizen, green means Approved and nothing else** (owner, 2026-10-07). Kaizen has no
  score bands, so there is no ambiguity: the Approved status, the Approved bars and the two
  Approved funnel stages use the GEMBA green tokens, and no other status, series or decoration
  does. A finished form step is marked in ink. Because light `--ok-band` holds no small text
  at 4.5:1 in either ink or tile, a funnel stage carries only its large count; its name and
  share sit beside it in ink.
- **(i) "Department" is the Zone's `department_hint`**, trimmed and case-folded, shown in its most
  common spelling; Zones without one count under "No department". No department table.
- **Not done here:** no new roles, no new extensions, no chart or SVG library on the phone (its
  charts are plain Views), and no change to the 5S module's behaviour.

## R-49 — A leader can delete their own draft ((a) and (b), required photos, withdrawn by R-50)

**Settled 2026-10-10 by the product owner** (plans/kaizen-ux-plan.md, owner decisions #20 and
#21). **Refines R-48(a) and (f).**

- **(a) A before photo and an after photo are required to submit**, and to resubmit after a
  send-back. Until now both were optional, though the card leads with the pair. What stops a
  submit is `missingKaizenItems(sheet, { before, after })` in `packages/domain`: the required
  fields, then `beforePhoto`, then `afterPhoto` (type `KaizenMissingItem`). The phone and the
  server call this one function, so they cannot disagree. `missingKaizenFields` is unchanged:
  0044's CHECK mirrors it, and photos are not columns.
- **(b) The photo rule ships in two releases.** A submit is queued on the phone and can reach
  the server before its photo's upload has committed. If the server refused photo-less
  submits at once, phones still on the old JavaScript, and any submit that overtook its own
  upload, would be refused and dead-lettered: "Pending" on the phone, a DRAFT on the server.
  So **Release N**: the phone refuses to submit without both photos and holds a queued submit
  until both are committed; the server is unchanged. **Release N+1**, at least a week later
  once every phone has opened the app: the server (`kaizen_photos_complete` guard) and the
  database refuse a move to SUBMITTED without both committed photos, on that move only, so
  Kaizens already past it stay valid.
- **(c) A Zone Leader can delete their own draft.** "Delete" on screen; `discard` in the code,
  because nothing is hard-deleted. `kaizen.discarded_at` (0045) is set on the author's own
  DRAFT only; the row, its number and its photos stay, and a discarded row never changes again
  (database triggers). It leaves every list, read, count, dashboard and export, for every
  role. `POST /kaizens/{id}/discard` and the sync op `kaizen:discard` (sorted after the
  Kaizen's upsert) go through one service method; discarding twice is a no-op, and an upsert
  that arrives after the discard is accepted and changes nothing, so an old queued edit never
  dead-letters. The audit log records `kaizen.discarded`. A SUBMITTED, SENT_BACK, APPROVED or
  REJECTED Kaizen cannot be deleted: the Coordinator has seen it.

## R-50 — Kaizen photos are optional, everywhere

**Settled 2026-10-11 by the product owner**, withdrawing R-49(a) and (b): "remove all the
compulsions of photos in kaizen … it's not required/mandatory. nowhere, neither on server
side nor on mobile app."

- A Kaizen is submitted, and resubmitted after a send-back, with or without a before or after
  photo. What stops a submit is `missingKaizenFields` alone, on the phone and the server.
  `missingKaizenItems` and `KaizenMissingItem` are deleted.
- The server never had the photo check (R-49's Release N+1, `kaizen_photos_complete` and its
  trigger, is not built). The phone's check, shipped in PR #103, is removed.
- The form's photo steps say "Optional" and count as done once a photo is there. A photo the
  leader did add still goes up before the submit it belongs to, so the Coordinator reviews
  the sheet with it; a Kaizen with no photo is never held.

---

## R-51 — Everything the field app does, the admin web does too

**Settled 2026-10-12 by the product owner**: "make sure all of the mobile app functionality is
also available for that user on the web as well", for every role, including conducting 5S
audits; and "dont keep camera only rules except for selfies". **Withdraws R-19(e)** ("the web
app does not conduct audits") and, for the web, the camera-only half of §12.10 / R-11 for
question and walk-by photographs.

- **Kaizen authoring on the web.** A Zone Leader writes, saves, submits, resubmits and deletes
  a draft (`/kaizen/new`, `/kaizen/edit/{id}`), and has the phone's Overview and History. The
  web is online, so there is no outbox: each change is `POST /kaizens`, an upsert on a UUIDv7
  the page mints. `uuidv7` and `groupLeaderKaizens` moved to `packages/domain` so both apps
  share one copy.
- **Answering a nonconformity signed in.** The corrective-action panel takes Option A or B
  from a Zone Leader, recorded `WEB_SESSION`, as the link page and the phone do.
- **Profile** opens from the identity chip: the account, and a Consultant's activity.
- **Conducting audits (`/conduct`).** A browser registers itself as a device with platform
  `web` (migration 0047) and sends `X-Device-Id` on every audit write, so D7's single-writer
  lock is unchanged: an audit is held by the browser or phone that started it until it is
  finished, and only a Super Admin's release moves it. The web uses the REST doors the sync
  batch reaches (`POST /audits`, `/start`, Zone `PUT`, response `PUT`, evidence intent and
  commit, `/complete`, `/pause`, `/resume`, `/restart`); withdrawing a Zone, which REST does
  not carry, goes as a one-item `audit_zone:withdraw` batch. Units, Zones and departments come
  from `GET /sync/catalogue`, so the web offers exactly what the phone does.
- **Photographs.** The auditor's selfie stays a live camera photograph (§7.1's guard checks
  `is_live_capture`). Every other photograph on the web — a question's, a walk-by's, a
  Kaizen's, a corrective action's — may be taken with the camera or chosen as a file, and
  `isLiveCapture` records which. The server never enforced live capture on question or
  walk-by evidence, so no server change was needed. The phone is unchanged until a release
  says otherwise.
- **The score** on the web questionnaire is `scoreZone` from `packages/domain`, the function
  the server runs, labelled as provisional until the Zone is submitted (D5).

---

## R-52 — Zones are selected, not made up; a Coordinator audits; a rename reaches history

**Settled 2026-10-12 by the product owner.** Withdraws the half of R-19 that let any auditor
add a Zone by naming its number, and, for a Zone's code and name only, D6's snapshot.

- **Selecting a Zone.** The audit's Zone step is "Select Zone": a dropdown of the Unit's own
  Zones. A Zone already in this audit, or held by another open audit (R-29), is greyed out
  with the reason. Only a **Super Admin or a Coordinator** may add a Zone there — "+ New
  Zone" opens its number and name on one line. A Consultant or Zone Leader cannot.
  `app_ensure_zone_for_audit` (migration 0048) enforces it for every client, an older APK
  included: `403 ZONE_CREATE_FORBIDDEN`.
- **Zone numbers are labels.** One to three letters or digits — `7`, `1A`, `12B` — stored
  as `Z-07`, `Z-1A`, `Z-12B` and shown as "Zone 1A" everywhere (`zoneCodeForLabel`,
  `zoneDisplayLabel`). A Coordinator or Super Admin may renumber and rename an existing Zone
  (Zone 1 → Zone 1A) from the Unit's Zones on the web or the phone.
- **A rename reaches history.** *(Withdrawn by R-60: an audit keeps the label it was taken under.)* Asked whether last month's report should keep "Zone 1" after
  the rename, the owner chose "everything shows the new name": a trigger on `zone` rewrites
  `audit_zone.zone_code_snapshot` / `zone_name_snapshot` for every audit of the Zone,
  finished ones included, so reports and corrective actions read the new label. The
  append-only guard admits exactly that — the two columns, set to the Zone's live values —
  and the rename is logged as `zone.updated`. What the auditor typed (description, leader)
  is unchanged. A PDF already generated keeps what it printed until it is regenerated.
- **An existing audit Zone is re-pointed by id only.** A phone's later writes repeat the
  code it snapshotted, which a rename may have moved on; the server no longer reads that as
  a re-point.
- **A Coordinator audits their own Unit** as a Super Admin audits any (R-18): every audit
  type, every conducting edge and permission, `own_unit`/`own_audits` scope, sync and
  devices. They still read no report (R-39) and cancel nothing. Choosing "the consultant's
  Zones or my own" needs no separate screen: the dropdown offers the Unit's Zones, which
  they may rename and lead, and "+ New Zone" adds theirs.
- **One audit covers one Zone.** The Zones screen offers no "Select the next Zone" and no
  Finish button: Submit on the Zone's questions (or a walk-by's photographs) finishes the
  audit — `completeLocalZone` queues the audit's `complete` behind the Zone's. An audit begun
  earlier with several Zones finishes when its last open Zone is submitted, or from "Submit
  audit" on the Zones screen. The server still accepts several Zones, so an older build keeps
  working. A finished audit's Zone offers "Rename" to whoever may update Zones.
- **Starting an audit picks the Unit in place.** "Start one myself" opens `/audit/start`, with
  the Unit as a dropdown, rather than sending the Super Admin through the Units tab.
  Assigning an audit picks the Unit from a dropdown too. The offline catalogue is pulled on
  every sync cycle, so nobody has to open the Units tab for it.

---

## R-53 — Starting an audit is the selfie, then the Zone — no start screen

**Settled 2026-10-12 by the product owner.** Every way into an audit, for every role, on the
phone and the web, goes to the selfie and then "Select Zone". There is no start screen, and
no start goes through a Unit page or a Units list of one row.

- **Only real choices are asked**, over a blank screen, as a popup: the Unit, when the person
  holds several (a Super Admin; a searchable dropdown); the kind, when they may run more than
  one (a Consultant's 5S audit or Walk-by); and "Carry on with it / Start a new audit" when an
  audit of the Unit is already open on this device.
- **A Coordinator or Zone Leader never picks a Unit** — they hold one. A Coordinator's start is
  always a 5S audit, though R-52 lets them hold every kind. A Zone Leader's Audit tab is a
  button that opens the start over the tabs.
- **The audit row is written once the selfie is taken**, so backing out of the camera leaves no
  empty audit behind.
- **No "Finish audit" button** while an audit runs: Submit on the Zone finishes it (R-52). The
  web shows "Submit audit" only for an older audit whose Zones are all in and that is still
  open, never greyed out.

---

## R-54 — Photos from the gallery in the audit too; a Coordinator closes nonconformities

**Settled 2026-10-13 by the product owner.** Overrides §12.10's live-capture rule for the
field app, and widens R-3b and R-43.

- **The gallery.** On the phone, a nonconformity's fix photo and the auditor's photos during
  an audit (scored and walk-by) may come from the camera or the gallery. `isLiveCapture`
  still records which. The attendance selfie stays camera-only.
- **A Coordinator closes nonconformities** in their own Unit exactly as a Zone Leader does:
  `corrective_action:submit` on `own_unit`, the same answer edges, and migration `0049`
  widening `app_may_answer_corrective_action` for the submission and its after-photo.
  "Record the fix" on the review screen opens the Zone Leader's form.
- **Their "Done" is closed and approved at once** — `verified_by_user_id` and the attempt's
  review are theirs, on the submitting transaction — so it never waits in their own review
  queue. The Super Admin can still reopen it.
- **Their "not possible" waits for the Super Admin.** The API refuses a Coordinator who
  accepts their own (`403`), and it is left out of their review queue on the phone and
  of "Awaiting review" on the web. They may
  take it back (the reopen edge) to answer again, so a mistaken tap can be undone.


## R-55 — A called cross audit has a deadline and stands until anyone does it

**Settled 2026-10-14 by the product owner.** Replaces the seven-day expiry the phones gave a
cross-audit call (§2.6).

- **The Coordinator sets the date** a called cross audit is due, on the phone and the web.
  The call is a record (`cross_audit_call`, migration `0050`, append-only), not only a
  notification. An undated call from a phone not yet updated is due seven days out.
- **It stands until anyone audits its Zone:** the first audit of that Zone started after the
  call — a cross audit by any Zone Leader of the Unit, or any audit by its Coordinator —
  takes it off every Zone Leader's list (`GET /units/{id}/cross-audit-calls`). A cancelled
  audit or a withdrawn Zone does not count; a Consultant's 5S audit does not either.
- **Past its date it stays, marked overdue** (a red rail and "Overdue since 18 Oct"), until
  someone audits the Zone.
- **Calls that named no Zone** (the four sent on 2026-10-13 before calls named one) are not
  carried over and no longer shown.

## R-56 — A cross audit covers several Zones; the Coordinator moves its date and completes it

**Settled 2026-10-14 by the product owner.** Extends R-55.

- **One call, many Zones.** The Coordinator ticks the Zones — or "Select all" — and the date,
  from Overview's New menu or the Audits tab. It is one cross audit (`cross_audit_round`,
  migration `0051`) with a call per Zone, and one notice to each Zone Leader ("Cross audit
  called: 25 Zones"). Calls made before are each a cross audit of their one Zone.
- **A card on every board.** On the Coordinator's Audits tab an open cross audit is a card on
  Active, Completed and Assigned; it opens on that board's Zones — under way, done, not
  started. A completed one is only on Completed.
- **The deadline moves** to any day from today on, as often as needed, logged with the date it
  replaced. The Zone Leaders' list reads the new date.
- **The Coordinator completes it**, even with Zones not audited — then a remark saying why is
  required and kept. Its Zones stop standing for every Zone Leader. Only a cross audit
  completes this way; an external audit the Super Admin assigned is never completed by a
  Coordinator.

## R-57 — Kaizen access is granted person by person, the way 5S access is

**Settled 2026-10-17 by the product owner.** Changes R-48(b) and (c): holding a role no
longer brings Kaizen with it.

- **Who grants it follows 5S** (`user.kaizen_access`, migration `0052`): a Super Admin
  grants or revokes Kaizen for any Coordinator, Zone Leader or Consultant; **a Coordinator
  who holds Kaizen grants or revokes it for the Zone Leaders of their own Unit**, as they
  manage those leaders' accounts. Nobody grants it to themselves (`mayGrantKaizen`,
  packages/domain). It is on the Users page of the web and the person screen of the phone
  ("Give Kaizen access" / "Remove Kaizen access"). A Super Admin always has Kaizen. Nobody
  else holds it until granted, so existing accounts start without it. Revoking a
  Coordinator's access leaves the Zone Leaders they granted as they are.
- **The role's `kaizen:*` cells stay as R-48 wrote them; the grant is a second condition.**
  `grantForActor` (packages/domain) is used by `PermissionGuard`, `ScopeGuard`, `scopeFor`
  and the Kaizen photo worker, so a revoke closes the REST routes, the sync push and the
  workers on the next request. A RESTRICTIVE policy on `kaizen`, `kaizen_review` and
  `kaizen_photo` is the defence-in-depth.
- **Without it the switch is still there and says so.** On the phone and the web, choosing
  Kaizen answers "You need access to this feature" and stays in 5S; the phone lands on 5S
  instead of the picker. `/auth/me` carries `user.kaizenAccess`.
- **Their Kaizens stay on record** when access is removed; nothing is deleted.

## R-58 — Archiving a Unit takes its people's access with it

**Settled 2026-10-17 by the product owner.** A Unit is archived when the plant is no longer a
client. In the same transaction its Coordinator and Zone Leaders (the ACTIVE memberships of
the Unit) are disabled and lose Kaizen access; then, as "Revoke access" does, their refresh
tokens and their place on every phone are revoked, and each is logged as `user.disabled`
with the reason `unit.archived`. M-1 gives each of them only this Unit, so nothing else of
theirs is cut off. A Consultant is independent of Units and is left alone. Nothing is
deleted: their audits, Kaizens and history stay on record, and a Super Admin may restore a
person's access (and grant Kaizen again) from Users.

---

## R-59 — A Unit's Zone list is imported from Excel or PDF; until it is, a Consultant adds Zones

**Settled 2026-10-25 by the product owner.** Narrows R-52's "a Consultant cannot add a Zone"
to Units that have an imported Zone list.

- **Import.** A Super Admin, or a Coordinator for their Unit, imports the Zone list on the web
  (Units & zones → the Unit's Zones) or the phone (the Unit's page, My Unit) from an `.xlsx`
  or a PDF: `POST /units/{id}/zones/import`, multipart, `zone:create`. Three columns are
  read, found by their headings: **Zone No.**, **Zone Name** — "Zone Description" is the same
  column — and **Leader** (every name in it, R-64). Anything else in the file (Location, Sub-Leader, Members) is
  ignored. A PDF is read from the positions of its text, so a spreadsheet printed to PDF
  works; a scanned PDF does not.
- **An import replaces the list.** A Zone in the file is added, or updated (and restored if
  archived) by its number; a Zone not in it is archived, never deleted — its audits stay on
  record. A Zone with an audit in progress cannot be dropped this way: the import is refused
  and names it. Both clients warn before a second import that it replaces the first. The
  leader is the Zone's typed leader name. An account assigned as Zone Leader is kept while the
  file names that same person or leaves Leader blank; a file naming someone else replaces the
  account (2026-10-27: an assigned account had hidden the imported name). Logged as
  `zone.list_imported`.
- **Adding Zones by hand stays.** After an import, a Super Admin or Coordinator adds a Zone as
  before (New Zone, or "+ New Zone" on Select Zone), or imports the longer list again.
- **A Unit nobody has imported a list for** (`unit.zone_list_imported_at` is null): the
  Consultant auditing it may add a Zone on Select Zone as a Coordinator does.
  `app_ensure_zone_for_audit` (0054) enforces it; `mayAddZoneWhileAuditing` in
  `packages/domain` is the one copy of the rule for both clients.
- **Template.** `zone-list-template.xlsx` — the owner's sheet, Zone 01–30 numbered
  and blank — is served beside the web app; both clients offer it. A row with a Zone number
  and nothing else is a blank template row, not a Zone.

---

## R-60 — An audit keeps the Zone label it was taken under; a rename or import never relabels it

**Settled 2026-10-26 by the product owner.** Withdraws R-52's "a rename reaches history" and
restores D6's snapshot for the Zone's code and name.

- **Why.** An auditor reports Zone 1 today. A fortnight later the Unit renumbers it Zone 7 —
  by hand or by importing a Zone list (R-59) — while its corrective actions are still open.
  Relabelling that audit leaves the Zone Leader, the auditor and the Super Admin reading a
  report and actions that no longer say what was audited.
- **The rule.** An audit Zone's code and name are taken when the Zone joins the audit and are
  never rewritten by a change to the Unit's Zone — finished audits and open ones alike. Its
  corrective actions, the board, and every report, including one regenerated later, read
  that snapshot. Migration 0055 drops the relabelling trigger and the append-only guard's
  carve-out for it.
- **Renaming a Zone** stays on the Unit's Zones list (web and phone) and changes the Zone for
  audits started afterwards. The phone's "Rename" on a finished audit's Zone is gone: its only
  purpose was relabelling that audit.
- **Not changed back.** Audits relabelled while R-52 was in force (2026-10-12 to 2026-10-26)
  keep their current label; each rename's before and after is in the audit log.

## R-61 — A Zone Leader may correct their own completed audit

**Settled 2026-10-26 by the product owner.** R-30 for a Zone Leader: one who finds a wrong
mark in an audit they conducted corrects it on the phone, the way a Consultant does.

- `audit:edit_after_completion` is granted to `ZONE_LEADER` with `own_audits`. Another
  auditor's finished audit stays a 404 (AZ-3).
- Nothing else changes. The correction is the same `audit:override` sync operation and the
  same `PATCH /audits/{id}/post-completion`, justification required and logged (A-2), with
  R-31's cascade. The database carve-out (0022) already checks the auditor, not the role, so
  no migration.

## R-62 — A photo survives the app being removed, and may join a finished audit

**Settled 2026-10-26 by the product owner**, after test photos from one phone never arrived
because the app was gone before they uploaded.

- **Stuck photos are told to the auditor.** Once a photo has used its eight automatic tries,
  the phone says so on any screen and offers **Retry upload**; the sync bar reads "N photos
  not uploaded". It asks again only when more photos get stuck.
- **A photo may join a finished audit** if it was taken before Finish was pressed (stuck on
  the phone) or within 24 hours of the audit's start. On the phone, a finished audit's
  question photo buttons stay until 24 hours after the start. Each such photo writes an
  `evidence.added_after_completion` log entry. A-2 is narrowed, not dropped: nothing else
  about a finished audit changes, the photo cannot then be deleted or edited, and a photo
  outside the window is refused. The rule is `photoMayJoinFinishedAudit` in the domain
  package, judged on the capture time the phone reports.
- **A late problem photo raises its corrective action**, as completion would have: the
  Zone Leader is notified, and an audit that had closed with no actions reopens
  (`CorrectiveActionsService.raiseMissing`). Migration 0056 lets the photo's arrival — not
  yet uploaded to uploaded, once — through the completed-audit guard.
- **Every audit photo is kept in the phone's gallery**, as a JPEG in Pictures/Audit5S. Once
  per install, Android's folder picker opens on Pictures and the auditor taps "Use this
  folder" and "Allow"; the app finds or makes its `Audit5S` folder inside (owner,
  2026-10-26: making the folder by hand was too much). No storage permission is added; the
  manifest still blocks them, which the owner chose over a fully automatic save that would
  need the photo permission and a new APK. The copy stays for good. While the photo waits
  to upload, a recovery file sits beside it; it is deleted once the photo is on the server.
  After a reinstall, the same two taps find the old folder and send that person's photos
  whose recovery file is still there; another person's are left alone. Local migration v14
  records which copies each person's store made.
- **Accepted costs.** Anyone using the phone can see the client site photos in its gallery,
  and storage grows with every photo.
- **Not covered.** An audit whose answers never left the phone is lost with the phone's
  store; its photos stay in the gallery. Walk-by Zones and Kaizen photos do not get the
  late-photo buttons, and Kaizen photos are not copied.
- Photos of an aborted audit no longer count as missing in the nightly check or in the
  phone's sync status.

---

## R-63 — An imported Zone list makes its leaders' accounts; two leaders make subzones

*(Withdrawn the same day by R-64: a Zone's several leaders stay one Zone, and accounts come
from the Auditor list. Subzones already made keep their numbers.)*

**Settled 2026-10-27 by the product owner.** Extends R-59, so a Coordinator no longer adds
each Zone Leader by hand after importing the list.

- **Mobile No.** The template gains a fourth column, **Mobile No.** (also read as Phone,
  Contact or Cell No.). A file without it imports as before, with typed leader names only. A
  number is read as ten digits; `+91` or a leading `0` is dropped.
- **Two leaders, two subzones.** A Leader cell naming two people — on two lines, between `/`,
  `,`, `&` or `;`, or each starting with Mr./Ms./Mrs./Dr./Shri/Smt. as the owner's sample sheet
  writes them — makes subzones: Zone 1 with two leaders becomes **Zone 1A** and **Zone 1B**,
  one leader each, both named as the row. Their numbers are taken in the same order from the
  Mobile No. cell, one a line or between separators. A Zone already lettered (1A) is not split
  again; its names stay typed.
- **Accounts.** Each leader is matched to one of the Unit's Zone Leaders **by name** (case and
  spacing aside), then by number. A match is made the Zone's leader. Only a name nobody has,
  with a number, makes a new Zone Leader account, exactly as one added by hand (R-39): the
  number is the first password, it expires as any bootstrap credential does, and a new
  password is chosen at first sign-in. One person named on several rows gets one account
  leading all their Zones. The People tab lists them with the leaders added by hand, and they
  are edited there.
- **A changed number is not a new person.** Matching by name means a re-import with a new
  number for the same name changes nothing, and nobody signs in again. A number is changed
  in People; for the rare different person with the same name, the Coordinator changes the
  number there and resets the password, which then uses it.
- **What cannot be made is named, not refused.** A row whose names and numbers do not pair,
  a number that is not ten digits, or a number already belonging to another account outside
  the Unit's Zone Leaders: that leader stays the Zone's typed name, the rest of the import
  stands, and both clients list the reasons after the import.
- The endpoint stays `POST /units/{id}/zones/import`; its handler moved to the users module,
  which owns accounts and already depends on the Zones module.

## R-64 — A Zone's leaders are all named; an Auditor list makes the accounts; a Coordinator sees only them

**Settled 2026-10-27 by the product owner.** Withdraws R-63, and the half of R-39(b) that
required a Coordinator to give a new Zone Leader a Zone. Narrows `user:read` and
`unit_membership:read` for the Coordinator (ARCHITECTURE.md §6.3). In the owner's words:

> 1 zone can have multiple leaders … all those names should be added in the box of zone
> leader · to create the zone leader's login ID and password, there should be a separate
> template … the auditor's template · this compulsion should be removed … they might not be
> the zone leaders of any zone, but still they should be able to audit · coordinators should
> not be able to see the consultants · there should be only one coordinator in a particular
> unit · in people tab, you keep only and only the zone leaders slash auditors

- **The Zone list names every leader.** A Leader cell naming several people — on separate
  lines, between `/`, `,`, `&` or `;`, or each starting Mr./Ms./Dr./Shri/Smt. — is one Zone,
  its leader box reading "Mr. A, Ms. B, Mr. C". No subzone, no account. A Mobile No. column is
  not read; the import says accounts come from the Auditor list. The template loses it.
- **The Auditor list makes accounts.** `auditor-list-template.xlsx`, beside the Zone list on
  the web (the Unit's Zones) and the phone (the Unit's page, My Unit): **Zone No.**, **ZL**,
  **Name**, **Mobile No.** — Zone 01–30, each with ZL1, ZL2 and ZL3, then twenty "Auditor"
  rows with no Zone for senior staff and external auditors. `POST /units/{id}/auditors/import`,
  `user:create`, Excel only. A row with a name and a ten-digit number makes a Zone Leader of
  the Unit, as one added by hand: the number is the first password. Someone the Unit already
  has, by name and then by number, is left alone, so a second import makes nobody twice. A row
  without a usable number, or with a number another account holds, is named after the import;
  the rest stands. Only Name and Mobile No. are required headings.
- **An account is not tied to a Zone.** The Auditor list never points a Zone at an account:
  that pointer would replace the leader box's several names with one. Zone No. and ZL only
  name the row in a note. A Zone keeps its typed names; a corrective-action link for it acts
  as the Super Admin who generated the report, as for any typed leader (R-47).
- **Auditors need no Zone.** "Leads Zone" is optional on both clients for everyone, a
  Coordinator included. An auditor is a Zone Leader account (no new role): they audit any Zone
  of the Unit and join cross audits, as R-39(b) already allowed every Zone Leader.
- **A Coordinator sees their Zone Leaders and themselves.** `user:read` and
  `unit_membership:read` at `own_unit` admit, for a Coordinator, only the Unit's Zone Leaders
  and their own record; a Consultant or another Coordinator reads as absent (404). People (the
  phone's tab, the web's Users) is one list, "Zone leaders / Auditors"; Overview's Consultants
  tile is their "Zone leaders / Auditors" count. Audits a Consultant conducted in the Unit stay
  on the Audits tab with their scores, and while an external audit is under way the Auditing
  tile names it ("External audit · Cara Consult", or "2 external audits").
- **A Unit has one Coordinator.** `unit_membership_one_coordinator` (migration 0057), a partial
  unique index; Create user and Assign to a Unit both refuse a second. Before it, the one Unit
  holding two — the dummy Unit "Xyz", which the owner said to resolve — keeps the Coordinator
  who signed in last (MR2345) and the other's membership (CO7690) is revoked, not deleted.


## R-65 — An Auditor-list name without a mobile number gets an account that waits for it

**Settled 2026-10-27 by the product owner.** Extends R-64. In the owner's words:

> if in the auditor template there are some names without a number let their account be
> created only the coordinator will have to add the mobile number manually

- **The account is made, without a login.** A name on the Auditor list with no mobile number,
  or one that is not ten digits, becomes a Zone Leader of the Unit as any other row does, but
  with no login ID and no password (migration 0058: `login_id`, `phone_e164` and
  `password_hash` may be null, and a CHECK sets the three together). It cannot sign in; to
  signing in it does not exist. The import says how many wait, and names each bad number.
- **Adding the number makes the login.** When the Coordinator (or a Super Admin) adds the
  number in People — the phone's person screen, or Edit on the web's Users — the login ID is
  allocated from the name and the number as any account's is (R-64's "Mr. No Number" with
  7000000210 becomes MR0210), and the number is the first password, expiring and changed at
  first sign-in as any bootstrap credential is (CH-1). Logged as `user.updated` with the new
  login ID. A login ID, once made, is never changed or reused, as before.
- **Until then** People lists them as "No mobile number yet", Reset password refuses ("Add
  their mobile number first"), and a Unit's member list shows the same in place of a login ID.
- The forms that add one person still require the number; only the Auditor list makes an
  account without one.

## R-66 — The Android APK downloads without a password

**Settled 2026-10-27 by the product owner.** In the owner's words:

> remove the password from the download link

- `https://<app-host>/downloads/field.apk` is public, so a QR code of it installs the app in
  one scan. The Caddy basic-auth and `APK_DOWNLOAD_PASSWORD_HASH` are gone.
- It gives away the installer only: the app still needs a login ID and password, and every
  request is authorised on the server as before.

## R-69 — A Kaizen is followed through: alerts, waiting time, people, 30/60/90-day checks, a register

**Settled 2026-10-29 by the product owner**, who compared the Kaizen module with three "good
kaizen system" feature lists and chose four gaps to close (plan:
`plans/kaizen-follow-through.md`). Adds migration 0059.

- **(a) Alerts.** A submission (or resubmission) notifies the Unit's Coordinator
  (`KAIZEN_SUBMITTED`); a decision notifies the author with the reason (`KAIZEN_REVIEWED`).
  In-app and push, like every event; no WhatsApp template. `app_notification_targets` skips
  anyone without Kaizen for any `KAIZEN_*` event (R-57).
- **(b) Waiting time.** A SUBMITTED Kaizen's `updatedAt` is when it was (re)submitted: 0044's
  trigger lets nothing but the status change on such a row. Cards say "Waiting 9 days" in IST
  calendar days; the Coordinator's slip names the oldest.
- **(c) People** on Analysis: participation (Zone Leaders holding Kaizen in scope who
  submitted in the period ÷ all of them, so never over 100 %), mean IST days from first
  submission to first decision, the longest wait now, and the top five contributors by
  approved count, then approved saving. Counted in `packages/domain`.
- **(d) 30/60/90-day sustain checks — the Coordinator alone** (owner's choice over "leader
  answers, Coordinator confirms"). At 30, 60 and 90 days after approval the Kaizen is on the
  Coordinator's "Checks due"; they record *still in place* or *not in place* (a note
  required for the second), online, on the phone or the web. **A check covers the latest
  mark passed**: first looked at on day 65, it is the 60-day check and the 30-day one is
  missed, not owed. Only the due mark may be recorded, once (`kaizen_sustain_check`,
  append-only, unique per Kaizen and mark, `kaizen:review`). *Not in place* notifies the
  author (`KAIZEN_NOT_SUSTAINED`). APPROVED stays terminal: the state machine and the phone's
  outbox are unchanged. In keeping with R-48(h), "still in place" is never green.
- **(e) The Kaizen register.** `GET /kaizens/register` streams the list, under its filters
  and without drafts, as one .xlsx (the web's *Download Excel*), as the checklist error
  report is streamed. The per-Kaizen A4 PDF (R-48(g)) is unchanged.
- **Not done:** points and badges, QR codes, duplicate detection, Yokoten tracking,
  multi-level approval, kaizen events, and a nightly "check due" reminder (the Overview's
  list is the reminder until it measurably is not enough).

## R-70 — The field app runs in a phone's browser, at `/field`

**Settled 2026-10-29 by the product owner.** The app is not on the App Store, so iOS users have
no way in. In the owner's words:

> deploy it on the web so that anyone using a web browser on a mobile phone will be able to
> access it just the way an Android app can be accessed

- **The same app, not a copy.** `apps/field-mobile` is exported for the web (Expo, react-native-web)
  and served by the web image at `https://<app-host>/field`, same origin as the API. Every
  screen, role and rule is the Android app's; the admin web (R-51) is unchanged.
- **Offline-first still holds.** The local database is expo-sqlite in WebAssembly (OPFS), so the
  outbox works as on the phone. That needs the page cross-origin isolated: `/field` alone sends
  COOP/COEP and its own CSP, and the object store sends `Cross-Origin-Resource-Policy`.
- **Where the browser differs**, a `.web.ts` file or a `Platform.OS` branch stands in, and the
  APK is untouched (its native fingerprint is the same, so the change ships by OTA):
  credentials and settings are in `localStorage` under `field.` (the admin web shares the
  origin); a photo is kept as a `data:` URL until it uploads; dates use the browser's date
  input; `Alert.alert` uses the browser's dialogs; R-62's gallery backup does not exist.
- **Web packages live in the web image, not `package.json`.** In #164 they were app
  dependencies: pnpm then re-resolved the native packages' peers, the deploy's native check
  saw a changed native layer, and the OTA was not published. `web.Dockerfile` now adds
  `react-dom`, `react-native-web` and `@expo/metro-runtime` before the export, and the APK's
  fingerprint matches `native-baseline.txt` again. `expo start --web` needs them added locally.
- **One tab at a time.** The database file is held by one page; a second tab shows an error
  until the first is closed.

## R-71 — Kaizen has an off-switch that leaves 5S running

**Settled 2026-10-30 by the product owner.** 5S and Kaizen share one API, database, phone app
and server (R-48). So that a Kaizen fault in production can be stopped without rolling back
5S, one server setting, `KAIZEN_ENABLED` (default `true`), turns Kaizen off:

- **Routes:** every `/kaizens` route answers 403 "Kaizen is switched off for now."
- **Phones:** a Kaizen item in a sync batch is answered `RETRY_AFTER_PARENT`
  (`kaizen:switched-off`). The phone keeps it and sends it again on each sync without using
  up an attempt, so nothing is lost or dead-lettered. 5S items in the same batch apply as
  usual, and the phone already sends the two modules in separate batches.
- **Clients:** `/auth/me` reports `kaizenAccess: false` for everyone, Super Admin included,
  so the phone and the web stay in 5S and the switch says "You need access to this feature".
- **Workers:** the Kaizen photo and Kaizen Sheet workers are not started; their jobs wait in
  the queue until Kaizen is back on.

Nothing is deleted, and each person's Kaizen grant (R-57) is kept. To switch Kaizen off, set
`KAIZEN_ENABLED=false` in `/opt/audit5s/.env` and recreate the `api`, `worker-general` and
`worker-report` containers. Set it back to `true` and recreate them again to switch it on.

## R-72 — An audit records its auditee, by name and photo

**Settled 2026-10-31 by the product owner.** When an audit is called, the Zone Leader is
sometimes away and someone else faces the audit of their Zone. The auditor records who did,
as proof for management:

- **Auditee's name** (`audit_zone.auditee_name`, migration 0060), on the form where the Zone
  is picked before the questions. It starts as the Zone Leader's name, because the Zone Leader
  faces it when they are there, and the auditor types over it for whoever stands in. The
  auditor may correct it while the audit is open; a finished audit keeps it.
- **Auditee's photo**, a live photograph (`AUDITEE_PHOTO`). Like the selfie it is never a
  finding: always `NEUTRAL`, outside the Zone's 25-photo limit, and not among the report's
  good or nonconformity photos.
- **Report:** the Zone report's Auditor verification box shows the auditee and their photo
  under the auditor's selfie (template 1.10.0). A report issued before keeps its bytes (R-35).
- **Old phones:** both are optional on the server, because phones before R-72 never send them.
  The phone and the web require both before the questions open.

## R-73 — A Coordinator gives each Zone of a cross audit to one Zone Leader

**Settled 2026-10-31 by the product owner.** Calling a cross audit, the Coordinator picks each
Zone and who audits it, from the Unit's Zone Leaders / Auditors: every Auditor-list account,
external auditors included (R-64). Consultants are not on the list, because R-64 hides them
from the Coordinator. A Zone Leader may be given their own Zone (D9).

- **Who is told:** only the person a Zone is given to (`CROSS_AUDIT_ASSIGNED`), once, however
  many of their Zones the call names. A call with no assignments, which phones before R-73
  send, still goes to every Zone Leader (`CROSS_AUDIT_CALLED`).
- **Who sees it:** a Zone Leader's list of standing calls shows the Zones given to them, plus
  calls given to nobody. The Coordinator's cross-audit card shows who each Zone is given to.
- **Changing it:** the Coordinator may give a Zone that is not yet started to someone else.
  `cross_audit_assignment` is append-only: a new row, and the latest one is in force, so who
  held it before stays on record. Logged as `cross_audit.reassigned`.
- **Not enforced at sync:** another Zone Leader's audit of the Zone is still accepted and still
  answers the call. A phone offline must never be refused an audit it already recorded.

## R-74 — Only a Super Admin or Coordinator sets a Zone's description and leader

**Settled 2026-10-31 by the product owner.** No auditor, whether a Consultant, an external
auditor or a cross-auditing Zone Leader, may change a Zone's description or its Zone Leader.
Only a Super Admin or the Unit's Coordinator may. Withdraws R-19's "typed by the auditor" for
both fields, and R-34's correction of them by anyone else.

- On the Zone form the two fields are read-only for everyone else, showing the Zone's own.
  Who stood in for an absent leader goes in the auditee (R-72).
- The server drops `zoneDescription`, `zoneLeaderName` and `zoneLeaderUserId` from anyone
  else's request, rather than refusing it, so older phones still sync. The snapshot takes the
  Zone's own, and a typed name is no longer written back to the Zone (0015).
- R-67 clears descriptions when a Zone list is imported so that the current one is typed in.
  The Coordinator now types it on the Zones page; until then auditors see none.

## R-75 — A Zone report shows its trend and ends with board pages; a summary of summaries

**Requested 2026-10-31.** Three additions to reporting, for the display
board at each Zone and for management reviewing months of audits at once.

- **The Zone report's last six scores.** Every Zone report prints this audit of the Zone and
  up to five finished, scored audits of it before, oldest first, as a table and a bar chart.
  Frozen into the payload (`zones[].history`), so a later audit never changes a printed chart.
  An earlier audit's report never shows what came after it. A walk-by has none.
- **Board pages.** Every scored Zone report ends with a *Zone score board* page — the trend,
  large, and the 5S web — for the Zone Leader to print and pin up. The after-evidence report
  also gets a *Before & After* page: each closed finding with an after photo, side by side,
  dated, with no question number, link or remark. A finding without an after photo, or with
  a redacted photo on either side, is left off it. *Owner, 2026-11-04:* the score board drops
  the 5S web and the S-wise histogram; its one chart is the Zone's score month by month, from
  October 2026 (when audits began) to the audit's month, frozen as `zones[].monthly`. The Summary report's Unit chart starts at
  October 2026 as well, in place of its rolling six months.
- **A summary of summaries** (`TREND_SUMMARY`, migrations 0061–0062). Zone-wise: any number of
  finished, scored audits of one Zone. Unit-wise: any number of finished audits of the Unit,
  Cross and External alike, one point per audit over its finished Zones, each row naming the
  audit's type (owner, 2026-11-01; audit Zones of several Zones make a request unit-wise).
  The API still accepts issued (READY) Summary reports of the Unit, each point read from
  what that summary printed. It prints the overall score
  trend, each S's trend, a table of every point, and a 5S web for every point and for all of
  them together — scores only, no photograph or link. Its overall figure is Σachieved / Σmax
  over the points, never the mean of their percentages. **No upper bound** on how many are
  compared: that is the Super Admin's call; charts thin their labels as points grow and the
  table carries every figure. The selection is stored on the snapshot
  (`selected_audit_zone_ids` or the new `selected_snapshot_ids`), so a regeneration is the
  same document. Super Admin only, as every report (N5).

## R-76 — The Gemba Board is retired; Ledger is the design system

**Ruled 2026-11-01 by the owner, final.** The Gemba Board (`docs/design/GEMBA-BOARD.md`,
`gemba-tokens.css`, `reference-dashboard.html`, `apps/field-mobile/src/lib/gemba.ts`) is
retired in full and deleted. None of its rules survive: not the square corners, the hard
offset shadows, the press-translate, Archivo + DM Mono, the teal focus accent, the yellow
slip, the board grid, "colour only for score bands" as worded there, or its dark palette.

- **The system is Ledger**, drawn on the owner's design board ("M · Maroon #882627 + Orange
  #FFB380", light and dark): maroon primary, apricot secondary, pale-apricot soft panels,
  Manrope only, radius scale 22 / 18 / 14 / 10 / 6 / 999, flat cards, one soft shadow on the
  app frame, 16px 1.5-stroke icons. Rules: `docs/design/LEDGER.md`; tokens:
  `docs/design/ledger-tokens.css` and `apps/field-mobile/src/lib/ledger.ts`; locked in
  `DESIGN.md`.
- **Four score bands, four colours.** Outstanding and On Track no longer share a green:
  On Track is blue. `packages/domain` `RATING_BANDS` stays the single definition of the light
  values; a test fails if the token files drift from it or a dark pair falls below 4.5:1
  (3:1 for bars). The band label is still shown wherever a score is.
- **Light and dark both ship**, as Ledger palettes; dark is its own palette, never an
  inversion. The theme now **follows the device setting** by default (web and phone), and
  the existing manual override (the web shell's switch; Profile → Theme on the phone) wins.
  This replaces the light-by-default rule of 2026-09-20.
- **Past-due text is maroon** (`--primary-ink`, apricot in dark) plus the words "past due",
  not red, because red is a score colour. Open for the owner: the board draws it red.
- **Carried over unchanged:** R-45 (a), (b), (c) — one-decimal tiles, 12-hour times, Noto Sans
  Devanagari for Devanagari text only — and R-45 (h), green means Approved in Kaizen (now the
  Outstanding green). Earlier resolutions that cite `GEMBA-BOARD.md` sections are historical.
- **Not changed:** the printed report's palette (`BRAND_TOKENS` in `packages/domain`) and its
  fonts.

## R-77 — A password is anything but empty

**Ruled 2026-11-02 by the owner.** *"I want the password condition to be removed, it can be
anything the user wants — name, number, whatever the user wants."* Withdraws §12.1's policy:
the 10-character minimum, the phone/name/login-ID checks and the common-password list.

- `checkPassword` (`packages/domain`) refuses only an empty password and one over
  `PASSWORD_MAX_LENGTH` (256, kept so Argon2 is never handed megabytes).
  `PASSWORD_MIN_LENGTH` is 1. The forced reset, change-password and the e-mailed reset link
  all go through it.
- The phone number may be kept as the password. The forced reset after a first sign-in still
  happens; the user may type the same number back.

## R-78 — A Zone's nonconformities are closed by its own leader

**Ruled 2026-11-02 by the owner.** *"The NCs should be closed by the zone leader only … the
coordinator is able to add zone leaders and that can't be edited by anyone else except the
super admin or the coordinator himself, so the zone leader allocation is streamlined, so the
NC should be closed by that zone leader only and it should be visible to him only."*
Withdraws R-3b's widening and R-39(b)'s "any zone leader can resolve nonconformities";
leaves R-22 / R-47 (the PDF link) as they were.

- **A Zone with a leader account** (the Zone form's leader, set only by a Super Admin or the
  Coordinator, R-74): its NCs are seen and closed, among Zone Leaders, by that leader alone.
  The **Coordinator** (R-54) and the **Super Admin** (R-18) still close any in their scope.
  The rule follows the Zone's leader *now*: a new leader takes over its open NCs.
- **A Zone with no leader account** (typed names only, R-64): any Zone Leader or
  **Consultant** of the Unit closes them, as well as the Coordinator and the Super Admin.
  A Consultant gets the field app's NCs tab for this; on the web, the answer form shows to
  a Consultant only on a leaderless Zone's item.
- **The PDF link still answers, for every Zone** (owner, same day: *"the pdfs will be
  shared by the coordinator to their respective zone leaders, so keep the pdf links working
  for each and every zone"*). The link acts as the Super Admin or Coordinator who made it
  (R-47), both of whom may close any NC of their scope, so R-78 does not narrow it. Whoever
  holds the Coordinator's PDF answers through it, as R-22 says.
- `assigned_actions` is now "the Zone's leader is me, or the Zone has none, inside my
  Units"; it is the Zone Leader's `corrective_action:read` and `:submit` and the
  Consultant's `:submit`. A device's catalogue carries what its user may *close*.
  Migration `0063` redefines `app_may_answer_corrective_action` and the action's UPDATE
  policy to match. `CorrectiveAction` gains optional `zoneLeaderUserId`.
- Reassigning an action (`corrective_action:reassign`) still records an assignee for
  notifications, but no longer decides who may close it.

## R-79 — The next auditor sees the Zone's earlier NCs, and answers whether they were closed

**Ruled 2026-11-02 by the owner.** *"When someone chooses a zone for auditing, be it cross
audit or external audit, the number of NCs raised, NCs closed by zone leader and NCs still
remaining … should be visible to the auditor … he should be able to see the photos of the NC
and if it's closed the before/after. At the end of the 50 questions the auditor should get a
question 'Are the earlier NCs closed by the zone leader' … with a text field, published in
the report."*

- **Which NCs:** those of the Zone's **last finished audit** (any type — a walk-by's NCs are
  the Zone's too), withdrawn ones left out. *Closed* is `VERIFIED` (R-43's "closed").
- **`GET /zones/{id}/previous-nonconformities`**, `zone:read`: whoever may read the Zone —
  a Consultant on an external audit, a Zone Leader on a cross audit — sees the figures and
  the photos, whoever conducted that audit. Photos are presigned GETs (≤5 min); a redacted
  photo is null. The field app shows the figures on the Select Zone card (cross and external,
  not walk-by) and a screen of each NC with its before photo and, once closed, its after
  photo, tap to view. It needs a connection.
- **The closing question** sits after the fifty, before the overall remark: *Are the earlier
  NCs closed by the Zone Leader?*, answered in words, optional (a Zone's first audit has
  nothing to ask about). `audit_zone.previous_ncs_answer` (migration 0064), sent on the
  Zone's upsert while the audit is open; phone local schema v16. The Zone report prints it
  after the overall remark (template 1.14.0); a report issued before keeps its bytes (R-35).
- **On the web too** (R-51, owner 2026-11-03): the conduct screen shows *Earlier NCs* under
  the Zone picker (figures, then each NC with its photos, opening full size), asks the
  closing question above the overall remark, and an audit's panel prints the answer.

## R-80 — The score card downloads as a PDF, from the app

**Ruled 2026-11-02 by the owner.** *"The zone wise score card which appears at the end of the
audit should also be available for download with the name of the unit and zone in it from
the app itself. Also in the unit tab which shows audits done by the auditor … there should
be an option to download the score card."* Narrows C4/N5's "not a PDF" for the score
summary only; the official reports stay the Super Admin's (N5, R-39(a)).

- **What it is:** the score summary (`GET /audits/{id}/summary`) as a one-page PDF — Unit,
  Zone, audit type, date, auditor, auditee, marks, score, band, the S-wise table and the 5S
  web — drawn from the Zone report's components. It says it is not the official report.
  File name `Score card - {Unit} - Zone {n} {name} - {date}.pdf`. A walk-by has none (422).
- **Who:** whoever holds `report:score_summary` on the audit — its auditor (Consultant or
  Zone Leader), the Unit's Coordinator and Zone Leaders, a Super Admin.
- **How:** `POST /audits/{id}/scorecard` (202) queues `scorecard.export`, printed by
  `worker-report` on its own queue; `GET /audits/{id}/scorecard/{exportId}` is QUEUED,
  FAILED, or READY with a ≤5-minute presigned GET — the Kaizen Sheet's pattern, no table.
- **Where in the app:** *Download score card* on the score summary, the audit's page, each
  finished scored audit in History, and each scored audit under *Audits by date* on the
  Unit tab. It needs a connection.
- **On the web too** (R-51, owner 2026-11-03): *Download score card* on a finished scored
  audit's panel, and under each scored audit in a Unit's *Audits by date*.

## R-81 — Reviewing a finished audit, the auditor changes its photos and summary picks

**Ruled 2026-11-02 by the owner.** *"When the auditor wants to review his audit then he
should also be able to change the photos taken, add/delete them, and also while reviewing
he should be able to select for summary photos as well."* Narrows E-4 (a finished audit's
photos are never removed) for the auditor's own correction; widens R-62's 24 hours.

- **Review is R-30's correction:** the auditor opens their finished audit, gives the reason
  (≥10 characters) and corrects. Photos join that correction: **delete** a photo, or **pick
  / unpick it as the Zone's Good or Nonconformity summary photo**, from the photo preview.
  Picking one unpicks the Zone's other photo of that kind.
- **Server:** `PATCH /audits/{id}/post-completion` takes `changes.evidence`
  (`evidenceId`, `deleted: true` and/or `isSummaryFlagged`), applied on the correction's own
  transaction inside A-2's carve-out (0022's trigger already allowed it there), with each
  photo's before and after in the audit log. A deleted photo is soft-deleted, never
  removed (R-5). A removed nonconformity photo **withdraws** its open corrective action in
  R-31's cascade; a closed one is left alone. Only question and walk-by photos qualify.
- **Adding:** the auditor may add a photo to their own finished audit at any time, not only
  within R-62's 24 hours; a late problem photo raises its action as R-62 says. A photo's
  remark is not edited in review.
- **Phone:** in correction mode the camera and gallery stay open and the preview's Delete
  and summary buttons ride the queued correction, merged with any corrected marks.
- **Web** (R-51, owner 2026-11-03): on a finished audit's panel, opening a photo gives its
  auditor (or a Super Admin) *Delete photo* and *Use as the summary photo*, with a reason;
  *Correct a completed audit* lets the auditor add a photo to the chosen question.

## R-82 — Audit photos zoom, every photo is in the gallery at once, and the gallery picks several

**Ruled 2026-11-03 by the owner.** *"If I choose the option of 'Upload from Gallery' I should be
able to see that photograph also"*, *"I should be able to have multiple selection when I'm
taking from the gallery"*, and the auditor cannot zoom a photo or see the remark being typed.
Widens R-62's timing; the gallery rules of R-54 are unchanged.

- **Zoom:** tapping the photo in its preview opens it full screen, held like a Kaizen photo
  (pinch to 4×, drag, double-tap, pull down to close).
- **Remark:** *Add remark* focuses the box, and the question scrolls so the box sits just above
  the keyboard.
- **Gallery copy at capture:** R-62's copy to Pictures/Audit5S is made the moment a photo is
  saved (selfie, auditee photo, question, walk-by, corrective action), not only before each
  sync, so it is in the gallery picker for the next question. Copies run one at a time. It
  still needs the folder granted once; Kaizen photos are still not copied.
- **Several at once:** a question's and a walk-by Zone's gallery button picks several photos,
  up to the Zone's room under its 25-photo cap. Kaizen and corrective-action pickers stay one.

## R-83 — A Zone's past audits are compared by the name they were taken under

**Settled 2026-11-04 by the product owner.** On 2026-10-27 a Zone list import renumbered Sahney
Kirkwood's Zones. R-59 updates a Zone by its number, so each audit of 2026-09-23 stayed on a
record that now names another department, and its marks and NCs read as that department's.

- **The rule.** A comparison across audits follows the name the audit was taken under (its R-60
  snapshot), not the Zone record, ignoring case and spacing: `app_comparison_zone` (migration
  0065) is the one copy. The audit belongs to the live Zone with that name. A record that still
  has the name keeps its own audits, so two Zones sharing a name are not merged.
- **It applies to** a Zone report's and a summary's last six audits and their NC counts, the Zone
  report's month chart, a summary's "latest audit of this Zone", the earlier NCs shown to the next
  auditor (R-79), and analytics by Zone: trend lines, ranking, weak S and recurrent findings.
- **It does not move anything.** No audit is re-pointed and no report is relabelled. A corrective
  action stays on its record for closing and chasing, unless set aside (below). R-59's import still
  updates by number.
  Unit-wide scores are unchanged, because they do not depend on which Zone an audit belongs to.
- **A Unit can set its earlier audits aside** (`unit.audits_set_aside_before`, migration 0065).
  Those audits leave every comparison above. Their NCs leave the working lists and summaries, the
  phone's to-do, the overdue reminders and the open and closure counts. Nothing is deleted or
  changed: the audits and their reports stay, the NCs still open by id and from their own audit,
  and a link already printed still works.
- **Set-aside audits leave Unit analytics too** (owner): the daily totals behind the overview and
  trend, the S trend and radar, the cross-Unit trend and a summary's month chart. The Unit can still
  open the audits and read their marks. People's activity (audits done, answers given) still counts
  them, because that work happened.
- **Sahney's audits before October 2026 are set aside** (owner), all 15 of 23 Sep, Zone 1
  included. They were real audits; no repair or re-pointing is made. Migration 0065 corrects its
  stored daily totals once. Bringing them back would mean clearing the column and rebuilding those
  days, since the rollup rebuilds only recent ones.
- **A rename starts a new comparison.** A Zone renamed by hand no longer compares with audits
  under its old name, a corrected spelling included.
- **A summary of summaries is not changed:** the Super Admin picks its audits by hand (R-75).

## R-84 — Kaizen testing has a temporary staging beside production

**Settled 2026-11-04; temporary.** Kaizen is tested without a second server: a separate stack on
the production VPS (`infra/staging`, `staging.leanstack.tech`), removed when testing ends.

- **Separate:** its own database, photo storage and secrets, and no OTA update. Testers are
  granted Kaizen the usual way (R-57). Only its web container joins production's network, so that
  production's Caddy can reach it.
- **Short branches, as ever:** each fix is sent to staging from its own branch, then goes to `main`
  in its own PR. There is no long-lived testing branch.
- **Production comes first:** staging is capped at about 2.1 GB of memory with no swap, has a
  quarter of production's CPU weight, and is what the kernel kills first. If available memory on
  the VPS stays under ~4 GB (STACK.md), stop staging rather than moving the report worker.
- **No backups:** staging data is test data and can be wiped.

## R-85 — A Super Admin records a Kaizen for any Unit, and sets up Units and people from Kaizen

**Settled 2026-11-05 by the user.** R-18 already gave a Super Admin `kaizen:create`, but the portal's
form offered only Zones the person leads, so they could not record one. On the portal:

- **The form asks for the Unit, then the Zone.** Nothing is pre-selected, because a Kaizen keeps its
  Zone. The Super Admin is the Kaizen's author, and it goes to that Unit's Coordinator as usual.
- **Their Kaizen screens are the reviewer's, plus New Kaizen.** They see every Unit's Kaizens and the
  analysis, not "My Kaizens" and a Zone Leader's overview.
- **Units & zones and Users are on their Kaizen rail** (`/kaizen/units`, `/kaizen/users`), the same
  pages as in 5S. A person added from the Kaizen rail is granted Kaizen (R-57). A person added
  through a new Unit's form is not, and is granted it from Users.

**On the phone (and `/field`)** the form asks the same. The server answers the Unit and Zone lists first and
the phone's catalogue offline. Kaizen's Overview gains New Unit and New person, and that person is
granted Kaizen. Tabs: Overview, New Kaizen, History, Kaizens, Analysis.

Other roles are unchanged. The server is unchanged.

## R-86 — A phone opening the portal goes to the field app, with a way back

**Settled 2026-11-05 by the user.** The portal on a phone is a squeezed desk screen, with its menu in
a sliding strip. A phone browser opening any portal page now goes to `/field`, whose tabs are at the
bottom.

- **Who:** browsers that call themselves mobile ("Mobi"). Computers and tablets stay on the website.
- **Links that stay:** `/ca/…` and `/reset-password`, which people receive and open on a phone.
- **The way back:** "Use the website" on `/field`'s sign-in and Profile. It holds for that browser
  tab, so the next visit starts in the app again. The installed app does not show it.

## R-88 — A Kaizen has a Zone, a department or both; a Coordinator may record one; photos can be edited

**Settled 2026-11-06 by the owner.** A Kaizen is not bound to a Zone: anyone in the Unit may make
one. **Changes R-48(b), (e), (i) and R-85's "a Kaizen keeps its Zone".** (R-87 is taken on the
`feat/nc-reminder` branch, and its migration 0066, so this is 0067.)

- **Either or both.** The form asks for a Zone from a dropdown, a typed department, or both. One is
  required to submit (`zoneOrDepartment`, `missingKaizenFields`, and the `kaizen_submitted_is_complete`
  CHECK). A draft may have neither yet. The dropdown lists every active Zone of the Unit, with
  nothing pre-selected.
- **Kaizen's Unit is fixed; its Zone is not.** The Zone may change or clear while the Kaizen is
  DRAFT or SENT_BACK. The number follows it and keeps its running count: `KZ-Z07-012`, or `KZ-012`
  with no Zone.
- **Department in reports** is the typed department, else the Zone's `department_hint`
  (`departmentLabel`); a Kaizen with no Zone groups under "No zone" in the zone-wise table.
- **Who records one:** a Zone Leader holding Kaizen, whether or not they lead a Zone, and a
  Coordinator holding Kaizen.
- **No one reviews a Coordinator's own Kaizen** (owner): it is approved on submit, in the same
  transaction, by the same review row, audit entry and transition as any approval. So its status,
  counts and 30/60/90-day checks work as for any other. A Super Admin's still goes to the Coordinator.
- **Photos can be cropped, rotated and highlighted** on the phone and `/field`, after the camera or
  the gallery, or later from "Edit photo". There is one more dependency, `jpeg-js`, and no native
  change, so it ships by OTA. A highlighted photo is saved at 1280 px on the long edge rather than
  1920, because JavaScript paints the marks. The portal's photo upload is unchanged. The device
  keeps each edited photo's original and its steps (`kaizen_photo_edit`, local v17, never sent), so
  a later "Edit photo" can undo earlier marks, crops and turns. It reopens on the whole photo, with
  the saved crop as a box to adjust or undo. A photo edited before v17 opens flattened, as it has no
  original. An Erase tool removes any one mark, whichever order it was made in.

## R-85 — Motion in admin-web, for exits and layout only

**Settled 2026-11-09; owner approved.** admin-web uses Motion (`motion@14.10.1`, `motion/react`)
for the two things CSS cannot do: animate an element after React has removed it, and slide its
siblings into the gap. Plan: [`plans/006-motion-library.md`](plans/006-motion-library.md).

- **Where:** the Schedule-audit chips (exit fade, the rest slide in), the New Unit steps (slide
  12px with a fade, by direction), the New Unit Zone rows (rows below a removed one slide up), and
  the segmented-control pill (glides to the new choice). ZoneRun's section tabs keep a plain fill.
- **Timings come from the tokens.** `apps/admin-web/src/lib/motion.ts` reads `--dur-micro`,
  `--dur-short` and `--ease-out` from `ledger-tokens.css` at runtime; there are no durations in
  TypeScript (LEDGER rule 1). A test fails if those tokens are renamed.
- **Bundle:** `LazyMotion` with `strict` at the root; components use `m.*` from
  `motion/react-m`, and `domMax` loads in its own async chunk.
- **Reduced motion:** `MotionConfig reducedMotion="user"` drops movement and keeps fades (rule 9).
- **Declined:** variants and stagger, springs, `whileTap`/`whileHover`, drag and `Reorder`,
  scroll effects, motion values and `useAnimate`, the dashboard line draw-in, view transitions and
  Motion+. Each makes people wait on screens they open all day, duplicates CSS, or has nothing to
  drive it (table in the plan). The side panel keeps its CSS exit.
- **field-mobile keeps Reanimated.** Motion is web only.


## R-86 — Any number of questions per S, and a Safety section after 5S

**Settled 2026-11-16; owner's ruling.** Supersedes CQ-1's five-by-ten shape (A1).

- **No count is required.** A checklist may hold any number of questions in each S, including
  none; the import, the publish check and the database refuse only an empty version or a `Sr.`
  sequence with gaps. A missing 1S–5S header is a warning, not an error. The editor adds and
  removes questions per section; a blank checklist starts with five per section.
- **Safety follows 5S** as a sixth section (`SAFETY`, migration 0066). It is read from the
  workbook's `6S – SAFETY` block, and the `6S AUDIT CHECK SHEET` title is accepted beside `5S`.
  The app never calls it "6S": it is labelled Safety.
- **Safety is scored like any S** and counts toward the Zone and audit totals, as the workbook's
  "Max score = 60" does.
- **Safety appears only where it was asked.** A Zone whose checklist had no Safety questions
  has no Safety row, so audits taken before this ruling, and their reports, are unchanged.
- **Published versions are untouched.** New questions arrive as new versions through the import
  (`New 6S_audit_checklist_30_questions_revised.xlsx`: eleven departments, 5 per S + 5 Safety).

## R-89 — A Super Admin can hide a department checklist

**Proposed 2026-11-23; awaiting the owner's go before `main`.** A Super Admin shows or hides
each department checklist (a `checklist_template`) from the Checklists page. It uses the
template's existing `is_active` flag and `PATCH /checklist-templates/:id`
(`checklist_template:update`, Super Admin only, audit-logged); no migration, no new endpoint.

- **The server hides it.** For anyone but a Super Admin, a hidden department is left out of
  `GET /checklist-templates`, `GET /checklist-templates/:id` (404), `GET /checklist-versions`
  and the sync catalogue, so it is gone from their Checklists page, every checklist picker and
  their phone. A Super Admin still sees it on the Checklists page, marked Hidden, to show it
  again — and nowhere else: it is off a Super Admin's sync catalogue (phone and the portal's
  audit screens) too, and no portal picker (a new Unit's checklists, a Zone's default, a new
  checklist's "Start from") offers it. A Zone already defaulting to it keeps that choice.
- **Audit records keep their questions.** `GET /checklist-versions/:id` still answers someone
  who can see an audit that used that version; nothing else of the department is shown to them.
- **Not while it is in use.** Hiding is refused (409 `RESOURCE_IN_USE`) while an audit that is
  not yet completed or cancelled uses it, because the phone drops a hidden department's
  questions at its next sync. An audit started offline and not yet synced cannot be seen by
  this check.
- **Showing it again** returns it to everyone at their next load or sync. Nothing is deleted (D8).

## R-90 — A Kaizen's target date is picked from a calendar

**Proposed 2026-11-24; awaiting the owner's go before `main`.** The sheet's one free-text box
"Target & target date" becomes two, both optional: **Target** (text, as before) and **Target
date**, picked from a calendar on the web and the phone. Every Kaizen date box shows a
calendar symbol.

- **Its own column.** `kaizen.target_date date` (0069), `targetDate` in the contract
  (`YYYY-MM-DD`, as `implementedOn`). Additive: the previous release runs unchanged on it.
- **Old Kaizens keep their text.** A date already typed into `target` stays there; nothing is
  parsed out of it.
- **A target date may be in the future**, unlike the day of implementation. It is never
  required to submit.
- **Printed and exported.** The sheet prints the target followed by "by <date>"; the
  register export has a Target date column.

## R-91 — A Zone's summary photo may be added at the end, linked to no question

**Ruled 2026-11-25 by the owner.** *"When I click on good summary photo or bad summary photo, I
should get the option of adding the photo with a remark over there, and this would not be linked
to any particular questions ... Another option ... a drop down of all those questions which were
marked as for 2 marks ... make it applicable for the non-confirmatory photos as well."* Widens
§5.6 and E-1; R-81's review flow is unchanged.

- **Two ways in, from each summary slot** on the phone's last page while the audit is open:
  **an individual photo** (camera or gallery, with a remark box in the sheet; the remark is required, and the preview will not close on an empty one),
  or **from a question**: a dropdown of the questions marked 2 (Good) or 1 or 0
  (Nonconformity), the E-1 rule. Use one of that question's photographs, or add one to it.
  Either replaces the photo in the slot; a replaced photo of its own is deleted. Choosing *Use
  as the summary photo* in a photo's preview now replaces the slot's photo too, rather than
  refusing until the other is unflagged.
- **`SUMMARY_PHOTO`** (contracts, migration 0070) is the photo of its own: a Zone, no question,
  and the auditor's classification (the slot), GOOD or NONCONFORMITY only, by a CHECK.
- **It raises no corrective action** (owner, same day): `materialize` and R-62's late raise read
  question and walk-by photos only. It is not a finding, so the Zone report prints a Nonconformity
  one under its own heading (*Nonconformity summary photo*, `summaryNonconformities`), not among
  the nonconformities, and a Good one with the Good evidence, captioned *Summary photo*. The
  summary report's flagged photographs take it like any other.
- **It is not one of the Zone's 25 photos.** A slot holds one, so a Zone has at most two.
- **Reviewing a finished audit** (R-81) still picks from existing photos in the preview; the
  sheet is not offered there, because a correction can reach the server before the photo it
  flags. The web panel shows the photo and lets its auditor delete or unpick it (R-81).

## R-92 — An open audit follows its auditor's account to another device

**Settled 2026-11-26 by the product owner. Refines D7, R-18(c) and R-51.** An audit left open on
one device (a phone or a browser) could not be continued on another, for every role. The owner:
"the audit should be linked to the account and not to the device". D7 still holds: one device
writes to an open audit at a time. What changes is that the auditor can move it. This is a
hand-over, not concurrent editing (STACK.md §8), so the outbox design is unchanged.

- **`POST /audits/{id}/take-over`** moves the lock to the calling device and changes nothing
  else. It needs `audit:resume`, works only for the auditor's own IN_PROGRESS or PAUSED audit,
  is idempotent, and writes `audit.device_taken_over` with the old and new device. It returns
  the `AuditDetail`.
- **Super Admin and Coordinator** move their audit straight across.
- **Consultant and Zone Leader** must first sign out of the device holding it
  (`POST /devices/{id}/revoke`, which for them signs only themselves off that device). Until
  then the move is refused `409 DEVICE_STILL_SIGNED_IN`. The roles are
  `TAKE_OVER_WITHOUT_SIGN_OUT_ROLES` in `packages/contracts`.
- **The field app** asks the server for the auditor's open audits held elsewhere and shows them
  on the Overview. A Consultant or Zone Leader still signed in on that device gets a pop-up after
  sign-in: "Sign out and continue here". With more than one audit held elsewhere, the auditor
  ticks which ones come here (none is ticked to begin with) and the rest stay on their device;
  only devices holding a ticked audit are signed out (owner, 2026-11-27). Signing out leaves
  that device's other audits locked to it, and its unsynced work is never wiped (§9.7), so they
  carry on there after signing back in. The audit, its answers and its photos are then written
  into SQLite as `SYNCED` and it resumes at its cursor. A local copy of an audit that has moved
  away is no longer offered for Resume.
- **The admin web** offers the same on `/conduct`: "Continue here", or "Sign out of that device
  and continue here".
- **What does not come across** is whatever the old device never uploaded. If it pushes later,
  the server quarantines it as `DEVICE_NOT_OWNER` (§9.5), so it is held for review rather than
  applied or lost. Both dialogs say so.
- **Unchanged:** a Super Admin's `release-device` for someone else's audit, the paused-lock
  grace sweep, and revoking a device leaving its audits' locks alone.

## R-93 — The cost to implement comes off the first year's saving only

**Settled 2026-11-30; owner.** The savings calculator took a "one-time investment" inside each
saving line, so it sat below that line's inputs and the first-year figure was buried in each
line's working. Now:

- **A cost in each saving, before its working.** Every saving type ends its inputs with an
  optional "Cost of implementation" (blank is ₹0), shown below the inputs and above the working
  and "Remove this saving", so it is typed before the saving is worked out. The sheet's cost to
  implement is the sum across savings. (A single box above "Use" was tried first, the same day,
  and read as an afterthought; a calculation kept then opens with that cost on its first saving.)
- **First year = annual saving − cost of implementation; second year on = the annual saving.**
  The calculator, its working, the web and phone forms, the Kaizen view and the A3 sheet all say
  so in those words. The cost is a one-time cost. The first year can be negative.
- **Stored as before.** `annual_saving` stays the yearly saving (second year on) and
  `implementation_cost` the cost. The first year is worked out from the two (`firstYearSaving` in
  `packages/domain`), so nothing in the database or the contract changes.

## R-94 — The author may take a submitted or approved Kaizen back to edit it, twice

**Settled 2026-11-30; owner.** An operator who downloads the Kaizen Sheet PDF after submitting
and spots a mistake should not have to wait for the Coordinator to send it back, nor fill a new
Kaizen. So:

- **"Edit Kaizen (2 edits left)"** on the phone and the web, for the author of a Kaizen that
  **awaits review (SUBMITTED) or is APPROVED**. It takes the Kaizen back to DRAFT (`POST
  /kaizens/{id}/reopen`, online only); they edit it and submit again as usual.
- **An approved one is reviewed again.** Its earlier approval stays in its review history, but
  it no longer counts as approved until the Coordinator approves it again; its approval date,
  and so its 30/60/90-day checks, then count from the new approval (checks already recorded
  stay). A Coordinator's own is approved again on resubmitting, as on the first submit (R-88).
- **At most twice in all** (`KAIZEN_MAX_REOPENS`). The server, the database trigger and a CHECK
  on `reopen_count` (0071) all hold the cap; each reopen is written to `audit_log` as
  `kaizen.reopened`.
- **Not once rejected**: REJECTED stays final. A sent-back one is already editable.
- **Filed is filed.** A reopened Kaizen keeps its number and first submission date, drops out
  of the Coordinator's queue and the approved counts until resubmitted (its resubmission says
  so), and cannot be deleted as a draft can.
- The author's UPDATE policy reaches their SUBMITTED and APPROVED rows (0071, 0072); the trigger
  is what keeps the sheet frozen there, allowing only the move to DRAFT with the count up by one.

## R-95 — A Consultant granted Kaizen may record one

**Settled 2026-12-01; owner.** R-57 already let a Super Admin grant Kaizen to a Consultant, but
the role could only read Kaizens. Now:

- **A Consultant who holds Kaizen files one in a Unit they serve** (`kaizen:create` under
  `assigned_units`: the Units of their current audit assignments, the same reach they have for
  audits and for reading Kaizens). They pick the Unit; the Unit's Coordinator reviews it, as a
  Zone Leader's. They edit, submit, resubmit and reopen (R-94) their own, as any author.
- **Who grants it is unchanged (R-57):** a Super Admin gives or removes Kaizen for Coordinators,
  Consultants and Zone Leaders; a Coordinator ("admin") only for the Zone Leaders of their Unit.
- **Their screens stay a reader's**, plus New Kaizen: Overview, Kaizens and Analysis of their
  Units, not a Zone Leader's "My Kaizens".
- 0073 widens only the insert policy; update, photo and reopen policies follow the author, and
  0052's RESTRICTIVE policies still require the grant.

## R-96 — A report can print another audit date; the audit keeps its own

**Requested 2026-12-20; owner.** An audit that could not be held when scheduled, or that ran over
several days, gave management reports with scattered dates. A Super Admin may now choose the one
audit date a report prints.

- **Where:** `reportDate` (`YYYY-MM-DD`, not after today) on `POST /reports/generate` and
  `/preview`, for a Zone report and a Unit summary, and on `/reports/{id}/regenerate`. There, no
  value keeps the previous version's date and null goes back to the real one. Changing the date
  issues a new version (RS-1). A summary of summaries compares several dates, so it takes none.
- **What it changes:** that document's audit date, file name, and the reported audits' place in its
  score history and month chart. Every Zone in a summary prints the same date.
- **What it does not:** the audit, its Zones, analytics, other audits in the history, and the dates
  of photographs, answers and reviews, which are evidence of when they happened.
- **The real dates are kept** in the snapshot (`actualAuditDateRange`) and the Activity log. The
  Reports list shows them and says which date the PDF prints. The PDF itself does not say so (owner, 2026-12-20).
- Another report that shows the same audit, such as a later Zone report's history, prints the real
  date unless its own date is chosen.
