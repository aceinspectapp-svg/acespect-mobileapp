import PDFDocument from 'pdfkit';
import sharp from 'sharp';

/** A small report laid out like a Houspect dilapidation report (A4, Arial-like fonts, header logo, footer, photos in rows of two). */
export async function sampleReport(): Promise<Buffer> {
  const photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 120, g: 140, b: 160 } } }).jpeg().toBuffer();
  const doc = new PDFDocument({ size: 'A4', margin: 72, autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const page = () => {
    doc.addPage();
    doc.image(photo, 413, 10, { width: 140, height: 44 }); // header logo: left out
    doc.font('Helvetica').fontSize(8).text('Client Name: Test | Job No: V240000 | Page No: 1', 143, 770, { lineBreak: false }); // footer: left out
    doc.x = 72;
    doc.y = 100;
  };
  const bold = (t: string) => doc.font('Helvetica-Bold').fontSize(11).text(t, 72);
  const body = (t: string) => doc.font('Helvetica').fontSize(11).text(t, 72, undefined, { width: 450 });
  const photos = (n: number) => {
    let y = doc.y + 10;
    for (let i = 0; i < n; i++) {
      const x = i % 2 === 0 ? 72 : 294;
      doc.image(photo, x, y, { width: 222, height: 160 });
      if (i % 2 === 1 || i === n - 1) y += 160;
    }
    doc.y = y + 14;
  };

  page();
  doc.font('Helvetica-Bold').fontSize(11).text('Client', 72, 150, { continued: false });
  doc.font('Helvetica').text(':   Fulton Hogan', 200, 150);
  doc.font('Helvetica').text('Attn: Someone', 215, 163);
  doc.font('Helvetica-Bold').text('Our Reference', 72, 200);
  doc.font('Helvetica').text(':   V240848', 200, 200);
  doc.font('Helvetica-Bold').text('Property', 72, 240);
  doc.font('Helvetica').text(':   243 Albert Road,', 200, 240);
  doc.font('Helvetica').text('Warragul Vic. 3820', 215, 253);
  doc.font('Helvetica-Bold').text('Inspection Date', 72, 290);
  doc.font('Helvetica').text(':   Tuesday, 30 July 2024', 200, 290);
  doc.font('Helvetica-Bold').text('Inspector', 72, 320);
  doc.font('Helvetica').text(':   Brett Morrah', 200, 320);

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

  doc.end();
  return done;
}
