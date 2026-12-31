import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { finishSection, firstReportIn, MadeByThisApp, paragraphKind, parseReportDate, photoRefsIn, splitDilapidationPdf } from './pdfSplit';
import { suggestAppSection } from './postDilapidation.service';
import { publicAssetsReport, sampleReport, testReport } from './testFixtures';
import type { BaselineParagraph, BaselineSection } from './types';

let stored = 0;
const store = async (_jpeg: Buffer, page: number) => ({ id: `p${page}-${++stored}`, url: `/api/v1/media/${stored}` });

describe('splitting an original dilapidation report', () => {
  it('finds the report details, sections, paragraphs and the photos under each paragraph', async () => {
    const result = await splitDilapidationPdf(await sampleReport(), async (jpeg, page) => {
      assert.ok(jpeg.length > 100);
      return store(jpeg, page);
    });

    assert.equal(result.cover.client, 'Example Builders');
    assert.equal(result.cover.originalJobNo, 'V250001');
    assert.equal(result.cover.address, '12 Sample Street, Testville Vic. 3000');
    assert.equal(result.cover.originalInspector, 'Sam Lee');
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

    assert.equal(front!.paragraphs[0]!.text, 'Satisfactory condition with typical wear and tear. Sections obscured by vegetation.', 'what was in the way stays in the paragraph');
    assert.equal(front!.paragraphs[0]!.photos.length, 2);
    assert.equal(left!.notInspected, true);
    assert.equal(gym!.paragraphs[0]!.text, 'Satisfactory condition with typical wear and tear. Sections were obscured by flooring mats and stored goods.');
    assert.deepEqual(result.sections.map((s) => s.paragraphs.map((p) => p.page)), [[3, 3], [4], [4], [5]], 'the page each paragraph starts on');

    // The header logo, the footer and the photo on the standard SCOPE page are left out: 3 + 2 + 2 + 1.
    assert.equal(result.photoCount, 8);
  });

  it('reads a Public Assets report: its parts instead of EXTERNAL, the picture of the site, and nothing of its last pages', async () => {
    const { meta, sections, photoCount } = await splitDilapidationPdf(await publicAssetsReport(), store);
    assert.equal(meta.reportDateText, '6 May 2024');
    assert.deepEqual(meta.scope?.split('\n'), [
      'The project works are to the property at 12 Smith Street, which is at the front - approximately north - of the site of this inspection.',
      'The scope for inspection is public assets including paths, nature strip and kerbs to the following two areas:',
      '1. Part A: Frontage to project site',
      '2. Part B: Laneway',
    ]);
    assert.equal(meta.siteImages?.length, 1, 'the marked-up picture, not a photo of a finding');
    assert.match(meta.siteImages![0]!.url, /^\/api\/v1\/media\/\d+$/);
    assert.deepEqual(sections.map((s) => `${s.group}|${s.title}`), ['PART A: FRONTAGE TO PROJECT SITE|Footpaths and Crossovers', 'PART B: LANEWAY|Laneway surface', 'NOTES|NOTES']);
    const [paths, lane, notes] = sections;
    // Where the survey starts is printed again above its first heading: there is nothing to answer about it.
    assert.deepEqual(paths!.paragraphs.map((p) => [p.kind, p.photos.length]), [['info', 1], ['overview', 0], ['item', 2]]);
    assert.equal(paths!.photoRef, 'Refer to Photographs 0001 to 0020.');
    assert.match(paths!.paragraphs[1]!.text, /in fair condition\. Sections of the footpath were obscured by overgrown grass\. The most significant items are:$/);
    assert.equal(lane!.paragraphs.length, 1);
    assert.deepEqual(notes!.paragraphs.map((p) => p.kind), ['not_inspected', 'item'], 'the notes get an opinion like every other section');
    assert.equal(photoCount, 3);
  });

  it('starts at INTERNAL where only the inside was inspected, and stops at the conditions of the newer templates', async () => {
    const pdf = await testReport(({ page, bold, body, para, field, doc }) => {
      page();
      bold('Friday, 14 June 2024');
      field('Our Reference', 'V240100', 200);
      field('Inspection Date', 'Monday, 3 June 2024', 290);
      page();
      bold('SCOPE OF INSPECTION AND COMMENTS');
      body('The scope for inspection is internal only to all areas.');
      page();
      bold('INTERNAL');
      doc.moveDown();
      bold('Ground Floor');
      bold('Kitchen');
      para('Satisfactory condition with typical wear and tear. Sections were obscured by furniture');
      page();
      bold('CONDITIONS FOR THE PROVISION OF THE REPORT AND SCOPE');
      doc.moveDown();
      bold('Definitions');
      para('In this Agreement, except where the context otherwise requires.');
    });
    const { meta, cover, sections } = await splitDilapidationPdf(pdf, store);
    assert.deepEqual([meta.reportDateText, cover.originalDateText, meta.scope], ['14 June 2024', 'Monday, 3 June 2024', 'The scope for inspection is internal only to all areas.']);
    assert.deepEqual(sections.map((s) => [s.group, s.level, s.title, s.paragraphs.map((p) => p.text)]), [['INTERNAL', 'Ground Floor', 'Kitchen', ['Satisfactory condition with typical wear and tear. Sections were obscured by furniture']]]);
  });

  it('does not guess at a report this app made itself: the inspection holds it exactly', async () => {
    const pdf = await testReport(({ page, body }) => { page(); body('Dilapidation Report'); }, { Title: 'ACE SPECT \u2014 Review Portal' });
    await assert.rejects(splitDilapidationPdf(pdf, store), (e) => e instanceof MadeByThisApp && /find the prior inspection itself/.test(e.message));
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
    assert.equal(paragraphKind('Not accessible at the time of this inspection.', true), 'not_inspected');
    assert.equal(paragraphKind('There was no access to the study due to a locked door.', false), 'not_inspected');
    assert.equal(paragraphKind('Satisfactory condition with typical wear and tear. Cabinet under stairs, not inspected.', true), 'overview', 'only a part of it was not');
    assert.equal(paragraphKind('The road / lane runs from north to south.', true), 'info');
  });
  it('knows a sentence that only introduces the items under it', () => {
    const lead = 'The most significant items are:';
    // Alone it says nothing that could have changed; after a description it is part of that one.
    assert.deepEqual([paragraphKind(lead, true), paragraphKind(lead, false), paragraphKind(`There are significant cracks. ${lead}`, false)], ['info', 'info', 'overview']);
    assert.equal(paragraphKind('Outside no. 7: a crack to the kerb.', false), 'item');
    const kinds = (paragraphs: { text: string; priorUpdate?: string }[]) => finishSection({
      id: 's', group: 'PART A: FRONTAGE', title: 'Kerbs', notInspected: false, photos: [], pages: [],
      paragraphs: paragraphs.map((p, i) => ({ id: `p${i}`, kind: 'item' as const, photoRefs: [], photos: [], ...p })),
    }).paragraphs.map((p) => p.kind);
    const kerbs = ['The kerbs are constructed of concrete.', lead, 'Outside no. 7 there is a crack.', 'The right side kerbs are constructed of bluestone and in fair condition.'];
    assert.deepEqual(kinds(kerbs.map((text) => ({ text }))), ['overview', 'info', 'item', 'overview']);
    assert.deepEqual(kinds([lead, 'Outside no. 7 there is a crack.'].map((text) => ({ text }))), ['info', 'item']);
    // "No visible significant change." of the 2nd inspection does not make an item of a description.
    assert.deepEqual(kinds([
      ...kerbs.map((text) => ({ text, priorUpdate: 'No visible significant change.' })),
      { text: 'The far kerb is in fair condition.', priorUpdate: 'The far kerb could not be inspected.' },
      { text: 'The near kerb could not be inspected.', priorUpdate: 'There is a crack to the near kerb.' },
    ]), ['overview', 'info', 'item', 'overview', 'not_inspected', 'item']);
  });

  it('leaves what was in the way in the paragraph, however the sentence puts it, and the kinds an inspection of the app gives', () => {
    const para = (text: string, kind: BaselineParagraph['kind'] = 'item'): BaselineParagraph => ({ id: 'p', text, kind, photoRefs: [], photos: [] });
    const section = (...paragraphs: BaselineParagraph[]): BaselineSection => ({ id: 's', group: 'EXTERNAL', title: 'Pool', notInspected: false, photos: [], pages: [], paragraphs });
    for (const text of [
      'Sections obscured by furniture and stored goods',
      'Sections of the paving were obscured by vegetation. It is worn.',
      'Observations of the structure were obscured or limited by water in the pool.',
      'Sections were obscured by stock Please refer to Photographs 0011 to 0013.',
    ]) {
      const done = finishSection(section(para('A crack.'), para(text)));
      assert.deepEqual([done.paragraphs.map((p) => p.text), 'obscuredBy' in done], [['A crack.', text], false]);
    }
    // An inspection of the app says itself which paragraph is a defect; only what could not be inspected is read from the words.
    const kept = finishSection(section(para('A crack.', 'item'), para('It is in fair condition.', 'overview'), para('No access was granted to the roof space.', 'item')), { keepKinds: true });
    assert.deepEqual(kept.paragraphs.map((p) => p.kind), ['item', 'overview', 'not_inspected']);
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
const postDilapReport = (): Promise<Buffer> => testReport(({ doc, page, bold, body, mixed, photos, field }) => {
  page();
  doc.font('Helvetica').fontSize(32).text('Post Dilapidation Report', 120, 90);
  field('Our Reference', 'V240630', 200);
  field('Inspection Date', 'Friday, 14 June 2024', 290);

  page();
  bold('DESCRIPTION AND OVERVIEW');
  mixed('The property is a single storey house.', 'There has been no visible significant change.');
  bold('SCOPE OF INSPECTION AND COMMENTS');
  body('The initial observations in Houspect Report V240001 dated 27 March 2023, are provided followed by the latest inspection updates in bold.');

  page();
  bold('EXTERNAL');
  doc.moveDown();
  bold('Fences');
  body('Please refer to Photographs 2772 to 2791.');
  mixed('The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs.', 'No visible significant change. Sections were obscured by stored goods. Please refer to Photographs 2772 to 2775.');
  photos(1);
  page();
  body('At the second panel, there is a crack approximately 1 millimetre wide.');
  bold('The crack has widened to approximately 2 millimetres. Please refer to Photograph 2776.');
  doc.moveDown();
  bold('Driveway');
  body('The driveway is constructed of concrete.');
});

describe('splitting a post-dilapidation original (the new job is the 3rd inspection)', () => {
  it("keeps the earlier inspection's bold update apart from the initial wording", async () => {
    const result = await splitDilapidationPdf(await postDilapReport(), store);
    assert.deepEqual(result.meta.firstReport, { jobNo: 'V240001', reportDateText: '27 March 2023' });
    assert.equal(result.meta.descriptionOverview, 'The property is a single storey house.');
    assert.equal(result.meta.descriptionPriorUpdate, 'There has been no visible significant change.');
    assert.deepEqual(result.sections.map((s) => s.title), ['Fences', 'Driveway']);
    const [fences, driveway] = result.sections;
    assert.equal(fences!.photoRef, 'Please refer to Photographs 2772 to 2791.');
    assert.equal(fences!.paragraphs.length, 2);
    assert.equal(fences!.paragraphs[0]!.text, 'The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs.');
    assert.equal(fences!.paragraphs[0]!.priorUpdate, 'No visible significant change. Sections were obscured by stored goods. Please refer to Photographs 2772 to 2775.');
    assert.equal(fences!.paragraphs[0]!.photos.length, 1);
    assert.equal(fences!.paragraphs[1]!.text, 'At the second panel, there is a crack approximately 1 millimetre wide.');
    assert.equal(fences!.paragraphs[1]!.priorUpdate, 'The crack has widened to approximately 2 millimetres. Please refer to Photograph 2776.');
    assert.equal(driveway!.paragraphs[0]!.priorUpdate, undefined);
    assert.deepEqual([fences!.pages, ...result.sections.map((s) => s.paragraphs.map((p) => p.page))], [[3, 4], [3, 4], [4]], 'not the page its section starts on');
  });

  it('reads the first report from the scope', () => {
    assert.deepEqual(firstReportIn('The initial observations in Houspect Report V240001, dated Monday, 27 March 2023, are provided'), { jobNo: 'V240001', reportDateText: 'Monday, 27 March 2023' });
    assert.deepEqual(firstReportIn('The initial observations in Houspect Report V250001 (30 July 2024) are provided'), { jobNo: 'V250001', reportDateText: '30 July 2024' });
    assert.deepEqual(firstReportIn('The initial observations in Houspect Report V240002 (May 2024) are provided'), { jobNo: 'V240002', reportDateText: 'May 2024' });
    // Only this wording gives the day of the inspection itself.
    assert.deepEqual(firstReportIn('The initial observations in Houspect Report V240001, inspection date 27 March 2023, are provided, then'), { jobNo: 'V240001', dateText: '27 March 2023' });
    assert.equal(firstReportIn('The scope for inspection is external.'), undefined);
  });
});
