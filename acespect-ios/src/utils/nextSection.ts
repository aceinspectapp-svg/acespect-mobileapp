/**
 * Where the sections list's "Next" goes: the first unfinished section AFTER the one the inspector was last in -- so a section saved as a
 * draft is not opened again and again -- then any unfinished one before it. The same section only when it is the only one left.
 */
export function nextUnfinished<T>(sections: T[], isCurrent: (s: T) => boolean, isOpenable: (s: T) => boolean): T | undefined {
  const at = sections.findIndex(isCurrent);
  return [...sections.slice(at + 1), ...sections.slice(0, at + 1)].find(isOpenable);
}
