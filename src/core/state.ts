import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, openSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { findingId, planHash } from "./plan.ts";
import type {
  Activity,
  Finding,
  Found,
  Job,
  JobStatus,
  Kind,
  Known,
  NewFacts,
  Opening,
  Plan,
  Step,
} from "./types.ts";

const minute = 60_000;
const day = 24 * 60 * minute;
const approvalLasts = day;

const schema = `
create table if not exists finding (
  id text primary key,
  kind text not null,
  company text not null,
  title text not null,
  facts text not null check (json_valid(facts)),
  plan text not null check (json_valid(plan)),
  seen_at integer not null,
  status text not null default 'open' check (status in ('open', 'dismissed', 'gone')),
  quiet_until integer,
  came_back integer not null default 0
) strict;
create table if not exists approval (
  id text primary key,
  kind text not null,
  finding_id text references finding (id),
  plan text not null check (json_valid(plan)),
  hash text not null,
  approved_at integer not null,
  expires_at integer,
  check (finding_id is null or expires_at is not null)
) strict;
create unique index if not exists one_scan_approval on approval (kind) where finding_id is null;
create table if not exists job (
  id text primary key,
  approval_id text not null references approval (id),
  kind text not null,
  finding_id text references finding (id),
  company text not null,
  facts text not null check (json_valid(facts)),
  plan text not null check (json_valid(plan)),
  status text not null default 'waiting'
    check (status in ('waiting', 'running', 'needs-person', 'done', 'failed')),
  summary text not null default '',
  proof text not null default '{}' check (json_valid(proof)),
  created_at integer not null,
  started_at integer,
  ended_at integer
) strict;
create unique index if not exists one_job_per_finding on job (finding_id)
  where status in ('waiting', 'running', 'needs-person') and finding_id is not null;
create unique index if not exists one_scan_per_kind on job (kind)
  where status in ('waiting', 'running') and finding_id is null;
create index if not exists jobs_of_finding on job (finding_id);
create table if not exists step (
  id text primary key,
  job_id text not null references job (id),
  reason text not null,
  link text,
  done_at integer
) strict;
create table if not exists activity (
  job_id text not null references job (id),
  at integer not null,
  verdict text not null check (verdict in ('allowed', 'blocked')),
  method text not null,
  target text not null,
  reason text not null,
  unique (job_id, at, method, target, verdict)
) strict;
`;

type Row = Record<string, SQLInputValue>;
const parse = <T>(value: unknown) => JSON.parse(String(value)) as T;

const toFinding = (row: Row): Finding => ({
  id: String(row.id),
  kind: row.kind as Kind,
  company: String(row.company),
  title: String(row.title),
  facts: parse(row.facts),
  plan: parse(row.plan),
  seenAt: Number(row.seen_at),
  status: row.status as Finding["status"],
  cameBack: row.came_back === 1,
});

const toJob = (row: Row): Job => ({
  id: String(row.id),
  kind: row.kind as Kind,
  findingId: row.finding_id === null ? null : String(row.finding_id),
  plan: parse(row.plan),
  status: row.status as JobStatus,
  summary: String(row.summary),
  proof: parse(row.proof),
  createdAt: Number(row.created_at),
  startedAt: row.started_at === null ? null : Number(row.started_at),
  endedAt: row.ended_at === null ? null : Number(row.ended_at),
});

export type Result = {
  status: "done" | "needs-person" | "failed";
  summary: string;
  proof?: Record<string, unknown>;
  steps?: { reason: string; link?: string }[];
  quietDays?: number;
  nextPlan?: Plan;
};

type Wider = { ownPlan: Plan; nextPlan: Plan };

const basisOf = ({ details, login, confirm, start }: Plan) => ({
  details,
  login,
  confirm,
  host: URL.parse(start ?? "")?.host,
});
const notIn = ({ openings: known }: Plan, openings: Opening[]) =>
  openings.filter((opening) => !known.some((other) => isDeepStrictEqual(other, opening)));
const addedBy = ({ ownPlan, nextPlan }: Wider) => notIn(ownPlan, nextPlan.openings);

const widen = (plan: Plan, wider: Wider): Plan => {
  const added = notIn(plan, addedBy(wider));
  if (added.length === 0 || !isDeepStrictEqual(basisOf(plan), basisOf(wider.ownPlan))) return plan;
  return {
    ...plan,
    steps: [...plan.steps, ...wider.nextPlan.steps.slice(wider.ownPlan.steps.length)],
    openings: [...plan.openings, ...added],
  };
};

const keepPrivate = (file: string) => {
  closeSync(openSync(file, "a", 0o600));
  chmodSync(file, 0o600);
};

export const openState = (file: string, now: () => number = Date.now) => {
  if (file !== ":memory:") keepPrivate(file);
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec("pragma journal_mode = wal; pragma foreign_keys = on;");
  db.exec(schema);

  const all = (sql: string, ...values: SQLInputValue[]) => db.prepare(sql).all(...values) as Row[];
  const one = (sql: string, ...values: SQLInputValue[]) => db.prepare(sql).get(...values) as Row | undefined;
  const run = (sql: string, ...values: SQLInputValue[]) => Number(db.prepare(sql).run(...values).changes);
  const together = <T>(work: () => T): T => {
    db.exec("begin immediate");
    try {
      const result = work();
      db.exec("commit");
      return result;
    } catch (error) {
      db.exec("rollback");
      throw error;
    }
  };

  const finding = (id: string) => {
    const row = one("select * from finding where id = ?", id);
    if (!row) throw new Error("This finding is not on the list");
    return toFinding(row);
  };
  const job = (id: string) => {
    const row = one("select * from job where id = ?", id);
    if (!row) throw new Error("This job does not exist");
    return toJob(row);
  };
  const widerFor = ({ id, status, plan }: Finding): Wider | undefined => {
    const row = one("select status, proof from job where finding_id = ? order by rowid desc limit 1", id);
    if (status === "dismissed" || row?.status !== "failed") return undefined;
    const { ownPlan, nextPlan } = parse<Partial<Wider>>(row.proof);
    if (!ownPlan || !nextPlan) return undefined;
    const wider = { ownPlan, nextPlan };
    return notIn(plan, addedBy(wider)).length === 0 ? wider : undefined;
  };
  const addJob = (approvalId: string, kind: Kind, plan: Plan, subject?: Finding) => {
    const ownPlan = subject && widerFor(subject)?.ownPlan;
    const id = randomUUID();
    run(
      "insert into job (id, approval_id, kind, finding_id, company, facts, plan, proof, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      id,
      approvalId,
      kind,
      subject?.id ?? null,
      subject?.company ?? "",
      JSON.stringify(subject?.facts ?? {}),
      JSON.stringify(plan),
      JSON.stringify(ownPlan ? { ownPlan } : {}),
      now(),
    );
    return job(id);
  };
  const approvedFinding = ({ id, findingId: subject, plan }: Job): Finding | undefined => {
    if (!subject) return undefined;
    const row = one("select company, facts from job where id = ?", id);
    return { ...finding(subject), company: String(row?.company), facts: parse(row?.facts), plan };
  };

  const record = (kind: Kind, found: Found[], over: string[] = [], facts: NewFacts[] = []) =>
    together(() => {
      const fresh = new Set<string>();
      for (const item of found) {
        const id = findingId(kind, item.key);
        const known = one("select * from finding where id = ?", id);
        const wider = known && widerFor(toFinding(known));
        run(
          `insert into finding (id, kind, company, title, facts, plan, seen_at) values (?, ?, ?, ?, ?, ?, ?)
           on conflict (id) do update set
             company = excluded.company, title = excluded.title, facts = excluded.facts,
             plan = excluded.plan, seen_at = excluded.seen_at,
             came_back = came_back or (status = 'gone' and excluded.seen_at > quiet_until),
             status = iif(status = 'gone' and excluded.seen_at > quiet_until, 'open', status)`,
          id,
          kind,
          item.company,
          item.title,
          JSON.stringify(item.facts),
          JSON.stringify(wider ? widen(item.plan, wider) : item.plan),
          item.seenAt,
        );
        if (known?.status !== "open") fresh.add(id);
      }
      for (const { key, facts: changed } of facts) {
        run(
          "update finding set facts = json_patch(facts, ?) where id = ?",
          JSON.stringify(changed),
          findingId(kind, key),
        );
      }
      for (const key of over) {
        run(
          `update finding set status = 'gone', came_back = 0, quiet_until = ? where id = ? and status = 'open'
           and not exists (select 1 from job where finding_id = finding.id and status in ('waiting','running'))`,
          now(),
          findingId(kind, key),
        );
      }
      run(
        `update finding set status = 'gone', came_back = 0, quiet_until = ? where kind = ? and status = 'open'
         and json_extract(facts, '$.deadline') < ?
         and not exists (select 1 from job where finding_id = finding.id and status in ('waiting','running'))`,
        now(),
        kind,
        now(),
      );
      return [...fresh].filter((id) => finding(id).status === "open").length;
    });

  const approve = (id: string, hash: string, confirmed = false) =>
    together(() => {
      const subject = finding(id);
      if (subject.status !== "open") throw new Error("This finding is not open any more");
      if (planHash(subject.plan) !== hash)
        throw new Error("The plan changed. Look at it again before you approve");
      if (subject.plan.confirm && !confirmed) throw new Error(`Confirm this first: ${subject.plan.confirm}`);
      if (
        one("select 1 from job where finding_id = ? and status in ('waiting','running','needs-person')", id)
      ) {
        throw new Error("This is already under way");
      }
      const approvalId = randomUUID();
      run(
        "insert into approval (id, kind, finding_id, plan, hash, approved_at, expires_at) values (?, ?, ?, ?, ?, ?, ?)",
        approvalId,
        subject.kind,
        id,
        JSON.stringify(subject.plan),
        hash,
        now(),
        now() + approvalLasts,
      );
      return addJob(approvalId, subject.kind, subject.plan, subject);
    });

  const approveScan = (kind: Kind, plan: Plan, hash: string, confirmed = false) =>
    together(() => {
      if (planHash(plan) !== hash) throw new Error("The plan changed. Look at it again before you approve");
      if (plan.confirm && !confirmed) throw new Error(`Confirm this first: ${plan.confirm}`);
      run(
        `insert into approval (id, kind, plan, hash, approved_at) values (?, ?, ?, ?, ?)
         on conflict (kind) where finding_id is null do update set
           plan = excluded.plan, hash = excluded.hash, approved_at = excluded.approved_at`,
        randomUUID(),
        kind,
        JSON.stringify(plan),
        hash,
        now(),
      );
    });

  const isScanApproved = (kind: Kind, plan: Plan) =>
    one("select 1 from approval where kind = ? and finding_id is null and hash = ?", kind, planHash(plan)) !==
    undefined;

  const dropReplaced = () => {
    const waiting = all(
      "select job.id, job.plan, approval.hash from job join approval on approval.id = approval_id where status = 'waiting'",
    );
    for (const { id = null, plan, hash } of waiting) {
      if (planHash(parse(plan)) === hash) continue;
      run(
        "update job set status = 'failed', summary = 'Another plan was approved after this one', ended_at = ? where id = ?",
        now(),
        id,
      );
    }
  };

  const startScan = (kind: Kind, plan: Plan) =>
    together(() => {
      dropReplaced();
      const approval = one(
        "select id from approval where kind = ? and finding_id is null and hash = ?",
        kind,
        planHash(plan),
      );
      if (!approval) throw new Error("This search is not approved");
      const active = one(
        "select id from job where kind = ? and finding_id is null and status in ('waiting','running')",
        kind,
      );
      return active ? job(String(active.id)) : addJob(String(approval.id), kind, plan);
    });

  const claim = (most: number): Job | undefined =>
    together(() => {
      run(
        `update job set status = 'failed', summary = 'The approval is older than a day. Approve it again', ended_at = ?
         where status = 'waiting' and approval_id in (select id from approval where expires_at <= ?)`,
        now(),
        now(),
      );
      dropReplaced();
      if (Number(one("select count(*) as n from job where status = 'running'")?.n) >= most) return undefined;
      const next = one("select id from job where status = 'waiting' order by created_at, rowid limit 1");
      if (!next) return undefined;
      run("update job set status = 'running', started_at = ? where id = ?", now(), String(next.id));
      return job(String(next.id));
    });

  const goneSince = (id: string, quietDays: number) =>
    run(
      "update finding set status = 'gone', came_back = 0, quiet_until = ? where id = ?",
      now() + quietDays * day,
      id,
    );

  const finish = (id: string, result: Result) =>
    together(() => {
      const { findingId: subject, plan, proof } = job(id);
      const { nextPlan } = result;
      const wider = nextPlan && { ownPlan: proof.ownPlan ?? plan, nextPlan };
      const changed = run(
        "update job set status = ?, summary = ?, proof = ?, ended_at = ? where id = ? and status = 'running'",
        result.status,
        result.summary,
        JSON.stringify({ ...result.proof, quietDays: result.quietDays ?? 0, ...wider }),
        now(),
        id,
      );
      if (changed === 0) throw new Error("This job is not running");
      for (const step of result.steps ?? []) {
        run(
          "insert into step (id, job_id, reason, link) values (?, ?, ?, ?)",
          randomUUID(),
          id,
          step.reason,
          step.link ?? null,
        );
      }
      if (subject && result.status === "done") goneSince(subject, result.quietDays ?? 0);
      if (subject && nextPlan) {
        run("update finding set plan = ? where id = ?", JSON.stringify(nextPlan), subject);
      }
    });

  const finishStep = (id: string) =>
    together(() => {
      const step = one("select job_id from step where id = ? and done_at is null", id);
      if (!step) throw new Error("This step is already done");
      run("update step set done_at = ? where id = ?", now(), id);
      const jobId = String(step.job_id);
      if (one("select 1 from step where job_id = ? and done_at is null", jobId)) return;
      const changed = run(
        "update job set status = 'done', ended_at = ?, proof = json_set(proof, '$.byPerson', json('true')) where id = ? and status = 'needs-person'",
        now(),
        jobId,
      );
      const { findingId: subject, proof } = job(jobId);
      if (subject && changed > 0) goneSince(subject, Number(proof.quietDays ?? 0));
    });

  const setDismissed = (id: string, dismissed: boolean) => {
    const [from, to] = dismissed ? ["open", "dismissed"] : ["dismissed", "open"];
    const changed = run(
      `update finding set status = ? where id = ? and status = ?
       and not exists (select 1 from job where finding_id = finding.id and status in ('waiting','running','needs-person'))`,
      to,
      id,
      from,
    );
    if (changed === 0) throw new Error("This finding can't be changed now");
  };

  const running = () => all("select * from job where status = 'running' order by started_at").map(toJob);

  const addActivity = (jobId: string, entries: Omit<Activity, "jobId">[]) =>
    together(() => {
      for (const entry of entries) {
        run(
          "insert or ignore into activity (job_id, at, verdict, method, target, reason) values (?, ?, ?, ?, ?, ?)",
          jobId,
          entry.at,
          entry.verdict,
          entry.method,
          entry.target,
          entry.reason,
        );
      }
    });

  return {
    record,
    finding,
    approvedFinding,
    findings: () => all("select * from finding order by seen_at desc, id").map(toFinding),
    approve,
    approveScan,
    isScanApproved,
    startScan,
    lastScan: (kind: Kind) => {
      const row = one(
        "select * from job where kind = ? and finding_id is null order by created_at desc, rowid desc limit 1",
        kind,
      );
      return row && toJob(row);
    },
    known: (kind: Kind) =>
      all(
        `select *, exists (select 1 from job where finding_id = finding.id and status != 'failed') as is_tried
         from finding where kind = ? order by seen_at desc, id`,
        kind,
      ).map((row): Known => ({ ...toFinding(row), isTried: row.is_tried === 1 })),
    lastDone: (kind: Kind, key: string) => {
      const row = one(
        "select * from job where finding_id = ? and status = 'done' order by ended_at desc, rowid desc limit 1",
        findingId(kind, key),
      );
      return row && toJob(row);
    },
    claim,
    job,
    jobs: () => all("select * from job order by created_at desc, rowid desc").map(toJob),
    finish,
    finishStep,
    steps: () =>
      all(
        `select step.* from step join job on job.id = job_id where done_at is null
         and not exists (select 1 from job as newer where newer.finding_id = job.finding_id
           and newer.rowid > job.rowid and newer.started_at is not null)
         order by step.rowid`,
      ).map(
        (row): Step => ({
          id: String(row.id),
          jobId: String(row.job_id),
          reason: String(row.reason),
          link: row.link === null ? null : String(row.link),
          doneAt: null,
        }),
      ),
    dismiss: (id: string) => setDismissed(id, true),
    restore: (id: string) => setDismissed(id, false),
    running,
    addActivity,
    activityCounts: () =>
      new Map(
        all(
          "select job_id, sum(verdict = 'allowed') as allowed, sum(verdict = 'blocked') as blocked from activity group by job_id",
        ).map((row) => [String(row.job_id), { allowed: Number(row.allowed), blocked: Number(row.blocked) }]),
      ),
    activity: (jobId: string) =>
      all("select * from activity where job_id = ? order by at, rowid", jobId).map(
        (row): Activity => ({
          jobId: String(row.job_id),
          at: Number(row.at),
          verdict: row.verdict as Activity["verdict"],
          method: String(row.method),
          target: String(row.target),
          reason: String(row.reason),
        }),
      ),
    close: () => db.close(),
  };
};

export type State = ReturnType<typeof openState>;
