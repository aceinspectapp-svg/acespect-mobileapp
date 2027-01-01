import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { matched, suggestAppSection } from './appSections';
import { finishSection, firstReportIn, MadeByThisApp, paragraphKind, parseReportDate, photoRefsIn, splitDilapidationPdf } from './pdfSplit';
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

describe('the photos', () => {
  /** A picture that shows which way is up: red and green above, blue and white below. */
  const COLOURS = { red: [200, 30, 30], green: [30, 160, 30], blue: [30, 30, 200], white: [235, 235, 235] };
  const upright = () => sharp(Buffer.from(Array.from({ length: 64 * 48 }, (_, i) => Object.values(COLOURS)[(i >= 64 * 24 ? 2 : 0) + (i % 64 >= 32 ? 1 : 0)]!).flat()), { raw: { width: 64, height: 48, channels: 3 } });
  const corners = async (jpeg: Buffer) => {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => {
      const o = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels;
      const far = (c: number[]) => c.reduce((sum, v, i) => sum + Math.abs(v - data[o + i]!), 0);
      return Object.entries(COLOURS).sort(([, a], [, b]) => far(a) - far(b))[0]![0];
    };
    return `${info.width}x${info.height} ${[at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)].join(' ')}`;
  };

  it('are kept the way the report prints them, whichever way the PDF stores them', async () => {
    // Every quarter turn, plain and mirrored: the stored picture lies the other way, and the page turns it back.
    const ways = [0, 90, 180, 270].flatMap((turn) => [false, true].map((mirror) => ({ turn, mirror })));
    const pictures = await Promise.all(ways.map(async ({ turn, mirror }) => sharp(await upright().rotate(360 - turn).png().toBuffer()).flop(mirror).jpeg({ quality: 95 }).toBuffer()));
    const pdf = await testReport(({ doc, page, bold, body }) => {
      const draw = (i: number, x: number, y: number) => {
        const [w, h] = ways[i]!.turn % 180 ? [150, 200] : [200, 150];
        doc.save().translate(x + 100, y + 75).rotate(ways[i]!.turn).scale(ways[i]!.mirror ? -1 : 1, 1).image(pictures[i]!, -w! / 2, -h! / 2, { width: w, height: h }).restore();
      };
      page();
      page();
      bold('SCOPE OF INSPECTION AND COMMENTS');
      body('The scope is the site.');
      page();
      bold('EXTERNAL');
      bold('Driveway');
      body('It is in fair condition.');
      ways.forEach((_, i) => draw(i, 72 + (i % 2) * 220, 150 + Math.floor(i / 2) * 152));
      // A page that is stored on its side: what is on it is read all the same.
      doc.addPage({ size: [842, 595], margin: 0 });
      Object.assign(doc.page.dictionary.data, { Rotate: 90 });
      doc.transform(0, -1, 1, 0, 0, 595);
      doc.y = 100;
      bold('Fences');
      body('Typical condition.');
      draw(4, 72, 150);
      // A picture inside a drawing of its own, which has a place and a size of its own.
      page();
      bold('Paving');
      body('Good condition.');
      const inside = doc as unknown as { openImage: (b: Buffer) => { embed: (d: unknown) => void; obj: unknown }; page: { xobjects: Record<string, unknown> }; addContent: (s: string) => void };
      const image = inside.openImage(pictures[4]!);
      image.embed(doc);
      const drawing = doc.ref({ Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Matrix: [-200, 0, 0, 150, 272, 200], Resources: { XObject: { P: image.obj } } });
      drawing.end('/P Do');
      inside.page.xobjects.Drawing = drawing;
      inside.addContent('/Drawing Do');
    });
    const jpegs = new Map<string, Buffer>();
    const { sections, photoCount } = await splitDilapidationPdf(pdf, async (jpeg, page) => {
      const photo = await store(jpeg, page);
      jpegs.set(photo.id, jpeg);
      return photo;
    });
    assert.deepEqual(sections.map((s) => `${s.title}: ${s.paragraphs.map((p) => `${p.text} (${p.photos.length})`).join(' ')}`),
      ['Driveway: It is in fair condition. (8)', 'Fences: Typical condition. (1)', 'Paving: Good condition. (1)']);
    assert.equal(photoCount, 10);
    const seen = await Promise.all(sections.flatMap((s) => s.paragraphs.flatMap((p) => p.photos)).map((p) => corners(jpegs.get(p.id)!)));
    assert.deepEqual(seen, Array(10).fill('64x48 red green blue white'));
  });
});

/**
 * What the reader makes of the findings of a report: "# X" a heading, ">" the line with the photo numbers, "=" a heading right under the
 * one before it, the rest are paragraphs. Each section as "INTERNAL > group / floor / title (floor below it): paragraphs".
 */
async function outline(lines: string[], about = 'The property is a building.'): Promise<string[]> {
  const pdf = await testReport(({ doc, page, bold, body }) => {
    page();
    page();
    bold('DESCRIPTION AND OVERVIEW');
    body(about);
    doc.moveDown();
    bold('SCOPE OF INSPECTION AND COMMENTS');
    body('The scope is the site.');
    page();
    for (const l of lines) {
      if (l === '>') body('Please refer to Photographs 0010 to 0012.');
      else if (l.startsWith('= ')) bold(l.slice(2));
      else {
        doc.moveDown();
        (l.startsWith('# ') ? bold : body)(l.replace(/^# /, ''));
      }
    }
  });
  return (await splitDilapidationPdf(pdf, store)).sections.map((s) =>
    `${s.band ? `${s.band} > ` : ''}${[s.group, s.levelBelow ? '' : s.level, s.title].filter(Boolean).join(' / ')}${s.levelBelow ? ` (${s.level})` : ''}: ${s.paragraphs.length}${s.photoRef ? ' + photo line' : ''}`);
}

describe('the headings of each property type', () => {
  const ok = 'Satisfactory condition with typical wear and tear.';
  const layouts: [string, string[], string[]][] = [
    ['House: rooms on their floors, a floor with words of its own among them',
      ['# INTERNAL', '# Ground Floor', '# Lounge', ok, '# First Floor', 'The first floor was added in 2010.', '# Bedroom 1', ok, '# Basement', ok, '# Second Floor', '# Attic', ok],
      ['INTERNAL / Ground Floor / Lounge: 1', 'INTERNAL / First Floor: 1', 'INTERNAL / First Floor / Bedroom 1: 1', 'INTERNAL / Basement: 1', 'INTERNAL / Second Floor / Attic: 1']],
    ['House: a room with only photos is not the area of the floor after it',
      ['# INTERNAL', '# Entry', '>', '# First Floor', '# Bedroom 1', ok],
      ['INTERNAL / Entry: 0 + photo line', 'INTERNAL / First Floor / Bedroom 1: 1']],
    ['Apartment: units on a floor',
      ['# INTERNAL', '# First Floor', '# Unit 3', '# Bedroom', ok, '# Bathroom', ok, '# Unit 4', '# Bedroom', ok, '# Second Floor', '# Stairwell / Landing', ok],
      ['INTERNAL / First Floor - Unit 3 / Bedroom: 1', 'INTERNAL / First Floor - Unit 3 / Bathroom: 1', 'INTERNAL / First Floor - Unit 4 / Bedroom: 1', 'INTERNAL / Second Floor / Stairwell / Landing: 1']],
    ['Apartment: floors in a unit',
      ['# INTERNAL', '# Unit 3', '# Ground Floor', '# Kitchen', ok, '# First Floor', '# Bedroom', ok, '# Unit 4', '# Ground Floor', '# Kitchen', ok],
      ['INTERNAL / Unit 3 - Ground Floor / Kitchen: 1', 'INTERNAL / Unit 3 - First Floor / Bedroom: 1', 'INTERNAL / Unit 4 - Ground Floor / Kitchen: 1']],
    ['Commercial: the floors under each area, inside INTERNAL',
      ['# EXTERNAL', '# Driveway', ok, '# INTERNAL', '# WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS', '# Warehouse', '>', '# Ground Floor', ok, 'A crack.', '# First Floor', ok, '# Production Area', '>', '# Ground Floor', ok,
        '# WAREHOUSE ROOF UNDERSIDE AND FRAME', '>', ok, '# NOTES', 'The lift room was locked.'],
      ['EXTERNAL / Driveway: 1', 'INTERNAL > WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS / Warehouse (Ground Floor): 2 + photo line', 'INTERNAL > WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS / Warehouse (First Floor): 1',
        'INTERNAL > WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS / Production Area (Ground Floor): 1 + photo line', 'INTERNAL > WAREHOUSE ROOF UNDERSIDE AND FRAME / WAREHOUSE ROOF UNDERSIDE AND FRAME: 1 + photo line', 'NOTES / NOTES: 1']],
    ['Commercial: an area with words of its own before its floors, one without floors, one with a floor left empty',
      ['# INTERNAL', '# OFFICES AND STAFF FACILITIES', '# Offices', '>', ok, '# Ground Floor', ok, '# First Floor', ok, '# Toilets', ok, '# Staff Rooms / Kitchens', '>', '# Ground Floor', '# First Floor', ok],
      ['INTERNAL > OFFICES AND STAFF FACILITIES / Offices: 1 + photo line', 'INTERNAL > OFFICES AND STAFF FACILITIES / Offices (Ground Floor): 1', 'INTERNAL > OFFICES AND STAFF FACILITIES / Offices (First Floor): 1',
        'INTERNAL > OFFICES AND STAFF FACILITIES / Toilets: 1', 'INTERNAL > OFFICES AND STAFF FACILITIES / Staff Rooms / Kitchens (First Floor): 1 + photo line']],
    ['Commercial: rooms under the floors, as in the other templates',
      ['# INTERNAL', '# OFFICES AND STAFF FACILITIES', '# Ground Floor', '# Reception', ok, '# First Floor', '# Office 1', ok, '# Office 2', ok],
      ['INTERNAL > OFFICES AND STAFF FACILITIES / Ground Floor / Reception: 1', 'INTERNAL > OFFICES AND STAFF FACILITIES / First Floor / Office 1: 1', 'INTERNAL > OFFICES AND STAFF FACILITIES / First Floor / Office 2: 1']],
    ['a heading too long for its line goes on in the next one; the one right under a long heading does not',
      ['# INTERNAL', '# WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS', '= Warehouse', ok, '# WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS, ROLLER DOORS AND LOADING BAYS', ok],
      ['INTERNAL > WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS / Warehouse: 1', 'INTERNAL > WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS, ROLLER DOORS AND LOADING BAYS / WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS, ROLLER DOORS AND LOADING BAYS: 1']],
  ];
  for (const [name, lines, expected] of layouts) it(name, async () => assert.deepEqual(await outline(lines), expected));

  it('Public Assets: the parts, also with long names', async () => {
    assert.deepEqual(await outline([
      '# PART A: FRONTAGE TO PROJECT SITE AT SMITH STREET FROM NO. 14 TO THE CORNER OF MAIN ROAD', 'The following observations commenced from the south end.', '# Footpaths and Crossovers', ok,
      '# Part B: Laneway or road to the side or rear of the project site, from no. 14 to Main Road', '= Laneway surface', ok,
    ], 'The inspection is for Public Assets to Smith Street.'), [
      'PART A: FRONTAGE TO PROJECT SITE AT SMITH STREET FROM NO. 14 TO THE CORNER OF MAIN ROAD / Footpaths and Crossovers: 2',
      'PART B: LANEWAY OR ROAD TO THE SIDE OR REAR OF THE PROJECT SITE, FROM NO. 14 TO MAIN ROAD / Laneway surface: 1',
    ]);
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

  it('keeps the standard wording under a pool with the pool, with nothing to answer, whether its title is bold or not', async () => {
    const note = 'The Houspect building inspector\u2019s comments are observations only, and any comments offered about the pool area are of a general nature.';
    for (const [bold, cover] of [[true, 'Dilapidation Report'], [false, 'Dilapidation Report'], [true, 'Post Dilapidation Report']] as const) {
      const pdf = await testReport((b) => {
        b.page(); b.body(cover);
        b.page(); b.bold('DESCRIPTION AND OVERVIEW'); b.body('The property is a single storey house.');
        const heading = (t: string) => { b.doc.moveDown(); b.bold(t); };
        b.page(); b.bold('EXTERNAL');
        heading('Garage/Carport'); b.para('There is a garage located at the front, constructed of brick, and is generally in good state of repair.');
        b.para('There is a carport located at the side, constructed of steel, and is generally in good state of repair.');
        heading('Pool/Spa'); b.para('There is a pool located at the rear, constructed of fibreglass, which is generally in good state of repair.');
        if (bold) heading('Pool and Spa Safety Disclaimer'); else b.para('Pool and Spa Safety Disclaimer');
        b.para(note);
        heading('Decking'); b.para('Loose boards at the steps.');
        b.page(); b.bold('SCOPE'); b.body('Standard wording that is not part of the inspection.');
      });
      const { sections } = await splitDilapidationPdf(pdf, store);
      assert.deepEqual(sections.map((s) => [s.title, s.paragraphs.map((p) => p.kind)]), [
        ['Garage/Carport', ['overview', 'overview']], ['Pool/Spa', ['overview', 'info', 'info']], ['Decking', ['item']],
      ], `${cover}, ${bold ? 'bold' : 'not bold'}`);
      assert.deepEqual(sections[1]!.paragraphs.slice(1).map((p) => [p.text, p.priorUpdate]), [['Pool and Spa Safety Disclaimer', undefined], [note, undefined]]);
    }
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
  it('knows what is inside from the band, whatever word a room has in its name', () => {
    const inside = (title: string) => suggestAppSection({ group: 'OFFICES AND STAFF FACILITIES', band: 'INTERNAL', title });
    for (const title of ['Warehouse', 'WAREHOUSE ROOF UNDERSIDE AND FRAME', 'Pathology', 'Space 4', 'Production Area']) assert.deepEqual(inside(title), { key: 'internal_areas', instance: title });
    assert.deepEqual([inside('Basement car park'), inside('Garage')], [{ key: 'paving_paths' }, { key: 'garage_carport_sheds' }], 'but these have their own');
    const outside = (title: string) => suggestAppSection({ group: 'EXTERNAL', title })?.key;
    assert.deepEqual(['Paving / Parking areas / Basement car parks', 'Garage/Carport/Loading Bay', 'Sheds / Loading dock and any other structures', 'Fences and Retaining Walls', 'Roof Covering and Chimney', 'Pool/Spa'].map(outside),
      ['paving_paths', 'garage_carport_sheds', 'garage_carport_sheds', 'fences', 'roof_chimneys', 'pool_spa']);
  });

  // The headings of the office's Public Assets template, and the app's own sections for them (acespect-web postdilap/appSections.ts).
  const street: [string, string, string | undefined][] = [
    ['PART A: FRONTAGE TO PROJECT SITE', 'Footpaths and Crossovers', 'paving_paths'],
    ['PART A: FRONTAGE TO PROJECT SITE', 'Nature strip, Light posts, Signage, Trees', 'nature_strip'],
    ['PART A: FRONTAGE TO PROJECT SITE', 'Kerbs and Channel', 'kerb_channel'],
    ['PART A: FRONTAGE TO PROJECT SITE', 'Road surface and Parking bays', 'road_surface'],
    ['PART B: LANEWAY/ROAD TO SIDE OR REAR OF PROJECT SITE', 'Fencing / Walls along laneway', 'fences'],
    ['PART B: LANEWAY/ROAD TO SIDE OR REAR OF PROJECT SITE', 'Light posts, Signage, Trees', 'nature_strip'],
    ['PART B: LANEWAY/ROAD TO SIDE OR REAR OF PROJECT SITE', 'Laneway surface', 'laneway'],
    ['PART B: LANEWAY/ROAD TO SIDE OR REAR OF PROJECT SITE', 'PART B: LANEWAY/ROAD TO SIDE OR REAR OF PROJECT SITE', undefined],
    ['NOTES', 'NOTES', 'notes_defects'],
  ];
  it('matches a street survey to the Public Assets sections, not to those of a house', () => {
    for (const [group, title, key] of street) {
      assert.equal(suggestAppSection({ group, title }, 'Public Assets')?.key, key, title);
      assert.equal(suggestAppSection({ group, title })?.key, key, `${title}: a report uploaded before the type was asked for says itself what it is`);
    }
    assert.deepEqual(suggestAppSection({ group: 'PUBLIC ASSETS', title: 'Right side fences and walls' }, 'Public Assets'), { key: 'fences', instance: 'right' });
    assert.equal(suggestAppSection({ group: 'EXTERNAL', title: 'Roof Covering' }, 'Public Assets'), undefined, 'a part of a house is none of them');
  });
  it('matches by the property type of the new inspection, and again when that is changed', () => {
    const of = (type: string, group: string, title: string, band?: string) => suggestAppSection({ group, title, band }, type);
    assert.deepEqual(['Residential House', 'Apartment', 'Commercial Properties'].map((t) => of(t, 'EXTERNAL', 'Pool / Spa')?.key), ['pool_spa', 'pool_spa', undefined], 'the Commercial form has no pool');
    assert.deepEqual(of('Commercial Properties', 'OFFICES AND STAFF FACILITIES', 'Study', 'INTERNAL'), { key: 'pool_spa' }, 'it keeps its offices there');
    assert.deepEqual(of('Commercial Properties', 'WAREHOUSE AND PRODUCTION AREAS - FLOORS', 'Floors', 'INTERNAL'), { key: 'internal_areas', instance: 'Floors' });
    assert.deepEqual(of('Residential House', 'INTERNAL', 'Office'), { key: 'internal_areas', instance: 'Office' });
    const section = (group: string, title: string): BaselineSection => ({ id: title, group, title, notInspected: false, photos: [], paragraphs: [], pages: [], app: { key: 'roof_chimneys' } });
    const sections = [section('EXTERNAL', 'Driveway'), section('EXTERNAL', 'Something else')];
    assert.deepEqual(matched(sections, 'Residential House').map((s) => s.app), [{ key: 'driveway' }, undefined]);
    assert.ok(matched(sections, 'Public Assets').every((s) => !('app' in s)), 'what it was for another type is not kept');
    assert.deepEqual(sections.map((s) => s.app?.key), ['roof_chimneys', 'roof_chimneys'], 'the sections it was given stay as they are');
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
