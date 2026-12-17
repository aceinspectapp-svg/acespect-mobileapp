/** What the Word and PDF readers hand the extractor: the report as paragraphs and photos, in reading order. */
export interface Run {
  t: string;
  b: boolean;
}

export type Block =
  /** A paragraph. A TAB separates columns (a cover line: "Property<TAB>1 Test Lane"). `list`: Word's numbering / bullet, or one seen in a PDF. */
  | { k: 'p'; runs: Run[]; list?: { kind: 'num' | 'bullet'; label?: string } }
  /** A photo, as JPEG. */
  | { k: 'img'; jpeg: Buffer };

export const textOf = (b: { runs: Run[] }): string => b.runs.map((r) => r.t).join('');
