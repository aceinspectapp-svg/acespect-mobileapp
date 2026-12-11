// In-memory stand-in for @react-native-async-storage/async-storage (tests/app-multiple-drafts.test.mjs).
const e = globalThis.__draftsTest;
export default {
  getItem: async (k) => (e.store.has(k) ? e.store.get(k) : null),
  setItem: async (k, v) => {
    if (e.failWrite && e.failWrite(k)) throw new Error("disk full");
    e.store.set(k, String(v));
  },
  removeItem: async (k) => {
    e.store.delete(k);
  },
};
