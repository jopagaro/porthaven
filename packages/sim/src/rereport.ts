/** Rebuild a report from a --json dump without replaying: node dist/rereport.mjs dump.json out.md */
import { readFileSync, writeFileSync } from "node:fs";
import { buildReport } from "./report";
import type { JobResult } from "./run";
declare const process: { argv: string[] };
const rs = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as JobResult[];
const group = (exp: string) => {
  const m = new Map<number, JobResult[]>();
  for (const r of rs.filter((x) => x.job.experiment === exp)) m.set(r.job.seats, [...(m.get(r.job.seats) ?? []), r]);
  return m;
};
writeFileSync(process.argv[3]!, buildReport({ date: process.argv[4] ?? "rebuilt", leverage: group("leverage"), rivals: group("rivals"), wallSeconds: 0, workers: 0, notes: [] }).markdown);
