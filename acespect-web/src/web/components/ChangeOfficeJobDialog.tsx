import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { useAppData } from "../data";
import type { Inspection } from "../mockData";
import { halfDateProblem, hasNoDateYet, officeJobProblem, officeKindText, oneLineAddress, typeIdOf, type OfficeDetails, type OfficeKind } from "../officeJobs";
import { propertyIdFromTitle } from "../constants/inspectionData";
import { actionButton, Dialog, Note, plainButton, Problem } from "./Dialog";
import { inspectorName, JobDetailsFields, JobNumberField, KindFields, StageField, useInspectorChoices, useJobPrefix } from "./OfficeJobFields";

/** What is refused because the job is not what it was when the window was opened: its inspector has it now, or another admin was first. */
const OVERTAKEN = ["OPENED", "NOT_OFFICE_JOB", "CHANGED", "NOT_FOUND"];

/**
 * An inspection the office made, before its inspector has opened it: put the job details or the type right, give it to another inspector, or
 * cancel it.
 */
export function ChangeOfficeJobDialog({ inspection, onClose, onDone }: { inspection: Inspection; onClose: () => void; onDone: (notice: string, cancelled: boolean) => void }) {
  const { changeOfficeJob, cancelOfficeJob, getUser, refresh } = useAppData();
  const [was] = useState<OfficeKind & OfficeDetails>(() => ({
    typeId: typeIdOf(inspection), propertyId: propertyIdFromTitle(inspection.propertyType), stageId: inspection.officeJob?.stageId ?? "",
    jobNo: inspection.jobNo, client: inspection.client, address: oneLineAddress(inspection), date: hasNoDateYet(inspection) ? "" : inspection.date, inspectorId: inspection.inspectorId,
  }));
  const [now, setNow] = useState(was);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overtaken, setOvertaken] = useState(false);
  const dateRef = useRef<HTMLInputElement>(null);
  const { inspectors, error: listError } = useInspectorChoices();
  const prefix = useJobPrefix(now.typeId, now.propertyId);
  const holder = getUser(inspection.inspectorId);
  const current = { id: inspection.inspectorId, name: holder?.name ?? "Its inspector", email: "" };
  const nameOf = (id: string) => { const i = inspectors?.find((x) => x.id === id); return i ? inspectorName(i) : current.name; };
  const change = (c: Partial<OfficeKind & OfficeDetails>) => { setNow((d) => ({ ...d, ...c })); setError(null); };
  const same = (Object.keys(was) as (keyof typeof was)[]).every((k) => now[k].trim() === was[k]);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message || "That did not work.");
      setAsking(false);
      setBusy(false);
      if (OVERTAKEN.includes((e as { code?: string }).code ?? "")) {
        setOvertaken(true);
        void refresh().catch(() => undefined);
      }
    }
  };
  const save = () => {
    const problem = officeJobProblem(now, now, prefix) ?? halfDateProblem(dateRef.current);
    if (problem) return setError(problem);
    return run(async () => {
      const { inspection: done, reportFreed } = await changeOfficeJob(inspection.id, { ...now, stageId: now.typeId === "construction_stage" ? now.stageId : "" });
      const freed = reportFreed ? " The previous stage's report that was added to it was for another stage, and no longer belongs to it." : "";
      onDone((now.inspectorId !== was.inspectorId ? `${done.jobNo} was given to ${nameOf(now.inspectorId)}.` : `The details of ${done.jobNo} were changed.`) + freed, false);
    });
  };
  const cancel = () => run(async () => {
    await cancelOfficeJob(inspection.id);
    onDone(`${inspection.jobNo} was cancelled. It is no longer in ${current.name}’s list.`, true);
  });

  return (
    <Dialog
      name="change-job"
      icon={<Pencil size={17} color="#1d4ed8" />}
      title={`Change ${inspection.jobNo}`}
      busy={busy}
      keep={!same}
      onClose={onClose}
      buttons={overtaken ? <button type="button" onClick={onClose} style={plainButton}>Close</button> : asking ? (
        <>
          <button type="button" data-job-keep="" disabled={busy} onClick={() => setAsking(false)} style={plainButton}>Keep it</button>
          <button type="button" data-job-cancel-yes="" disabled={busy} onClick={() => void cancel()} style={{ ...actionButton(!busy), background: busy ? "#fca5a5" : "#dc2626" }}>{busy ? "Cancelling…" : "Yes, cancel it"}</button>
        </>
      ) : (
        <>
          <button type="button" data-job-cancel="" disabled={busy} onClick={() => { setAsking(true); setError(null); }} style={{ ...plainButton, marginRight: "auto", color: "#b91c1c", border: "1px solid #fecaca" }}>Cancel this inspection</button>
          <button type="button" disabled={busy} onClick={onClose} style={plainButton}>Close</button>
          <button type="button" data-job-save="" disabled={same || busy} onClick={() => void save()} style={actionButton(!same && !busy)}>{busy ? "Saving…" : "Save changes"}</button>
        </>
      )}
    >
      {asking ? (
        <Note tone="warning" data-job-cancel-ask="">
          <b>Cancel {inspection.jobNo}, {oneLineAddress(inspection)}?</b> It is removed from {current.name}’s list, and cannot be brought back.
        </Note>
      ) : (
        <>
          <span data-job-kind="" style={{ lineHeight: 1.5 }}><b>{officeKindText(inspection)}</b><br />{current.name} has not opened it yet. Once they have, it can no longer be changed here.</span>
          <KindFields value={now} disabled={busy || overtaken} onChange={change} />
          <div style={{ display: "flex", gap: "12px" }}>
            {now.typeId === "construction_stage" && (
              <div style={{ flex: 1, minWidth: 0 }}>
                <StageField value={now.stageId} disabled={busy || overtaken} onChange={(stageId) => change({ stageId })} />
              </div>
            )}
            <div style={{ flex: "0 0 calc(50% - 6px)", minWidth: 0 }}>
              <JobNumberField value={now.jobNo} prefix={prefix} disabled={busy || overtaken} onChange={(jobNo) => change({ jobNo })} />
            </div>
          </div>
          <JobDetailsFields value={now} inspectors={inspectors} current={current} disabled={busy || overtaken} dateRef={dateRef} onChange={change} />
        </>
      )}
      {(error ?? listError) && <Problem>{error ?? listError}</Problem>}
    </Dialog>
  );
}
