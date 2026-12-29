import type { CSSProperties, ReactNode } from "react";

/**
 * The cover page of every Houspect report -- Construction and Dilapidation alike: the report date, the Client and the references, a navy
 * banner with the kind of report and its title, ruled rows of details, and the sign-off. One component draws it, so the two covers
 * cannot drift apart; each report only says what goes in it (construction/ConstructionReport.tsx, components/ReportCover.tsx).
 * Its colours are the colours of the whole report.
 */
export const COVER_COLORS = { navy: "#1b3a6b", red: "#d1262b", ink: "#1f2937", grey: "#6b7280", rule: "#e5e7eb", font: "Arial, Helvetica, sans-serif" };
const C = COVER_COLORS;

export interface CoverPageProps {
  reportDate: string;
  /** Said before the date on the same line ("Report Date: Thursday, 24 December 2026"); the Construction and PPI covers have none. */
  reportDateLabel?: string;
  clientName: string;
  /** Smaller grey lines under the client's name: "Attn: ...", "Via email: ..." (report.ts clientNoteLines). A "Via email:" line is in italics, as in the office template. */
  clientNotes?: string[];
  /** "Our Reference", "Your Reference": a label and its value each, in the right-hand column. */
  references: [string, string][];
  /** The small spaced line over the title ("CONSTRUCTION REPORT", "DILAPIDATION REPORT"). */
  kicker: string;
  /** The big title in the banner ("Lock-up Stage", "Residential House"). */
  title: string;
  /** The ruled rows of details. */
  rows: [string, ReactNode][];
  signatureName?: string;
  signatureTitle?: string;
  /** The signature drawn above the name (the office template's handwritten signature). */
  signatureImage?: string;
  /** The smaller layout of the reviewer's narrow Report Text panel; the page itself is full size. */
  compact?: boolean;
  /** The logo, shown in the live browser view only (the PDF's own page header already carries it on every page). */
  logo?: ReactNode;
}

/** The signature every report's first page carries above the director's name (Dinuke De Coonghe), as in the office templates. */
export const DEFAULT_SIGNATURE = "/houspect-signature.png";

export function CoverPage(p: CoverPageProps) {
  const compact = !!p.compact;
  const base = compact ? 12 : 14;
  const label: CSSProperties = { fontSize: compact ? "9px" : "10px", fontWeight: 700, letterSpacing: "0.14em", color: C.grey, textTransform: "uppercase" };
  const [firstRef, ...moreRefs] = p.references;

  return (
    <div data-cover="page" style={{ fontFamily: C.font, color: C.ink, fontSize: `${base}px`, lineHeight: 1.45 }}>
      {p.logo && !compact && (
        <div className="screen-only" style={{ display: "flex", justifyContent: "flex-end", marginBottom: "18px" }}>
          {p.logo}
        </div>
      )}
      <div data-cover="date" style={{ fontWeight: 700, fontSize: `${base + 1}px`, margin: "0 0 14px" }}>{p.reportDateLabel ? `${p.reportDateLabel}: ` : ""}{p.reportDate}</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px" }}>
        <div data-cover="client">
          <div data-cover="label" style={label}>Client</div>
          <div data-cover="value" style={{ fontSize: `${base}px`, marginTop: "3px" }}>{p.clientName}</div>
          {(p.clientNotes ?? []).map((n, i) => (
            <div key={i} data-cover="note" style={{ fontSize: `${base - 2}px`, color: C.grey, ...(n.startsWith("Via email:") ? { fontStyle: "italic" } : {}) }}>{n}</div>
          ))}
        </div>
        <div data-cover="refs">
          {firstRef && (
            <div data-cover="ref">
              <div data-cover="label" style={label}>{firstRef[0]}</div>
              <div data-cover="value" style={{ fontSize: `${base}px`, marginTop: "3px" }}>{firstRef[1]}</div>
            </div>
          )}
          {moreRefs.map(([k, v]) => (
            <div key={k} data-cover="ref" style={{ marginTop: "8px" }}>
              <div data-cover="label" style={label}>{k}</div>
              <div data-cover="value" style={{ fontSize: `${base}px`, marginTop: "3px" }}>{v}</div>
            </div>
          ))}
        </div>
      </div>
      <div data-cover="banner" style={{ background: C.navy, borderRight: `${compact ? 6 : 9}px solid ${C.red}`, color: "white", padding: compact ? "14px 18px 16px" : "22px 26px 24px", margin: compact ? "22px 0 20px" : "34px 0 30px" }}>
        <div data-cover="kicker" style={{ fontSize: compact ? "10px" : "12.5px", fontWeight: 700, letterSpacing: "0.3em", textTransform: "uppercase", opacity: 0.92 }}>{p.kicker}</div>
        <div data-cover="title" style={{ fontSize: compact ? "24px" : "36px", fontWeight: 700, marginTop: "6px", lineHeight: 1.1 }}>{p.title}</div>
      </div>
      <div data-cover="rows">
        {p.rows.map(([k, v]) => (
          <div key={k} data-cover="row" style={{ display: "grid", gridTemplateColumns: `${compact ? 120 : 166}px 1fr`, gap: "14px", padding: "9px 0", borderBottom: `1px solid ${C.rule}`, breakInside: "avoid" }}>
            <div data-cover="row-label" style={{ ...label, paddingTop: "3px" }}>{k}</div>
            <div data-cover="row-value" style={{ fontSize: `${base}px` }}>{v}</div>
          </div>
        ))}
      </div>
      {(p.signatureName || p.signatureTitle) && (
        // One unbreakable block, so the name is never left on one page and the title on the next.
        <div data-cover="signature" style={{ marginTop: "28px", breakInside: "avoid" }}>
          {p.signatureImage && <img data-cover="sig-image" src={p.signatureImage} alt="Signature" style={{ display: "block", width: compact ? "2cm" : "2.8cm", height: "auto", margin: "0 0 6px" }} />}
          {p.signatureName && <div data-cover="sig-name" style={{ color: C.navy, fontSize: compact ? "14px" : "17px" }}>{p.signatureName}</div>}
          {p.signatureTitle && <div data-cover="sig-title" style={{ color: C.navy, fontSize: compact ? "11px" : "13px", fontWeight: 700 }}>{p.signatureTitle}</div>}
        </div>
      )}
    </div>
  );
}
