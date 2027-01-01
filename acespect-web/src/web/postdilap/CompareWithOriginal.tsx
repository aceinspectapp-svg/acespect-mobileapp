import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { ExternalLink } from "lucide-react";
import { resolveMediaUrl } from "../api";
import { btnLink } from "../components/QcUi";
import { DILAPIDATION_BRAND, reportTextStyle } from "../components/reportKit";
import { useAppData, useInspectionDetail } from "../data";
import { getReportLock } from "../finalReports";
import { ReportBody } from "../pages/ReportView";
import { postDilapApi } from "../postDilapApi";
import type { BaselineSection } from "../postDilapTypes";
import { priorPdfPath } from "../preparing";
import { buildReportHeader, withoutDeletedPhotos, withoutRetiredSentences } from "../report";
import { reportReview } from "../reportReview";
import { lineOf, pageOf, type ReportLine } from "./findInOriginal";
import { useInspectionOriginal } from "./PostDilapReport";

/**
 * Comparing a prior report with the parts that were made from it (pages/postdilap/PriorReportPage.tsx): the original on the left, the parts on
 * the right, where they are put right as before. An uploaded PDF is shown in the browser's own viewer, an inspection done in the app as its
 * report page prints it. The original goes to a place when it is asked to ("Compare with original" at a section, the list), never by itself.
 */

const LIST_WIDTH = 170;
const GRIP_WIDTH = 9;
const headStyle: CSSProperties = { display: "flex", alignItems: "center", gap: 10, height: 36, padding: "0 12px", background: "white", borderBottom: "1px solid #e5e7eb", fontSize: 12, color: "#64748b", flexShrink: 0 };
const headTitle: CSSProperties = { color: "#1a2a4a", whiteSpace: "nowrap" };

/**
 * The page's parts (`children`) as they are, or, with `on`, beside the original over the whole window. They are the same elements either way,
 * so nothing typed is lost by opening or closing it.
 */
export function SideBySide({ on, title, hint, buttons, list, original, parts, children }: {
  on: boolean;
  title: string;
  /** Said above the parts. */
  hint: string;
  buttons: ReactNode;
  /** The sections, to go to one on both sides. */
  list: ReactNode;
  /** Kept once it was opened: the file is loaded once, and stays at its page. */
  original: ReactNode;
  /** The side with the parts, for going to one of them. */
  parts: RefObject<HTMLDivElement>;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  /** The original's share of the two sides, in percent. */
  const [share, setShare] = useState(50);
  const [dragging, setDragging] = useState(false);
  const size = (percent: number) => setShare(Math.min(75, Math.max(25, percent)));
  const drag = (x: number) => {
    const all = row.current!.getBoundingClientRect();
    size(((x - all.left - LIST_WIDTH) / (all.width - LIST_WIDTH - GRIP_WIDTH)) * 100);
  };
  return (
    // Over the site's menu, under its dialogs.
    <div data-compare={on ? "" : undefined} style={on ? { position: "fixed", inset: 0, zIndex: 40, display: "flex", flexDirection: "column", background: "#f5f6fa" } : undefined}>
      {on && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 14px", background: "white", borderBottom: "1px solid #e5e7eb", flexShrink: 0 }}>
          <h2 style={{ fontSize: 15, fontWeight: 700, color: "#1a2a4a", margin: "0 auto 0 0" }}>{title}</h2>
          {buttons}
        </div>
      )}
      <div ref={row} style={on ? { flex: 1, minHeight: 0, display: "flex" } : undefined}>
        {on && <nav data-compare-list="" style={{ width: LIST_WIDTH, flexShrink: 0, overflowY: "auto", padding: 8, background: "white", borderRight: "1px solid #e5e7eb" }}>{list}</nav>}
        {/* (A PDF viewer would keep the mouse to itself while the edge is dragged across it.) */}
        {original && <div data-compare-original="" className="screen-only" style={on ? { flex: `${share} 1 0`, minWidth: 0, display: "flex", flexDirection: "column", pointerEvents: dragging ? "none" : undefined } : { display: "none" }}>{original}</div>}
        {on && (
          <div
            data-compare-grip="" role="separator" aria-orientation="vertical" aria-label="Width of the two sides" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(share)} tabIndex={0}
            title="Drag to make one side wider. Double-click: both the same."
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
            onPointerMove={(e) => { if (dragging) drag(e.clientX); }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
            onDoubleClick={() => setShare(50)}
            onKeyDown={(e) => { if (e.key === "ArrowLeft") size(share - 5); else if (e.key === "ArrowRight") size(share + 5); }}
            style={{ width: GRIP_WIDTH, flexShrink: 0, cursor: "col-resize", touchAction: "none", background: dragging ? "#93c5fd" : "#e2e6ec" }}
          />
        )}
        <div style={on ? { flex: `${100 - share} 1 0`, minWidth: 0, display: "flex", flexDirection: "column" } : undefined}>
          {on && <div style={headStyle}><strong style={headTitle}>The parts read from it</strong> {hint}</div>}
          <div ref={parts} style={on ? { flex: 1, minHeight: 0, overflowY: "auto", padding: 14 } : undefined}>{children}</div>
        </div>
      </div>
    </div>
  );
}

/** What the original is asked to show: a section, one of its paragraphs, or (neither) its beginning. `n` tells one press from the next. */
export interface Place {
  n: number;
  /** The parts as they were then. */
  sections: BaselineSection[];
  sectionId?: string;
  paragraphId?: string;
}

function nameOf({ sections, sectionId, paragraphId }: Place): string {
  const s = sections.find((x) => x.id === sectionId);
  const paragraph = s ? s.paragraphs.findIndex((p) => p.id === paragraphId) + 1 : 0;
  return s ? `${s.title}${paragraph ? `, paragraph ${paragraph}` : ""}` : "";
}

/** The original itself. Drawn again only for a new place: typing in the parts leaves it alone. */
export const OriginalPane = memo(function OriginalPane({ reportId, inspectionId, name, place }: {
  /** The prior report's id. */
  reportId: string;
  /** The inspection it was made from; null for an uploaded PDF. */
  inspectionId: string | null;
  name: string;
  place: Place;
}) {
  return inspectionId ? <InspectionReport id={inspectionId} name={name} place={place} /> : <PdfReport reportId={reportId} name={name} place={place} />;
});

/** `note`: where it is; `missing`: that it does not hold what was asked for. */
function PaneHead({ name, note, missing, href }: { name: string; note?: string; missing?: string; href: string }) {
  return (
    <div style={headStyle}>
      <strong style={headTitle}>Original report</strong>
      <span title={name} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>{name}</span>
      <span data-compare-note="" role="status" style={{ whiteSpace: "nowrap", color: missing ? "#b45309" : undefined }}>{missing || note}</span>
      <a href={href} target="_blank" rel="noreferrer" title="Open the original in a new tab" style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4, color: "#2563eb", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}>
        <ExternalLink size={12} /> New tab
      </a>
    </div>
  );
}

const Said = ({ children }: { children: ReactNode }) => <p data-compare-said="" style={{ padding: 24, margin: 0, fontSize: 13, color: "#64748b", lineHeight: 1.5 }}>{children}</p>;

/** An uploaded PDF, in the browser's own viewer. */
function PdfReport({ reportId, name, place }: { reportId: string; name: string; place: Place }) {
  const [file, setFile] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(1);
  useEffect(() => {
    let live = true;
    let url = "";
    setProblem(null);
    // Taken in as a file of this page: a link to it works for some minutes only (so a new one is asked for), and the server lets no other
    // site show it in a frame. Not through the browser's cache: a long report can be too big for it, and then the download fails.
    const load = async () => {
      const { pdfUrl } = await postDilapApi.get(reportId);
      if (!live) return;
      const res = pdfUrl ? await fetch(resolveMediaUrl(pdfUrl), { cache: "no-store" }) : null;
      if (!res?.ok) throw new Error("The original report could not be loaded.");
      const blob = new Blob([await res.arrayBuffer()], { type: "application/pdf" });
      if (live) setFile((url = URL.createObjectURL(blob)));
    };
    load().catch((e) => live && setProblem(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [reportId, attempt]);

  const section = place.sections.find((s) => s.id === place.sectionId);
  const page = section ? pageOf(section, place.paragraphId) : 1;
  // A viewer that is open cannot be told to turn to another page, so each place opens a new one. For a part that is not in the report it stays.
  const [shown, setShown] = useState({ n: place.n, page: page ?? 1 });
  useEffect(() => { if (page) setShown({ n: place.n, page }); }, [place, page]);
  return (
    <>
      <PaneHead name={name} note={file && page ? `Page ${page}` : undefined} missing={page ? undefined : `${nameOf(place)} was added here: it has no page in the report.`} href={priorPdfPath(reportId)} />
      {problem ? <Said>{problem} <button type="button" data-compare-again="" onClick={() => setAttempt((n) => n + 1)} style={btnLink}>Try again</button></Said>
        : !file ? <Said>Loading the original report. A long one with many photos takes a moment…</Said>
        : navigator.pdfViewerEnabled === false ? <Said>This browser does not show PDFs inside a page. Use “New tab” above and put the two windows side by side.</Said>
        : <iframe key={shown.n} data-compare-pdf={shown.page} title="Original report" src={`${file}#page=${shown.page}&view=FitH&navpanes=0`} style={{ flex: 1, minHeight: 0, width: "100%", border: 0 }} />}
    </>
  );
}

/** The report's lines and photos from top to bottom, each with its element: a line is the text that stands in one block of the page. */
function linesIn(report: HTMLElement): (ReportLine & { el: HTMLElement })[] {
  // (Not the table of the Condition Summary: its names are links to the sections.)
  const table = new Set([...report.querySelectorAll('a[href^="#"]')].map((a) => a.parentElement?.parentElement));
  const lines: (ReportLine & { el: HTMLElement })[] = [];
  const nodes = document.createTreeWalker(report, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    const node = nodes.currentNode;
    if (node instanceof HTMLImageElement) lines.push({ el: node, photo: node.src });
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
    const el = node.parentElement!.closest<HTMLElement>("p, li, div, td, th, h1, h2, h3, h4")!;
    const last = lines[lines.length - 1];
    if (last?.el === el) last.text += node.textContent;
    else if (!table.has(el.parentElement)) lines.push({ el, text: node.textContent });
  }
  return lines;
}

/** An inspection done in the app: its report, as the report page prints it. */
function InspectionReport({ id, name, place }: { id: string; name: string; place: Place }) {
  const { getUser, loading } = useAppData();
  const { inspection: loaded, loadingDetail } = useInspectionDetail(id);
  const inspection = useMemo(() => loaded && withoutRetiredSentences(withoutDeletedPhotos(loaded)), [loaded]);
  const { original: earlier, error } = useInspectionOriginal(inspection);
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    let live = true;
    getReportLock(id).then((l) => live && setLocked(l), () => undefined);
    return () => { live = false; };
  }, [id]);
  const reviewed = !loaded || reportReview(loaded).reviewed;

  const view = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(false);
  const ready = !!inspection && earlier !== undefined;
  useEffect(() => {
    if (!ready || !view.current) return;
    const lines = linesIn(view.current);
    const line = place.sectionId ? lines[lineOf(lines, place.sections, place.sectionId, place.paragraphId)] : undefined;
    setMissing(!!place.sectionId && !line);
    if (!line) {
      if (!place.sectionId) view.current.scrollTop = 0;
      return;
    }
    view.current.scrollTop += line.el.getBoundingClientRect().top - view.current.getBoundingClientRect().top - 40;
    // Lit up for a moment, so that the eye finds it.
    const lit = { backgroundColor: "#fde68a", outline: "6px solid #fde68a" };
    line.el.animate([lit, { ...lit, offset: 0.6 }, {}], { duration: 2500 });
  }, [place, ready]);

  const report = useMemo(() => {
    if (!inspection || earlier === undefined) return null;
    // The parts were made from every section, so every one is shown, approved or not.
    const whole = { ...inspection, sections: inspection.sections.map((s) => ({ ...s, reviewStatus: "approved" as const })) };
    // (Not today's date, as the report page has it: it would be taken for the "Date of the report" that is asked for beside it.)
    const header = { ...buildReportHeader(whole, getUser(whole.inspectorId)), reportDate: "the day it is downloaded" };
    return <ReportBody inspection={whole} construction={null} prePurchase={null} postDilap={earlier} header={header} />;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- drawn again when the report changes, not when the list of users is read again
  }, [inspection, earlier]);

  const warning = { fontSize: 12, lineHeight: 1.45, color: "#92400e", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, padding: "8px 12px", margin: "0 0 10px" };
  return (
    <>
      <PaneHead name={name} missing={missing ? `${nameOf(place)} was not found in the report.` : undefined} href={reviewed ? `/report/${id}` : `/admin/inspections/${id}`} />
      <div ref={view} data-compare-report="" style={{ flex: 1, minHeight: 0, overflowY: "auto", background: "#eef1f6", padding: 12 }}>
        {!report ? (
          <Said>{error ? `The original report could not be loaded: ${error}` : loading || loadingDetail || inspection ? "Loading the original report…" : "The prior inspection could not be loaded."}</Said>
        ) : (
          <>
            {!reviewed && <p data-compare-warning="review" style={warning}>Not every section of this report is approved yet. It is shown here for comparing only.</p>}
            {locked && <p data-compare-warning="final" style={warning}>A final version was uploaded for this report. The client got that one, and it can differ from this: use “New tab” to download it.</p>}
            <div style={{ background: "white", padding: "26px 28px", borderRadius: 8, boxShadow: "0 1px 6px rgba(0,0,0,0.1)", ...reportTextStyle(false), ...DILAPIDATION_BRAND }}>{report}</div>
          </>
        )}
      </div>
    </>
  );
}
