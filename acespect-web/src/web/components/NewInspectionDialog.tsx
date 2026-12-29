import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ClipboardPlus } from "lucide-react";
import { INSPECTION_TYPES, PROPERTY_TYPES, propertyTitle } from "../constants/inspectionData";
import { useAppData } from "../data";
import { postDilapApi, type OriginalSummary } from "../postDilapApi";
import { newInspectionProblem, priorChoices, priorFileProblem, priorReportPath, type PriorChoice } from "../preparing";
import { actionButton, Choice, Dialog, Field, input, Note, plainButton, Problem } from "./Dialog";

/** How many of the inspections found are listed; more of the job number or address narrows them down. */
const SHOWN = 5;
const link: React.CSSProperties = { border: "none", background: "transparent", padding: 0, color: "#2563eb", fontSize: "13px", fontWeight: 600, cursor: "pointer" };

/**
 * "New inspection" on the admin's Inspections page. Inspections are started by their inspector on the phone; only a dilapidation with a prior
 * inspection -- a post-dilapidation -- is prepared here first: its prior report is uploaded, or found in the app, and then checked on its
 * own page (PriorReportPage.tsx), from which it is sent to an inspector.
 */
export function NewInspectionDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const here = useLocation();
  const { inspections, reloadPreparing } = useAppData();
  const [typeId, setTypeId] = useState("dilapidation");
  const [propertyId, setPropertyId] = useState("");
  const [jobNo, setJobNo] = useState("");
  const [prior, setPrior] = useState<boolean | null>(null);
  const [way, setWay] = useState<"upload" | "find">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [query, setQuery] = useState("");
  const [uploaded, setUploaded] = useState<OriginalSummary[] | null>(null);
  const [picked, setPicked] = useState<PriorChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const type = INSPECTION_TYPES.find((t) => t.id === typeId)!;
  const dilapidation = typeId === "dilapidation";
  const post = dilapidation && prior === true;

  // Reports uploaded before are asked for once somebody looks for one.
  const finding = post && way === "find";
  useEffect(() => {
    if (!finding || uploaded) return;
    let live = true;
    postDilapApi.list().then((rows) => live && setUploaded(rows), () => live && setUploaded([]));
    return () => { live = false; };
  }, [finding, uploaded]);
  const found = useMemo(() => priorChoices(inspections, uploaded ?? [], query), [inspections, uploaded, query]);

  const go = async () => {
    if (busy) return;
    const problem = newInspectionProblem({ propertyId, jobNo, way, file, picked });
    if (problem) return setError(problem);
    const job = { jobNo: jobNo.trim(), propertyType: propertyTitle(propertyId) };
    setBusy(true);
    setError(null);
    try {
      const made = way === "upload" ? await postDilapApi.upload(file!, job)
        : picked!.kind === "inspection" ? await postDilapApi.fromInspection(picked!.id, job)
        : await postDilapApi.fromReport(picked!.id, job);
      void reloadPreparing();
      navigate(priorReportPath(made.id), { state: { back: here.pathname + here.search } });
    } catch (e) {
      setError((e as Error).message || "That did not work.");
      setBusy(false);
    }
  };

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
      keep={!!jobNo || !!file || !!picked}
      onClose={onClose}
      buttons={dilapidation && prior !== false ? (
        <>
          <button type="button" disabled={busy} onClick={onClose} style={plainButton}>Cancel</button>
          <button type="button" data-new-inspection-go="" disabled={!post || busy} onClick={() => void go()} style={actionButton(post && !busy)}>
            {way === "find" ? (busy ? "Preparing…" : "Continue") : busy ? "Uploading…" : "Upload and continue"}
          </button>
        </>
      ) : <button type="button" onClick={onClose} style={plainButton}>Close</button>}
    >
      <div style={{ display: "flex", gap: "12px" }}>
        <div style={{ flex: 1 }}>
          <Field label="Inspection type">
            <select data-new-type="" value={typeId} disabled={busy} onChange={(e) => { setTypeId(e.target.value); setError(null); }} style={input}>
              {INSPECTION_TYPES.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ flex: 1 }}>
          {dilapidation && (
            <Field label="Property type">
              <select data-new-property="" value={propertyId} disabled={busy} onChange={(e) => { setPropertyId(e.target.value); setError(null); }} style={input}>
                <option value="">Choose…</option>
                {PROPERTY_TYPES.filter((p) => type.applicableProperties.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
            </Field>
          )}
        </div>
      </div>

      {!dilapidation && (
        <Note data-new-on-phone="">
          The inspector starts {/^[aeiou]/i.test(type.title) ? "an" : "a"} {type.title} inspection on the phone. There is nothing to prepare here.
          {typeId === "construction_stage" && <> A report of the previous stage is added under <Link to="/admin/previous-stage" style={{ color: "#2563eb", fontWeight: 600 }}>Previous stage report</Link>.</>}
        </Note>
      )}

      {dilapidation && (
        <>
          <div style={{ width: "calc(50% - 6px)" }}>
            <Field label="Job number">
              <input data-new-job="" value={jobNo} disabled={busy} maxLength={100} placeholder="e.g. V261204" onChange={(e) => { setJobNo(e.target.value); setError(null); }} style={input} />
            </Field>
          </div>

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
                            onClick={() => { setPicked(c); setError(null); }}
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
            {prior === false && (
              <span data-new-first="" style={{ color: "#475569", lineHeight: 1.5 }}>
                Then it is a first dilapidation, and there is nothing to upload. The inspector starts it on the phone.
              </span>
            )}
          </div>
          {post && <Note>The report is broken into its sections, paragraphs and photos. You check them on the next page.</Note>}
        </>
      )}
      {error && <Problem>{error}</Problem>}
      <input ref={fileRef} data-prior-input="" type="file" accept="application/pdf,.pdf" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setFile(f); setError(priorFileProblem(f)); } }} />
    </Dialog>
  );
}
