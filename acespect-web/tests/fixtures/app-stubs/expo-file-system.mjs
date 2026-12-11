// In-memory stand-in for expo-file-system's File and Paths (tests/app-multiple-drafts.test.mjs).
const e = globalThis.__draftsTest;
export class File {
  constructor(uri) { this.uri = uri; }
  get exists() { return e.files.has(this.uri); }
  get size() { return e.files.get(this.uri) ?? 0; }
  delete() { e.files.delete(this.uri); }
}
export const Paths = {
  get availableDiskSpace() { return e.free; },
  get document() { return { uri: "file:///var/mobile/Containers/Data/Application/22222222-2222-2222-2222-222222222222/Documents/" }; },
};
