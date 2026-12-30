import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { ArrowDown, ArrowUp, ExternalLink, Image as ImageIcon, Merge, Scissors, Send, Trash2 } from "lucide-react";
import { resolveMediaUrl } from "../../api";
import { PageShell } from "../../components/WebLayout";
import { ErrorNote, Field, Modal, btnDanger, btnGhost, btnLink, btnPrimary, sub } from "../../components/QcUi";
import { inputStyle } from "../../components/SpecForm";
import { actionButton, Dialog, Field as DialogField, input, plainButton, Problem } from "../../components/Dialog";
import { dialog } from "../../components/dialogs";
import { useAppData } from "../../data";
import { plainDate, priorFileProblem } from "../../preparing";
import { newId } from "../../postdilap/fromApp";
import { APP_SECTIONS, PROPERTY_TYPES, postDilapApi, type Original } from "../../postDilapApi";
import type { BaselineParagraph, BaselineParagraphKind, BaselinePhoto, BaselineSection } from "../../postDilapTypes";

/**
 * The prior report of a post-dilapidation, on its own page (admins only). "New inspection" opens it (NewInspectionDialog.tsx):
 *  1. While the server reads the uploaded PDF -- breaks it into sections -> paragraphs -> photos -- the page waits, and then shows the parts
 *     by itself. A file that cannot be read says why, and another one can be chosen.
 *  2. The split is checked and corrected: section names and the app section each matches, paragraphs merged or split, photos moved to the
 *     right paragraph. The wording itself is the prior report's, word for word.
 *  3. "Checked: send to inspector" makes the inspection: it is in that inspector's Assigned Jobs on the phone, and in the Inspections list.
 * Afterwards the page stays the place to look the prior report up (from "Compared with ..." in the list and on the review page).
 */

const KIND_LABEL: Record<BaselineParagraphKind, string> = {
  overview: "General description",
  item: "Defect / item",
  not_inspected: "Could not be inspected",
  info: "Only printed, nothing to answer",
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const photoCountOf = (s: BaselineSection) => s.photos.length + s.paragraphs.reduce((n, p) => n + p.photos.length, 0);

// ───────────────────────────── Check the split ─────────────────────────────

type Edit = Pick<Original, "originalJobNo" | "originalDateText" | "originalInspector" | "client" | "address" | "owner" | "meta" | "sections">;

export function PriorReportPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  // Back to the Inspections list as it was left (kept from the start: a click in the list of sections is a new address without it).
  const from = useLocation().state as { back?: string } | null;
  const [back] = useState(from?.back ?? "/admin/inspections");
  const { refresh, reloadPreparing } = useAppData();
  const [original, setOriginal] = useState<Original | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<BaselinePhoto | null>(null);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const take = useCallback((o: Original) => {
    setOriginal(o);
    setEdit({ originalJobNo: o.originalJobNo, originalDateText: o.originalDateText, originalInspector: o.originalInspector, client: o.client, address: o.address, owner: o.owner, meta: o.meta, sections: o.sections });
    setDirty(false);
  }, []);
  useEffect(() => {
    let live = true;
    postDilapApi.get(id).then((o) => {
      if (live) take(o);
      void reloadPreparing(); // it may have been read since the list was: its line there says the same as this page
    }, (e) => live && setError(errText(e)));
    return () => { live = false; };
  }, [id, take, reloadPreparing]);

  // While the PDF is being read: look again every two seconds, and show what was made of it by itself.
  const reading = original?.status === "processing";
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => {
      postDilapApi.get(id).then((o) => {
        if (o.status === "processing") return;
        take(o);
        void reloadPreparing();
      }, () => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [reading, id, take, reloadPreparing]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const leave = async () => {
    if (dirty && !(await dialog.confirm("Your changes on this page are not saved. Leave without saving them?", { danger: true, okLabel: "Leave" }))) return;
    navigate(back);
  };

  const change = (patch: Partial<Edit>) => {
    setEdit((e) => (e ? { ...e, ...patch } : e));
    setDirty(true);
  };
  const setSections = (f: (s: BaselineSection[]) => BaselineSection[]) => change({ sections: f(structuredClone(edit!.sections)) });

  const save = async (checked?: boolean) => {
    if (!edit) return;
    setSaving(true);
    setError(null);
    try {
      take(await postDilapApi.update(id, { ...edit, ...(checked !== undefined ? { checked } : {}) }));
      void reloadPreparing();
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const chooseFile = async (file: File) => {
    const problem = priorFileProblem(file);
    if (problem) return setError(problem);
    if (original?.status !== "failed" && !(await dialog.confirm(`Read "${file.name}" instead? What was read from the other file is replaced, with your corrections to it.`, { okLabel: "Read this file" }))) return;
    setSaving(true);
    setError(null);
    try {
      await postDilapApi.replaceFile(id, file);
      take(await postDilapApi.get(id));
      void reloadPreparing();
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };
  const otherFile = (
    <button data-prior-replace="" style={{ ...btnGhost, whiteSpace: "nowrap" }} disabled={saving} onClick={() => fileRef.current?.click()}>
      {saving ? "Uploading…" : "Choose another file"}
    </button>
  );

  const remove = async () => {
    if (!(await dialog.confirm(`Delete ${original?.jobNo || "this new inspection"} and its prior report? It has not been sent to an inspector.`, { danger: true, okLabel: "Delete" }))) return;
    try {
      await postDilapApi.remove(id);
      await reloadPreparing();
      navigate(back);
    } catch (e) {
      setError(errText(e));
    }
  };

  /** Checked as it stands on the page, then sent. The list then says where it is. */
  const send = async (to: { inspectorId: string; name: string; jobNo: string; propertyType: string }) => {
    if (original!.status !== "checked") take(await postDilapApi.update(id, { ...edit!, checked: true }));
    const job = await postDilapApi.createJob(id, { inspectorId: to.inspectorId, jobNo: to.jobNo, propertyType: to.propertyType });
    await refresh();
    navigate("/admin/inspections", { state: { notice: `${job.jobNo} was sent to ${to.name}. It is under Assigned Jobs on their phone.` } });
  };

  const totals = useMemo(() => {
    const s = edit?.sections ?? [];
    return { sections: s.length, paragraphs: s.reduce((n, x) => n + x.paragraphs.length, 0), photos: s.reduce((n, x) => n + photoCountOf(x), 0) };
  }, [edit]);

  const backButton = <button data-prior-back="" style={{ ...btnGhost, whiteSpace: "nowrap" }} onClick={() => void leave()}>Back to Inspections</button>;
  if (!original || !edit) {
    return <PageShell title="Prior report" actions={backButton}>{error ? <ErrorNote message={error} /> : <p style={sub}>Loading…</p>}</PageShell>;
  }

  const fileInput = <input ref={fileRef} data-prior-input="" type="file" accept="application/pdf,.pdf" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void chooseFile(f); }} />;
  const job = original.jobNo || "New inspection";
  if (original.status === "processing" || original.status === "failed") {
    const failed = original.status === "failed";
    return (
      <PageShell title={failed ? `${job}: the prior report could not be read` : `${job}: reading the prior report`} actions={backButton}>
        <ErrorNote message={error} />
        <div data-prior-state={original.status} role="status" style={{ ...box, maxWidth: 640, borderColor: failed ? "#fecaca" : "#bfdbfe", background: failed ? "#fef2f2" : "#eff6ff", fontSize: 13, lineHeight: 1.55, color: "#374151" }}>
          <strong style={{ color: failed ? "#b91c1c" : "#1d4ed8", wordBreak: "break-word" }}>{original.pdfName}</strong>
          <p style={{ margin: "6px 0 0" }}>
            {failed
              ? original.message ?? "The file could not be read."
              : "It is being broken into its sections, paragraphs and photos. A long report with many photos takes longer. The result opens here by itself, and you can leave this page meanwhile: the job waits under To prepare."}
          </p>
          {failed && (
            <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 14 }}>
              <button data-prior-replace="" style={btnPrimary} disabled={saving} onClick={() => fileRef.current?.click()}>{saving ? "Uploading…" : "Choose another file"}</button>
              <button data-prior-delete="" style={btnDanger} disabled={saving} onClick={remove}>Delete this inspection</button>
            </div>
          )}
        </div>
        {fileInput}
      </PageShell>
    );
  }

  const checked = original.status === "checked";
  const sent = original.jobs.length > 0;
  const prior = [edit.originalJobNo, plainDate(edit.originalDateText)].filter(Boolean).join(", ");

  return (
    <PageShell
      title={sent ? `Prior report ${edit.originalJobNo ?? ""}`.trim() : `${job}: check the prior report`}
      subtitle={sent
        ? "What a post-dilapidation is compared with."
        : `Prior inspection${prior ? ` ${prior}` : ""}. It was broken into the parts below: put right anything in the wrong place.`}
      actions={
        <>
          {backButton}
          {original.pdfUrl && (
            <a data-prior-pdf="" href={resolveMediaUrl(original.pdfUrl)} target="_blank" rel="noreferrer" style={{ ...btnGhost, textDecoration: "none", display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
              <ExternalLink size={13} /> Prior report (PDF)
            </a>
          )}
          <button data-prior-save="" style={{ ...btnGhost, whiteSpace: "nowrap" }} disabled={!dirty || saving} onClick={() => save()}>{saving ? "Saving…" : dirty ? "Save changes" : "Saved"}</button>
          {checked && <button data-prior-reopen="" style={{ ...btnGhost, whiteSpace: "nowrap" }} disabled={saving} onClick={() => save(false)}>Reopen for changes</button>}
          {!sent ? (
            <button data-prior-send="" style={{ ...btnPrimary, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 6 }} disabled={saving || edit.sections.length === 0} onClick={() => setSending(true)}>
              <Send size={13} /> {checked ? "Send to inspector" : "Checked: send to inspector"}
            </button>
          ) : checked ? (
            <button data-prior-send="" style={{ ...btnGhost, whiteSpace: "nowrap" }} disabled={saving} title="Another post-dilapidation compared with the same report" onClick={() => setSending(true)}>Send another job</button>
          ) : (
            <button data-prior-checked="" style={{ ...btnPrimary, whiteSpace: "nowrap" }} disabled={saving} onClick={() => save(true)}>Save and mark as checked</button>
          )}
        </>
      }
    >
      <ErrorNote message={error} />
      {original.message && !sent && (
        <p data-prior-message="" style={{ fontSize: 13, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "10px 12px", margin: "0 0 14px" }}>{original.message}</p>
      )}
      {checked && (
        <p style={{ fontSize: 12, color: "#15803d", margin: "0 0 14px" }}>
          Checked{original.checkedAt ? ` on ${new Date(original.checkedAt).toLocaleDateString("en-AU")}` : ""}{sent ? "." : ", not sent to an inspector yet."}{" "}
          {sent ? "If you reopen and change it, the inspector gets the changes the next time they open the job with a connection." : "Reopen it to change something."}
        </p>
      )}

      <OriginalDetails
        id={id} edit={edit} disabled={checked} onChange={change} onView={setViewer} onError={setError}
        publicAssets={original.propertyType === "Public Assets"} totals={`${totals.sections} sections · ${totals.paragraphs} paragraphs · ${totals.photos} photos${edit.meta.totalPhotosQuoted ? ` (the report says ${edit.meta.totalPhotosQuoted} were taken; only the ones printed in it are here)` : ""}`}
      />

      {sent && (
        <div data-prior-jobs="" style={{ ...box, marginBottom: 16 }}>
          <div style={boxTitle}>Post-dilapidation inspections compared with it</div>
          {original.jobs.map((j) => (
            <div key={j.id} style={{ fontSize: 12, color: "#374151", padding: "3px 0" }}>
              <Link to={`/admin/inspections/${j.id}`} style={{ color: "#2563eb", fontWeight: 700, textDecoration: "none" }}>{j.jobNo}</Link> · {j.inspector?.name ?? "inspector"} · {j.submittedAt ? `sent for review ${new Date(j.submittedAt).toLocaleDateString("en-AU")}` : "with the inspector"}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 16, alignItems: "start" }}>
        <nav style={{ ...box, position: "sticky", top: 12, maxHeight: "calc(100vh - 40px)", overflowY: "auto", padding: 10 }}>
          {edit.sections.map((s, i) => (
            <a key={s.id} href={`#sec-${s.id}`} style={{ display: "block", fontSize: 12, padding: "5px 6px", borderRadius: 6, color: "#1a2a4a", textDecoration: "none" }}>
              {(i === 0 || edit.sections[i - 1]!.group !== s.group || edit.sections[i - 1]!.level !== s.level) && (
                <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", marginTop: i ? 8 : 0 }}>{s.group}{s.level ? ` · ${s.level}` : ""}</div>
              )}
              {s.title}
              <span style={{ color: "#94a3b8" }}> · {s.paragraphs.length}/{photoCountOf(s)}</span>
              {!s.app && <span style={{ color: "#b45309" }}> ·?</span>}
            </a>
          ))}
        </nav>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {edit.sections.map((s, i) => (
            <SectionEditor
              key={s.id}
              section={s}
              index={i}
              count={edit.sections.length}
              disabled={checked}
              onView={setViewer}
              setSections={setSections}
            />
          ))}
          {!checked && (
            <button
              style={{ ...btnGhost, alignSelf: "flex-start" }}
              onClick={() => setSections((all) => [...all, { id: newId(), group: all[all.length - 1]?.group ?? "EXTERNAL", title: "New section", notInspected: false, photos: [], paragraphs: [], pages: [] }])}
            >
              + Add a section
            </button>
          )}
          {!checked && !sent && (
            <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 12 }}>
              {otherFile}
              <button data-prior-delete="" style={btnDanger} disabled={saving} onClick={remove}>Delete this inspection</button>
            </div>
          )}
        </div>
      </div>

      {viewer && (
        <Modal title={`Photo from page ${viewer.page || "—"}`} onClose={() => setViewer(null)} width={900}>
          <img src={resolveMediaUrl(viewer.url)} alt="" style={{ width: "100%", borderRadius: 8 }} />
        </Modal>
      )}
      {sending && <SendToInspectorDialog original={original} again={sent} onSend={send} onClose={() => setSending(false)} />}
      {fileInput}
    </PageShell>
  );
}

const box: React.CSSProperties = { background: "white", border: "1px solid #e5e7eb", borderRadius: 12, padding: 16 };
const boxTitle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: "#64748b", letterSpacing: 0.4, textTransform: "uppercase", marginBottom: 8 };
const smallBtn: React.CSSProperties = { ...btnGhost, padding: "4px 8px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 };

function OriginalDetails({ id, edit, disabled, onChange, totals, publicAssets, onView, onError }: {
  id: string;
  edit: Edit;
  disabled: boolean;
  onChange: (p: Partial<Edit>) => void;
  totals: string;
  publicAssets: boolean;
  onView: (p: BaselinePhoto) => void;
  onError: (message: string | null) => void;
}) {
  const box1 = (label: string, value: string, set: (v: string) => void, placeholder?: string) => (
    <Field label={label}>
      <input style={inputStyle} disabled={disabled} value={value} placeholder={placeholder} onChange={(e) => set(e.target.value)} />
    </Field>
  );
  const field = (label: string, key: "originalJobNo" | "originalDateText" | "originalInspector" | "client" | "address" | "owner") =>
    box1(label, edit[key] ?? "", (v) => onChange({ [key]: v } as Partial<Edit>));
  const meta = (patch: Partial<Edit["meta"]>) => onChange({ meta: { ...edit.meta, ...patch } });
  const first = edit.meta.firstReport;
  return (
    <div style={{ ...box, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <div style={boxTitle}>The prior report</div>
        <div data-prior-totals="" style={sub}>{totals}</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
        {field("Prior job number", "originalJobNo")}
        {field("Inspected on", "originalDateText")}
        {box1("Date of the report", edit.meta.reportDateText ?? "", (v) => meta({ reportDateText: v || undefined }), "For example 6 August 2024")}
        {field("Inspector", "originalInspector")}
        {field("Client", "client")}
        {field("Property", "address")}
        {field("Property owner", "owner")}
        {/* The prior report is itself a post-dilapidation: the new one names the first report too. */}
        {first && box1("First report's job number", first.jobNo ?? "", (v) => meta({ firstReport: { ...first, jobNo: v || undefined } }))}
        {first && box1("First inspection on", first.dateText ?? "", (v) => meta({ firstReport: { ...first, dateText: v || undefined } }), first.reportDateText ? `Its report is dated ${first.reportDateText}` : undefined)}
      </div>
      <div style={{ marginTop: 10 }}>
        <Field label="Description and overview (the new job starts with this; the inspector can edit it)">
          <textarea
            style={{ ...inputStyle, minHeight: 60 }}
            disabled={disabled}
            value={edit.meta.descriptionOverview ?? ""}
            onChange={(e) => meta({ descriptionOverview: e.target.value })}
          />
        </Field>
      </div>
      <div style={{ marginTop: 10 }}>
        <Field label="Project works and scope (the new report prints these under Scope of Inspection and Comments)">
          <textarea data-prior-scope="" style={{ ...inputStyle, minHeight: 60 }} disabled={disabled} value={edit.meta.scope ?? ""} onChange={(e) => meta({ scope: e.target.value })} />
        </Field>
      </div>
      {(publicAssets || !!edit.meta.siteImages?.length) && (
        <SitePictures id={id} pictures={edit.meta.siteImages ?? []} disabled={disabled} onChange={(siteImages) => meta({ siteImages })} onView={onView} onError={onError} />
      )}
    </div>
  );
}

/** Public Assets: the picture of the site with the inspector's mark-up, which the template prints under the scope. */
function SitePictures({ id, pictures, disabled, onChange, onView, onError }: {
  id: string;
  pictures: BaselinePhoto[];
  disabled: boolean;
  onChange: (pictures: BaselinePhoto[]) => void;
  onView: (p: BaselinePhoto) => void;
  onError: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const add = async (file: File) => {
    setBusy(true);
    onError(null);
    try {
      onChange([...pictures, await postDilapApi.sitePicture(id, file)]);
    } catch (e) {
      onError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-prior-site-pictures="" style={{ marginTop: 10 }}>
      <Field label="Picture of the site with the inspector's mark-up (printed under the scope; without one, that part of the report is left out)">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          {pictures.map((p, i) => (
            <div key={p.id} style={{ textAlign: "center" }}>
              <img src={resolveMediaUrl(p.url)} alt="" onClick={() => onView(p)} style={{ width: 160, height: 110, objectFit: "cover", borderRadius: 6, border: "1px solid #e5e7eb", cursor: "pointer", display: "block" }} />
              {!disabled && <button type="button" style={{ ...btnLink, color: "#dc2626" }} onClick={() => onChange(pictures.filter((_, j) => j !== i))}>Remove</button>}
            </div>
          ))}
          {!disabled && (
            <label style={{ ...btnGhost, opacity: busy ? 0.6 : 1 }}>
              {busy ? "Uploading…" : "Add a picture"}
              <input data-prior-site-input="" type="file" accept="image/*" disabled={busy} style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void add(f); }} />
            </label>
          )}
          {disabled && !pictures.length && <span style={sub}>None</span>}
        </div>
      </Field>
    </div>
  );
}

function SectionEditor({ section: s, index, count, disabled, onView, setSections }: {
  section: BaselineSection;
  index: number;
  count: number;
  disabled: boolean;
  onView: (p: BaselinePhoto) => void;
  setSections: (f: (all: BaselineSection[]) => BaselineSection[]) => void;
}) {
  /** Edits this section in place (the callback gets a copy it may change). */
  const update = (f: (sec: BaselineSection, all: BaselineSection[]) => void) =>
    setSections((all) => {
      f(all[index]!, all);
      return all;
    });
  const app = APP_SECTIONS.find((a) => a.key === s.app?.key);

  const movePhoto = (from: { para: number | null; photo: number }, to: string) => {
    update((sec) => {
      const list = from.para === null ? sec.photos : sec.paragraphs[from.para]!.photos;
      const [photo] = list.splice(from.photo, 1);
      if (!photo) return;
      if (to === "section") sec.photos.push(photo);
      else sec.paragraphs[Number(to)]!.photos.push(photo);
    });
  };

  /** Where the cursor last was in each paragraph's text: Split cuts there. */
  const caret = useRef<Record<string, number>>({});

  const splitParagraph = async (pi: number) => {
    const p0 = s.paragraphs[pi]!;
    const text = p0.text;
    let at = caret.current[p0.id] ?? -1;
    if (!(at > 0 && at < text.trim().length)) {
      // No cursor in the text: offer the sentence ends (a full stop followed by a capital letter, so "3.6 metres" is not one).
      const cuts = [...text.matchAll(/[.!?]\s+(?=[A-Z])/g)].map((m) => m.index! + 1);
      if (cuts.length === 0) {
        await dialog.alert("Click in the paragraph's text where it should be split, then press Split.");
        return;
      }
      const choice = await dialog.choose(
        "Split after which sentence? (Or click in the text where it should split and press Split again.) The photos stay with the first part; move any that belong to the second.",
        cuts.map((c) => ({ id: String(c), label: `After: "…${text.slice(Math.max(0, c - 70), c).trim()}"` })),
        { title: "Split paragraph", okLabel: "Split" },
      );
      if (!choice) return;
      at = Number(choice);
    }
    delete caret.current[p0.id];
    update((sec) => {
      const p = sec.paragraphs[pi]!;
      const second: BaselineParagraph = { id: newId(), text: text.slice(at).trim(), kind: "item", photoRefs: [], photos: [] };
      p.text = text.slice(0, at).trim();
      sec.paragraphs.splice(pi + 1, 0, second);
    });
  };

  return (
    <section id={`sec-${s.id}`} style={{ ...box, scrollMarginTop: 12 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 260px" }}>
          <div style={{ ...sub, marginBottom: 3 }}>
            {s.group}{s.level ? ` · ${s.level}` : ""}{s.parent ? ` · ${s.parent}` : ""}{s.pages.length ? ` · page${s.pages.length > 1 ? "s" : ""} ${s.pages[0]}${s.pages.length > 1 ? `–${s.pages[s.pages.length - 1]}` : ""}` : ""}
          </div>
          <input
            style={{ ...inputStyle, fontWeight: 700, fontSize: 14 }}
            disabled={disabled}
            value={s.title}
            onChange={(e) => update((sec) => { sec.title = e.target.value; })}
          />
        </div>
        <div style={{ flex: "0 1 220px" }}>
          <div style={{ ...sub, marginBottom: 3 }}>Matches app section</div>
          <select
            style={{ ...inputStyle, borderColor: s.app ? "#e5e7eb" : "#f59e0b" }}
            disabled={disabled}
            value={s.app?.key ?? ""}
            onChange={(e) => update((sec) => { sec.app = e.target.value ? { key: e.target.value, ...(e.target.value === "internal_areas" ? { instance: sec.title } : {}) } : undefined; })}
          >
            <option value="">Not matched</option>
            {APP_SECTIONS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          </select>
        </div>
        {app?.instances && (
          <div style={{ flex: "0 1 120px" }}>
            <div style={{ ...sub, marginBottom: 3 }}>Which one</div>
            <select style={inputStyle} disabled={disabled} value={s.app?.instance ?? ""} onChange={(e) => update((sec) => { sec.app = { key: sec.app!.key, instance: e.target.value || undefined }; })}>
              <option value="">—</option>
              {app.instances.map((i) => <option key={i} value={i}>{i}</option>)}
            </select>
          </div>
        )}
        {!disabled && (
          <div style={{ display: "flex", gap: 4, marginTop: 16 }}>
            <button style={smallBtn} disabled={index === 0} title="Move up" onClick={() => setSections((all) => { [all[index - 1], all[index]] = [all[index]!, all[index - 1]!]; return all; })}><ArrowUp size={12} /></button>
            <button style={smallBtn} disabled={index === count - 1} title="Move down" onClick={() => setSections((all) => { [all[index + 1], all[index]] = [all[index]!, all[index + 1]!]; return all; })}><ArrowDown size={12} /></button>
            {index > 0 && (
              <button
                style={smallBtn}
                title="Join this section onto the one above"
                onClick={() => setSections((all) => {
                  const prev = all[index - 1]!;
                  const cur = all[index]!;
                  const last = prev.paragraphs[prev.paragraphs.length - 1];
                  if (last) last.photos.push(...cur.photos); else prev.photos.push(...cur.photos);
                  prev.paragraphs.push(...cur.paragraphs);
                  prev.pages = [...new Set([...prev.pages, ...cur.pages])];
                  all.splice(index, 1);
                  return all;
                })}
              >
                <Merge size={12} /> Join to above
              </button>
            )}
            <button
              style={{ ...smallBtn, color: "#dc2626" }}
              title="Remove this section"
              onClick={async () => {
                if (photoCountOf(s) + s.paragraphs.length > 0 && !(await dialog.confirm(`Remove "${s.title}" with its ${s.paragraphs.length} paragraphs and ${photoCountOf(s)} photos from the split?`, { danger: true, okLabel: "Remove" }))) return;
                setSections((all) => { all.splice(index, 1); return all; });
              }}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
        <Field label="Photo line (“Please refer to Photographs …”)">
          <input style={inputStyle} disabled={disabled} value={s.photoRef ?? ""} onChange={(e) => update((sec) => { sec.photoRef = e.target.value || undefined; })} />
        </Field>
        <Field label="Obscured by (the inspector sees this and updates it)">
          <input style={inputStyle} disabled={disabled} value={s.obscuredBy ?? ""} onChange={(e) => update((sec) => { sec.obscuredBy = e.target.value || undefined; })} />
        </Field>
      </div>

      {s.photos.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div style={{ ...sub, marginBottom: 4 }}>Section photos (printed before the first paragraph)</div>
          <PhotoStrip photos={s.photos} paragraphs={s.paragraphs} at={null} disabled={disabled} onView={onView} onMove={movePhoto} />
        </div>
      )}

      {s.paragraphs.map((p, pi) => (
        <div key={p.id} style={{ borderTop: "1px solid #f1f5f9", marginTop: 12, paddingTop: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#64748b" }}>Paragraph {pi + 1}</span>
            <select
              style={{ ...inputStyle, width: "auto", padding: "4px 8px", fontSize: 12, borderColor: p.kind === "not_inspected" ? "#f59e0b" : "#e5e7eb" }}
              disabled={disabled}
              value={p.kind}
              onChange={(e) => update((sec) => {
                sec.paragraphs[pi]!.kind = e.target.value as BaselineParagraphKind;
                sec.notInspected = sec.paragraphs.every((x) => x.kind === "not_inspected");
              })}
            >
              {(Object.keys(KIND_LABEL) as BaselineParagraphKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <span style={sub}><ImageIcon size={11} style={{ verticalAlign: -1 }} /> {p.photos.length}{p.photoRefs.length ? ` · refers to ${p.photoRefs.join("; ")}` : ""}</span>
            {!disabled && (
              <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
                <button style={smallBtn} title="Split this paragraph in two where the cursor is" onClick={() => splitParagraph(pi)}><Scissors size={12} /> Split</button>
                {pi < s.paragraphs.length - 1 && (
                  <button
                    style={smallBtn}
                    title="Join the next paragraph onto this one"
                    onClick={() => update((sec) => {
                      const next = sec.paragraphs[pi + 1]!;
                      const cur = sec.paragraphs[pi]!;
                      cur.text = `${cur.text} ${next.text}`.trim();
                      if (next.priorUpdate) cur.priorUpdate = [cur.priorUpdate, next.priorUpdate].filter(Boolean).join(" ");
                      cur.photos.push(...next.photos);
                      sec.paragraphs.splice(pi + 1, 1);
                    })}
                  >
                    <Merge size={12} /> Join next
                  </button>
                )}
                <button
                  style={{ ...smallBtn, color: "#dc2626" }}
                  title="Remove this paragraph (its photos move to the paragraph above)"
                  onClick={async () => {
                    if (!(await dialog.confirm("Remove this paragraph? Its photos move to the paragraph above (or to the section photos).", { danger: true, okLabel: "Remove" }))) return;
                    update((sec) => {
                      const [gone] = sec.paragraphs.splice(pi, 1);
                      if (!gone) return;
                      (pi > 0 ? sec.paragraphs[pi - 1]!.photos : sec.photos).push(...gone.photos);
                    });
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </span>
            )}
          </div>
          <textarea
            style={{ ...inputStyle, minHeight: 54, lineHeight: 1.45 }}
            disabled={disabled}
            value={p.text}
            onChange={(e) => update((sec) => { sec.paragraphs[pi]!.text = e.target.value; })}
            onSelect={(e) => { caret.current[p.id] = e.currentTarget.selectionStart; }}
          />
          {/* A post-dilapidation original (3rd inspection): its own update (bold there), printed in italics in the new report. */}
          {(p.priorUpdate !== undefined || s.paragraphs.some((q) => q.priorUpdate !== undefined)) && (
            <>
              <div style={{ fontSize: 11, color: "#64748b", margin: "6px 0 3px" }}>2nd inspection's update (bold in the prior report; italics in the new one)</div>
              <textarea
                style={{ ...inputStyle, minHeight: 40, lineHeight: 1.45, fontStyle: "italic" }}
                disabled={disabled}
                value={p.priorUpdate ?? ""}
                onChange={(e) => update((sec) => { sec.paragraphs[pi]!.priorUpdate = e.target.value; })}
              />
            </>
          )}
          {p.photos.length > 0 && <PhotoStrip photos={p.photos} paragraphs={s.paragraphs} at={pi} disabled={disabled} onView={onView} onMove={movePhoto} />}
        </div>
      ))}
      {!disabled && (
        <button
          style={{ ...btnLink, marginTop: 10 }}
          onClick={() => update((sec) => { sec.paragraphs.push({ id: newId(), text: "", kind: "item", photoRefs: [], photos: [] }); })}
        >
          + Add a paragraph
        </button>
      )}
    </section>
  );
}

function PhotoStrip({ photos, paragraphs, at, disabled, onView, onMove }: {
  photos: BaselinePhoto[];
  paragraphs: BaselineParagraph[];
  at: number | null;
  disabled: boolean;
  onView: (p: BaselinePhoto) => void;
  onMove: (from: { para: number | null; photo: number }, to: string) => void;
}) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
      {photos.map((ph, i) => (
        <div key={`${ph.id}-${i}`} style={{ width: 120 }}>
          <img
            src={resolveMediaUrl(ph.url)}
            alt=""
            loading="lazy"
            onClick={() => onView(ph)}
            style={{ width: 120, height: 90, objectFit: "cover", borderRadius: 6, border: "1px solid #e5e7eb", cursor: "zoom-in", display: "block" }}
          />
          {!disabled && (
            <select
              value=""
              style={{ width: "100%", fontSize: 10, marginTop: 2, border: "1px solid #e5e7eb", borderRadius: 4, color: "#64748b" }}
              onChange={(e) => e.target.value && onMove({ para: at, photo: i }, e.target.value)}
            >
              <option value="">Move to…</option>
              {at !== null && <option value="section">Section photos</option>}
              {paragraphs.map((_, pi) => (pi === at ? null : <option key={pi} value={String(pi)}>Paragraph {pi + 1}</option>))}
            </select>
          )}
        </div>
      ))}
    </div>
  );
}

/** The last step: who does it. Its job number and property type are as given in "New inspection", and can still be put right here. */
function SendToInspectorDialog({ original, again, onSend, onClose }: {
  original: Original;
  /** Compared with the same report as an inspection sent before: it needs a number of its own. */
  again: boolean;
  onSend: (to: { inspectorId: string; name: string; jobNo: string; propertyType: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [inspectors, setInspectors] = useState<{ id: string; name: string | null; email: string }[] | null>(null);
  const [inspectorId, setInspectorId] = useState("");
  const [jobNo, setJobNo] = useState(again ? "" : original.jobNo ?? "");
  const [propertyType, setPropertyType] = useState(original.propertyType ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { postDilapApi.inspectors().then(setInspectors, (e) => setError(errText(e))); }, []);

  const go = async () => {
    if (busy) return;
    const who = inspectors?.find((i) => i.id === inspectorId);
    const problem = !who ? "Choose the inspector." : !jobNo.trim() ? "Enter the job number of the new inspection." : !propertyType ? "Choose the property type." : null;
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await onSend({ inspectorId, name: who!.name || who!.email, jobNo: jobNo.trim(), propertyType });
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      name="send-job"
      icon={<Send size={18} color="#1d4ed8" />}
      title="Send to an inspector"
      busy={busy}
      keep={!!inspectorId}
      onClose={onClose}
      buttons={
        <>
          <button type="button" disabled={busy} onClick={onClose} style={plainButton}>Cancel</button>
          <button type="button" data-send-job="" disabled={busy} onClick={() => void go()} style={actionButton(!busy)}>{busy ? "Sending…" : "Send"}</button>
        </>
      }
    >
      <span style={{ lineHeight: 1.5 }}>
        It appears under Assigned Jobs on the inspector’s phone. They go through each paragraph of {original.originalJobNo ?? "the prior report"} on site. The client and the address are copied from the prior report.
      </span>
      <DialogField label="Inspector">
        <select data-send-inspector="" value={inspectorId} disabled={busy || !inspectors} onChange={(e) => { setInspectorId(e.target.value); setError(null); }} style={input}>
          <option value="">{inspectors ? "Choose…" : "Loading…"}</option>
          {(inspectors ?? []).map((u) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
        </select>
      </DialogField>
      <div style={{ display: "flex", gap: "12px" }}>
        <div style={{ flex: 1 }}>
          <DialogField label="Job number">
            <input data-send-jobno="" value={jobNo} disabled={busy} maxLength={100} placeholder="e.g. V261204" onChange={(e) => { setJobNo(e.target.value); setError(null); }} style={input} />
          </DialogField>
        </div>
        <div style={{ flex: 1 }}>
          <DialogField label="Property type">
            <select data-send-property="" value={propertyType} disabled={busy} onChange={(e) => { setPropertyType(e.target.value); setError(null); }} style={input}>
              <option value="">Choose…</option>
              {PROPERTY_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </DialogField>
        </div>
      </div>
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}
