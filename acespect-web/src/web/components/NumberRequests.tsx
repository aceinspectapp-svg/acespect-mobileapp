import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { KeyRound } from "lucide-react";
import { useAppData } from "../data";
import { jobNumbersApi, kindText, type NumberRequest } from "../jobNumbers";
import { priorReportPath } from "../preparing";
import { Dialog, Field, input, plainButton, Problem } from "./Dialog";
import { NumberPlaces } from "./NumberUsedNote";
import { Card } from "./WebLayout";

const button: React.CSSProperties = { ...plainButton, height: "30px", padding: "0 12px", fontSize: "12px", whiteSpace: "nowrap" };
const blue: React.CSSProperties = { ...button, border: "none", background: "#2563eb", color: "white" };

/** "for Dilapidation, Public Assets · 8 Kerb St · A Client · Sam Lee" */
const jobOf = (r: NumberRequest) => [r.kind === "post" ? `a post-dilapidation${r.propertyType ? `, ${r.propertyType}` : ""}` : kindText(r), r.address, r.client, r.inspector].filter(Boolean).join(" · ");

/** What an admin does by approving it. */
const approval = (r: NumberRequest) => (r.kind === "new" ? `Approve and send to ${r.inspector ?? "the inspector"}` : r.kind === "change" ? "Approve the change" : "Approve");
const approved = (r: NumberRequest) => (r.kind === "new" ? `The job was sent to ${r.inspector ?? "the inspector"}.` : r.kind === "change" ? "The job was changed." : "Send it to an inspector from its page.");

/**
 * Job numbers somebody wants to use again, on top of the Inspections page and the admin's dashboard: an admin approves or declines them, except
 * their own. Who asked sees that it waits, and then the answer. Nothing when there are none.
 */
export function NumberRequests({ requests, reload, onDone }: { requests: NumberRequest[]; reload: () => void; onDone: (notice: string) => void }) {
  const { currentUser, refresh, reloadPreparing } = useAppData();
  const here = useLocation();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [declining, setDeclining] = useState<{ request: NumberRequest; note: string } | null>(null);
  // One's own that was approved is in the list now.
  const made = requests.filter((r) => r.status === "approved").map((r) => r.id).join();
  useEffect(() => { if (made) void refresh().catch(() => undefined); }, [made]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each answer
  if (!requests.length) return null;

  const run = async (r: NumberRequest, work: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(r.id);
    setProblem(null);
    try {
      const notice = await work();
      if (notice) onDone(notice);
      setDeclining(null);
    } catch (e) {
      setProblem({ id: r.id, text: (e as Error).message || "That did not work." });
    } finally {
      setBusy(null);
      reload();
    }
  };
  const approve = (r: NumberRequest) => run(r, async () => {
    const done = await jobNumbersApi.decide(r.id, true, "");
    void (r.kind === "post" ? reloadPreparing() : refresh().catch(() => undefined)); // the job is in the list
    return `${done.jobNo} was approved. ${r.kind === "post" ? `${r.askedBy} can now send it.` : approved(done)}`;
  });
  const decline = () => declining && run(declining.request, async () => {
    await jobNumbersApi.decide(declining.request.id, false, declining.note.trim());
    return `${declining.request.jobNo} was declined. ${declining.request.askedBy} is told.`;
  });
  const dismiss = (r: NumberRequest) => run(r, () => jobNumbersApi.dismiss(r.id).then(() => null));

  return (
    <Card style={{ marginBottom: "20px", borderColor: "#fde68a", overflow: "hidden" }}>
      <div data-number-requests="" style={{ display: "flex", alignItems: "center", gap: "8px", padding: "12px 16px", background: "#fffbeb", borderBottom: "1px solid #fde68a", fontSize: "13px", fontWeight: 700, color: "#92400e" }}>
        <KeyRound size={15} /> Job numbers used again
      </div>
      {requests.map((r, i) => (
        <div key={r.id} data-number-request={r.status} style={{ display: "flex", gap: "16px", alignItems: "flex-start", padding: "12px 16px", fontSize: "13px", lineHeight: 1.5, color: "#374151", borderTop: i ? "1px solid #f1f5f9" : "none" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {r.status === "pending" ? (
              <>
                {r.mine ? "You asked" : <><b>{r.askedBy}</b> asks</>} to use <b>{r.jobNo}</b> again, for {jobOf(r)}{r.kind === "change" ? " (a change of a job that was sent)" : ""}.
                {r.mine && ` ${currentUser?.role === "admin" ? "Another admin" : "An admin"} has to approve it.`}
                {r.reason && <span style={{ display: "block" }}>Reason: {r.reason}</span>}
                {!!r.places?.length && <span style={{ display: "block", marginTop: "6px", color: "#64748b" }}>It is used in:<NumberPlaces places={r.places} /></span>}
              </>
            ) : r.status === "approved" ? (
              <>{r.decidedBy} approved <b>{r.jobNo}</b> for {jobOf(r)}. {approved(r)} {r.kind === "post" && r.reportId && <Link to={priorReportPath(r.reportId)} state={{ back: here.pathname + here.search }} style={{ color: "#2563eb", fontWeight: 600 }}>Open its page</Link>}</>
            ) : (
              <>{r.decidedBy} declined <b>{r.jobNo}</b> for {jobOf(r)}.{r.kind === "new" ? " The job was not made." : r.kind === "change" ? " The job was not changed." : ""}</>
            )}
            {r.status !== "pending" && r.note && <span style={{ display: "block" }}>Reason: {r.note}</span>}
            {problem?.id === r.id && !declining && <Problem>{problem.text}</Problem>}
          </div>
          <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
            {r.mayDecide && (
              <>
                <button type="button" data-number-decline="" disabled={!!busy} onClick={() => { setProblem(null); setDeclining({ request: r, note: "" }); }} style={button}>Decline</button>
                <button type="button" data-number-approve="" disabled={!!busy} onClick={() => void approve(r)} style={blue}>{busy === r.id ? "Approving…" : approval(r)}</button>
              </>
            )}
            {r.mine && <button type="button" data-number-dismiss="" disabled={!!busy} onClick={() => void dismiss(r)} style={button}>{r.status === "pending" ? "Withdraw" : "OK"}</button>}
          </div>
        </div>
      ))}
      {declining && (
        <Dialog
          name="decline-number"
          icon={<KeyRound size={17} color="#92400e" />}
          title={`Decline ${declining.request.jobNo}`}
          busy={!!busy}
          keep={!!declining.note}
          onClose={() => setDeclining(null)}
          buttons={
            <>
              <button type="button" disabled={!!busy} onClick={() => setDeclining(null)} style={plainButton}>Cancel</button>
              <button type="button" data-number-decline-yes="" disabled={!!busy} onClick={() => void decline()} style={{ ...plainButton, border: "none", background: "#dc2626", color: "white" }}>{busy ? "Declining…" : "Decline"}</button>
            </>
          }
        >
          <span style={{ lineHeight: 1.5 }}>{declining.request.askedBy} is told that they cannot use this number for {jobOf(declining.request)}.</span>
          <Field label="Why? (optional, they read it)">
            <input data-number-note="" autoFocus value={declining.note} disabled={!!busy} maxLength={500} onChange={(e) => setDeclining({ ...declining, note: e.target.value })} style={input} />
          </Field>
          {problem && <Problem>{problem.text}</Problem>}
        </Dialog>
      )}
    </Card>
  );
}
