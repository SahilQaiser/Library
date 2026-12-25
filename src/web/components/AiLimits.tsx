import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";

export interface AiStatus { enabled: boolean; cover: { cap: number; used: number }; describe: { cap: number; used: number }; year: { cap: number; used: number }; toolkit: { cap: number; used: number }; yearPerPerson: number }

/** For admins: how much of today's AI use is left, and the daily limits that protect the Google credit. */
export default function AiLimits() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["ai-cover-status"], queryFn: () => api<AiStatus>("/api/ai-cover/status") });
  const [cover, setCover] = useState(""), [describe, setDescribe] = useState(""), [year, setYear] = useState(""), [toolkit, setToolkit] = useState(""), [perPerson, setPerPerson] = useState(""), [msg, setMsg] = useState(""), [err, setErr] = useState("");
  const d = q.data;
  useEffect(() => { if (d) { setCover(String(d.cover.cap)); setDescribe(String(d.describe.cap)); setYear(String(d.year.cap)); setToolkit(String(d.toolkit.cap)); setPerPerson(String(d.yearPerPerson)); } }, [d?.cover.cap, d?.describe.cap, d?.year.cap, d?.toolkit.cap, d?.yearPerPerson]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: () => api("/api/ai-cover/limits", { method: "PUT", json: { cover: Number(cover), describe: Number(describe), year: Number(year), toolkit: Number(toolkit), yearPerPerson: Number(perPerson) } }),
    onSuccess: () => { setErr(""); setMsg("Saved."); void qc.invalidateQueries({ queryKey: ["ai-cover-status"] }); },
    onError: (e: Error) => { setMsg(""); setErr(e.message); },
  });
  if (!d?.enabled) return null;
  const row = (label: string, u: { cap: number; used: number }, val: string, set: (v: string) => void, id: string) => (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label htmlFor={id} className="w-36 font-medium">{label}</label>
      <input id={id} className="input !w-24" inputMode="numeric" value={val} onChange={(e) => { set(e.target.value.replace(/\D/g, "")); setMsg(""); }} />
      <span className="text-muted">per day · {u.used} used today</span>
    </div>
  );
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-serif text-lg font-bold">AI daily limits</h2><span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-700 dark:text-amber-400">Admin</span></div>
      <p className="text-sm text-muted">Covers, descriptions and admin toolkit runs are counted for all admins together; year pictures are counted for all members together (each member also has their own daily number, set below). Each try counts, including “Try again”. A request that fails isn’t counted. The count starts again at midnight UTC (5:30 am India time). Set 0 to switch one off.</p>
      {row("Covers", d.cover, cover, setCover, "ai-cap-cover")}
      {row("Descriptions", d.describe, describe, setDescribe, "ai-cap-describe")}
      {row("Year pictures", d.year, year, setYear, "ai-cap-year")}
      {row("Toolkit runs", d.toolkit, toolkit, setToolkit, "ai-cap-toolkit")}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label htmlFor="ai-cap-person" className="w-36 font-medium">Per member</label>
        <input id="ai-cap-person" className="input !w-24" inputMode="numeric" value={perPerson} onChange={(e) => { setPerPerson(e.target.value.replace(/\D/g, "")); setMsg(""); }} />
        <span className="text-muted">year pictures a day for each member (up to 100)</span>
      </div>
      <div className="flex items-center gap-3">
        <button className="btn !py-1.5" disabled={save.isPending || cover === "" || describe === "" || year === "" || toolkit === "" || perPerson === ""} onClick={() => save.mutate()}>Save limits</button>
        {msg && <span role="status" className="text-sm text-muted">{msg}</span>}
        {err && <span role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</span>}
      </div>
    </section>
  );
}
