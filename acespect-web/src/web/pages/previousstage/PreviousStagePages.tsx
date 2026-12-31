import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { ArrowDown, ArrowUp, ExternalLink, FileUp, Merge, Scissors, Trash2 } from "lucide-react";
import { resolveMediaUrl } from "../../api";
import { PageShell, StatusBadge, TableCard } from "../../components/WebLayout";
import { ErrorNote, Field, Modal, btnDanger, btnGhost, btnLink, btnPrimary, cell, sub } from "../../components/QcUi";
import { inputStyle } from "../../components/SpecForm";
import { dialog } from "../../components/dialogs";
import { previousStageApi, type PreviousStageReportFull, type PreviousStageSummary } from "../../previousStageApi";
import {
  PREVIOUS_STAGE_TARGETS,
  PREVIOUS_STAGE_TARGET_LABELS,
  type ClientIssue,
  type PrevItem,
  type PrevPhoto,
  type PrevSource,
  type PreviousStageStatus,
  type PreviousStageTarget,
} from "../../previousStage/types";

/**
 * Construction Stage → Previous stage report (office side, ADMIN ONLY; reviewers see the inspector's answers on the review page).
 *  1. Upload the FINAL report of the previous stage (Word or PDF) for the stage it is for (the NEXT one), and paste the client's issues.
 *  2. The server reads the defects (with photos), the site notes and the still-open items the report carried; the office checks and
 *     corrects them here (edit, split, join, delete, add, reorder, move photos) and marks them checked.
 *  3. The first inspection of that stage to open Previous Defects is offered them (the inspector confirms the address) and linked to them.
 */

const STATUS: Record<PreviousStageStatus, { label: string; color: string; bg: string }> = {
  processing: { label: "Reading…", color: "#2563eb", bg: "#eff6ff" },
  failed: { label: "Could not read", color: "#b91c1c", bg: "#fef2f2" },
  draft: { label: "To check", color: "#b45309", bg: "#fffbeb" },
  checked: { label: "Checked", color: "#15803d", bg: "#f0fdf4" },
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Admin only (the server refuses everyone else): the page lives under /admin. */
const usePrefix = () => "/admin";
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const box: React.CSSProperties = { background: "white", border: "1px solid #e5e7eb", borderRadius: 12, padding: 16 };
const boxTitle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: "#64748b", letterSpacing: 0.4, textTransform: "uppercase", marginBottom: 8 };
const smallBtn: React.CSSProperties = { ...btnGhost, padding: "4px 8px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 };
const ACCEPT = ".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// ───────────────────────────── List ─────────────────────────────

export function PreviousStageReports() {
  const prefix = usePrefix();
  const [rows, setRows] = useState<PreviousStageSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    previousStageApi.list().then(setRows).catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  // While a report is being read, look again every few seconds.
  useEffect(() => {
    if (!rows?.some((r) => r.status === "processing")) return;
    const t = setTimeout(load, 4000);
    return () => clearTimeout(t);
  }, [rows, load]);

  return (
    <PageShell
      title="Previous stage report"
      subtitle="Construction Stage: upload the previous stage's final report and the client's issues for the next stage. Once checked, they load on the phone when the inspector opens Previous Defects."
      actions={
        <button style={{ ...btnPrimary, display: "flex", alignItems: "center", gap: 6 }} onClick={() => setAdding(true)}>
          <FileUp size={14} /> Add previous stage details
        </button>
      }
    >
      <ErrorNote message={error} />
      {!rows && !error && <p style={sub}>Loading…</p>}
      {rows && rows.length === 0 && <p style={{ fontSize: 13, color: "#64748b" }}>Nothing uploaded yet.</p>}
      {rows && rows.length > 0 && (
        <TableCard headers={["For stage", "Previous report", "Property", "Items", "Status", "Linked to", ""]}>
          {rows.map((r) => (
            <tr key={r.id} style={{ borderTop: "1px solid #f1f5f9" }}>
              <td style={{ ...cell, fontWeight: 700 }}>{PREVIOUS_STAGE_TARGET_LABELS[r.target] ?? r.target}</td>
              <td style={cell}>
                <div>{[r.source.ref, r.source.stage].filter(Boolean).join(" ") || "—"}</div>
                <div style={sub}>{r.fileName ?? "Client issues only"}{r.source.dateText ? ` · ${r.source.dateText}` : ""}</div>
              </td>
              <td style={cell}>{r.source.address || "—"}</td>
              <td style={cell}>{r.status === "processing" ? "…" : `${r.defectCount} defects · ${r.noteCount} notes · ${r.clientIssueCount} client issues`}</td>
              <td style={cell}>
                <StatusBadge {...STATUS[r.status]} />
                {r.message && <div style={{ ...sub, color: r.status === "failed" ? "#b91c1c" : "#94a3b8", maxWidth: 260, marginTop: 4 }}>{r.message}</div>}
              </td>
              <td style={cell}>
                {r.linkedInspectionId ? (
                  <>
                    <div>{r.linkedJob?.jobNo ?? "An inspection on a phone"}</div>
                    <div style={sub}>{[r.linkedJob?.inspector, r.linkedJob?.address].filter(Boolean).join(" · ")}</div>
                  </>
                ) : (
                  <span style={sub}>{r.status === "checked" ? "Waiting for the inspection" : "—"}</span>
                )}
              </td>
              <td style={{ ...cell, textAlign: "right" }}>
                {r.status !== "processing" && (
                  <Link to={`${prefix}/previous-stage/${r.id}`} style={{ ...btnLink, textDecoration: "none" }}>{r.status === "draft" || r.status === "failed" ? "Check" : "Open"}</Link>
                )}
              </td>
            </tr>
          ))}
        </TableCard>
      )}
      {adding && <AddDialog onClose={() => setAdding(false)} onAdded={() => { setAdding(false); load(); }} />}
    </PageShell>
  );
}

function AddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [target, setTarget] = useState<PreviousStageTarget | "">("");
  const [file, setFile] = useState<File | null>(null);
  const [clientText, setClientText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const prePour = target === "pre_pour";
  const submit = async () => {
    if (!target) { setError("Choose the construction stage this is for."); return; }
    if (!file && !clientText.trim()) { setError(prePour ? "Paste the client's issues." : "Choose the previous stage's report, or paste the client's issues."); return; }
    setBusy(true);
    setError(null);
    try {
      await previousStageApi.create(target, prePour ? null : file, clientText);
      onAdded();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Add previous stage details"
      onClose={onClose}
      width={640}
      footer={
        <>
          <button style={btnGhost} onClick={onClose} disabled={busy}>Cancel</button>
          <button style={btnPrimary} onClick={submit} disabled={busy}>{busy ? "Uploading…" : "Submit"}</button>
        </>
      }
    >
      <ErrorNote message={error} />
      <Field label="The construction stage this is for (the NEXT stage)" required>
        <select style={inputStyle} value={target} onChange={(e) => setTarget(e.target.value as PreviousStageTarget)}>
          <option value="">Choose…</option>
          {PREVIOUS_STAGE_TARGETS.map((t) => <option key={t} value={t}>{PREVIOUS_STAGE_TARGET_LABELS[t]}</option>)}
        </select>
      </Field>
      <p style={{ ...sub, margin: "-4px 0 12px" }}>For example, a Frame report is uploaded for Lock-up.</p>
      {!prePour && (
        <Field label="The previous stage's FINAL report (Word .docx or PDF)">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button style={btnGhost} onClick={() => fileRef.current?.click()}>{file ? "Choose another file" : "Choose file"}</button>
            <span style={{ fontSize: 12, color: "#374151" }}>{file?.name ?? "No file chosen"}</span>
            <input ref={fileRef} type="file" accept={ACCEPT} style={{ display: "none" }} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
        </Field>
      )}
      <Field label="The client's issues (paste their email or text)">
        <textarea style={{ ...inputStyle, minHeight: 140, fontFamily: "inherit" }} value={clientText} onChange={(e) => setClientText(e.target.value)} placeholder={"1. The garage slab looks uneven near the door.\n2. …"} />
      </Field>
      <p style={sub}>The issues are split into points (numbered lines, bullets, line breaks); you can change the split on the next screen.</p>
    </Modal>
  );
}

// ───────────────────────────── Check ─────────────────────────────

type Edit = { target: PreviousStageTarget; source: PrevSource; defects: PrevItem[]; notes: PrevItem[]; clientText: string; clientIssues: ClientIssue[] };

export function PreviousStageReport() {
  const { id = "" } = useParams();
  const prefix = usePrefix();
  const navigate = useNavigate();
  // Uploaded with "New inspection": that the job was sent, and what is left to do here.
  const told = (useLocation().state as { notice?: string } | null)?.notice;
  const [report, setReport] = useState<PreviousStageReportFull | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<PrevPhoto | null>(null);

  const take = (r: PreviousStageReportFull) => {
    setReport(r);
    setEdit({ target: r.target, source: r.source, defects: r.defects, notes: r.notes, clientText: r.clientText, clientIssues: r.clientIssues });
    setDirty(false);
  };
  const load = useCallback(() => {
    previousStageApi.get(id).then(take).catch((e) => setError(errText(e)));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => {
    if (report?.status !== "processing") return;
    const t = setTimeout(load, 4000);
    return () => clearTimeout(t);
  }, [report, load]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (patch: Partial<Edit>) => {
    setEdit((e) => (e ? { ...e, ...patch } : e));
    setDirty(true);
  };

  const save = async (checked?: boolean) => {
    if (!edit || !report) return;
    // Changing what an inspector is already answering: say so first.
    if (dirty && report.linkedInspectionId && report.status === "checked") {
      const ok = await dialog.confirm(
        report.inspectorStarted
          ? "The inspector has already started answering these items. Their phone will show \"Updated by the office\" and the changed list; answers to items you removed are dropped. Save the changes?"
          : "These details are already linked to an inspection. The inspector's phone will show \"Updated by the office\". Save the changes?",
        { okLabel: "Save changes" },
      );
      if (!ok) return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = dirty ? { ...edit, ...(edit.target === report.target ? { target: undefined } : {}) } : {};
      take(await previousStageApi.update(id, { ...body, ...(checked !== undefined ? { checked } : {}) }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const resplit = async () => {
    if (!edit) return;
    if (edit.clientIssues.length && !(await dialog.confirm("Split the pasted text again? The points below are replaced.", { okLabel: "Split again" }))) return;
    try {
      change({ clientIssues: await previousStageApi.split(edit.clientText) });
    } catch (e) {
      setError(errText(e));
    }
  };

  const unlink = async () => {
    if (!(await dialog.confirm("Unlink these details from the inspection? They will be offered to the next inspection of this stage instead (not this one again).", { okLabel: "Unlink" }))) return;
    try {
      take(await previousStageApi.unlink(id));
    } catch (e) {
      setError(errText(e));
    }
  };

  const remove = async () => {
    if (!(await dialog.confirm(report?.linkedInspectionId ? "Delete these previous stage details? They are linked to an inspection: the inspector's phone keeps its copy, but nothing new reaches it." : "Delete these previous stage details?", { danger: true, okLabel: "Delete" }))) return;
    try {
      await previousStageApi.remove(id);
      navigate(`${prefix}/previous-stage`);
    } catch (e) {
      setError(errText(e));
    }
  };

  if (error && !report) return <PageShell title="Previous stage report"><ErrorNote message={error} /></PageShell>;
  if (!report || !edit) return <PageShell title="Previous stage report"><p style={sub}>Loading…</p></PageShell>;
  const checked = report.status === "checked";
  const left = [report.readInfo.closedCarried ? `${report.readInfo.closedCarried} carried item${report.readInfo.closedCarried === 1 ? "" : "s"} the report closed ("Checked and okay")` : "", report.readInfo.standardNotes ? `${report.readInfo.standardNotes} standard note${report.readInfo.standardNotes === 1 ? "" : "s"}` : ""].filter(Boolean);

  return (
    <PageShell
      title={`Previous stage details for ${PREVIOUS_STAGE_TARGET_LABELS[edit.target]}`}
      subtitle={`${edit.defects.length} defects · ${edit.notes.length} notes · ${edit.clientIssues.length} client issues`}
      actions={
        <>
          <Link to={`${prefix}/previous-stage`} style={{ ...btnGhost, textDecoration: "none" }}>All</Link>
          {report.fileUrl && (
            <a href={resolveMediaUrl(report.fileUrl)} target="_blank" rel="noreferrer" style={{ ...btnGhost, textDecoration: "none", display: "flex", alignItems: "center", gap: 6 }}>
              <ExternalLink size={13} /> Uploaded report
            </a>
          )}
          <button style={btnGhost} disabled={!dirty || saving} onClick={() => save()}>{saving ? "Saving…" : dirty ? "Save changes" : "Saved"}</button>
          {checked ? (
            !report.linkedInspectionId && <button style={btnGhost} disabled={saving} onClick={() => save(false)}>Mark as not checked</button>
          ) : (
            <button style={btnPrimary} disabled={saving || report.status === "processing"} onClick={() => save(true)}>Save and mark as checked</button>
          )}
        </>
      }
    >
      <ErrorNote message={error} />
      {told && !checked && <p data-stage-notice="" role="status" style={{ fontSize: 13, lineHeight: 1.5, color: "#166534", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 8, padding: "10px 14px", margin: "0 0 12px" }}>{told}</p>}
      {report.status === "processing" && <p style={sub}>Reading the report…</p>}
      {report.message && <p style={{ fontSize: 12, color: report.status === "failed" ? "#b91c1c" : "#b45309", margin: "0 0 12px" }}>{report.message}</p>}
      {checked && (
        <p style={{ fontSize: 12, color: "#15803d", margin: "0 0 12px" }}>
          Checked{report.checkedAt ? ` on ${new Date(report.checkedAt).toLocaleDateString("en-AU")}` : ""}.{" "}
          {report.linkedInspectionId ? "Changes you save now reach the inspector's phone as \"Updated by the office\"." : "It loads on the phone of the first inspector of this stage who confirms the address."}
        </p>
      )}
      {left.length > 0 && <p style={{ ...sub, margin: "0 0 12px" }}>Left out when the report was read: {left.join(" and ")}. Add any back by hand if needed.</p>}

      <div style={{ ...box, marginBottom: 16 }}>
        <div style={boxTitle}>The previous report</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
          <Field label="For stage">
            <select style={inputStyle} value={edit.target} disabled={!!report.linkedInspectionId} onChange={(e) => change({ target: e.target.value as PreviousStageTarget })}>
              {PREVIOUS_STAGE_TARGETS.map((t) => <option key={t} value={t}>{PREVIOUS_STAGE_TARGET_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Report reference"><input style={inputStyle} value={edit.source.ref ?? ""} onChange={(e) => change({ source: { ...edit.source, ref: e.target.value } })} placeholder="V230412" /></Field>
          <Field label="Its stage"><input style={inputStyle} value={edit.source.stage ?? ""} onChange={(e) => change({ source: { ...edit.source, stage: e.target.value } })} placeholder="Frame" /></Field>
          <Field label="Dated"><input style={inputStyle} value={edit.source.dateText ?? ""} onChange={(e) => change({ source: { ...edit.source, dateText: e.target.value } })} placeholder="19 October 2026" /></Field>
          <div style={{ gridColumn: "span 2" }}>
            <Field label="Property (the inspector is asked to confirm it)"><input style={inputStyle} value={edit.source.address ?? ""} onChange={(e) => change({ source: { ...edit.source, address: e.target.value } })} /></Field>
          </div>
        </div>
        <p style={{ ...sub, margin: "4px 0 0" }}>
          The report prints: "Houspect Report {edit.source.ref || "…"} {edit.source.stage || "…"}, dated {edit.source.dateText || "…"}. Updates in bold."
        </p>
        {report.linkedInspectionId && (
          <div style={{ marginTop: 12, fontSize: 12, color: "#374151" }}>
            Linked to <strong>{report.linkedJob?.jobNo ?? "an inspection not yet saved to the server"}</strong>
            {report.linkedJob?.inspector ? ` · ${report.linkedJob.inspector}` : ""}{report.linkedJob?.address ? ` · ${report.linkedJob.address}` : ""}
            {report.linkedAt ? ` · since ${new Date(report.linkedAt).toLocaleDateString("en-AU")}` : ""}
            {report.inspectorStarted ? " · the inspector has started answering" : ""}
            {" "}<button style={btnLink} onClick={unlink}>Unlink (wrong job)</button>
          </div>
        )}
      </div>

      <ItemList title="Items identified at previous inspection (defects)" kind="defect" items={edit.defects} other={edit.notes} onChange={(defects, notes) => change({ defects, ...(notes ? { notes } : {}) })} onView={setViewer} />
      <ItemList title="Notes from previous inspection" kind="note" items={edit.notes} other={edit.defects} onChange={(notes, defects) => change({ notes, ...(defects ? { defects } : {}) })} onView={setViewer} />

      <div style={{ ...box, marginBottom: 16 }}>
        <div style={boxTitle}>Client's issues</div>
        <Field label="What the client sent (pasted)">
          <textarea style={{ ...inputStyle, minHeight: 100, fontFamily: "inherit" }} value={edit.clientText} onChange={(e) => change({ clientText: e.target.value })} />
        </Field>
        <button style={smallBtn} onClick={resplit} disabled={!edit.clientText.trim()}>Split again into points</button>
        <PointList points={edit.clientIssues} onChange={(clientIssues) => change({ clientIssues })} />
      </div>

      <button style={{ ...btnDanger, marginTop: 4 }} onClick={remove}>Delete these previous stage details</button>

      {viewer && (
        <Modal title="Photo from the report" onClose={() => setViewer(null)} width={900}>
          <img src={resolveMediaUrl(viewer.url)} alt="" style={{ width: "100%", borderRadius: 8 }} />
        </Modal>
      )}
    </PageShell>
  );
}

/** Defects or notes: edit, split at the cursor, join with the next, delete, add, reorder, and move photos (also to the other list's items). */
function ItemList({ title, kind, items, other, onChange, onView }: {
  title: string;
  kind: "defect" | "note";
  items: PrevItem[];
  other: PrevItem[];
  onChange: (items: PrevItem[], other?: PrevItem[]) => void;
  onView: (p: PrevPhoto) => void;
}) {
  const cursor = useRef<Record<string, number>>({});
  const set = (f: (all: PrevItem[]) => void) => {
    const all = structuredClone(items);
    f(all);
    onChange(all);
  };
  const move = (from: number, photo: number, to: string) => {
    const mine = structuredClone(items);
    const theirs = structuredClone(other);
    const [p] = mine[from]!.photos.splice(photo, 1);
    if (!p) return;
    const [list, at] = to.split(":");
    if (list === "same") mine[Number(at)]?.photos.push(p);
    else if (list === "other") theirs[Number(at)]?.photos.push(p);
    onChange(mine, list === "other" ? theirs : undefined);
  };
  const otherLabel = kind === "defect" ? "Note" : "Defect";
  return (
    <div style={{ ...box, marginBottom: 16 }}>
      <div style={boxTitle}>{title}</div>
      {items.length === 0 && <p style={sub}>None.</p>}
      {items.map((it, i) => (
        <div key={it.id} style={{ borderTop: i ? "1px solid #f1f5f9" : undefined, padding: "10px 0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
            <strong style={{ fontSize: 13, color: "#1a2a4a", minWidth: 26 }}>{kind === "defect" ? `${i + 1}.` : "•"}</strong>
            <span style={{ fontSize: 11, color: it.from === "carried" ? "#7c3aed" : "#64748b" }}>
              {it.from === "carried" ? "Carried from an earlier stage" : "From the report"}
              {it.originalNo ? ` · printed as No ${it.originalNo}` : ""}
            </span>
            <span style={{ flex: 1 }} />
            <button style={smallBtn} disabled={i === 0} title="Move up" onClick={() => set((a) => { [a[i - 1], a[i]] = [a[i]!, a[i - 1]!]; })}><ArrowUp size={12} /></button>
            <button style={smallBtn} disabled={i === items.length - 1} title="Move down" onClick={() => set((a) => { [a[i + 1], a[i]] = [a[i]!, a[i + 1]!]; })}><ArrowDown size={12} /></button>
            <button style={smallBtn} title="Split in two where the cursor is" onClick={() => set((a) => {
              const at = cursor.current[it.id] ?? -1;
              const t = a[i]!.text;
              if (at <= 0 || at >= t.length) return;
              a.splice(i + 1, 0, { ...a[i]!, id: newId(), originalNo: undefined, priorUpdate: undefined, text: t.slice(at).trim(), photos: [] });
              a[i]!.text = t.slice(0, at).trim();
            })}><Scissors size={12} /> Split</button>
            <button style={smallBtn} disabled={i === items.length - 1} title="Join the next one onto this one" onClick={() => set((a) => {
              const next = a.splice(i + 1, 1)[0]!;
              a[i]!.text = `${a[i]!.text} ${next.text}`.trim();
              a[i]!.photos.push(...next.photos);
            })}><Merge size={12} /> Join next</button>
            <button style={{ ...smallBtn, color: "#dc2626" }} title="Delete" onClick={() => set((a) => { a.splice(i, 1); })}><Trash2 size={12} /></button>
          </div>
          {kind === "defect" && (
            <input style={{ ...inputStyle, marginBottom: 6 }} placeholder="Location (optional)" value={it.location ?? ""} onChange={(e) => set((a) => { a[i]!.location = e.target.value; })} />
          )}
          <textarea
            style={{ ...inputStyle, minHeight: 64, fontFamily: "inherit" }}
            value={it.text}
            onSelect={(e) => { cursor.current[it.id] = (e.target as HTMLTextAreaElement).selectionStart; }}
            onChange={(e) => set((a) => { a[i]!.text = e.target.value; })}
          />
          {it.priorUpdate !== undefined && (
            <Field label="Its last update (shown to the inspector, not printed again)">
              <input style={inputStyle} value={it.priorUpdate ?? ""} onChange={(e) => set((a) => { a[i]!.priorUpdate = e.target.value; })} />
            </Field>
          )}
          {it.photos.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
              {it.photos.map((ph, pi) => (
                <div key={`${ph.id}-${pi}`} style={{ width: 120 }}>
                  <img src={resolveMediaUrl(ph.url)} alt="" loading="lazy" onClick={() => onView(ph)} style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 6, border: "1px solid #e5e7eb", cursor: "zoom-in", display: "block" }} />
                  <select value="" style={{ width: "100%", fontSize: 10, marginTop: 2, border: "1px solid #e5e7eb", borderRadius: 4, color: "#64748b" }} onChange={(e) => e.target.value && move(i, pi, e.target.value)}>
                    <option value="">Move to…</option>
                    {items.map((_, j) => (j === i ? null : <option key={`s${j}`} value={`same:${j}`}>{kind === "defect" ? `Defect ${j + 1}` : `Note ${j + 1}`}</option>))}
                    {other.map((_, j) => <option key={`o${j}`} value={`other:${j}`}>{`${otherLabel} ${j + 1}`}</option>)}
                    <option value="none:0">Remove the photo</option>
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      <button style={{ ...smallBtn, marginTop: 6 }} onClick={() => set((a) => { a.push({ id: newId(), kind, from: "report", text: "", photoRefs: [], photos: [] }); })}>
        + Add {kind === "defect" ? "a defect" : "a note"}
      </button>
    </div>
  );
}

function PointList({ points, onChange }: { points: ClientIssue[]; onChange: (p: ClientIssue[]) => void }) {
  const cursor = useRef<Record<string, number>>({});
  const set = (f: (all: ClientIssue[]) => void) => {
    const all = structuredClone(points);
    f(all);
    onChange(all);
  };
  return (
    <div style={{ marginTop: 10 }}>
      {points.length === 0 && <p style={sub}>No points.</p>}
      {points.map((p, i) => (
        <div key={p.id} style={{ display: "flex", gap: 6, alignItems: "flex-start", padding: "6px 0", borderTop: i ? "1px solid #f1f5f9" : undefined }}>
          <strong style={{ fontSize: 13, minWidth: 26, paddingTop: 8 }}>{i + 1}.</strong>
          <textarea style={{ ...inputStyle, minHeight: 44, flex: 1, fontFamily: "inherit" }} value={p.text} onSelect={(e) => { cursor.current[p.id] = (e.target as HTMLTextAreaElement).selectionStart; }} onChange={(e) => set((a) => { a[i]!.text = e.target.value; })} />
          <button style={smallBtn} disabled={i === 0} title="Move up" onClick={() => set((a) => { [a[i - 1], a[i]] = [a[i]!, a[i - 1]!]; })}><ArrowUp size={12} /></button>
          <button style={smallBtn} disabled={i === points.length - 1} title="Move down" onClick={() => set((a) => { [a[i + 1], a[i]] = [a[i]!, a[i + 1]!]; })}><ArrowDown size={12} /></button>
          <button style={smallBtn} title="Split in two where the cursor is" onClick={() => set((a) => {
            const at = cursor.current[p.id] ?? -1;
            if (at <= 0 || at >= a[i]!.text.length) return;
            a.splice(i + 1, 0, { id: newId(), text: a[i]!.text.slice(at).trim() });
            a[i]!.text = a[i]!.text.slice(0, at).trim();
          })}><Scissors size={12} /></button>
          <button style={smallBtn} disabled={i === points.length - 1} title="Join the next one onto this one" onClick={() => set((a) => { const n = a.splice(i + 1, 1)[0]!; a[i]!.text = `${a[i]!.text} ${n.text}`.trim(); })}><Merge size={12} /></button>
          <button style={{ ...smallBtn, color: "#dc2626" }} title="Delete" onClick={() => set((a) => { a.splice(i, 1); })}><Trash2 size={12} /></button>
        </div>
      ))}
      <button style={{ ...smallBtn, marginTop: 6 }} onClick={() => set((a) => { a.push({ id: newId(), text: "" }); })}>+ Add a point</button>
    </div>
  );
}
