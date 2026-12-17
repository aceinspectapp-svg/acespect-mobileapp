/**
 * Small construction stage reports for the tests, laid out like the real ones:
 *  - OFFICE: the office Word template (Nov 2026): cover lines "Label<TAB>:<TAB>value", IDENTIFIED DEFECTS with a location line above each
 *    numbered defect and its photo after it, NOTES (standard wording and site notes), CLIENT QUERIES, then "Items identified at previous
 *    inspection" and "Notes from previous inspection" word for word as the reference screenshot (original wording, update in bold),
 *    then REFERENCES AND GUIDE …;
 *  - APP: the app's own report: cover in two columns, the defects as a table (number | wording), "Severity: …" lines and photo captions,
 *    "↑ Back to summary", the footer "Client: … | Date: … | Job No: …".
 * Each as a Word file (docx) and a PDF (pdfkit, Helvetica / Helvetica-Bold, so bold is a font of its own as in a PDF saved from Word).
 */
import { AlignmentType, Document, Footer, ImageRun, LevelFormat, Packer, Paragraph, Tab, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';

type Seg = [string, boolean?];
export interface Para { kind: 'heading' | 'line' | 'num' | 'bullet' | 'photo' | 'cover' | 'tablenum'; segs?: Seg[]; label?: string; value?: string; no?: string }

export const SCREENSHOT_ITEMS: Seg[][] = [
  [['Based on onsite measures, the 75 mm shortfall along east west elevation is outside the dimensional tolerance threshold (i.e. greater of L/200 or 10mm), assuming 9,830 mm is the documented external building dimension, and 9,755 mm is the accurately measured corresponding external dimension on site. Builder to check. '], ['Appears to be okay. To be reassessed post Registered Building Surveyor frame stage inspection.', true]],
  [['Near northwest corner, slab edge has been patched but appears to be okay. Please refer to Photographs 4137 to 4139. '], ['Checked and okay.', true]],
  [['At the rear of the site towards the northeast corner, a stormwater drain trench has not yet been backfilled.  Please refer to Photographs 4099 to 4101. '], ['No change.', true]],
  [['At west side, near front, water is ponding at a hollow in the ground, approximately 4 metres from water meter.  Plumber to check.  Please refer to Photographs 4079 and 4080. '], ['No Change. Refer report above.', true]],
  [['The polyethylene is not visible to some sections of slab edges. Backfill may need to be scraped back to reveal the black plastic to ensure it has been turned up to the slab edges. Please refer to Photographs 4117 and 4119. '], ['Appears to be okay.', true]],
];
export const SCREENSHOT_NOTES: Seg[][] = [
  [['Due to ground falls towards the rear of the property stormwater may pond and affect the footings specially around the front. Stormwater needs to be controlled on site by the construction company to protect the foundations and surface to be graded to fall away from the building/s – refer to Codes 2. '], ['This item subject to checking as work proceeds and especially at completion.', true]],
  [['Based on Slab Plan, hatch for step down is applied across the full area of bathroom and ensuite. However, the works are done only with a set down for the shower recess. Please refer to the green highlighted areas in the extract and Photographs 4095 and 4105. '], ['Set down is to showers only.  Inspector notes that structural plan and architectural plan are in conflict on this issue.  It appears that showers only are set down.  Builder to check if this is authorised variation. Please refer to Photograph 4221.', true]],
];
const SOURCE: Seg[] = [['Houspect Report V260930 Slab Down, dated 19 October 2026. '], ['Updates in bold.', true]];

export const OFFICE: Para[] = [
  { kind: 'line', segs: [['Tuesday, 17 November 2026']] },
  { kind: 'cover', label: 'Client', value: 'J & K Citizen' },
  { kind: 'cover', label: 'Our Reference', value: 'V261104' },
  { kind: 'heading', segs: [['Construction Report', true]] },
  { kind: 'cover', label: 'Property', value: '12 Sample Street, Testville VIC 3000 (Lot 4)' },
  { kind: 'cover', label: 'Inspection Date', value: 'Monday, 16 November 2026' },
  { kind: 'cover', label: 'Stage', value: 'Frame' },
  { kind: 'heading', segs: [['ROOF FRAME', true]] },
  { kind: 'line', segs: [['Roof trusses     Checked & OK']] },
  { kind: 'heading', segs: [['IDENTIFIED DEFECTS REQUIRING ATTENTION', true]] },
  { kind: 'line', segs: [['Garage', true]] },
  { kind: 'num', segs: [['The bottom plate is not fixed to the slab at the garage door opening. Please refer to Photograph 12.']] },
  { kind: 'photo' },
  { kind: 'line', segs: [['Bedroom 2', true]] },
  { kind: 'num', segs: [['A stud is cracked beside the window opening and needs to be replaced. Please refer to Photographs 14 to 16.']] },
  { kind: 'heading', segs: [['NOTES', true]] },
  { kind: 'bullet', segs: [['The workmanship of the framework is generally to a satisfactory industry standard, except for the defects noted above.']] },
  { kind: 'bullet', segs: [['This inspection is focussed on the key structural items of the framing, bracing and fixing. Minor variations in framing will be subject to additional straightening at pre-plaster stage with packing and trimming to studs and plates.']] },
  { kind: 'bullet', segs: [['Temporary timber props are in place.']] },
  { kind: 'bullet', segs: [['Sections of the security fence are not in position and need to be re-instated.']] },
  { kind: 'heading', segs: [['CLIENT QUERIES;', true]] },
  { kind: 'line', segs: [['Houspect Inspector comments in bold.']] },
  { kind: 'bullet', segs: [['Is the garage slab level? '], ['Checked and okay.', true]] },
  { kind: 'heading', segs: [['Items identified at previous inspection', true]] },
  { kind: 'line', segs: SOURCE },
  ...SCREENSHOT_ITEMS.map((segs): Para => ({ kind: 'num', segs })),
  { kind: 'heading', segs: [['Notes from previous inspection', true]] },
  { kind: 'line', segs: SOURCE },
  ...SCREENSHOT_NOTES.map((segs): Para => ({ kind: 'bullet', segs })),
  { kind: 'heading', segs: [['REFERENCES AND GUIDE TO STANDARDS AND TOLERANCES', true]] },
  { kind: 'line', segs: [['Please refer to the link below for Standards and Tolerances 2026.']] },
  { kind: 'num', segs: [['Not a defect: the references are the end of the report.']] },
];

export const APP: Para[] = [
  { kind: 'cover', label: 'CLIENT', value: 'OUR REFERENCE' },
  { kind: 'cover', label: 'J & K Citizen', value: 'TEST-FR-1' },
  { kind: 'heading', segs: [['CONSTRUCTION REPORT', true]] },
  { kind: 'cover', label: 'PROPERTY', value: '1 Test Lane, Testville VIC 3000' },
  { kind: 'cover', label: 'INSPECTION DATE', value: 'Monday, 16 November 2026' },
  { kind: 'cover', label: 'STAGE', value: 'Frame' },
  { kind: 'heading', segs: [['IDENTIFIED DEFECTS REQUIRING ATTENTION', true]] },
  { kind: 'line', segs: [['↑ Back to summary']] },
  { kind: 'line', segs: [['Site and facilities', true]] },
  { kind: 'line', segs: [['Front yard and driveway', true]] },
  { kind: 'tablenum', no: '1', segs: [['Rubbish Dangerous on Site. Timber offcuts and packaging with protruding nails left across the access path; trip and puncture hazard. Please refer to Photographs 1 to 3.']] },
  { kind: 'line', segs: [['Severity: Minor · Category: Non-compliant with NCC/AS']] },
  { kind: 'photo' },
  { kind: 'line', segs: [['Photo 1     Photo 2']] },
  { kind: 'line', segs: [['Wall & floor frames', true]] },
  { kind: 'tablenum', no: '2', segs: [['Wall frame is out of plumb by 12 mm over 2.4 m at the rear left corner. Please refer to Photograph 4.']] },
  { kind: 'line', segs: [['Severity: Major · Category: Workmanship']] },
  { kind: 'heading', segs: [['NOTES', true]] },
  { kind: 'line', segs: [['↑ Back to summary']] },
  { kind: 'bullet', segs: [['The workmanship of the framework is generally to a satisfactory industry standard, except for the defects noted above.']] },
  { kind: 'bullet', segs: [['Ground falls towards the house at the rear left corner; regrade before paving.']] },
  // A previous stage's items in the app's own report (this feature's print): the update in bold. A 3rd inspection reads them again.
  { kind: 'heading', segs: [['Items identified at previous inspection', true]] },
  { kind: 'line', segs: [['Houspect Report V260930 Slab Down, dated 19 October 2026. '], ['Updates in bold.', true]] },
  { kind: 'num', segs: [['At the rear of the site towards the northeast corner, a stormwater drain trench has not yet been backfilled. '], ['No change.', true]] },
  { kind: 'num', segs: [['Near northwest corner, slab edge has been patched. '], ['Checked and okay.', true]] },
  { kind: 'heading', segs: [['Client Queries', true]] },
  { kind: 'num', segs: [['Is the garage slab level? '], ['Checked and not a defect.', true]] },
  { kind: 'heading', segs: [['REFERENCES AND GUIDE TO STANDARDS AND TOLERANCES', true]] },
];

const photoJpeg = () => sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();

export async function asDocx(paras: Para[], footer?: string): Promise<Buffer> {
  const img = await photoJpeg();
  const children: (Paragraph | Table)[] = [];
  const runs = (segs: Seg[] = []) => segs.map(([t, b]) => new TextRun({ text: t, bold: !!b }));
  // Each numbered list restarts at 1 under its heading, as in the reports.
  let list = 0;
  for (const p of paras) {
    if (p.kind === 'heading') { list++; children.push(new Paragraph({ children: runs(p.segs) })); }
    else if (p.kind === 'line') children.push(new Paragraph({ children: p.segs!.flatMap(([t, b]) => t.split('\t').flatMap((piece, i) => (i ? [new TextRun({ bold: !!b, children: [new Tab()] }), new TextRun({ text: piece, bold: !!b })] : [new TextRun({ text: piece, bold: !!b })]))) }));
    else if (p.kind === 'cover') children.push(new Paragraph({ children: [new TextRun(p.label!), new TextRun({ children: [new Tab()] }), new TextRun(':'), new TextRun({ children: [new Tab()] }), new TextRun(p.value!)] }));
    else if (p.kind === 'num') children.push(new Paragraph({ children: runs(p.segs), numbering: { reference: 'nums', level: 0, instance: list } }));
    else if (p.kind === 'bullet') children.push(new Paragraph({ children: runs(p.segs), numbering: { reference: 'bullets', level: 0 } }));
    else if (p.kind === 'photo') children.push(new Paragraph({ children: [new ImageRun({ type: 'jpg', data: img, transformation: { width: 220, height: 165 } })] }));
    else if (p.kind === 'tablenum') {
      children.push(new Table({
        width: { size: 9000, type: WidthType.DXA }, columnWidths: [800, 8200],
        rows: [new TableRow({ children: [new TableCell({ width: { size: 800, type: WidthType.DXA }, children: [new Paragraph(p.no!)] }), new TableCell({ width: { size: 8200, type: WidthType.DXA }, children: [new Paragraph({ children: runs(p.segs) })] })] })],
      }));
    }
  }
  const doc = new Document({
    numbering: {
      config: [
        { reference: 'nums', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START }] },
        { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.START }] },
      ],
    },
    sections: [{ ...(footer ? { footers: { default: new Footer({ children: [new Paragraph(footer)] }) } } : {}), children }],
  });
  return Packer.toBuffer(doc);
}

export async function asPdf(paras: Para[], footer?: string): Promise<Buffer> {
  const img = await photoJpeg();
  const doc = new PDFDocument({ size: 'A4', margin: 72, autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const page = () => {
    doc.addPage();
    if (footer) doc.font('Helvetica').fontSize(8).text(footer, 72, 790, { lineBreak: false });
    doc.x = 72;
    doc.y = 90;
  };
  doc.on('pageAdded', () => undefined);
  page();
  const room = (h: number) => { if (doc.y + h > 740) page(); };
  const segText = (segs: Seg[], x: number, width: number) => {
    segs.forEach(([t, b], i) => {
      doc.font(b ? 'Helvetica-Bold' : 'Helvetica').fontSize(11);
      doc.text(t, i === 0 ? x : undefined, i === 0 ? undefined : undefined, { width, continued: i < segs.length - 1 });
    });
  };
  let n = 0;
  for (const p of paras) {
    room(60);
    if (p.kind === 'heading') { n = 0; doc.moveDown(0.8); segText(p.segs!, 72, 450); doc.moveDown(0.6); }
    else if (p.kind === 'line') {
      const t = p.segs!.map((s) => s[0]).join('');
      if (t.includes('     ')) { const [a, b] = t.split(/\s{3,}/); const y = doc.y; doc.font('Helvetica').fontSize(11).text(a!, 72, y, { lineBreak: false }); doc.text(b!, 300, y); }
      else { segText(p.segs!, 72, 450); }
      doc.moveDown(0.6);
    } else if (p.kind === 'cover') {
      const y = doc.y;
      doc.font('Helvetica').fontSize(11).text(p.label!, 72, y, { lineBreak: false });
      doc.text(p.value!, 230, y, { width: 300 });
      doc.moveDown(0.6);
    } else if (p.kind === 'num' || p.kind === 'tablenum' || p.kind === 'bullet') {
      n++;
      const y = doc.y;
      doc.font('Helvetica').fontSize(11).text(p.kind === 'bullet' ? '•' : p.kind === 'tablenum' ? p.no! : `${n}.`, 72, y, { lineBreak: false });
      doc.x = 100;
      doc.y = y;
      segText(p.segs!, 100, 420);
      doc.moveDown(1);
    } else if (p.kind === 'photo') {
      room(180);
      doc.image(img, 72, doc.y, { width: 220, height: 165 });
      doc.y += 175;
    }
  }
  doc.end();
  return done;
}

/** A scan: one page that is only a picture. */
export async function scannedPdf(): Promise<Buffer> {
  const img = await photoJpeg();
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  doc.image(img, 0, 0, { width: 595, height: 842 });
  doc.end();
  return done;
}
