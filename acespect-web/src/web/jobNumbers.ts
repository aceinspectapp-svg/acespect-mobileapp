import { useEffect, useState } from "react";
import { officeJobBody, req } from "./api";
import { CONSTRUCTION_STAGE_BY_ID } from "./constants/sectionLayout";
import { statusConfigOf, type Inspection, type InspectionStatus } from "./mockData";
import type { OfficeDetails, OfficeKind } from "./officeJobs";

/**
 * A job number that has already been used. While one is typed for a new inspection the server says where it is used (useNumberCheck), and an
 * admin other than the person who asks has to approve using it again (components/NumberRequests.tsx). The server has the last word: it
 * refuses a used number that was not approved, whatever a page knows (backend modules/jobNumbers).
 */

/** Where a number is used: an inspection, a post-dilapidation being prepared, or a prior report that was uploaded. */
export interface NumberPlace {
  kind: "inspection" | "preparing" | "prior";
  id: string;
  jobNo: string;
  type: string;
  propertyType: string;
  stageId: string | null;
  client: string;
  address: string;
  status: InspectionStatus | null;
  returned: boolean;
  preparing: Inspection["preparing"] | null;
}

/** "Use this number again": asked by one person, answered by an admin who is not that person. */
export interface NumberRequest {
  id: string;
  /** A new job, a change of one that was sent, or the number of a post-dilapidation. */
  kind: "new" | "change" | "post";
  status: "pending" | "approved" | "declined";
  jobNo: string;
  reason: string;
  note: string;
  askedAt: string;
  askedBy: string;
  decidedBy: string | null;
  type: string;
  propertyType: string;
  stageId: string | null;
  client: string;
  address: string;
  inspector: string | null;
  reportId: string | null;
  mine: boolean;
  mayDecide: boolean;
  /** In the list of requests. */
  places?: NumberPlace[];
}

export interface NumberCheck {
  places: NumberPlace[];
  /** It may be used for this job only once an admin has approved it. */
  needsApproval: boolean;
  /** What was asked for this post-dilapidation, or for this job, last. */
  request: NumberRequest | null;
}

/** What the number is for: a construction stage shares it with the other stages of its building. */
export interface NumberQuery { jobNo: string; stageId?: string; address?: string; inspectionId?: string; reportId?: string }

type Job = OfficeKind & OfficeDetails;
export type NumberAsk = { kind: "new"; job: Job } | { kind: "change"; inspectionId: string; job: Job } | { kind: "post"; reportId: string; jobNo: string };

const given = (q: NumberQuery) => new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
export const jobNumbersApi = {
  check: (q: NumberQuery) => req<NumberCheck>(`/job-numbers/check?${given(q)}`),
  ask: (what: NumberAsk, reason: string) =>
    req<{ request: NumberRequest }>("/job-numbers/requests", { method: "POST", body: JSON.stringify({ ...what, ...("job" in what ? { job: officeJobBody(what.job) } : {}), reason }) }).then((d) => d.request),
  requests: () => req<{ requests: NumberRequest[] }>("/job-numbers/requests").then((d) => d.requests),
  decide: (id: string, approve: boolean, note: string) => req<{ request: NumberRequest }>(`/job-numbers/requests/${id}/decide`, { method: "POST", body: JSON.stringify({ approve, note }) }).then((d) => d.request),
  /** Withdraws a request of one's own, or puts its answer away. */
  dismiss: (id: string) => req<{ dismissed: boolean }>(`/job-numbers/requests/${id}`, { method: "DELETE" }),
};

/** How often a list or a page that waits for an answer asks again (and at once when its tab is opened again). */
function useAgain(ms: number | null, again: () => void) {
  useEffect(() => {
    if (!ms) return;
    const timer = window.setInterval(again, ms);
    window.addEventListener("focus", again);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", again); };
  }, [ms, again]);
}

/**
 * Where the number is used, asked once typing has paused. Null while it is not known, also when it cannot be: sending the job is then refused
 * if it has to be. `recheck`: after the server said otherwise, or something was asked.
 */
export function useNumberCheck(q: NumberQuery | null): { check: NumberCheck | null; recheck: () => void } {
  const jobNo = q?.jobNo.trim() ?? "";
  const key = jobNo ? JSON.stringify({ ...q, jobNo }) : "";
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const t = setTimeout(() => setSettled(key), 400);
    return () => clearTimeout(t);
  }, [key]);
  const [turn, setTurn] = useState(0);
  const [recheck] = useState(() => () => setTurn((n) => n + 1));
  const [found, setFound] = useState<{ jobNo: string; check: NumberCheck } | null>(null);
  useEffect(() => {
    if (!settled) return;
    let live = true;
    const asked = JSON.parse(settled) as NumberQuery;
    jobNumbersApi.check(asked).then((check) => live && setFound({ jobNo: asked.jobNo, check }), () => undefined);
    return () => { live = false; };
  }, [settled, turn]);
  // (What is known of this number stays while another detail is typed.)
  const check = found && found.jobNo === jobNo ? found.check : null;
  useAgain(check?.request?.status === "pending" ? 30_000 : null, recheck);
  return { check, recheck };
}

/** What waits for an answer, and the answers to one's own requests: when the page opens, every minute, and when its tab is opened again. */
export function useNumberRequests(): { requests: NumberRequest[]; reload: () => void } {
  const [requests, setRequests] = useState<NumberRequest[]>([]);
  const [reload] = useState(() => () => { jobNumbersApi.requests().then(setRequests, () => undefined); });
  useEffect(reload, [reload]);
  useAgain(60_000, reload);
  return { requests, reload };
}

/** What the server says when a number has been used, or needs no approval after all: the page is then asked to look again. */
const NUMBER_CODES: Record<string, string> = {
  NUMBER_USED: "This job number has already been used. Ask for approval, or use another number.",
  NUMBER_FREE: "This job number can be used without approval. Send the job.",
};
export function numberProblem(e: unknown, recheck: () => void): string {
  const known = NUMBER_CODES[(e as { code?: string }).code ?? ""];
  if (known) recheck();
  return known ?? ((e as Error).message || "That did not work.");
}

// ─────────────────────────────── In words ───────────────────────────────

const stageTitle = (stageId: string | null) => (stageId ? CONSTRUCTION_STAGE_BY_ID[stageId]?.title ?? stageId : "");
/** "Construction Stage, Residential House, Slab Down" */
export const kindText = (r: Pick<NumberRequest, "type" | "propertyType" | "stageId">): string => [r.type, r.propertyType, stageTitle(r.stageId)].filter(Boolean).join(", ");
/** What it is, where, for whom, and how far it is. */
export function placeText(p: NumberPlace): string {
  const status = p.status ? statusConfigOf({ status: p.status, returned: p.returned ? { at: "", byId: null, reason: "" } : null, preparing: p.preparing ?? undefined }).label : "";
  return [p.kind === "prior" ? "A prior report that was uploaded" : kindText(p), p.address, p.client, status].filter(Boolean).join(" · ");
}
