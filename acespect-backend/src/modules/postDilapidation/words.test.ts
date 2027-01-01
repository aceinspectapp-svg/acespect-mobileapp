import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { paragraphKind } from './pdfSplit';
import { parseWords, tagWords } from './words';

const FILE = path.join(__dirname, '../../../config/post-dilapidation-words.txt');
const text = readFileSync(FILE, 'utf8');
const dir = mkdtempSync(path.join(tmpdir(), 'pd-words-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const kinds = (lines: string[], first: boolean) => lines.map((l) => [l, paragraphKind(l, first)]);
const all = (lines: string[], kind: string) => lines.map((l) => [l, kind]);

describe('the list of words that tags the paragraphs of a prior report', () => {
  it('holds every list, and no word twice', () => {
    for (const [list, words] of Object.entries(parseWords(text))) assert.deepEqual(words.filter((w, i) => words.indexOf(w) !== i), [], list);
  });

  it('a typical condition is a general description, as the templates write it and wherever it stands', () => {
    const lines = [
      'Typical condition.', 'Typical condition with weathering to the surface.', 'Satisfactory and in typical condition.', 'Satisfactory and typical condition.',
      'From these limited observations, the roof underside appears to be in Satisfactory and in typical condition.', 'There is a grass nature strip which is in typical condition.',
      'There are 2 trees in typical condition.', 'Typical wear and tear.', 'It is in fair condition with some gaps.', 'Poor condition with broken palings.',
      // The templates' garages, carports, sheds, decking and pools.
      'There is a carport located at the rear, constructed of steel with a concrete hardstand, and is generally in good state of repair. A parked car obscured the floor.',
      'There is a decking located at the side, constructed of timber, which is generally in satisfactory state of repair. Sections were obscured by plant pots.',
      'Good state of repair.', 'Sections were obscured by stored goods.', 'There is no front fence.', 'There are no chimneys visible.',
      'Comments are based on limited observations from the ground only and using a camera zoom.',
    ];
    assert.deepEqual([kinds(lines, true), kinds(lines, false)], [all(lines, 'overview'), all(lines, 'overview')]);
  });

  it('a defect that is named is one, also at the start of a section, unless the words say that there is none or what the thing is made of', () => {
    const defects = [
      'Cracks and loose palings to the left hand side fence.', 'Cracked tiles.', 'Hairline cracking to the cornice.', 'Chipped paint.', 'Rotten fascia.', 'Damp to the wall.',
      'Potholes outside no. 11.', 'Outside no 7 there is a gap.', 'One of the posts is on a lean.', 'New crack in the good wall, near the one in poor condition.',
    ];
    assert.deepEqual(kinds(defects, true), all(defects, 'item'));
    const described = [
      'No visible cracks.', 'The fence is constructed of timber palings with some gaps.', 'The driveway is constructed of concrete. There is a crack near the gate.',
      'Chipboard shelves.', 'The gate rotates freely.', 'A lean-to at the rear.',
    ];
    assert.deepEqual(kinds(described, true), all(described, 'overview'));
    assert.equal(paragraphKind('The letterbox was full.', false), 'item', 'a later paragraph with no known word may still be one');
  });

  it('what was in the way, or how it was looked at, does not hide a defect', () => {
    const defects = ['The fence has loose palings, partly obscured by vegetation.', 'Comments are based on limited observations from the ground only. There are broken tiles.', 'There is no front fence, the posts are rotten.'];
    assert.deepEqual(kinds(defects, false), all(defects, 'item'));
    assert.equal(paragraphKind('The party wall could only be partly inspected to the front.', false), 'not_inspected');
  });

  it('standard wording of the office is only printed; what refers to it is not', () => {
    const disclaimer = [
      'Pool and Spa Safety Disclaimer',
      'The Houspect building inspector\u2019s comments are observations only, and any comments offered about the pool area are of a general nature and should not be relied upon. All pools and spas in Victoria must be registered with local council and certified for a pool safety barrier by a building surveyor or registered pool inspector (licensed by the VBA). Pool safety is important and requirements vary. Please seek advice from your local council. Houspect does not inspect pool pumps, filters, solar panels, pool cleaning equipment, play equipment, etc. It is recommended that all electrical circuits and equipment to the pool area be checked by a licensed electrician or pool specialist for function and performance.',
      "The Houspect building inspector's comments are observations only.",
    ];
    assert.deepEqual([kinds(disclaimer, true), kinds(disclaimer, false)], [all(disclaimer, 'info'), all(disclaimer, 'info')]);
    // The template's own example of a defect at the pool.
    const gate = 'The pool is not operational at the time of inspection, however the east gate of the pool barrier has been removed which does not appear to comply with current safety regulations which is a safety concern. Please refer to Photograph 1044 & Pool and Spa Safety Disclaimer.';
    assert.equal(paragraphKind(gate, false), 'item');
    assert.equal(paragraphKind('Pool and Spa Safety Disclaimer. The gate is broken.', false), 'item');
  });

  it('a word that is added counts from the next report on, with its usual endings', () => {
    const file = path.join(dir, 'words.txt');
    writeFileSync(file, text);
    assert.equal(paragraphKind('Wobbling handrail.', true, tagWords(file)), 'overview');
    writeFileSync(file, text.replace('[Defect / item]', '[defect / item]\n  Wobble  \n'));
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(paragraphKind('Wobbling handrail.', true, tagWords(file)), 'item');
  });

  it('a mistake in the file is told with its line', () => {
    for (const [wrong, said] of [
      ['# note\ncrack', /line 2: "crack" stands above the first heading/],
      ['[Defects]\ncrack', /line 1: there is no list called "Defects"/],
      [text.replace(/(\[Could not be inspected\])[^[]*/, '$1\n'), /the list "Could not be inspected" is empty or missing/],
    ] as const) assert.throws(() => parseWords(wrong), said);
    const file = path.join(dir, 'wrong.txt');
    writeFileSync(file, 'crack');
    assert.throws(() => tagWords(file), /The list of words \(config\/wrong\.txt\) has a mistake: line 1: "crack" stands above the first heading\./);
  });
});
