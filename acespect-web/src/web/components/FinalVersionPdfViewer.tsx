import { useEffect, useState, type CSSProperties } from "react";
import { Download, X } from "lucide-react";
import { downloadFinalVersionPdf, fetchFinalVersionPdf, PDF_LOADING_MESSAGE, statusOf, type FinalVersion } from "../finalReports";
import { reportTokens } from "./reportKit";

/**
 * Read-only viewer for one Final Report Version: the PDF the server makes from the stored .docx (view.pdf), shown in the browser's own PDF
 * viewer, with "Download PDF" and "Close". While the PDF is made it says so; if that fails it shows the server's message.
 */
export function FinalVersionPdfViewer({ inspectionId, version, onClose }: { inspectionId: string; version: FinalVersion; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let gone = false;
    let made: string | null = null;
    setUrl(null);
    setError(null);
    fetchFinalVersionPdf(inspectionId, version.id)
      .then((blob) => { if (gone) return; made = URL.createObjectURL(blob); setUrl(made); })
      .catch((e) => { if (!gone) setError(e instanceof Error ? e.message : "The PDF could not be made"); });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [inspectionId, version.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function download() {
    setDownloading(true);
    try {
      await downloadFinalVersionPdf(inspectionId, version);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The download failed");
    } finally {
      setDownloading(false);
    }
  }

  const superseded = statusOf(version) === "superseded";
  return (
    <div role="dialog" aria-modal="true" aria-label={`Version ${version.versionNumber} (read-only PDF)`} data-final-pdf-viewer="" style={overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={box}>
        <div style={bar}>
          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: "14px" }}>Version {version.versionNumber}</strong>
            <span style={{ fontSize: "12px", color: superseded ? "#7f1d1d" : "#15803d", marginLeft: "8px", fontWeight: 700 }}>{superseded ? "Superseded" : "Current final"}</span>
            <span style={{ fontSize: "12px", color: "#64748b", marginLeft: "8px" }}>Read-only PDF</span>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button type="button" data-final-pdf-download="" onClick={() => void download()} disabled={downloading || !url} style={{ ...button, opacity: downloading || !url ? 0.6 : 1 }}>
              <Download size={14} /> {downloading ? "Downloading…" : "Download PDF"}
            </button>
            <button type="button" data-final-pdf-close="" onClick={onClose} style={{ ...button, borderColor: "#e5e7eb", color: "#374151" }} aria-label="Close">
              <X size={14} /> Close
            </button>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, background: "#525659", position: "relative" }}>
          {url && <iframe title={`Version ${version.versionNumber} PDF`} src={url} data-final-pdf-frame="" style={{ border: "none", width: "100%", height: "100%", display: "block" }} />}
          {!url && !error && <p role="status" data-final-pdf-loading="" style={message}>{PDF_LOADING_MESSAGE}</p>}
          {error && <p role="alert" data-final-pdf-error="" style={{ ...message, color: "#fecaca" }}>{error}</p>}
        </div>
      </div>
    </div>
  );
}

const overlay: CSSProperties = { position: "fixed", inset: 0, background: "rgba(15,23,42,0.6)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", boxSizing: "border-box" };
const box: CSSProperties = { background: "white", borderRadius: "10px", width: "min(1100px, 100%)", height: "min(92vh, 100%)", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 10px 40px rgba(0,0,0,0.3)", fontFamily: "Inter, system-ui, sans-serif", color: "#1a2a4a" };
const bar: CSSProperties = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "10px 14px", borderBottom: "1px solid #e5e7eb", flexWrap: "wrap" };
const button: CSSProperties = { display: "inline-flex", alignItems: "center", gap: "6px", padding: "7px 12px", borderRadius: "8px", border: `1.5px solid ${reportTokens.accent}`, background: "white", color: reportTokens.accent, fontSize: "12px", fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" };
const message: CSSProperties = { color: "white", fontSize: "14px", textAlign: "center", padding: "40px 20px", margin: 0 };
