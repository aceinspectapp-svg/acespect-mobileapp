import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { ArrowDown, ArrowUp, ExternalLink, FileUp, Image as ImageIcon, Merge, Scissors, Trash2 } from "lucide-react";
import { api, resolveMediaUrl } from "../../api";
import { PageShell, StatusBadge, TableCard } from "../../components/WebLayout";
import { ErrorNote, Field, Modal, btnDanger, btnGhost, btnLink, btnPrimary, cell, sub } from "../../components/QcUi";
import { inputStyle } from "../../components/SpecForm";
import { dialog } from "../../components/dialogs";
import { APP_SECTIONS, PROPERTY_TYPES, postDilapApi, type Original, type OriginalStatus, type OriginalSummary } from "../../postDilapApi";
import type { BaselineParagraph, BaselineParagraphKind, BaselinePhoto, BaselineSection } from "../../postDilapTypes";

/**
 * Post-Dilapidation, office side.
 *  1. Bring in the original report: upload its PDF (the server splits it into sections -> paragraphs -> photos) or use an inspection done
 *     in the app.
 *  2. Check the split on one screen and correct it: section names and the app section each matches, paragraphs merged or split, photos
 *     moved to the right paragraph. The wording itself is the original's, word for word.
 *  3. Mark it checked and create the job for an inspector: it appears in their phone's "Assigned jobs".
 */

const STATUS: Record<OriginalStatus, { label: string; color: string; bg: string }> = {
  processing: { label: "Splitting…", color: "#2563eb", bg: "#eff6ff" },
  failed: { label: "Could not read", color: "#b91c1c", bg: "#fef2f2" },
  draft: { label: "To check", color: "#b45309", bg: "#fffbeb" },
  checked: { label: "Checked", color: "#15803d", bg: "#f0fdf4" },
};

const KIND_LABEL: Record<BaselineParagraphKind, string> = {
  overview: "General description",
  item: "Defect / item",
  not_inspected: "Could not be inspected",
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const usePrefix = () => (useLocation().pathname.startsWith("/reviewer") ? "/reviewer" : "/admin");
const photoCountOf = (s: BaselineSection) => s.photos.length + s.paragraphs.reduce((n, p) => n + p.photos.length, 0);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

// ───────────────────────────── List ─────────────────────────────

export function PostDilapOriginals() {
  const prefix = usePrefix();
  const navigate = useNavigate();
  const [rows, setRows] = useState<OriginalSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    postDilapApi.list().then(setRows).catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  // While a PDF is being split, look again every few seconds.
  useEffect(() => {
    if (!rows?.some((r) => r.status === "processing")) return;
    const t = setTimeout(load, 4000);
    return () => clearTimeout(t);
  }, [rows, load]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await postDilapApi.upload(file);
      load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const fromApp = async () => {
    const jobNo = await dialog.prompt("Enter the job number of the original inspection done in the app. It must already have been submitted.", {
      title: "Use an inspection done in the app",
      label: "Original job number",
      required: true,
      okLabel: "Use it",
    });
    if (!jobNo) return;
    setBusy(true);
    setError(null);
    try {
      const all = await api.getInspections();
      const match = all.filter((i) => (i.jobNo ?? "").trim().toLowerCase() === jobNo.trim().toLowerCase() && i.submittedAt);
      if (match.length === 0) throw new Error(`No submitted inspection with job number ${jobNo} was found.`);
      const created = await postDilapApi.fromInspection(match[0]!.id);
      navigate(`${prefix}/post-dilapidation/${created.id}`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageShell
      title="Post-dilapidation"
      subtitle="Bring in the original dilapidation report, check how it was split, then create the post-dilapidation job for an inspector."
      actions={
        <>
          <button style={btnGhost} onClick={fromApp} disabled={busy}>Use an inspection done in the app</button>
          <button style={{ ...btnPrimary, display: "flex", alignItems: "center", gap: 6 }} onClick={() => fileRef.current?.click()} disabled={busy}>
            <FileUp size={14} /> {busy ? "Uploading…" : "Upload original report (PDF)"}
          </button>
          <input ref={fileRef} type="file" accept="application/pdf,.pdf" style={{ display: "none" }} onChange={(e) => upload(e.target.files?.[0])} />
        </>
      }
    >
      <ErrorNote message={error} />
      {!rows && !error && <p style={sub}>Loading…</p>}
      {rows && rows.length === 0 && <p style={{ fontSize: 13, color: "#64748b" }}>No original reports yet. Upload the dilapidation report PDF to start.</p>}
      {rows && rows.length > 0 && (
        <TableCard headers={["Original report", "Property", "Inspected", "Split", "Status", "Jobs", ""]}>
          {rows.map((r) => (
            <tr key={r.id} style={{ borderTop: "1px solid #f1f5f9" }}>
              <td style={cell}>
                <div style={{ fontWeight: 700 }}>{r.originalJobNo || "—"}</div>
                <div style={sub}>{r.source === "app" ? "Done in the app" : r.pdfName}</div>
              </td>
              <td style={cell}>
                <div>{r.address || "—"}</div>
                <div style={sub}>{r.client}</div>
              </td>
              <td style={cell}>
                <div>{r.originalDateText || "—"}</div>
                <div style={sub}>{r.originalInspector}</div>
              </td>
              <td style={cell}>{r.status === "processing" ? "…" : `${r.photoCount} photos${r.pageCount ? `, ${r.pageCount} pages` : ""}`}</td>
              <td style={cell}>
                <StatusBadge {...STATUS[r.status]} />
                {r.message && <div style={{ ...sub, color: r.status === "failed" ? "#b91c1c" : "#94a3b8", maxWidth: 260, marginTop: 4 }}>{r.message}</div>}
              </td>
              <td style={cell}>{r.jobCount}</td>
              <td style={{ ...cell, textAlign: "right" }}>
                {r.status !== "processing" && r.status !== "failed" && (
                  <Link to={`${prefix}/post-dilapidation/${r.id}`} style={{ ...btnLink, textDecoration: "none" }}>{r.status === "checked" ? "Open" : "Check the split"}</Link>
                )}
              </td>
            </tr>
          ))}
        </TableCard>
      )}
    </PageShell>
  );
}

// ───────────────────────────── Check the split ─────────────────────────────

type Edit = Pick<Original, "originalJobNo" | "originalDateText" | "originalInspector" | "client" | "address" | "owner" | "meta" | "sections">;

export function PostDilapOriginal() {
  const { id = "" } = useParams();
  const prefix = usePrefix();
  const navigate = useNavigate();
  const [original, setOriginal] = useState<Original | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<BaselinePhoto | null>(null);
  const [jobOpen, setJobOpen] = useState(false);

  const take = (o: Original) => {
    setOriginal(o);
    setEdit({ originalJobNo: o.originalJobNo, originalDateText: o.originalDateText, originalInspector: o.originalInspector, client: o.client, address: o.address, owner: o.owner, meta: o.meta, sections: o.sections });
    setDirty(false);
  };
  useEffect(() => {
    postDilapApi.get(id).then(take).catch((e) => setError(errText(e)));
  }, [id]);

  // Leaving with unsaved changes asks first.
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
  const setSections = (f: (s: BaselineSection[]) => BaselineSection[]) => change({ sections: f(structuredClone(edit!.sections)) });

  const save = async (checked?: boolean) => {
    if (!edit) return;
    setSaving(true);
    setError(null);
    try {
      take(await postDilapApi.update(id, { ...edit, ...(checked !== undefined ? { checked } : {}) }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await dialog.confirm("Delete this original report and its split? The PDF and photos stay in storage, but the office can no longer use it.", { danger: true, okLabel: "Delete" }))) return;
    try {
      await postDilapApi.remove(id);
      navigate(`${prefix}/post-dilapidation`);
    } catch (e) {
      setError(errText(e));
    }
  };

  const totals = useMemo(() => {
    const s = edit?.sections ?? [];
    return { sections: s.length, paragraphs: s.reduce((n, x) => n + x.paragraphs.length, 0), photos: s.reduce((n, x) => n + photoCountOf(x), 0) };
  }, [edit]);

  if (error && !original) return <PageShell title="Post-dilapidation"><ErrorNote message={error} /></PageShell>;
  if (!original || !edit) return <PageShell title="Post-dilapidation"><p style={sub}>Loading…</p></PageShell>;
  const checked = original.status === "checked";

  return (
    <PageShell
      title={`Original report ${edit.originalJobNo ?? ""}`.trim()}
      subtitle={`${totals.sections} sections · ${totals.paragraphs} paragraphs · ${totals.photos} photos${edit.meta.totalPhotosQuoted ? ` (the report says ${edit.meta.totalPhotosQuoted} were taken; only the ones printed in it are here)` : ""}`}
      actions={
        <>
          <Link to={`${prefix}/post-dilapidation`} style={{ ...btnGhost, textDecoration: "none" }}>All originals</Link>
          {original.pdfUrl && (
            <a href={resolveMediaUrl(original.pdfUrl)} target="_blank" rel="noreferrer" style={{ ...btnGhost, textDecoration: "none", display: "flex", alignItems: "center", gap: 6 }}>
              <ExternalLink size={13} /> Original PDF
            </a>
          )}
          <button style={btnGhost} disabled={!dirty || saving} onClick={() => save()}>{saving ? "Saving…" : dirty ? "Save changes" : "Saved"}</button>
          {checked ? (
            <>
              <button style={btnGhost} disabled={saving} onClick={() => save(false)}>Reopen for changes</button>
              <button style={btnPrimary} disabled={dirty} title={dirty ? "Save first" : undefined} onClick={() => setJobOpen(true)}>Create post-dilapidation job</button>
            </>
          ) : (
            <button style={btnPrimary} disabled={saving} onClick={() => save(true)}>Save and mark as checked</button>
          )}
        </>
      }
    >
      <ErrorNote message={error} />
      {checked && (
        <p style={{ fontSize: 12, color: "#15803d", margin: "0 0 14px" }}>
          Checked{original.checkedAt ? ` on ${new Date(original.checkedAt).toLocaleDateString("en-AU")}` : ""}. Changes made now apply to jobs created from here on; reopen it to edit.
        </p>
      )}

      <OriginalDetails edit={edit} disabled={checked} onChange={change} />

      {original.jobs.length > 0 && (
        <div style={{ ...box, marginBottom: 16 }}>
          <div style={boxTitle}>Post-dilapidation jobs made from this original</div>
          {original.jobs.map((j) => (
            <div key={j.id} style={{ fontSize: 12, color: "#374151", padding: "3px 0" }}>
              <strong>{j.jobNo}</strong> · {j.inspector?.name ?? "inspector"} · {j.submittedAt ? `sent for review ${new Date(j.submittedAt).toLocaleDateString("en-AU")}` : "with the inspector"}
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
          {!checked && (
            <button style={{ ...btnDanger, alignSelf: "flex-start", marginTop: 12 }} onClick={remove}>Delete this original report</button>
          )}
        </div>
      </div>

      {viewer && (
        <Modal title={`Photo from page ${viewer.page || "—"}`} onClose={() => setViewer(null)} width={900}>
          <img src={resolveMediaUrl(viewer.url)} alt="" style={{ width: "100%", borderRadius: 8 }} />
        </Modal>
      )}
      {jobOpen && <CreateJobDialog original={original} onClose={() => setJobOpen(false)} onCreated={() => { setJobOpen(false); postDilapApi.get(id).then(take); }} />}
    </PageShell>
  );
}

const box: React.CSSProperties = { background: "white", border: "1px solid #e5e7eb", borderRadius: 12, padding: 16 };
const boxTitle: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: "#64748b", letterSpacing: 0.4, textTransform: "uppercase", marginBottom: 8 };
const smallBtn: React.CSSProperties = { ...btnGhost, padding: "4px 8px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 4 };

function OriginalDetails({ edit, disabled, onChange }: { edit: Edit; disabled: boolean; onChange: (p: Partial<Edit>) => void }) {
  const field = (label: string, key: "originalJobNo" | "originalDateText" | "originalInspector" | "client" | "address" | "owner") => (
    <Field label={label}>
      <input style={inputStyle} disabled={disabled} value={edit[key] ?? ""} onChange={(e) => onChange({ [key]: e.target.value } as Partial<Edit>)} />
    </Field>
  );
  return (
    <div style={{ ...box, marginBottom: 16 }}>
      <div style={boxTitle}>The original report</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
        {field("Original job number", "originalJobNo")}
        {field("Inspected on", "originalDateText")}
        {field("Inspector", "originalInspector")}
        {field("Client", "client")}
        {field("Property", "address")}
        {field("Property owner", "owner")}
      </div>
      <div style={{ marginTop: 10 }}>
        <Field label="Description and overview (the new job starts with this; the inspector can edit it)">
          <textarea
            style={{ ...inputStyle, minHeight: 60 }}
            disabled={disabled}
            value={edit.meta.descriptionOverview ?? ""}
            onChange={(e) => onChange({ meta: { ...edit.meta, descriptionOverview: e.target.value } })}
          />
        </Field>
      </div>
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
              <div style={{ fontSize: 11, color: "#64748b", margin: "6px 0 3px" }}>2nd inspection's update (bold in the original; italics in the new report)</div>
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

function CreateJobDialog({ original, onClose, onCreated }: { original: Original; onClose: () => void; onCreated: () => void }) {
  const [inspectors, setInspectors] = useState<{ id: string; name: string | null; email: string }[]>([]);
  const [inspectorId, setInspectorId] = useState("");
  const [jobNo, setJobNo] = useState("");
  const [propertyType, setPropertyType] = useState("Commercial Properties");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => { postDilapApi.inspectors().then(setInspectors).catch((e) => setError(errText(e))); }, []);

  const create = async () => {
    if (!inspectorId || !jobNo.trim()) { setError("Choose the inspector and enter the new job number."); return; }
    setBusy(true);
    setError(null);
    try {
      const job = await postDilapApi.createJob(original.id, { inspectorId, jobNo: jobNo.trim(), propertyType });
      setDone(job.jobNo);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Create the post-dilapidation job"
      onClose={done ? onCreated : onClose}
      width={520}
      footer={done
        ? <button style={btnPrimary} onClick={onCreated}>Done</button>
        : <><button style={btnGhost} onClick={onClose}>Cancel</button><button style={btnPrimary} disabled={busy} onClick={create}>{busy ? "Creating…" : "Create job"}</button></>}
    >
      {done ? (
        <p style={{ fontSize: 13, color: "#15803d" }}>
          Job <strong>{done}</strong> is in the inspector’s “Assigned jobs” on their phone. They work through each paragraph of {original.originalJobNo ?? "the original"} on site.
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <ErrorNote message={error} />
          <p style={{ fontSize: 12, color: "#64748b", margin: 0 }}>
            A new Dilapidation job compared against {original.originalJobNo ?? "the original report"} ({original.originalDateText ?? "date unknown"}), for {original.address ?? "the same property"}. The client and address are copied over.
          </p>
          <Field label="Inspector" required>
            <select style={inputStyle} value={inspectorId} onChange={(e) => setInspectorId(e.target.value)}>
              <option value="">Choose…</option>
              {inspectors.map((u) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
            </select>
          </Field>
          <Field label="New job number" required>
            <input style={inputStyle} value={jobNo} onChange={(e) => setJobNo(e.target.value)} placeholder="e.g. V251181" />
          </Field>
          <Field label="Property type">
            <select style={inputStyle} value={propertyType} onChange={(e) => setPropertyType(e.target.value)}>
              {PROPERTY_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Field>
        </div>
      )}
    </Modal>
  );
}
