import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { firstReportIn, paragraphKind, parseReportDate, photoRefsIn, splitDilapidationPdf } from './pdfSplit';
import { suggestAppSection } from './postDilapidation.service';

/** A small report laid out like a Houspect dilapidation report (A4, Arial-like fonts, header logo, footer, photos in rows of two). */
async function sampleReport(): Promise<Buffer> {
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

describe('splitting an original dilapidation report', () => {
  it('finds the report details, sections, paragraphs and the photos under each paragraph', async () => {
    let stored = 0;
    const result = await splitDilapidationPdf(await sampleReport(), async (jpeg, page) => {
      assert.ok(jpeg.length > 100);
      stored += 1;
      return { id: `p${page}-${stored}`, url: `/api/v1/media/${stored}` };
    });

    assert.equal(result.cover.client, 'Fulton Hogan');
    assert.equal(result.cover.originalJobNo, 'V240848');
    assert.equal(result.cover.address, '243 Albert Road, Warragul Vic. 3820');
    assert.equal(result.cover.originalInspector, 'Brett Morrah');
    assert.equal(result.cover.originalDate?.toISOString().slice(0, 10), '2024-07-30');
    assert.equal(result.meta.descriptionOverview, 'The property is a single storey warehouse.');
    assert.equal(result.meta.totalPhotosQuoted, 528);

    const titles = result.sections.map((s) => `${s.group}|${s.level ?? ''}|${s.parent ?? ''}|${s.title}`);
    assert.deepEqual(titles, [
      'EXTERNAL|||Driveway',
      'EXTERNAL||Main structure|Front Elevation (south)',
      'EXTERNAL||Main structure|Left Elevation (west)',
      'INTERNAL|Ground Floor||Gym Area 1',
    ]);

    const [driveway, front, left, gym] = result.sections;
    assert.equal(driveway!.photoRef, 'Please refer to Photographs 0353 to 0391.');
    assert.equal(driveway!.paragraphs.length, 2);
    assert.match(driveway!.paragraphs[0]!.text, /^The driveway is constructed of concrete\. It is in satisfactory condition/);
    assert.equal(driveway!.paragraphs[0]!.kind, 'overview');
    assert.equal(driveway!.paragraphs[0]!.photos.length, 3);
    assert.equal(driveway!.paragraphs[1]!.kind, 'item');
    assert.equal(driveway!.paragraphs[1]!.photos.length, 2);
    assert.deepEqual(driveway!.paragraphs[1]!.photoRefs, ['0521 to 0523']);

    assert.equal(front!.obscuredBy, 'vegetation');
    assert.equal(front!.paragraphs[0]!.photos.length, 2);
    assert.equal(left!.notInspected, true);
    assert.equal(gym!.obscuredBy, 'flooring mats and stored goods');

    // The header logo, the footer and the photo on the standard SCOPE page are left out: 3 + 2 + 2 + 1.
    assert.equal(result.photoCount, 8);
  });
});

describe('reading the wording', () => {
  it('reads photo numbers as written', () => {
    assert.deepEqual(photoRefsIn('Please refer to Photographs 0353, 0355 and 0356'), ['0353, 0355 and 0356']);
    assert.deepEqual(photoRefsIn('Please refer to Photograph 0466'), ['0466']);
  });
  it('tells an overview, an item and a not-inspected note apart', () => {
    assert.equal(paragraphKind('Satisfactory condition with typical wear and tear.', false), 'overview');
    assert.equal(paragraphKind('There is paving to the rear. It is in fair condition with typical wear and tear.', false), 'overview');
    assert.equal(paragraphKind('One of the posts is on a lean.', false), 'item');
    assert.equal(paragraphKind('The female toilets were in use and unable to be inspected.', true), 'not_inspected');
  });
  it('parses the printed inspection date', () => {
    assert.equal(parseReportDate('Tuesday, 30 July 2024')?.toISOString().slice(0, 10), '2024-07-30');
    assert.equal(parseReportDate('sometime'), undefined);
  });
});

describe('suggesting the app section', () => {
  it('matches the usual headings', () => {
    assert.deepEqual(suggestAppSection({ group: 'EXTERNAL', title: 'Paving / Parking areas' }), { key: 'paving_paths' });
    assert.deepEqual(suggestAppSection({ group: 'EXTERNAL', parent: 'Main structure', title: 'Rear Elevation (north)' }), { key: 'elevations', instance: 'rear' });
    assert.deepEqual(suggestAppSection({ group: 'EXTERNAL', title: 'Roof Covering' }), { key: 'roof_chimneys' });
    assert.deepEqual(suggestAppSection({ group: 'INTERNAL', title: 'Gym Area 1' }), { key: 'internal_areas', instance: 'Gym Area 1' });
    assert.equal(suggestAppSection({ group: 'EXTERNAL', title: 'Something else' }), undefined);
  });
});

/** A 2nd-inspection (post-dilapidation) report: its updates are in bold, after the initial wording, on the same lines or on their own. */
async function postDilapReport(): Promise<Buffer> {
  const photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 90, g: 110, b: 130 } } }).jpeg().toBuffer();
  const doc = new PDFDocument({ size: 'A4', margin: 72, autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const page = () => { doc.addPage(); doc.x = 72; doc.y = 100; };
  const bold = (t: string) => doc.font('Helvetica-Bold').fontSize(11).text(t, 72);
  const body = (t: string) => doc.font('Helvetica').fontSize(11).text(t, 72, undefined, { width: 450 });
  const mixed = (plain: string, update: string) => {
    doc.font('Helvetica').fontSize(11).text(`${plain} `, 72, undefined, { width: 450, continued: true });
    doc.font('Helvetica-Bold').text(update);
  };

  page();
  doc.font('Helvetica').fontSize(32).text('Post Dilapidation Report', 120, 90);
  doc.font('Helvetica-Bold').fontSize(11).text('Our Reference', 72, 200);
  doc.font('Helvetica').text(':   V240630', 200, 200);
  doc.font('Helvetica-Bold').text('Inspection Date', 72, 290);
  doc.font('Helvetica').text(':   Friday, 14 June 2024', 200, 290);

  page();
  bold('DESCRIPTION AND OVERVIEW');
  mixed('The property is a single storey house.', 'There has been no visible significant change.');
  bold('SCOPE OF INSPECTION AND COMMENTS');
  body('The initial observations in Houspect Report V230412 dated 27 March 2023, are provided followed by the latest inspection updates in bold.');

  page();
  bold('EXTERNAL');
  doc.moveDown();
  bold('Fences');
  body('Please refer to Photographs 2772 to 2791.');
  mixed('The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs.', 'No visible significant change. Sections were obscured by stored goods. Please refer to Photographs 2772 to 2775.');
  doc.image(photo, 72, doc.y + 10, { width: 222, height: 160 });
  doc.y += 190;
  body('At the second panel, there is a crack approximately 1 millimetre wide.');
  bold('The crack has widened to approximately 2 millimetres. Please refer to Photograph 2776.');
  doc.moveDown();
  bold('Driveway');
  body('The driveway is constructed of concrete.');

  doc.end();
  return done;
}

describe('splitting a post-dilapidation original (the new job is the 3rd inspection)', () => {
  it("keeps the earlier inspection's bold update apart from the initial wording", async () => {
    let n = 0;
    const result = await splitDilapidationPdf(await postDilapReport(), async () => ({ id: `p${++n}`, url: `/api/v1/media/${n}` }));
    assert.deepEqual(result.meta.firstReport, { jobNo: 'V230412', dateText: '27 March 2023' });
    assert.equal(result.meta.descriptionOverview, 'The property is a single storey house.');
    assert.equal(result.meta.descriptionPriorUpdate, 'There has been no visible significant change.');
    assert.deepEqual(result.sections.map((s) => s.title), ['Fences', 'Driveway']);
    const [fences, driveway] = result.sections;
    assert.equal(fences!.photoRef, 'Please refer to Photographs 2772 to 2791.');
    assert.equal(fences!.paragraphs.length, 2);
    assert.equal(fences!.paragraphs[0]!.text, 'The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs.');
    assert.equal(fences!.paragraphs[0]!.priorUpdate, 'No visible significant change. Sections were obscured by stored goods. Please refer to Photographs 2772 to 2775.');
    assert.equal(fences!.paragraphs[0]!.photos.length, 1);
    assert.equal(fences!.obscuredBy, 'stored goods');
    assert.equal(fences!.paragraphs[1]!.text, 'At the second panel, there is a crack approximately 1 millimetre wide.');
    assert.equal(fences!.paragraphs[1]!.priorUpdate, 'The crack has widened to approximately 2 millimetres. Please refer to Photograph 2776.');
    assert.equal(driveway!.paragraphs[0]!.priorUpdate, undefined);
  });

  it('reads the first report from the scope', () => {
    assert.deepEqual(firstReportIn('The initial observations in Houspect Report V230412, dated Monday, 27 March 2023, are provided'), { jobNo: 'V230412', dateText: 'Monday, 27 March 2023' });
    assert.deepEqual(firstReportIn('The initial observations in Houspect Report V240848 (30 July 2024) are provided'), { jobNo: 'V240848', dateText: '30 July 2024' });
    assert.equal(firstReportIn('The scope for inspection is external.'), undefined);
  });
});
