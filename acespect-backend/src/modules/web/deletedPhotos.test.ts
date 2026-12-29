import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { laterCopy, originalPhotoCount, putBack, putBackInOriginal, sectionWithout, type SectionPhotos } from './deletedPhotos';
import { photoIdsIn, removeMediaIds } from './photoEdit';

const [A, B, C, D] = ['1', '2', '3', '4'].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`) as [string, string, string, string];
const link = (id: string) => `/api/v1/media/${id}`;
const ids = (...x: string[]) => new Set(x);
const none = ids();

/** Internal Areas: a kitchen with three photos (one its defect's), a photo the reviewer left out of the report, and one printed large. */
const internal = (): SectionPhotos => ({
  answers: { rooms: [{ name: 'Kitchen', photos: [link(A), link(B)], damages: [{ type: 'Crack', photos: [link(C)] }] }], condition: 'good' },
  fields: { rooms: 1, removedPhotos: [{ url: link(D), from: ['rooms', 0, 'photos'], index: 2, where: 'Kitchen', at: '2026-12-01T00:00:00Z' }] },
  reportText: `The kitchen is in good condition.\n\nPHOTOS::${link(A)},${link(B)}\n\nDEFECT::1::A crack.\n\nEnd.`,
  photos: [link(A), link(B), link(C), link(D)],
  excludedPhotoUrls: [link(D)],
  photoMeta: { [A]: { size: 'large' } },
  textEdits: { added: [{ after: `PHOTOS::${link(A)},${link(B)}`, text: 'My own paragraph.' }] },
  damages: [{ photos: [link(C)], excludedPhotoUrls: [] }],
});

describe('a section without some photos', () => {
  it('has them nowhere, and keeps everything else', () => {
    const s = internal();
    const out = sectionWithout(s, ids(A, C, D));
    assert.deepEqual([...photoIdsIn(out)], [B]);
    assert.equal(JSON.stringify(out).includes(A), false, 'nor its print size');
    assert.equal(out.reportText, `The kitchen is in good condition.\n\nPHOTOS::${link(B)}\n\nDEFECT::1::A crack.\n\nEnd.`);
    assert.deepEqual(out.answers, { rooms: [{ name: 'Kitchen', photos: [link(B)], damages: [{ type: 'Crack', photos: [] }] }], condition: 'good' });
    assert.deepEqual(out.fields, { rooms: 1, removedPhotos: [] }, 'the whole entry of a removed photo goes, not only its link');
    assert.deepEqual(s, internal(), 'the section given is not changed');
  });

  it('keeps the reviewer\'s own paragraph after the photos it followed', () => {
    const after = (s: SectionPhotos) => (s.textEdits as { added: { after: string }[] }).added[0]!.after;
    assert.equal(after(sectionWithout(internal(), ids(A))), `PHOTOS::${link(B)}`);
    assert.equal(after(sectionWithout(internal(), ids(A, B))), 'PHOTOS::', 'never "", which means the very start of the section');
  });

  it('takes several photos out of any value, and leaves one that has none of them as it is', () => {
    const value = { list: [link(A), link(B)], text: 'no photos' };
    assert.deepEqual(removeMediaIds(value, [A, B]), { list: [], text: 'no photos' });
    assert.equal(removeMediaIds(value, [C]), value);
  });
});

describe('putting photos back', () => {
  it('gives an unchanged section back exactly as it was', () => {
    const before = internal();
    const { next, exact } = putBack(before, sectionWithout(before, ids(A, C, D)), ids(A, C, D), none);
    assert.equal(exact, true);
    assert.deepEqual(next, before);
  });

  it('puts back one of several, leaving the others deleted', () => {
    const before = internal();
    const { next, exact } = putBack(before, sectionWithout(before, ids(A, C)), ids(A), ids(C));
    assert.equal(exact, true);
    assert.deepEqual(next, sectionWithout(before, ids(C)));
  });

  it('adds it to the section\'s own photos when the section was changed since, keeping the change', () => {
    const before = internal();
    const now = { ...sectionWithout(before, ids(A, D)), reportText: 'Reworded by the reviewer.' };
    const { next, exact } = putBack(before, now, ids(A, D), none);
    assert.equal(exact, false);
    assert.equal(next.reportText, 'Reworded by the reviewer.');
    assert.deepEqual(next.answers, now.answers);
    assert.deepEqual(next.photos, [link(B), link(C), link(A), link(D)]);
    assert.deepEqual(next.excludedPhotoUrls, [link(D)], 'one left out of the report stays left out');
    assert.deepEqual(next.photoMeta, { [A]: { size: 'large' } }, 'and one printed large stays large');
  });

  it('counts a defect removed since as a change, even one that had nothing left but the deleted photo', () => {
    const before = internal();
    const now = { ...sectionWithout(before, ids(C)), damages: [] };
    const { next, exact } = putBack(before, now, ids(C), none);
    assert.deepEqual([exact, next.damages, next.photos], [false, [], [link(A), link(B), link(D), link(C)]]);
  });

  it('works in any order when photos were deleted one after another', () => {
    const full = internal();
    // A is deleted, then B, then C: each deletion keeps the section as it was at that moment.
    const copies = { a: full, b: sectionWithout(full, ids(A)), c: sectionWithout(full, ids(A, B)) };
    const now = sectionWithout(full, ids(A, B, C));

    // Restored from the first to the last.
    const first = putBack(copies.a, now, ids(A), ids(B, C));
    const b = laterCopy(copies.a, copies.b, ids(A), ids(A));
    const c = laterCopy(copies.a, copies.c, ids(A, B), ids(A));
    const second = putBack(b, first.next, ids(B), ids(C));
    const third = putBack(laterCopy(b, c, ids(B), ids(B)), second.next, ids(C), none);
    assert.deepEqual([first.exact, second.exact, third.exact], [true, true, true]);
    assert.deepEqual(third.next, full);

    // And from the last to the first.
    const one = putBack(copies.c, now, ids(C), ids(A, B));
    const two = putBack(copies.b, one.next, ids(B), ids(A));
    const three = putBack(copies.a, two.next, ids(A), none);
    assert.deepEqual([one.exact, two.exact, three.exact], [true, true, true]);
    assert.deepEqual(three.next, full);
  });

  it('leaves a later copy alone when the section was edited between the two deletions', () => {
    const full = internal();
    const edited = { ...sectionWithout(full, ids(A)), reportText: 'Edited in between.' };
    assert.equal(laterCopy(full, edited, ids(A), ids(A)), edited);
  });
});

describe('a Post-dilapidation original made from the inspection', () => {
  const photo = (id: string) => ({ id, url: link(id), page: 0 });
  const original = () => [{ id: 's1', title: 'Kitchen', photos: [photo(D)], paragraphs: [{ id: 'p1', text: 'Good.', photos: [photo(A), photo(B), photo(C)] }] }];

  it('loses a deleted photo and gets it back at its place, by paragraph', () => {
    const without = removeMediaIds(original(), ids(B, D));
    assert.deepEqual([without[0]!.photos, without[0]!.paragraphs[0]!.photos.map((p) => p.id)], [[], [A, C]]);
    assert.equal(originalPhotoCount(without), 2);
    assert.deepEqual(putBackInOriginal(original(), without, ids(B, D)), original());
  });

  it('keeps what the office changed in the original meanwhile', () => {
    const now = [{ ...removeMediaIds(original(), ids(B))[0]!, paragraphs: [{ id: 'p1', text: 'Corrected.', photos: [photo(C)] }, { id: 'p2', text: 'New.', photos: [] }] }];
    const back = putBackInOriginal(original(), now, ids(B)) as typeof now;
    assert.equal(back[0]!.paragraphs[0]!.text, 'Corrected.');
    assert.deepEqual(back[0]!.paragraphs[0]!.photos.map((p) => p.id), [C, B]);
    assert.deepEqual(putBackInOriginal(original(), [], ids(B)), [], 'a section the office removed is passed over');
  });
});
