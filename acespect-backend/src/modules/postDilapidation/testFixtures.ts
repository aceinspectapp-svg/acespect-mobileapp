import PDFDocument from 'pdfkit';
import sharp from 'sharp';

/** What a small test report is drawn with. */
export interface Pen {
  doc: PDFKit.PDFDocument;
  /** A new page, with the header logo and the footer that are left out when it is read. */
  page: () => void;
  bold: (t: string) => void;
  body: (t: string) => void;
  /** A paragraph of its own: a line apart from the one above. */
  para: (t: string) => void;
  /** One paragraph: the initial wording, then an update in bold on the same lines. */
  mixed: (plain: string, update: string) => void;
  /** Photos in rows of two. */
  photos: (n: number) => void;
  /** One line of the first page: "Our Reference   :   V250001". */
  field: (label: string, value: string, y: number, more?: string) => void;
}

/** A small report laid out like a Houspect report made with Word: A4, Arial-like fonts, header logo, footer. */
export async function testReport(draw: (pen: Pen) => void, info: Record<string, string> = {}): Promise<Buffer> {
  const photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();
  const doc = new PDFDocument({ size: 'A4', margin: 72, autoFirstPage: false, info });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const body = (t: string) => void doc.font('Helvetica').fontSize(11).text(t, 72, undefined, { width: 450 });
  draw({
    doc,
    page: () => {
      doc.addPage();
      doc.image(photo, 413, 10, { width: 140, height: 44 }); // header logo: left out
      doc.font('Helvetica').fontSize(8).text('Client Name: Test | Job No: V240000 | Page No: 1', 143, 770, { lineBreak: false }); // footer: left out
      doc.x = 72;
      doc.y = 100;
    },
    bold: (t) => void doc.font('Helvetica-Bold').fontSize(11).text(t, 72, undefined, { width: 450 }),
    body,
    para: (t) => { doc.moveDown(); body(t); },
    mixed: (plain, update) => {
      doc.font('Helvetica').fontSize(11).text(`${plain} `, 72, undefined, { width: 450, continued: true });
      doc.font('Helvetica-Bold').text(update);
    },
    photos: (n) => {
      let y = doc.y + 10;
      for (let i = 0; i < n; i++) {
        const x = i % 2 === 0 ? 72 : 294;
        doc.image(photo, x, y, { width: 222, height: 160 });
        if (i % 2 === 1 || i === n - 1) y += 160;
      }
      doc.y = y + 14;
    },
    field: (label, value, y, more) => {
      doc.font('Helvetica-Bold').fontSize(11).text(label, 72, y);
      doc.font('Helvetica').text(`:   ${value}`, 200, y);
      if (more) doc.font('Helvetica').text(more, 215, y + 13);
    },
  });
  doc.end();
  return done;
}

/** A dilapidation report as the office makes them, with every kind of heading. */
export const sampleReport = (): Promise<Buffer> => testReport(({ page, bold, body, photos, field, doc }) => {
  page();
  field('Client', 'Example Builders', 150, 'Attn: Someone');
  field('Our Reference', 'V250001', 200);
  field('Property', '12 Sample Street,', 240, 'Testville Vic. 3000');
  field('Inspection Date', 'Tuesday, 30 July 2024', 290);
  field('Inspector', 'Sam Lee', 320);

  page();
  bold('DESCRIPTION AND OVERVIEW');
  body('The property is a single storey warehouse.');
  bold('SCOPE OF INSPECTION AND COMMENTS');
  body('For a full download of 528 photographs please go to the link.');

  page();
  bold('EXTERNAL');
  doc.moveDown();
  bold('Driveway');
  body('Please refer to Photographs 0353 to 0391.');
  body('The driveway is constructed of concrete. It is in satisfactory condition with typical wear and tear. Please refer to Photographs 0353, 0355 and 0356');
  photos(3);
  body('At the right hand side, there are cracks approximately 2 millimetres wide and 600 millimetres long. Please refer to Photographs 0521 to 0523.');
  photos(2);

  page();
  bold('Main structure');
  body('Front Elevation (south)');
  body('Please refer to Photographs 0499 to 0520.');
  body('Satisfactory condition with typical wear and tear. Sections obscured by vegetation.');
  photos(2);
  body('Left Elevation (west)');
  body('The fence prevented access to left elevation and could not be inspected.');

  page();
  bold('INTERNAL');
  doc.moveDown();
  bold('Ground Floor');
  bold('Gym Area 1');
  body('Please refer to Photographs 0609 and 0617 to 0645');
  body('Satisfactory condition with typical wear and tear. Sections were obscured by flooring mats and stored goods.');
  photos(1);

  page();
  bold('SCOPE');
  body('Standard wording that is not part of the inspection.');
  photos(1);
});

/** A Public Assets report, as the office's template (Nov 2026) sets it out: no EXTERNAL, a picture of the site, parts, and its own last pages. */
export const publicAssetsReport = (): Promise<Buffer> => testReport(({ page, bold, body, para, photos, field, doc }) => {
  page();
  bold('6 May 2024');
  field('Our Reference', 'V240002', 200);
  field('Property', 'Smith Street, Kew', 240);
  field('Inspection Date', 'Monday, 29 April 2024', 290);

  page();
  bold('DESCRIPTION AND OVERVIEW');
  body('The inspection is for Public Assets to Smith Street.');
  doc.moveDown();
  bold('SCOPE OF INSPECTION AND COMMENTS');
  para('The project works are to the property at 12 Smith Street, which is at the front - approximately north - of the site of this inspection.');
  para('The scope for inspection is public assets including paths, nature strip and kerbs to the following two areas:');
  para('1. Part A: Frontage to project site');
  para('2. Part B: Laneway');
  doc.moveDown();
  bold('Image of 12 Smith Street');
  bold('Inspector mark up of public assets inspection with indications of start-finish and directions of surveys.');
  bold('North is approximately to the top of the image.');
  photos(1);

  page();
  bold('PART A: FRONTAGE TO PROJECT SITE');
  para('The following observations commenced from the south end at no. 5 and proceeded north to the corner of Main Road.');
  photos(1);
  bold('Footpaths and Crossovers');
  body('Refer to Photographs 0001 to 0020.');
  para('The footpath and crossovers are constructed of concrete and in fair condition. Sections of the footpath were obscured by overgrown grass. The most significant items are:');
  para('Outside no. 7 there is a crack approximately 6 millimetres wide. Refer to Photograph 0004.');
  photos(2);

  page();
  bold('PART B: LANEWAY');
  doc.moveDown();
  bold('Laneway surface');
  para('The laneway surface is constructed of concrete and in average condition.');
  doc.moveDown();
  bold('NOTES');
  para('There was no access to the end of the lane due to parked trucks.');
  para('The owner asked for no photographs of the gate.');

  page();
  bold('CONDITIONS FOR THE PROVISION OF THE REPORT AND SCOPE');
  para('The Client has requested the Inspector to carry out an inspection of the Property.');
  photos(1);
});
