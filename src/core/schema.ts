import type { SQLInputValue } from "node:sqlite";
import type { Finding, Job, JobStatus, Kind } from "./types.ts";

export const schema = `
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
create table if not exists asked (
  address text primary key,
  at integer not null
) strict;
`;

export type Row = Record<string, SQLInputValue>;
export const parse = <T>(value: unknown) => JSON.parse(String(value)) as T;

export const toFinding = (row: Row): Finding => ({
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

export const toJob = (row: Row): Job => ({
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
