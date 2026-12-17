import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readDocx } from './readDocx';
import { readPdf } from './readPdf';
import { extractReport, splitUpdate } from './extract';
import { dateOnly, isStandardNote, isStillOpen, photoRefsIn, withoutInstructions } from './rules';
import { splitClientIssues } from './clientIssues';
import { fileKind } from './previousStage.service';
import { APP, OFFICE, SCREENSHOT_ITEMS, SCREENSHOT_NOTES, asDocx, asPdf, scannedPdf } from './testFixtures';
import { isClientIssuesKey, isPreviousDefectsKey, stageOfSectionKey } from './types';

const store = () => {
  let n = 0;
  return async () => ({ id: `p${++n}`, url: `/api/v1/media/p${n}` });
};
const APP_FOOTER = 'Client: J & K Citizen | Date: 16 November 2026 | Job No: TEST-FR-1 | Page 1 of 9';

async function read(layout: 'office' | 'app', format: 'docx' | 'pdf') {
  const paras = layout === 'office' ? OFFICE : APP;
  const footer = layout === 'app' ? APP_FOOTER : undefined;
  const r = format === 'docx' ? await readDocx(await asDocx(paras, footer)) : await readPdf(await asPdf(paras, footer));
  return extractReport(r.blocks, r.footer, store());
}

describe('previous stage: is a carried item still open (its bold update)', () => {
  it('reads the reference screenshot the way the office does', () => {
    const updates = SCREENSHOT_ITEMS.map((segs) => segs.filter(([, b]) => b).map(([t]) => t).join(''));
    assert.deepEqual(updates.map(isStillOpen), [true, false, true, true, false]);
    const notes = SCREENSHOT_NOTES.map((segs) => segs.filter(([, b]) => b).map(([t]) => t).join(''));
    assert.deepEqual(notes.map(isStillOpen), [true, true]);
  });
  it('keeps unknown or empty updates open (the office decides), closes the plain closing words', () => {
    assert.equal(isStillOpen(''), true);
    assert.equal(isStillOpen('Seen.'), true);
    for (const closed of ['Rectified.', 'Done and satisfactory.', 'Completed.', 'Checked and OK.', 'No longer an issue.']) assert.equal(isStillOpen(closed), false, closed);
    for (const open of ['Not rectified.', 'Partially rectified.', 'Could not inspect due to scaffolding.', 'Not done.', 'Still outstanding.', 'No change.']) assert.equal(isStillOpen(open), true, open);
  });
});

describe('previous stage: standard notes are left out, site notes kept', () => {
  it('leaves out the templates\' standing notes and the workmanship statement of any stage', () => {
    for (const s of [
      'The workmanship of the framework is generally to a satisfactory industry standard, except for the defects noted above.',
      'The finish and workmanship of the set out for the slab is generally to a satisfactory industry standard, except for the defects noted above.',
      'The workmanship is generally to a satisfactory industry standard, except for the defects noted above.',
      'Builder to provide the owner with the Certificate of Occupancy (COO) from the building surveyor.',
      "Houspect’s inspection is focussed on the specific Apartment in scope, and whilst Common areas are observed we do not provide an assessment of the entire building during a Pre-settlement/Handover inspection.",
      'Our inspection is limited to checking the positioning and pegging of the boxing of the slab, in relation to the site plan and the floor plan; the form work for the step downs to garage and/or alfresco areas are in place.',
    ]) assert.equal(isStandardNote(s), true, s);
  });
  it('keeps what describes this site, even after a standard lead', () => {
    for (const s of [
      'Temporary timber props are in place.',
      'Due to ground falls towards the slab stormwater may pond and affect the footings.',
      'The workmanship of the framework is generally to a satisfactory industry standard, except for the defects noted above. Some studs at the rear wall are badly weathered.',
      'Sections of the security fence are not in position and need to be re-instated.',
    ]) assert.equal(isStandardNote(s), false, s);
  });
});

describe('previous stage: bits of wording', () => {
  it('splits an item into its wording and its bold update', () => {
    assert.deepEqual(splitUpdate([{ t: 'Trench not backfilled. ', b: false }, { t: 'No change.', b: true }]), { original: 'Trench not backfilled.', update: 'No change.' });
    // Bold inside the wording, then plain again: only the bold after the last plain text is the update.
    assert.deepEqual(splitUpdate([{ t: 'Refer ', b: false }, { t: 'Codes 2', b: true }, { t: ' for falls. ', b: false }, { t: 'Rectified.', b: true }]), { original: 'Refer Codes 2 for falls.', update: 'Rectified.' });
    assert.deepEqual(splitUpdate([{ t: 'All bold item.', b: true }]), { original: 'All bold item.', update: '' });
  });
  it('photo numbers, dates and the template\'s own instructions', () => {
    assert.deepEqual(photoRefsIn('Please refer to Photographs 4137 to 4139 and Photograph 12.'), ['4137 to 4139', '12']);
    assert.equal(dateOnly('Monday, 16 November 2026'), '16 November 2026');
    assert.equal(dateOnly('19th October 2026'), '19 October 2026');
    assert.equal(withoutInstructions('Sisalation has not yet been installed to frame. [Reviewer to check photos and either leave in or delete as relevant]'), 'Sisalation has not yet been installed to frame.');
    assert.equal(withoutInstructions('MACROBUTTON NoMacro [Click here and enter comment] Loose bracing.'), 'Loose bracing.');
  });
  it('knows the stages and their sections', () => {
    assert.equal(stageOfSectionKey('lf_previous_defects'), 'lock_fix');
    assert.equal(stageOfSectionKey('pp_client_issues'), 'pre_pour');
    assert.equal(isPreviousDefectsKey('pp_previous_defects'), false);
    assert.equal(isPreviousDefectsKey('pci_previous_defects'), true);
    assert.equal(isClientIssuesKey('pp_client_issues'), true);
  });
});

for (const format of ['docx', 'pdf'] as const) {
  describe(`previous stage: the office template, as ${format === 'docx' ? 'a Word file' : 'a PDF'}`, () => {
    it('reads the cover', async () => {
      const r = await read('office', format);
      assert.deepEqual(r.source, { client: 'J & K Citizen', ref: 'V261104', address: '12 Sample Street, Testville VIC 3000 (Lot 4)', dateText: '16 November 2026', stage: 'Frame' });
    });
    it("reads the report's own defects under their locations, with the photo printed after one", async () => {
      const r = await read('office', format);
      const own = r.defects.filter((d) => d.from === 'report');
      assert.deepEqual(own.map((d) => [d.originalNo, d.location, d.text, d.photoRefs, d.photos.length]), [
        ['1', 'Garage', 'The bottom plate is not fixed to the slab at the garage door opening. Please refer to Photograph 12.', ['12'], 1],
        ['2', 'Bedroom 2', 'A stud is cracked beside the window opening and needs to be replaced. Please refer to Photographs 14 to 16.', ['14 to 16'], 0],
      ]);
    });
    it('carries only the still-open items of "Items identified at previous inspection", wording without the update', async () => {
      const r = await read('office', format);
      const carried = r.defects.filter((d) => d.from === 'carried');
      assert.equal(carried.length, 3);
      assert.match(carried[0]!.text, /^Based on onsite measures, the 75 mm shortfall .* Builder to check\.$/);
      assert.equal(carried[0]!.priorUpdate, 'Appears to be okay. To be reassessed post Registered Building Surveyor frame stage inspection.');
      assert.match(carried[1]!.text, /^At the rear of the site towards the northeast corner, a stormwater drain trench has not yet been backfilled\. Please refer to Photographs 4099 to 4101\.$/);
      assert.equal(carried[1]!.priorUpdate, 'No change.');
      assert.equal(carried[2]!.priorUpdate, 'No Change. Refer report above.');
      assert.deepEqual(carried[2]!.photoRefs, ['4079 and 4080']);
      assert.equal(r.closedCarried, 2, '"Checked and okay." and "Appears to be okay." are left out');
    });
    it('keeps site notes, leaves out standard ones, and carries both open notes from previous inspection', async () => {
      const r = await read('office', format);
      assert.deepEqual(r.notes.filter((n) => n.from === 'report').map((n) => n.text), ['Temporary timber props are in place.', 'Sections of the security fence are not in position and need to be re-instated.']);
      assert.equal(r.standardNotes, 2);
      const carried = r.notes.filter((n) => n.from === 'carried');
      assert.equal(carried.length, 2);
      assert.match(carried[0]!.text, /^Due to ground falls towards the rear of the property .* refer to Codes 2\.$/);
      assert.equal(carried[0]!.priorUpdate, 'This item subject to checking as work proceeds and especially at completion.');
      assert.match(carried[1]!.priorUpdate!, /^Set down is to showers only\. .* Please refer to Photograph 4221\.$/);
    });
    it('reads nothing from the client queries or after the references', async () => {
      const r = await read('office', format);
      const all = [...r.defects, ...r.notes].map((i) => i.text).join(' ');
      assert.doesNotMatch(all, /garage slab level|Not a defect: the references|Roof trusses/);
    });
  });

  describe(`previous stage: the app's own report, as ${format === 'docx' ? 'its Word export' : 'its PDF'}`, () => {
    it('reads the cover (two-column, letter-spaced labels) and the job number from the footer', async () => {
      const r = await read('app', format);
      assert.deepEqual({ ref: r.source.ref, address: r.source.address, dateText: r.source.dateText, stage: r.source.stage }, { ref: 'TEST-FR-1', address: '1 Test Lane, Testville VIC 3000', dateText: '16 November 2026', stage: 'Frame' });
      assert.equal(r.source.client, undefined, 'the label row ("CLIENT  OUR REFERENCE") is not a value');
    });
    it('reads the numbered defects under their sub-headings, without the severity lines or photo captions', async () => {
      const r = await read('app', format);
      const own = r.defects.filter((d) => d.from === 'report');
      assert.deepEqual(own.map((d) => [d.originalNo, d.location, d.text, d.photos.length]), [
        ['1', 'Front yard and driveway', 'Rubbish Dangerous on Site. Timber offcuts and packaging with protruding nails left across the access path; trip and puncture hazard. Please refer to Photographs 1 to 3.', 1],
        ['2', 'Wall & floor frames', 'Wall frame is out of plumb by 12 mm over 2.4 m at the rear left corner. Please refer to Photograph 4.', 0],
      ]);
    });
    it('3rd inspection: reads back the items this feature printed ("No change." stays, "Checked and okay." stops)', async () => {
      const r = await read('app', format);
      const carried = r.defects.filter((d) => d.from === 'carried');
      assert.deepEqual(carried.map((d) => [d.text, d.priorUpdate]), [['At the rear of the site towards the northeast corner, a stormwater drain trench has not yet been backfilled.', 'No change.']]);
      assert.equal(r.closedCarried, 1);
      assert.deepEqual(r.notes.map((n) => n.text), ['Ground falls towards the house at the rear left corner; regrade before paving.']);
    });
  });
}

describe('previous stage: files that cannot be read', () => {
  it('a scanned PDF is recognised as one', async () => {
    const r = await readPdf(await scannedPdf());
    assert.equal(r.scanned, true);
    const ok = await readPdf(await asPdf(OFFICE));
    assert.equal(ok.scanned, false);
  });
  it('tells a PDF, a Word file and an old .doc apart by their bytes', async () => {
    assert.equal(fileKind(await asPdf(APP), 'x.docx'), 'pdf');
    assert.equal(fileKind(await asDocx(APP), 'report.docx'), 'docx');
    assert.equal(fileKind(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), 'old.doc'), 'doc');
    assert.equal(fileKind(Buffer.from('hello'), 'notes.txt'), null);
  });
});

describe("previous stage: the client's issues, split into points", () => {
  it('numbered lines, with the lines under one carrying it on; greetings and sign-offs left out', () => {
    const text = 'Hi Peter,\n\nCould you please check the following:\n1. The garage slab looks uneven near the door.\n2) Bedroom 2 window\n   seems smaller than on the plans\n3. Is the driveway crossover damaged?\n\nKind regards,\nJane';
    assert.deepEqual(splitClientIssues(text).map((p) => p.text), ['The garage slab looks uneven near the door.', 'Bedroom 2 window seems smaller than on the plans', 'Is the driveway crossover damaged?']);
  });
  it('bullets', () => {
    assert.deepEqual(splitClientIssues('- Cracked tile in ensuite\n• Gap under front door\n* Scratched benchtop').map((p) => p.text), ['Cracked tile in ensuite', 'Gap under front door', 'Scratched benchtop']);
  });
  it('paragraphs, or one point per line when there are no blank lines', () => {
    assert.deepEqual(splitClientIssues('The laundry tap leaks.\n\nThe side gate does not latch,\nit swings open in wind.').map((p) => p.text), ['The laundry tap leaks.', 'The side gate does not latch, it swings open in wind.']);
    assert.deepEqual(splitClientIssues('The laundry tap leaks.\nThe side gate does not latch.').map((p) => p.text), ['The laundry tap leaks.', 'The side gate does not latch.']);
  });
  it('stops at a quoted earlier email; every point has its own id', () => {
    const pts = splitClientIssues('1. Roof tiles cracked\n2. Gutter loose\n\nOn Mon, 3 Nov 2026 at 9:00, Houspect wrote:\n> 1. old point');
    assert.deepEqual(pts.map((p) => p.text), ['Roof tiles cracked', 'Gutter loose']);
    assert.notEqual(pts[0]!.id, pts[1]!.id);
  });
});

describe('carried items numbered by hand (as our own Word export prints them)', () => {
  const p = (...runs: [string, boolean?][]) => ({ k: 'p' as const, runs: runs.map(([t, b]) => ({ t, b: !!b })) });
  it('a typed "2." or "•", or the number in a paragraph of its own, starts the next item', async () => {
    const blocks = [
      p(['Items identified at previous inspection', true]),
      p(['Houspect Report V1 Slab Down, dated 19 October 2026. '], ['Updates in bold.', true]),
      p(['1.']),
      p(['Slab edge set down not to plan. '], ['No change.', true]),
      p(['2.  Termite collar missing. '], ['Checked and okay.', true]),
      p(['3. Edge rebate not formed. '], ['To be reassessed.', true]),
      p(['Notes from previous inspection', true]),
      p(['•  Set down is to showers only. '], ['Builder to check.', true]),
      p(['•']),
      p(['Subject to checking by the surveyor. '], ['Appears to be okay.', true]),
    ];
    const r = await extractReport(blocks, '', async () => ({ id: 'x', url: 'x' }));
    assert.deepEqual(r.defects.map((d) => [d.text, d.priorUpdate, d.originalNo]), [
      ['Slab edge set down not to plan.', 'No change.', '1'],
      ['Edge rebate not formed.', 'To be reassessed.', '3'],
    ]);
    assert.deepEqual(r.notes.map((d) => [d.text, d.priorUpdate]), [['Set down is to showers only.', 'Builder to check.']]);
    assert.equal(r.closedCarried, 2);
  });
});

describe('client issues: sign-offs', () => {
  it('"Thanks, J" after the last point ends the list; "Thanks for checking …" is a point', () => {
    assert.deepEqual(splitClientIssues('Hi team,\n1. The garage slab looks uneven.\n2. Crack in the porch.\nThanks,\nJ').map((c) => c.text), ['The garage slab looks uneven.', 'Crack in the porch.']);
    assert.deepEqual(splitClientIssues('1. Crack in the porch.\nThanks, J').map((c) => c.text), ['Crack in the porch.']);
    assert.deepEqual(splitClientIssues('Thanks for checking the roof leak near the chimney.\n\nThe gutter overflows at the rear.').map((c) => c.text), ['Thanks for checking the roof leak near the chimney.', 'The gutter overflows at the rear.']);
  });
});
