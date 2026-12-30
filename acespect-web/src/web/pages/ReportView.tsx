import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { InlineText } from "../components/InlineText";
import { canEditInspection } from "../reviewerQueue";
import { ArrowLeft, Printer, Download, FileText, Lock } from "lucide-react";
import type { FormSection, Inspection } from "../mockData";
import { buildReportHeader, type ReportHeader, isSingleStorey, withExcludedPhotosRemoved, withoutDeletedPhotos, withoutRetiredSentences } from "../report";
import { useAppData, useInspectionDetail } from "../data";
import { openReportFile, prepareReports, reportFileName, signInAgainHref, type ReadyReport } from "../reportFile";
import { SignInAgainError } from "../reportJob";
import { reportBackAction, reviewPagePath } from "../reportPage";
import { ReportCover } from "../components/ReportCover";
import { headingText, ReportHeadingsContext } from "../components/SectionHeading";
import { FinalReportVersions } from "../components/FinalReportVersions";
import { getReportLock, REPORT_LOCKED_MESSAGE } from "../finalReports";
import { reportReview } from "../reportReview";
import { ReportNotReviewedNotice } from "../components/ReportNotReviewed";
import { sectionPhotoArchiveUrl } from "../photoArchive";
import { ReportDescription } from "../components/ReportDescription";
import { ReportScope } from "../components/ReportScope";
import { ReportConditions } from "../components/ReportConditions";
import { ReportAgreement } from "../components/ReportAgreement";
import { printsAgreement } from "../reportAgreement";
import { ReportSection } from "../components/ReportSection";
import { ReportConditionSummary, type ConditionSummaryCategory } from "../components/ReportConditionSummary";
import { ReportPoolSpaDisclaimer } from "../components/ReportPoolSpaDisclaimer";
import { printsPoolSpaDisclaimer } from "../poolSpaPresence";
import { reportProfileOf } from "../wording/profile";
import { wordingFor } from "../wording/registry";
import { printedHeading } from "../wording/types";
import type { AnswerTree, ConditionSummaryRow } from "../templateFields";
import { DILAPIDATION_BRAND, PhotoNumberProvider, ReportWordingStyleContext, reportTextStyle, reportTokens, SectionBand } from "../components/reportKit";
import { ConstructionReportBody, useConstructionReport } from "../construction/ConstructionReport";
import type { ConstructionReportModel } from "../construction/reportModel";
import { bodyPieces, type ReportPiece } from "../reportParts";
import { PrePurchaseReportBody, usePrePurchaseSections } from "../prepurchase/PrePurchaseReport";
import { PostDilapReportBody, useInspectionOriginal } from "../postdilap/PostDilapReport";
import type { InspectionOriginal } from "../postDilapApi";

/** No headings of the inspection's own (item 13): the template's throughout. */
const NO_HEADINGS: Record<string, string> = {};

/** Slug used to group sections — backend `key`, or `id` for mock data. */
const slug = (s: Pick<FormSection, "id" | "key">): string => s.key ?? s.id;

/** The `id` each report section carries, so the Condition Summary's topics can link straight to it. */
const sectionAnchorId = (id: string): string => `section-${id}`;

export function ReportView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { getUser, loading, currentUser } = useAppData();
  // The "Edit text" jump on each section: for a reviewer or admin who can edit this inspection, on screen only -- never in the PDF / Word
  // file, which the server makes from this same page in a headless browser (navigator.webdriver).
  const canEditText = !!currentUser && !(typeof navigator !== "undefined" && navigator.webdriver);
  const { inspection: loaded, loadingDetail } = useInspectionDetail(id);
  // Printed without "No defects were observed.", which an older saved section text can still hold (report.ts).
  // Deleted photos (item 11) are never printed, numbered or counted.
  const inspection = useMemo(() => (loaded ? withoutRetiredSentences(withoutDeletedPhotos(loaded)) : loaded), [loaded]);
  // A Construction Stage inspection has its own report layout (undefined while its templates load).
  const construction = useConstructionReport(inspection);
  // Pre-Purchase / Apartment is laid out as the Construction reports are (undefined while its templates load, null for any other report).
  const prePurchase = usePrePurchaseSections(inspection);
  // A post-dilapidation made from an original report has its own layout (undefined while the original loads, null for any other report).
  const { original: postDilap, error: postDilapError } = useInspectionOriginal(inspection);
  const [downloading, setDownloading] = useState(false);
  // "Preparing report… loading photographs (120 of 250)" while the server makes the file in the background.
  const [progress, setProgress] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // The finished file, offered as a button here too ("Open PDF" / "Download Word"): the person clicks it, so the browser allows it.
  const [ready, setReady] = useState<ReadyReport | null>(null);
  const [signInAgain, setSignInAgain] = useState(false);
  // Locked once a final version is uploaded (Final Report Versions): no download buttons and no report body, so it cannot be printed from
  // the browser either -- the server refuses the report files for every role anyway. The report printer (headless, navigator.webdriver) is
  // only ever sent here while unlocked (the server checks first), so it does not ask.
  const printer = typeof navigator !== "undefined" && !!navigator.webdriver;
  const [reportLock, setReportLock] = useState<"checking" | "locked" | "unlocked" | "error">(printer ? "unlocked" : "checking");
  useEffect(() => {
    if (printer || !id) return;
    let live = true;
    getReportLock(id).then(
      (locked) => { if (live) setReportLock(locked ? "locked" : "unlocked"); },
      () => { if (live) setReportLock("error"); },
    );
    return () => { live = false; };
  }, [id, printer]);

  // Both files made ahead as soon as the report can be downloaded (unlocked, every section approved), once per visit: the PDF and Word
  // buttons are then answered at once, while the inspection stays as it is (the server makes them again if it changes). Never from the
  // report printer itself.
  const reviewedNow = !!inspection && reportReview(inspection).reviewed;
  const [prepared, setPrepared] = useState(false);
  useEffect(() => {
    if (printer || !id || prepared || reportLock !== "unlocked" || !reviewedNow) return;
    setPrepared(true);
    void prepareReports(id);
  }, [id, printer, prepared, reportLock, reviewedNow]);

  // The actual branded PDF (real logo, per-page footer, page breaks) --
  // generated server-side by the backend's own Puppeteer pipeline, not the
  // browser's own Print dialog (which the toolbar's other button still
  // uses, and which has none of that branding). Needs a manual fetch with
  // the auth header, since a plain <a href> can't attach one and the
  // endpoint requires it.
  // The same report as a PDF or an editable Word file -- both made server-side from this same report page.
  // Opens in a new tab. The tab is opened straight away (inside the click, so the browser does not block it as a pop-up) and shows a
  // short "Preparing" note while the server builds the file; then a PDF shows in the browser's own viewer, and a Word file (which a
  // browser cannot show) is saved from that tab under its proper name. If the browser blocks new tabs, the file downloads here as before.
  // (the body is openReportFile in reportFile.ts)
  async function handleDownload(format: "pdf" | "docx") {
    if (!id || reportLock !== "unlocked" || (inspection && !printer && !reportReview(inspection).reviewed)) return;
    setDownloading(true);
    setDownloadError(null);
    setReady(null);
    setSignInAgain(false);
    try {
      setReady(await openReportFile(id, format, reportFileName({ id, jobNo: inspection?.jobNo }, postDilap ? "post-dilapidation" : prePurchase ? "pre-purchase" : !!construction, format), setProgress));
    } catch (e) {
      if (e instanceof SignInAgainError) setSignInAgain(true);
      setDownloadError(e instanceof Error ? e.message : "Failed to download the report");
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  }

  if (inspection?.baselineReportId && postDilapError) {
    return <div style={{ padding: "48px", textAlign: "center", color: "#b91c1c", fontFamily: "Inter, sans-serif" }}>The original report could not be loaded: {postDilapError}</div>;
  }
  if (!inspection || construction === undefined || prePurchase === undefined || postDilap === undefined) {
    return (
      <div style={{ padding: "48px", textAlign: "center", color: "#94a3b8", fontFamily: "Inter, sans-serif" }}>
        {loading || loadingDetail || (inspection && (construction === undefined || prePurchase === undefined)) ? "Loading…" : "Inspection not found."}
      </div>
    );
  }

  const r = buildReportHeader(inspection, getUser(inspection.inspectorId));

  // Not reviewed yet (back with the inspector, or a section other than Job Information not approved -- reportReview.ts, the rule the server
  // applies too): no report body
  // and no download buttons, the message instead. The report printer (headless) is only ever sent here once the server has checked, so it
  // does not ask (the same as the final-version lock above); the report it prints is unchanged.
  const review = printer ? null : reportReview(inspection);
  const showReport = reportLock === "unlocked" && (!review || review.reviewed);

  return (
    <div
      className="report-scroll"
      style={{ minHeight: "100vh", background: "#eef1f6", padding: "24px 16px", fontFamily: reportTokens.font }}
    >
      {/* Toolbar (hidden when printing) */}
      <div
        className="report-toolbar"
        style={{
          maxWidth: "820px",
          margin: "0 auto 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
        }}
      >
        <button
          onClick={() => {
            // Opened in its own tab by the review page's Report button: close it (the review page is still open behind it).
            if (reportBackAction(window.history.length) === "back") return navigate(-1);
            window.close();
            // The browser did not let the tab close: show the inspection's review page here.
            if (!window.closed) navigate(reviewPagePath(currentUser?.role, inspection.id));
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            padding: "8px 14px",
            borderRadius: "8px",
            border: "1px solid #e5e7eb",
            background: "white",
            color: "#374151",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <ArrowLeft size={15} /> Back
        </button>
        <span style={{ fontSize: "12px", color: "#64748b", fontFamily: "monospace" }}>{r.ourReference}</span>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          {downloadError && (
            <span style={{ fontSize: "12px", color: "#dc2626", fontWeight: 600 }}>{downloadError}</span>
          )}
          {signInAgain && (
            <a href={signInAgainHref()} data-report-sign-in="" style={{ fontSize: "12px", fontWeight: 700, color: reportTokens.accent }}>Sign in again</a>
          )}
          {ready && !downloading && showReport && (
            <button
              type="button"
              onClick={() => ready.open()}
              data-report-ready={ready.format}
              title={`${ready.fileName} is ready`}
              style={{ display: "flex", alignItems: "center", gap: "7px", padding: "9px 18px", borderRadius: "8px", border: "none", background: "#15803d", color: "white", fontSize: "13px", fontWeight: 700, cursor: "pointer" }}
            >
              {ready.format === "pdf" ? <Download size={15} /> : <FileText size={15} />} {ready.label}
            </button>
          )}
          {downloading && progress && (
            <span role="status" data-report-progress="" style={{ fontSize: "12px", color: "#475569", fontWeight: 600 }}>{progress}</span>
          )}
          {showReport && (<>
          <button
            onClick={() => handleDownload("pdf")}
            disabled={downloading}
            title="The real branded report (logo, per-page footer, page breaks) -- generated server-side, not a browser print."
            style={{
              display: "flex",
              alignItems: "center",
              gap: "7px",
              padding: "9px 18px",
              borderRadius: "8px",
              border: "none",
              background: `linear-gradient(135deg, #0f1d35, ${reportTokens.accent})`,
              color: "white",
              fontSize: "13px",
              fontWeight: 700,
              cursor: downloading ? "wait" : "pointer",
              opacity: downloading ? 0.7 : 1,
              boxShadow: "0 2px 8px rgba(26,42,74,0.3)",
            }}
          >
            <Download size={15} /> {downloading ? "Preparing report…" : "Download PDF"}
          </button>
          <button
            onClick={() => handleDownload("docx")}
            disabled={downloading}
            title="The same report as an editable Word document -- generated server-side."
            style={{
              display: "flex",
              alignItems: "center",
              gap: "7px",
              padding: "9px 18px",
              borderRadius: "8px",
              border: `1.5px solid ${reportTokens.accent}`,
              background: "white",
              color: reportTokens.accent,
              fontSize: "13px",
              fontWeight: 700,
              cursor: downloading ? "wait" : "pointer",
              opacity: downloading ? 0.7 : 1,
            }}
          >
            <FileText size={15} /> {downloading ? "Preparing report…" : "Download Word"}
          </button>
          <button
            onClick={() => window.print()}
            title="Your browser's own print dialog -- not the branded report; use Download PDF for that."
            style={{
              display: "flex",
              alignItems: "center",
              gap: "7px",
              padding: "9px 18px",
              borderRadius: "8px",
              border: "1px solid #e5e7eb",
              background: "white",
              color: "#374151",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <Printer size={15} /> Print
          </button>
          </>)}
        </div>
      </div>

      {/* Final Report Versions (admin / reviewer; on screen only -- never in the PDF / Word file the server makes from this page). Version 0's
          Download is this page's own Download Word. */}
      {currentUser && !(typeof navigator !== "undefined" && navigator.webdriver) && (
        <FinalReportVersions inspectionId={inspection.id} role={currentUser.role} onDownloadLive={() => handleDownload("docx")} liveBusy={downloading}
          onLockChange={(locked) => setReportLock(locked ? "locked" : "unlocked")} />
      )}

      {reportLock !== "unlocked" && (
        <div className="report-toolbar" data-report-lock={reportLock} role={reportLock === "locked" ? "alert" : "status"}
          style={{ maxWidth: "820px", margin: "0 auto", background: "white", borderRadius: "10px", border: `1px solid ${reportLock === "locked" ? "#fcd34d" : "#e5e7eb"}`, padding: "28px 24px", textAlign: "center", color: "#1a2a4a", fontFamily: "Inter, system-ui, sans-serif" }}>
          {reportLock === "locked" ? (
            <>
              <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "15px", fontWeight: 800 }}><Lock size={16} /> Report locked</div>
              <p data-report-locked-message="" style={{ margin: "8px 0 0", fontSize: "14px", color: "#334155" }}>{REPORT_LOCKED_MESSAGE}</p>
            </>
          ) : reportLock === "error" ? (
            <p style={{ margin: 0, fontSize: "14px", color: "#b91c1c" }}>Could not check whether this report is locked. Reload the page to try again.</p>
          ) : (
            <p style={{ margin: 0, fontSize: "14px", color: "#94a3b8" }}>Loading…</p>
          )}
        </div>
      )}

      {reportLock === "unlocked" && review && !review.reviewed && <ReportNotReviewedNotice review={review} />}

      {/* The document page (not rendered while the report is locked or not reviewed yet, or until that is known) */}
      {showReport && (
      <div
        className="report-page"
        style={{
          maxWidth: "820px",
          margin: "0 auto",
          background: "white",
          padding: "64px 72px",
          borderRadius: "10px",
          boxShadow: "0 4px 28px rgba(0,0,0,0.12)",
          ...reportTextStyle(false),
          ...(construction || prePurchase ? {} : DILAPIDATION_BRAND),
        }}
      >
        <ReportBody inspection={inspection} construction={construction} prePurchase={prePurchase} postDilap={postDilap} header={r} canEditText={canEditText} />
      </div>
      )}
    </div>
  );
}

/**
 * What stands on the report's page: the cover, every approved section, and the closing pages. ReportView shows it only when the report may be
 * shown. The check page of a post-dilapidation shows it next to the parts that were made from it (postdilap/CompareWithOriginal.tsx).
 */
export function ReportBody({ inspection, construction, prePurchase, postDilap, header: r, canEditText = false }: {
  /** As it prints: without the deleted photos and the retired sentences. */
  inspection: Inspection;
  /** The layout of its own a report type has; null for a report without it. */
  construction: ConstructionReportModel | null;
  prePurchase: FormSection[] | null;
  postDilap: InspectionOriginal | null;
  header: ReportHeader;
  canEditText?: boolean;
}) {
  const navigate = useNavigate();
  const { currentUser } = useAppData();
  // One storey: no "Ground Floor" sub-heading (report.ts isSingleStorey).
  const singleStorey = isSingleStorey(inspection);
  // The report type decides which wording applies (see wording/registry.ts).
  const reportWording = wordingFor(reportProfileOf(inspection.type ?? "", inspection.propertyType ?? ""));
  // Body = non-cover sections the reviewer has APPROVED (real data from the backend).
  const bodySections = inspection.sections
    .filter((s) => !slug(s).startsWith("job-info"))
    .filter((s) => s.reviewStatus === "approved" && (s.reportText.trim().length > 0 || (reportWording.descriptionPhotosOnly === true && slug(s).startsWith("description"))));

  // Group the approved categories under EXTERNAL / INTERNAL banners, keeping the
  // report order: description → EXTERNAL categories → INTERNAL → notes.
  type RenderItem = { type: "banner"; label: string } | ({ type: "section"; section: (typeof bodySections)[number] } & Omit<ReportPiece, "section">);
  const renderList: RenderItem[] = [];
  let externalBanner = false;
  let internalBanner = false;
  // A report type laid out as its template is (Apartment): each of the template's headings in the template's order, wherever the form asks about it.
  const description = bodySections.find((s) => slug(s).startsWith("description"));
  const pieces = bodyPieces(bodySections.filter((s) => s !== description), reportWording, slug);
  if (description) renderList.push({ type: "section", section: description });
  for (const piece of pieces) {
    const band = piece.band;
    if (band === "EXTERNAL" && !externalBanner) {
      renderList.push({ type: "banner", label: "EXTERNAL" });
      externalBanner = true;
    }
    if (band === "INTERNAL" && !internalBanner) {
      renderList.push({ type: "banner", label: "INTERNAL" });
      internalBanner = true;
    }
    renderList.push({ type: "section", ...piece });
  }

  // Page order after the cover: the Description block first (Description and
  // Overview, Photographs, Scope of Inspection and Comments), then the
  // Condition Summary, then every other category. The Description section is
  // pulled out of the list here so it can sit above the summary.
  const descriptionItem = renderList.find((it) => it.type === "section" && slug(it.section).startsWith("description"));
  const restList = renderList.filter((it) => it !== descriptionItem);

  // Executive Summary (Condition Summary page) -- one category per approved
  // section that actually has condition-graded rows (derived and stored at
  // save time, see templateFields.ts's ConditionSummaryRow); Description
  // and Notes never produce any, so they're naturally excluded without
  // needing their own filter here.
  const conditionSummaryCategories: ConditionSummaryCategory[] = bodySections
    .map((s) => ({
      sectionName: headingText(inspection?.sectionHeadings, s.key, reportWording.sectionTitle?.(slug(s), s.answers as AnswerTree | undefined) || s.name),
      anchorId: sectionAnchorId(s.id),
      rows: (s.fields as unknown as { conditionSummary?: ConditionSummaryRow[] }).conditionSummary ?? [],
    }))
    .filter((c) => c.rows.length > 0);

  return (
    <>
        {/* The reviewer's own headings for this inspection (item 13), printed in place of the template's. */}
        <ReportHeadingsContext.Provider value={inspection.sectionHeadings ?? NO_HEADINGS}>
        {postDilap ? (
          <PostDilapReportBody inspection={inspection} original={postDilap} header={r} />
        ) : construction ? (
          <ConstructionReportBody inspection={inspection} model={construction} header={r} />
        ) : prePurchase ? (
          <PrePurchaseReportBody inspection={inspection} sections={prePurchase} header={r} />
        ) : (
          <>
        {/* Cover / front matter, generated from Job Information */}
        <ReportCover header={r} />

        {/* Report body — approved section report text, written on approval.
            Wrapped in PhotoNumberProvider so every photo across the whole
            document gets one running "Photo N" count in render order,
            letting each section's "Please refer to Photographs X to Y:"
            cite exactly the photos that follow it -- matching the reference
            report's per-item photo cross-referencing instead of one vague
            "Please refer to Photographs:" line repeated everywhere. */}
        <PhotoNumberProvider>
          <ReportWordingStyleContext.Provider value={{ nov2026: printsAgreement(reportProfileOf(inspection.type ?? "", inspection.propertyType ?? "")), inlineRefs: reportWording.photoRefsInline === true }}>
          {/* 1-3. Description and Overview, Photographs, Scope of Inspection
              and Comments -- all rendered by ReportDescription, straight after
              the cover and ABOVE the Condition Summary. */}
          {descriptionItem && descriptionItem.type === "section" && (
            <div className="report-page-break" style={{ marginTop: "40px" }}>
              {renderSection(descriptionItem.section, 0)}
            </div>
          )}

          {/* 4. Condition Summary (formerly "Executive Summary") -- its own
              dedicated page after the Description block. Renders nothing
              (including this wrapper) when there's nothing to summarise yet,
              so an inspection with no approved sections never prints a lone
              near-empty page. */}
          {conditionSummaryCategories.length > 0 && reportWording.conditionSummary !== false && (
            <div className="report-page-break">
              <ReportConditionSummary categories={conditionSummaryCategories} nov2026={printsAgreement(reportProfileOf(inspection.type ?? "", inspection.propertyType ?? ""))} />
            </div>
          )}

          {restList.length > 0 ? (
            <div className="report-page-break" style={{ marginTop: "40px" }}>
              {restList.map((item, i) =>
                item.type === "banner" ? (
                  <SectionBand key={item.label} tone="peach" compact={false}>
                    {item.label}
                  </SectionBand>
                ) : (
                  renderSection(item.section, i, item)
                ),
              )}
            </div>
          ) : (
            renderList.length === 0 && (
              <p
                className="screen-only"
                style={{ marginTop: "32px", fontStyle: "italic", color: reportTokens.inkFaint, fontSize: "13px" }}
              >
                No section report text has been approved yet — once the reviewer approves a section, its
                report text appears here on the official report.
              </p>
            )
          )}

          {/* SCOPE / Conditions always print, on their own fresh page,
              independent of whether Notes (or anything else) has content --
              previously these only rendered as a side effect of iterating
              into the "notes" section inside renderList, so a genuinely
              empty Notes section (the `notes` composer now produces no text
              at all when nothing was notable -- see the report type's wording (src/web/wording/)) would
              have silently dropped this entire legal appendix along with it. */}
          {printsAgreement(reportProfileOf(inspection.type ?? "", inspection.propertyType ?? "")) ? (
            // Dilapidation / Residential House: the office template's Agreement (Nov 2026), which covers both the scope and the conditions.
            <div className="report-page-break">
              <ReportAgreement />
            </div>
          ) : (
            <>
              <div className="report-page-break">
                <ReportScope />
              </div>
              {/* Conditions starts on its own fresh page too, separate from
                  Scope -- previously they shared one page-break (before Scope
                  only), so Conditions just ran on wherever Scope happened to
                  end. */}
              <div className="report-page-break" style={{ marginTop: "20px" }}>
                <ReportConditions />
              </div>
            </>
          )}
          </ReportWordingStyleContext.Provider>
        </PhotoNumberProvider>
          </>
        )}
        </ReportHeadingsContext.Provider>
    </>
  );

  function renderSection(s: (typeof bodySections)[number], i: number, piece?: Omit<ReportPiece, "section">) {
    return (
      <div key={s.id} id={sectionAnchorId(s.id)} style={{ marginTop: i === 0 ? 0 : "16px", position: "relative" }}>
        {canEditText && inspection && canEditInspection(currentUser, inspection) && piece?.showHeading !== false && (
          <button
            type="button"
            className="screen-only"
            data-action="report-edit-text"
            onClick={() => navigate(`${currentUser!.role === "admin" ? "/admin/inspections" : "/reviewer/review"}/${inspection!.id}?section=${encodeURIComponent(s.id)}&edit=text`)}
            title="Edit this section's text in place"
            style={{ position: "absolute", top: 0, right: 0, zIndex: 2, fontSize: "11px", fontWeight: 700, color: "#1d4ed8", background: "#eff6ff", border: "1px solid #93c5fd", borderRadius: "6px", padding: "3px 8px", cursor: "pointer", fontFamily: "Inter, sans-serif" }}
          >
            ✏ Edit text
          </button>
        )}
        {slug(s).startsWith("description") ? (
          /* Description & Overview uses the full template layout */
          <ReportDescription inspection={inspection!} reportText={s.reportText} />
        ) : slug(s).startsWith("notes") ? (
          /* Notes & Post Project: a bold "NOTES" heading + numbered list
             (matching the reference exactly, rather than this section's own
             name and plain paragraphs). SCOPE/Conditions are NOT rendered
             here -- they always print unconditionally further down in this
             file, regardless of whether this section exists or has content.
             The `notes` composer (the report type's wording (src/web/wording/)) only produces text for
             genuinely notable findings -- a checklist item answered "No"
             contributes nothing -- so an inspection with nothing notable
             ends up with empty reportText, and `bodySections`' own filter
             (reportText.trim().length > 0) keeps this branch from ever
             rendering at all, matching the reference report (which omits
             this section entirely rather than printing a page of "Observed?
             No" boilerplate). */
          <>
            <p style={{ fontWeight: 700, margin: "0 0 10px", color: reportTokens.ink, breakAfter: "avoid" }}>NOTES</p>
            <ol style={{ margin: "0 0 10px", paddingLeft: "20px" }}>
              {s.reportText
                .split(/\n{2,}|\n/)
                .map((para) => para.trim())
                .filter(Boolean)
                .map((para, j) => (
                  <li key={j} style={{ margin: "0 0 6px", lineHeight: 1.45, breakInside: "avoid" }}>
                    <InlineText text={para} />
                  </li>
                ))}
            </ol>
          </>
        ) : (
          /* Every inspection category: description → photographs → cracks (described + imaged).
             Filtered first so any photo the reviewer excluded never reaches the printed report. */
          <>
            <ReportSection
              // The heading the report type's template uses for this section, where it differs from the form's name (a part of a
              // section laid out as the template is already carries its heading).
              section={withExcludedPhotosRemoved(s)}
              heading={printedHeading(reportWording, s)}
              hideDamageText={slug(s) in reportWording.composers}
              // A part printed under its own heading: the photos and defects it does not mark itself print with the section's last part.
              generalPhotos={piece?.generalPhotos?.filter((url) => withExcludedPhotosRemoved(s).photos.includes(url))}
              untaggedDefects={piece?.untaggedDefects ?? true}
              showHeading={piece?.showHeading ?? true}
              headingSlot={piece?.headingSlot}
              singleStorey={singleStorey}
              archiveUrl={
                // Only for sections that have photos at all (judged on the unfiltered section, so a section whose
                // photos were all left out of the report still points to its archive).
                piece?.archiveLink !== false && (s.photos.length > 0 || s.damages.some((d) => d.photos.length > 0))
                  ? sectionPhotoArchiveUrl(inspection!.photoArchiveUrl, s.key)
                  : null
              }
            />
            {slug(s).startsWith("pool") && printsPoolSpaDisclaimer(reportWording.poolSpaDisclaimer, s.answers) && <ReportPoolSpaDisclaimer nov2026={printsAgreement(reportProfileOf(inspection?.type ?? "", inspection?.propertyType ?? ""))} />}
          </>
        )}
      </div>
    );
  }
}
