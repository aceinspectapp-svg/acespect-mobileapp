import type { DamageRecord, FormSection } from "../mockData";
import { conditionTagColors } from "../conditionGrades";
import { useContext } from "react";
import { Heading, Para, PhotoGrid, PhotoMetaContext, ReportWordingStyleContext, reportTextStyle, reportTokens, SectionBand, usePhotoNumbering } from "./reportKit";
import { InlineText } from "./InlineText";
import { EditableText, ReportEditContext } from "./EditableText";
import { HeadingText } from "./SectionHeading";
import { describeDamage, parseReportLines, unplacedPhotos, type ParsedItem } from "../reportItems";
import { markedPhotos } from "../reportParts";
import { hasInline } from "../textEdits";
import { PHOTO_REF_GENERAL, photoRefOfDefect, photoRefOfItem, photoRefText, photoRefWords } from "../photoRefs";

function ConditionTag({ color, label }: { color: string; label: string }) {
  const c = conditionTagColors(color);
  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        gap: "5px",
        padding: "3px 11px 3px 9px",
        borderRadius: reportTokens.radius,
        background: c.fill,
        borderLeft: `4px solid ${c.bar}`,
        color: c.text,
        letterSpacing: "0.02em",
        margin: "6px 0 4px",
      }}
    >
      {/* Two sizes: the word "Condition:" smaller and lighter, the grade itself larger and bold. */}
      <span style={{ fontSize: "0.74em", fontWeight: 400 }}>Condition:</span>
      <span style={{ fontSize: "0.98em", fontWeight: 700 }}>{label}</span>
    </div>
  );
}

function renderParsedItem(item: ParsedItem, compact: boolean, key: number | string, section: Pick<FormSection, "photos" | "damages" | "answers" | "textEdits">) {
  const damages = section.damages;
  // The reviewer's own words for the photo references (photoRefs.ts).
  const refs = section.textEdits?.blocks;
  switch (item.kind) {
    case "photos":
      return <ItemPhotos key={key} photos={markedPhotos(section, item.keys)} compact={compact} at={String(key)} lead={item.lead} refKey={photoRefOfItem(item.keys)} refs={refs} />;
    case "heading":
      return (
        <Heading key={key} compact={compact}>
          {/* As the reviewer edited it for this inspection, if they did (item 13). */}
          <HeadingText slot={item.slot} template={item.text} />
        </Heading>
      );
    case "roomhead":
      return (
        <Heading key={key} compact={compact} level={3}>
          {item.text}
        </Heading>
      );
    case "floorband":
      return (
        <SectionBand key={key} tone="khaki" compact={compact}>
          {item.text}
        </SectionBand>
      );
    case "cond":
      return <ConditionTag key={key} color={item.color} label={item.label} />;
    case "defect":
      return <DefectBlock key={key} text={item.text} line={item.line} damage={damages[item.index]} index={item.index} compact={compact} refs={refs} />;
    case "item":
      return (
        <div key={key} style={{ margin: "0 0 6px" }}>
          <p style={{ margin: "0 0 1px", fontWeight: 700, breakAfter: "avoid" }}>{item.heading}</p>
          <Para style={{ margin: "0 0 2px" }}><LineText text={item.text} line={item.line} /></Para>
        </div>
      );
    case "para":
      return <Para key={key}><LineText text={item.text} line={item.line} /></Para>;
    case "bullet":
      return (
        <div key={key} data-bullet="" style={{ display: "flex", gap: "10px", margin: "0 0 4px", breakInside: "avoid" }}>
          <span style={{ color: "#d1262b", lineHeight: 1.45 }}>•</span>
          <span style={{ flex: 1, lineHeight: 1.45, color: reportTokens.ink }}><LineText text={item.text} line={item.line} /></span>
        </div>
      );
  }
}

/**
 * One defect: its sentence, then -- directly below it -- that defect's own
 * photos (the "Photographs" field on its entry in the form), in the report's
 * photo grid. Sentence, caption and photos are kept together across a page
 * break. A defect with no photos is just the sentence.
 */
function DefectBlock({ text, line, damage, index, compact, refs }: { text: string; line?: number; damage?: DamageRecord; index: number; compact: boolean; refs?: Record<string, string> }) {
  const photos = damage?.photos ?? [];
  const numbering = usePhotoNumbering(photos, `defect:${damage?.id ?? text}`);
  const { inlineRefs } = useContext(ReportWordingStyleContext);
  // The Industrial-Commercial template: "... 500 millimetres long. Please refer to Photographs 9 to 12." -- one sentence, the photos under it.
  const inline = inlineRefs && photos.length > 0;
  const ref = (asPart: boolean) => <PhotoRef refKey={photoRefOfDefect(index)} standard={numbering.label} start={numbering.start} count={photos.length} refs={refs} inline={asPart} />;
  const sentence = (
    <Para style={{ margin: "0 0 6px" }}>
      <LineText text={text} line={line} />
      {inline ? ref(true) : null}
    </Para>
  );
  if (photos.length === 0) return <div style={{ margin: "0 0 10px" }}>{sentence}</div>;
  if (inline) return <div style={{ margin: "0 0 10px" }}><PhotoGrid photos={photos} compact={compact} startNumber={numbering.start} caption={sentence} /></div>;
  return (
    <div style={{ margin: "0 0 10px" }}>
      <PhotoGrid
        photos={photos}
        compact={compact}
        startNumber={numbering.start}
        caption={
          <>
            {sentence}
            {ref(false)}
          </>
        }
      />
    </div>
  );
}

/** One item's photos, printed where the report text marks them ("PHOTOS::..."): the template's "Please refer to Photographs 9 to 12." under the item. */
function ItemPhotos({ photos, compact, at, lead, refKey, refs }: { photos: string[]; compact: boolean; at: string; lead?: { text: string; line?: number }; refKey: string; refs?: Record<string, string> }) {
  const numbering = usePhotoNumbering(photos, `item:${at}`);
  const ref = (asPart: boolean) => <PhotoRef refKey={refKey} standard={numbering.label} start={numbering.start} count={photos.length} refs={refs} inline={asPart} />;
  // The part's own sentence, ending with its photo reference (the Industrial-Commercial template), kept with its photos.
  const leadPara = lead ? <Para style={{ margin: "0 0 6px" }}><LineText text={lead.text} line={lead.line} />{photos.length ? ref(true) : null}</Para> : null;
  if (photos.length === 0) return leadPara;
  if (leadPara) return <div style={{ margin: "0 0 10px" }}><PhotoGrid photos={photos} compact={compact} startNumber={numbering.start} caption={leadPara} /></div>;
  return (
    <div style={{ margin: "0 0 10px" }}>
      <PhotoGrid
        photos={photos}
        compact={compact}
        startNumber={numbering.start}
        caption={ref(false)}
      />
    </div>
  );
}

/** The section's own general photos (not tied to a defect) -- printed after the defects, with their own photo numbers. */
function GeneralPhotos({ photos, compact, refs }: { photos: string[]; compact: boolean; refs?: Record<string, string> }) {
  const numbering = usePhotoNumbering(photos, "general");
  const { nov2026 } = useContext(ReportWordingStyleContext);
  if (photos.length === 0) return null;
  // The Nov 2026 template's own words: just "Please refer to Photographs 10 to 18."
  const standard = nov2026 ? numbering.label : `General photographs — ${numbering.label.charAt(0).toLowerCase() + numbering.label.slice(1)}`;
  return (
    <div style={{ marginTop: "6px" }}>
      <PhotoGrid
        photos={photos}
        compact={compact}
        startNumber={numbering.start}
        caption={<PhotoRef refKey={PHOTO_REF_GENERAL} standard={standard} start={numbering.start} count={photos.length} refs={refs} />}
      />
    </div>
  );
}

/** Kept here too for the pages that already take it from here. */
export { generalPhotosOf } from "../reportItems";

/** The muted line a group of photos is introduced with. */
const REF_STYLE = { margin: "0 0 4px", fontSize: "0.92em", color: reportTokens.inkMuted } as const;

/**
 * A group's photo reference ("Please refer to Photographs 9 to 12:"): the reviewer's own words for it when they wrote some, with the
 * group's numbers put back (photoRefs.ts), else `standard`. Click-to-edit in the reviewer's preview; emptied there, it is not printed.
 * `inline`: it ends the sentence before it (" Please refer to Photographs 9 to 12.") instead of being a line of its own.
 */
function PhotoRef({ refKey, standard, start, count, refs, inline = false }: {
  refKey: string; standard: string; start?: number; count: number; refs?: Record<string, string>; inline?: boolean;
}) {
  const edit = useContext(ReportEditContext);
  const own = refs?.[refKey];
  const text = own === undefined ? standard : photoRefText(own, start, count);
  if (edit?.saveBlock) {
    const save = (next: string) => edit.saveBlock!(refKey, photoRefWords(next, start, count), photoRefWords(standard, start, count));
    const body = <EditableText text={text} emptyHint="No photo reference (click to write one)" onSave={save} />;
    return inline ? <> {body}</> : <Para style={REF_STYLE}>{body}</Para>;
  }
  if (!text) return null;
  const words = hasInline(text) ? <InlineText text={text} /> : text;
  if (inline) return typeof words === "string" ? <>{` ${words}`}</> : <> {words}</>;
  return <Para style={REF_STYLE}>{words}</Para>;
}

/**
 * Chromium's print pagination (Puppeteer's page.pdf(), see reportPdf.ts)
 * does not reliably honor `break-after: avoid` on a heading/condition-tag by
 * itself -- a page can still end right on "Driveway" + its condition pill,
 * with the actual description starting fresh on the next page. The
 * technique that *is* reliably honored is `break-inside: avoid` on a
 * wrapper spanning the whole unbreakable chunk (already used for the cover
 * signature in ReportCover.tsx), so this groups each heading/room-head and
 * its condition tag together with the first paragraph that follows them --
 * short enough to never itself need to split, but long enough that a page
 * break can no longer land between a heading and the text that explains it.
 * Any further paragraphs/damages after that stay free to break normally,
 * same as before.
 */
function groupForPagination(items: ParsedItem[]): ParsedItem[][] {
  // The text a heading or condition tag is kept with: a paragraph, or a part's photos led by its own sentence (inline references).
  const isLead = (it: ParsedItem | undefined): boolean => !!it && (it.kind === "para" || (it.kind === "photos" && !!it.lead));
  const groups: ParsedItem[][] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (item.kind === "heading" || item.kind === "roomhead") {
      const group: ParsedItem[] = [item];
      i++;
      if (i < items.length && items[i].kind === "cond") {
        group.push(items[i]);
        i++;
      }
      if (isLead(items[i])) {
        group.push(items[i]);
        i++;
      }
      groups.push(group);
    } else if (item.kind === "cond") {
      const group: ParsedItem[] = [item];
      i++;
      if (isLead(items[i])) {
        group.push(items[i]);
        i++;
      }
      groups.push(group);
    } else {
      groups.push([item]);
      i++;
    }
  }
  return groups;
}

/** "All photographs for Driveway (full archive): Click here" -- the reviewer selects only some photos for the report; this reaches the rest. */
function ArchiveLink({ name, url }: { name: string; url: string }) {
  return (
    <Para style={{ margin: "0 0 6px", fontSize: "0.92em" }}>
      Full photo archive for {name}:{" "}
      <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: "#2563eb", textDecoration: "underline" }}>
        Click here
      </a>
    </Para>
  );
}

/** One crack/damage record: its sentence (optional), its own "Please refer to
 *  Photograph(s) N(-M):" line, and its photos -- a separate component (not
 *  inlined in a .map) because `usePhotoNumbering` is a hook, and each damage
 *  needs its own stable call so React can track them across renders. */
function DamageBlock({
  damage,
  index,
  compact,
  hideDamageText,
  refs,
}: {
  damage: DamageRecord;
  index: number;
  compact: boolean;
  hideDamageText: boolean;
  refs?: Record<string, string>;
}) {
  const numbering = usePhotoNumbering(damage.photos, `damage:${damage.id}`);
  return (
    <div style={{ margin: "10px 0 0" }}>
      {!hideDamageText && <Para style={{ margin: "0 0 6px" }}>{describeDamage(damage)}</Para>}
      {damage.photos.length > 0 && (
        // Caption + grid kept together (same breakInside:avoid technique as
        // every other heading-like line in this report) -- without it, the
        // caption alone can end up as the last line on a page with its
        // photos starting fresh on the next, which reads like the photos
        // reference has gone missing rather than just turned the page.
        <div style={{ breakInside: "avoid" }}>
          <PhotoRef refKey={photoRefOfDefect(index)} standard={numbering.label} start={numbering.start} count={damage.photos.length} refs={refs} />
          <PhotoGrid photos={damage.photos} compact={compact} startNumber={numbering.start} />
        </div>
      )}
    </div>
  );
}

/**
 * A single inspection category rendered as report content: the description, then
 * its photographs, then each crack/damage described with its image. Used in both
 * the official report and the reviewer's Report Content column so they match.
 */
export function ReportSection({
  section,
  heading = section.name,
  printLines,
  showHeading = true,
  compact = false,
  hideDamageText = false,
  archiveUrl,
  generalPhotos,
  untaggedDefects = true,
  headingSlot,
  singleStorey = false,
}: {
  section: FormSection;
  /** The heading it prints under (wording/types.ts printedHeading); "" prints none. Default: the section's name. */
  heading?: string;
  /** What each paragraph of the saved text prints as today, one for one, "" = not printed (savedText.ts). The report page has already done it. */
  printLines?: (lines: string[]) => string[];
  /** Where this section's own heading is kept when the reviewer edits it (item 13): default its key; a part of a section printed under
   *  one of the template's headings gives that heading's place (SectionHeading.tsx partSlot). */
  headingSlot?: string;
  /** The property has one storey (report.ts isSingleStorey): its "Ground Floor" sub-heading is not printed. Two storeys print every floor. */
  singleStorey?: boolean;
  /** The photos printed last. Default: the section's photos that no defect and no PHOTOS mark in its text prints. */
  generalPhotos?: string[];
  /** False: the defects no sentence names are printed with another piece of this section (see reportParts.ts). */
  untaggedDefects?: boolean;
  /** Link to this section's full photo archive (its own sub-folder in the job's photo folder) -- printed under the section title so the client can reach every photo the inspector uploaded, not just the ones the reviewer selected for the report. */
  archiveUrl?: string | null;
  showHeading?: boolean;
  compact?: boolean;
  /** True for a section whose reportText already narrates each crack/damage inline (see the report type's wording (src/web/wording/)) -- skip the sentence here so it isn't said twice, but still show that damage's photos. */
  hideDamageText?: boolean;
}) {
  const { inlineRefs } = useContext(ReportWordingStyleContext);
  const paras = section.reportText
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const printed = printLines ? printLines(paras) : paras;

  const deduped = parseReportLines(printed, { heading: showHeading ? heading : "", headingSlot: headingSlot ?? section.key, singleStorey, inlineRefs });
  // The Industrial-Commercial template: a part's sentence ends with its photo reference and its photos follow it, so the paragraph
  // right before a part's photos becomes their lead-in.
  const items: ParsedItem[] = [];
  for (const it of deduped) {
    const prev = items[items.length - 1];
    if (inlineRefs && it.kind === "photos" && prev?.kind === "para") {
      items[items.length - 1] = { ...it, lead: { text: prev.text, line: prev.line } };
    } else items.push(it);
  }
  const groups = groupForPagination(items);
  // Defects whose sentence carries no tag (a report saved before defects were paired with their photos) keep the older layout: their photos follow the text.
  const taggedDefects = new Set(items.flatMap((it) => (it.kind === "defect" ? [it.index] : [])));

  return (
    <PhotoMetaContext.Provider value={section.photoMeta ?? {}}>
    <div style={reportTextStyle(compact)}>
      {/* Description -- with each defect's sentence followed by its own photos */}
      {groups.map((group, gi) => {
        const rendered = group.map((item, ii) => renderParsedItem(item, compact, `${section.id}-${gi}-${ii}`, section));
        // The photo-archive link belongs directly under the heading, which is
        // the first item of the first group -- splice it in right after it
        // instead of hoisting the whole group out of its breakInside wrapper.
        // A section with no heading (its rooms start right under the band) has it first.
        if (gi === 0 && showHeading && archiveUrl) {
          rendered.splice(group[0]?.kind === "heading" ? 1 : 0, 0, <ArchiveLink key={`${section.id}-archive`} name={heading.trim() || section.name} url={archiveUrl} />);
        }
        if (rendered.length === 1) return rendered[0];
        return (
          <div key={`${section.id}-${gi}`} style={{ breakInside: "avoid" }}>
            {rendered}
          </div>
        );
      })}

      {/* Defects without a tagged sentence (older saved text): photos after the text, as before */}
      {untaggedDefects &&
        section.damages.map((d, i) =>
          taggedDefects.has(i) ? null : <DamageBlock key={d.id} damage={d} index={i} compact={compact} hideDamageText={hideDamageText} refs={section.textEdits?.blocks} />,
        )}

      {/* The section's general photographs come last, after every defect -- without the defects' own photos, already printed under each defect.
          (The phone lists every photo taken in the section, defect photos included, so the report would otherwise print those twice.)
          Photos already printed under their item (a PHOTOS mark) are not printed again. */}
      <GeneralPhotos photos={generalPhotos ?? unplacedPhotos(section)} compact={compact} refs={section.textEdits?.blocks} />

      {section.photos.length === 0 && section.damages.length === 0 && paras.length === 0 && (
        <p style={{ color: reportTokens.inkFaint, fontStyle: "italic" }}>No content recorded for this category.</p>
      )}
    </div>
    </PhotoMetaContext.Provider>
  );
}

/** One sentence of the section's text: plain in the report, click-to-edit in the reviewer's preview (saved back to its own line). */
function LineText({ text, line }: { text: string; line?: number }) {
  const edit = useContext(ReportEditContext);
  if (!edit?.saveLine || line === undefined) return <InlineText text={text} />;
  return <EditableText text={text} onSave={(next) => edit.saveLine!(line, next)} />;
}
