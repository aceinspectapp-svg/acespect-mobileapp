// Stand-in for the apps' services/apiClient.ts: records each POST and answers with whatever the test set (tests/app-multiple-drafts.test.mjs).
const e = globalThis.__draftsTest;
export const api = { post: async (url) => { e.posts.push(url); return e.answer(url); } };
