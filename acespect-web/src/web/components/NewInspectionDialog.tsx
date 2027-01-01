import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ClipboardPlus } from "lucide-react";
import { propertyIdFromTitle, propertyTitle } from "../constants/inspectionData";
import { CONSTRUCTION_STAGE_BY_ID } from "../constants/sectionLayout";
import { useAppData } from "../data";
import type { Inspection } from "../mockData";
import { jobNumbersApi, numberProblem, useNumberCheck } from "../jobNumbers";
import { halfDateProblem, officeJobProblem, stageReportProblem, takesPreviousReport, writtenJobNo, type OfficeDetails, type OfficeKind } from "../officeJobs";
import { postDilapApi, type OriginalSummary } from "../postDilapApi";
import { typeInWords } from "../postdilap/appSections";
import { bringInInspection } from "../postdilap/bringIn";
import { newInspectionProblem, otherTypeOfChoice, priorChoices, priorFileProblem, priorReportPath, type PriorChoice } from "../preparing";
import { previousStageApi } from "../previousStageApi";
import type { PreviousStageTarget } from "../previousStage/types";
import { actionButton, Choice, Dialog, input, Note, plainButton, Problem } from "./Dialog";
import { NumberReason, NumberUsedNote } from "./NumberUsedNote";
import { inspectorName, JobDetailsFields, JobNumberField, KindFields, StageField, useInspectorChoices, useJobPrefix } from "./OfficeJobFields";

/** How many of the inspections found are listed; more of the job number or address narrows them down. */
const SHOWN = 5;
const link: React.CSSProperties = { border: "none", background: "transparent", padding: 0, color: "#2563eb", fontSize: "13px", fontWeight: 600, cursor: "pointer" };

/**
 * "New inspection" on the Inspections page of admins and Client Services. Any type of inspection is made here with its job details filled in and sent to its
 * inspector (officeJobs.ts); the previous stage's report can go with a construction stage. A dilapidation with a prior inspection -- a
 * post-dilapidation -- is prepared first instead: its prior report is uploaded, or found in the app, and then checked on its own page
 * (PriorReportPage.tsx), from which it is sent. A job number that has been used is warned about, and an admin is asked to approve using it
 * again instead of sending the job (jobNumbers.ts). `onSent`: what to say in the list once a job is with its inspector, or was asked for.
 */
export function NewInspectionDialog({ onClose, onSent }: { onClose: () => void; onSent: (notice: string) => void }) {
  const navigate = useNavigate();
  const here = useLocation();
  const { inspections, reloadPreparing, createOfficeJob, refresh, getUser } = useAppData();
  const [kind, setKind] = useState<OfficeKind>({ typeId: "dilapidation", propertyId: "", stageId: "" });
  const { typeId, propertyId, stageId } = kind;
  const [jobNo, setJobNo] = useState("");
  const [details, setDetails] = useState<Omit<OfficeDetails, "jobNo">>({ client: "", address: "", date: "", inspectorId: "" });
  const [stageReport, setStageReport] = useState<File | null>(null);
  // Sent, but the previous stage's report could not be added to it: only that is left to do.
  const [sent, setSent] = useState<{ job: Inspection; notice: string } | null>(null);
  const [prior, setPrior] = useState<boolean | null>(null);
  const [way, setWay] = useState<"upload" | "find">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [query, setQuery] = useState("");
  const [uploaded, setUploaded] = useState<OriginalSummary[] | null>(null);
  const [picked, setPicked] = useState<PriorChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stageReportRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  const dilapidation = typeId === "dilapidation";
  const post = dilapidation && prior === true;
  // Whether it is a post-dilapidation is asked first; everything else is a job for an inspector.
  const forInspector = !dilapidation || prior === false;
  const withReport = takesPreviousReport(kind);
  const { inspectors, error: inspectorsError } = useInspectorChoices();
  const prefix = useJobPrefix(typeId, propertyId);
  const stage = typeId === "construction_stage" ? stageId : "";
  const { check, recheck } = useNumberCheck({ jobNo: post ? jobNo : writtenJobNo(jobNo, prefix), ...(stage ? { stageId: stage, address: details.address } : {}) });
  const [reason, setReason] = useState("");
  // Somebody else has to approve it first: the job is then asked for, and sent the moment it is approved.
  const asks = forInspector && !!check?.needsApproval;
  const changeKind = (change: Partial<OfficeKind>) => { setKind((k) => ({ ...k, ...change })); setError(null); };
  const put = (change: Partial<typeof details>) => { setDetails((d) => ({ ...d, ...change })); setError(null); };

  // Reports uploaded before are asked for once somebody looks for one.
  const finding = post && way === "find";
  useEffect(() => {
    if (!finding || uploaded) return;
    let live = true;
    postDilapApi.list().then((rows) => live && setUploaded(rows), () => live && setUploaded([]));
    return () => { live = false; };
  }, [finding, uploaded]);
  const found = useMemo(() => priorChoices(inspections, uploaded ?? [], query), [inspections, uploaded, query]);
  /** The one that was chosen is of another type of property: the same number or address can have several. */
  const otherType = propertyId ? otherTypeOfChoice(picked, propertyTitle(propertyId)) : null;

  const go = async () => {
    if (busy) return;
    const problem = newInspectionProblem({ propertyId, jobNo, way, file, picked });
    if (problem) return setError(problem);
    const job = { jobNo: jobNo.trim(), propertyType: propertyTitle(propertyId) };
    setBusy(true);
    setError(null);
    try {
      const made = way === "upload" ? await postDilapApi.upload(file!, job)
        : picked!.kind === "inspection" ? await bringInInspection(picked!.id, job, getUser)
        : await postDilapApi.fromReport(picked!.id, job);
      void reloadPreparing();
      navigate(priorReportPath(made.id), { state: { back: here.pathname + here.search } });
    } catch (e) {
      setError((e as Error).message || "That did not work.");
      setBusy(false);
    }
  };

  /** The previous stage's report, for the job that was just sent; its own page then opens, where it is checked. */
  const addReport = async (job: Inspection, notice: string) => {
    try {
      const report = await previousStageApi.create(stageId as PreviousStageTarget, stageReport, "", job.id);
      navigate(`/admin/previous-stage/${report.id}`, { state: { notice: `${notice} Check what was read from the previous stage's report below: the inspector gets it once it is marked as checked.` } });
    } catch (e) {
      setSent({ job, notice });
      setError((e as Error).message || "The report could not be uploaded.");
      setBusy(false);
    }
  };
  const send = async () => {
    if (busy) return;
    const problem = officeJobProblem(kind, { ...details, jobNo }, prefix) ?? halfDateProblem(dateRef.current) ?? (withReport && stageReport ? stageReportProblem(stageReport) : null);
    if (problem) return setError(problem);
    const who = inspectors?.find((i) => i.id === details.inspectorId);
    setBusy(true);
    setError(null);
    try {
      const wanted = { ...kind, stageId: stage, ...details, jobNo };
      if (asks) {
        const asked = await jobNumbersApi.ask({ kind: "new", job: wanted }, reason);
        onSent(`An admin is asked to approve job number ${asked.jobNo}. The job goes to ${asked.inspector} as soon as it is approved.${withReport && stageReport ? " Then add the previous stage's report under Previous stage report." : ""}`);
        return onClose();
      }
      const job = await createOfficeJob(wanted);
      const notice = `${job.jobNo} was sent to ${who ? inspectorName(who) : "the inspector"}. They find it under Unfinished inspections on the phone, and in My Inspections on the website.`;
      if (withReport && stageReport) return await addReport(job, notice);
      onSent(notice);
      onClose();
    } catch (e) {
      setError(numberProblem(e, recheck));
      setBusy(false);
      if ((e as { code?: string }).code === "ALREADY_SENT") void refresh().catch(() => undefined); // it is in the list, if it was not yet
    }
  };
  const tryReportAgain = async () => {
    if (busy || !sent) return;
    const problem = stageReport ? stageReportProblem(stageReport) : "Choose the previous stage's report.";
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    await addReport(sent.job, sent.notice);
  };
  const finish = () => { if (sent) onSent(sent.notice); onClose(); };

  const chooseReport = (
    <>
      <span data-stage-report-name="" style={{ marginRight: "8px", wordBreak: "break-word" }}>{stageReport?.name}</span>
      <button type="button" data-stage-report-choose="" disabled={busy} onClick={() => stageReportRef.current?.click()} style={link}>{stageReport ? "Choose another file" : "Choose file"}</button>
      {stageReport && !sent && <button type="button" data-stage-report-remove="" disabled={busy} onClick={() => { setStageReport(null); setError(null); }} style={{ ...link, color: "#64748b", marginLeft: "10px" }}>Remove</button>}
    </>
  );
  const reportInput = (
    <input ref={stageReportRef} data-stage-report-input="" type="file" accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setStageReport(f); setError(stageReportProblem(f)); } }} />
  );

  if (sent) return (
    <Dialog
      name="new-inspection"
      icon={<ClipboardPlus size={18} color="#1d4ed8" />}
      title="New inspection"
      busy={busy}
      keep
      onClose={finish}
      buttons={
        <>
          <button type="button" data-sent-close="" disabled={busy} onClick={finish} style={plainButton}>Leave it out</button>
          <button type="button" data-sent-again="" disabled={busy} onClick={() => void tryReportAgain()} style={actionButton(!busy)}>{busy ? "Uploading…" : "Upload it again"}</button>
        </>
      }
    >
      <Note data-new-sent="">{sent.notice}</Note>
      <span style={{ lineHeight: 1.5 }}>The previous stage’s report was not added to it. Try again, or leave it out: it can also be added later under Previous stage report.</span>
      <div>{chooseReport}</div>
      {error && <Problem>{error}</Problem>}
      {reportInput}
    </Dialog>
  );

  const answer = (yes: boolean) => (
    <button
      type="button"
      data-prior={yes ? "yes" : "no"}
      aria-pressed={prior === yes}
      disabled={busy}
      onClick={() => { setPrior(yes); setError(null); }}
      style={{ flex: 1, padding: "9px 0", borderRadius: "8px", fontSize: "13px", fontWeight: 700, cursor: "pointer", border: `1.5px solid ${prior === yes ? "#2563eb" : "#d1d5db"}`, background: prior === yes ? "#2563eb" : "white", color: prior === yes ? "white" : "#374151" }}
    >
      {yes ? "Yes" : "No"}
    </button>
  );

  return (
    <Dialog
      name="new-inspection"
      icon={<ClipboardPlus size={18} color="#1d4ed8" />}
      title="New inspection"
      busy={busy}
      keep={!!jobNo || !!file || !!picked || !!stageReport || !!details.client || !!details.address}
      onClose={onClose}
      buttons={
        <>
          <button type="button" disabled={busy} onClick={onClose} style={plainButton}>Cancel</button>
          {forInspector ? (
            <button type="button" data-new-inspection-go="" disabled={busy} onClick={() => void send()} style={actionButton(!busy)}>{busy ? "Sending…" : asks ? "Ask for approval" : "Send to inspector"}</button>
          ) : (
            <button type="button" data-new-inspection-go="" disabled={!post || busy} onClick={() => void go()} style={actionButton(post && !busy)}>
              {!post || way === "find" ? (busy ? "Preparing…" : "Continue") : busy ? "Uploading…" : "Upload and continue"}
            </button>
          )}
        </>
      }
    >
      <KindFields value={kind} disabled={busy} onChange={changeKind} />

      <div style={{ display: "flex", gap: "12px" }}>
        {typeId === "construction_stage" && (
          <div style={{ flex: 1, minWidth: 0 }}>
            <StageField value={stageId} disabled={busy} onChange={(v) => changeKind({ stageId: v })} />
          </div>
        )}
        <div style={{ flex: "0 0 calc(50% - 6px)", minWidth: 0 }}>
          <JobNumberField value={jobNo} prefix={forInspector ? prefix : undefined} disabled={busy} onChange={(v) => { setJobNo(v); setError(null); }} />
        </div>
      </div>
      <NumberUsedNote
        check={check}
        disabled={busy}
        later={post ? "You ask for that on the next page." : undefined}
        onCopy={forInspector ? (from) => put({ client: from.client, address: from.address }) : undefined}
      >
        {asks && <NumberReason value={reason} disabled={busy} onChange={setReason} />}
      </NumberUsedNote>

      {dilapidation && (
        <>
          <div role="group" aria-label="Is there a prior inspection of this property?" style={{ display: "flex", flexDirection: "column", gap: "10px", padding: "12px", borderRadius: "10px", border: "1px solid #e2e8f0", background: "#f8fafc" }}>
            <span style={{ fontSize: "14px", fontWeight: 700, color: "#1a2a4a" }}>Is there a prior inspection of this property?</span>
            <div style={{ display: "flex", gap: "10px" }}>{answer(false)}{answer(true)}</div>
            {post && (
              <>
                <Choice name="prior" value="upload" checked={way === "upload"} disabled={busy} onChoose={() => { setWay("upload"); setError(null); }} title="Upload the prior report (PDF)">
                  {file && <span data-prior-file="" style={{ marginRight: "8px", wordBreak: "break-word" }}>{file.name}</span>}
                  <button type="button" data-prior-choose="" disabled={busy} onClick={() => { setWay("upload"); fileRef.current?.click(); }} style={link}>{file ? "Choose another file" : "Choose file"}</button>
                </Choice>
                <Choice name="prior" value="find" checked={way === "find"} disabled={busy} onChoose={() => { setWay("find"); setError(null); }} title="It was done in this app, or uploaded before">
                  Find it by job number or address.
                  {way === "find" && (
                    <span style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "8px" }}>
                      <input data-prior-search="" autoFocus value={query} disabled={busy} placeholder="Job number or address" onChange={(e) => { setQuery(e.target.value); setPicked(null); setError(null); }} style={{ ...input, background: "white" }} />
                      {found.slice(0, SHOWN).map((c) => {
                        const on = picked?.id === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            data-prior-choice={c.kind}
                            aria-pressed={on}
                            disabled={busy}
                            onClick={() => { setPicked(c); setError(null); if (!propertyId && c.propertyType) changeKind({ propertyId: propertyIdFromTitle(c.propertyType) }); }}
                            style={{ textAlign: "left", padding: "8px 10px", borderRadius: "8px", border: `1.5px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#dbeafe" : "white", cursor: "pointer", fontSize: "13px", color: "#1a2a4a", lineHeight: 1.45 }}
                          >
                            <b>{c.jobNo || "No job number"}</b>{c.address ? ` · ${c.address}` : ""}
                            <span style={{ display: "block", fontSize: "12px", color: "#64748b" }}>{c.detail}</span>
                          </button>
                        );
                      })}
                      {found.length > SHOWN && <span style={{ fontSize: "12px", color: "#64748b" }}>{found.length - SHOWN} more. Type more of the job number or address.</span>}
                      {query.trim().length > 1 && found.length === 0 && (
                        <span data-prior-none="" style={{ fontSize: "12px", color: "#64748b" }}>{uploaded ? "Nothing found. It must be a dilapidation that was sent for review, or a report uploaded before." : "Looking…"}</span>
                      )}
                    </span>
                  )}
                </Choice>
              </>
            )}
          </div>
          {finding && otherType && (
            <Note tone="warning" data-prior-other-type="">
              The prior inspection you chose is of {otherType.of}, but the new inspection is of {typeInWords(propertyTitle(propertyId))}. The inspector goes through the parts of the prior report.{" "}
              {otherType.type && <button type="button" data-prior-use-type="" disabled={busy} onClick={() => changeKind({ propertyId: propertyIdFromTitle(otherType.type) })} style={link}>Change it to {otherType.type}</button>}
            </Note>
          )}
          {post && <Note>The report is broken into its sections, paragraphs and photos. You check them on the next page.</Note>}
        </>
      )}

      {forInspector && (
        <>
          <JobDetailsFields value={{ ...details, jobNo }} inspectors={inspectors} disabled={busy} dateRef={dateRef} onChange={put} />
          {withReport && (
            <div data-stage-report="" style={{ padding: "10px 12px", borderRadius: "8px", border: "1.5px solid #e2e8f0", lineHeight: 1.5 }}>
              <span style={{ display: "block", fontWeight: 700, color: "#1a2a4a" }}>Report of the stage before {CONSTRUCTION_STAGE_BY_ID[stageId]?.title} (Word or PDF, optional)</span>
              <span style={{ display: "block", color: "#475569", marginBottom: "4px" }}>Its defects are listed for the inspector to check again. You look over them on the next page first.</span>
              {chooseReport}
            </div>
          )}
        </>
      )}
      {(error ?? (forInspector ? inspectorsError : null)) && <Problem>{error ?? inspectorsError}</Problem>}
      {reportInput}
      <input ref={fileRef} data-prior-input="" type="file" accept="application/pdf,.pdf" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setFile(f); setError(priorFileProblem(f)); } }} />
    </Dialog>
  );
}
