// Bundles the app's real screens and services for Node, with the native modules replaced by native.js, and gives each test a fresh copy.
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// APP_SRC: run against another checkout's src folder (used to show a test fails without the fix).
const src = resolve(process.env.APP_SRC ?? join(here, '../src'));
const REPLACED = /^(react-native|react-native-safe-area-context|react-native-svg|react-native-view-shot|@expo\/vector-icons|expo-[a-z-]+|@react-native-async-storage\/async-storage|@react-navigation\/native|.*\/apiClient|\.\.?\/(\.\.\/)*db)$/;

const out = mkdtempSync(join(tmpdir(), 'app-tests-'));
process.on('exit', () => rmSync(out, { recursive: true, force: true }));
const file = join(out, 'app.mjs');
await build({
  entryPoints: [join(here, 'app.js')], bundle: true, outfile: file, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'error',
  define: { __DEV__: 'false', 'process.env.NODE_ENV': '"development"', 'process.env.EXPO_PUBLIC_API_URL': '"https://api.test"' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  nodePaths: [join(here, '../node_modules')],
  loader: { '.png': 'empty', '.ttf': 'empty' },
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true, jsx: 'react-jsx' } },
  plugins: [{
    name: 'native',
    setup(b) {
      const native = JSON.stringify(join(here, 'native.js'));
      b.onResolve({ filter: /^NATIVE$/ }, () => ({ path: join(here, 'native.js') }));
      b.onResolve({ filter: /^\.\.\/src\// }, (a) => (a.importer.startsWith(here) ? b.resolve(`./${a.path.slice(7)}`, { resolveDir: src, kind: a.kind }) : undefined));
      b.onResolve({ filter: REPLACED }, (a) => (a.path === 'expo-speech-recognition' ? { path: 'missing', namespace: 'native' } : { path: a.path.endsWith('/apiClient') ? 'apiClient' : /^\./.test(a.path) ? 'db' : a.path, namespace: 'native' }));
      b.onLoad({ filter: /.*/, namespace: 'native' }, (a) => ({ resolveDir: here, contents: a.path === 'missing' ? "throw new Error('not in this build')" : `module.exports = require(${native})[${JSON.stringify(a.path)}]` }));
    },
  }],
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const quiet = console.error;
console.error = (...a) => (/react-test-renderer is deprecated/.test(String(a[0])) ? undefined : quiet(...a));

let copy = 0;
/** The app, freshly started: nothing in memory, nothing on the phone unless `before` puts it there. */
export async function startApp(before) {
  const app = await import(`${pathToFileURL(file).href}?${copy++}`);
  const { React, TestRenderer, native } = app;
  const { act } = TestRenderer;
  const h = React.createElement;
  before?.(native);
  const ui = { ...app, sleep: (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms))) };
  // Enough of a native view for a question to be scrolled to; `ui.scrolls` counts the times one was.
  ui.scrolls = 0;
  const node = () => ({ measureLayout: (_to, ok) => ok(0, 500, 0, 0), measureInWindow: () => {}, scrollTo: () => { ui.scrolls += 1; } });
  const Grab = () => { ui.draft = app.useInspectionDraft(); return null; };
  let tree;
  const page = (screen) => h(app.InspectionDraftProvider, null, h(Grab), screen);
  await act(async () => { tree = TestRenderer.create(page(null), { createNodeMock: node }); });
  ui.show = async (screen) => { await act(async () => tree.update(page(screen))); await ui.sleep(); };
  ui.stop = () => act(() => tree.unmount());

  const textOf = (n) => (typeof n === 'string' ? n : n.children.map(textOf).join(''));
  ui.text = () => textOf(tree.root);
  /** The first element (of any kind) that `ok` accepts. */
  ui.find = (ok) => tree.root.find(ok);
  const within = (el) => el ?? tree.root;
  const host = (type, where) => within(where).findAll((n) => n.type === type);
  ui.press = async (el) => { await act(async () => el.props.onPress()); await ui.sleep(5); };
  ui.button = (label, where) => {
    const found = host('Pressable', where).filter((n) => n.props.accessibilityLabel === label || textOf(n).trim() === label);
    if (!found.length) throw new Error(`no button "${label}"`);
    return found[found.length - 1];
  };
  ui.buttons = (label, where) => host('Pressable', where).filter((n) => n.props.accessibilityLabel === label);
  ui.iconButton = (name) => host('Pressable').find((n) => n.findAll((x) => x.type === 'Ionicons' && x.props.name === name).length);
  ui.tap = (label, where) => ui.press(ui.button(label, where));
  /** A tab (the first button with this text: an answer further down may have the same words). */
  ui.tab = (label) => ui.press(host('Pressable').find((n) => textOf(n).trim() === label));
  /** The text boxes showing this placeholder ("Please specify"). */
  ui.inputs = (placeholder) => host('TextInput').filter((n) => n.props.placeholder === placeholder);
  ui.type = async (placeholder, value) => {
    const input = host('TextInput').find((n) => n.props.placeholder === placeholder);
    if (!input) throw new Error(`no box "${placeholder}"`);
    await act(async () => input.props.onChangeText(value));
  };
  ui.allPhotos = (label) => tree.root.findAll((n) => n.type?.name === 'PhotosFieldRenderer' && n.props.field.label === label);
  /** The photos field with this label. */
  ui.photos = (label) => {
    const f = ui.allPhotos(label)[0];
    if (!f) throw new Error(`no photos field "${label}"`);
    return f;
  };
  /** Opens the gallery, or the camera and presses its shutter, of a photos field (its label, or the field itself); the returned pick is given its photo later. The camera stays open until `ui.tap('Done')`. */
  ui.pick = async (label, kind = 'library') => {
    const field = typeof label === 'string' ? ui.photos(label) : label;
    const icon = kind === 'camera' ? 'camera' : 'images';
    const add = host('Pressable', field).filter((n) => n.findAll((x) => x.type === 'Ionicons' && x.props.name === icon).length).pop();
    if (!add) throw new Error(`no ${kind} button`);
    const before = native.picks.length;
    act(() => { void add.props.onPress(); });
    await ui.sleep(10);
    if (kind === 'camera') { act(() => { void ui.button('Take photo').props.onPress(); }); await ui.sleep(10); }
    if (native.picks.length === before) throw new Error('the picker did not open');
    const p = native.picks[native.picks.length - 1];
    return { give: async (...names) => { await act(async () => p.give(names.map((n) => `file:///cache/${n}.jpg`))); await ui.sleep(); }, cancel: async () => { await act(async () => p.cancel()); await ui.sleep(); } };
  };
  ui.addPhoto = async (label, name) => (await ui.pick(label)).give(name);
  /** Presses a button of the alert on screen. */
  ui.answer = async (text) => {
    const alert = native.alerts.pop();
    const b = alert?.buttons.find((x) => x.text === text);
    if (!b) throw new Error(`no "${text}" in alert ${JSON.stringify(alert)}`);
    await act(async () => b.onPress?.());
    await ui.sleep();
  };
  ui.act = act;
  /** The red mark is on the button (tab, row) whose text is or starts with this. */
  ui.marked = (label) => {
    const b = host('Pressable').filter((n) => textOf(n).trim().startsWith(label) && textOf(n).trim().length < label.length + 12);
    if (!b.length) throw new Error(`no tab or row "${label}"`);
    return b.some(hasMark);
  };
  const hasMark = (n) => n.findAll((x) => x.type === 'Ionicons' && x.props.name === 'alert-circle').length > 0;
  ui.marks = () => host('Ionicons').filter((n) => n.props.accessibilityLabel === 'Answers missing here').length;
  /** The red mark is beside this title. */
  ui.titleMarked = (title) => host('Text').filter((n) => textOf(n).trim() === title).some((n) => hasMark(n.parent) || hasMark(n.parent.parent));
  /** The questions outlined in red, by label. */
  ui.outlined = () => [...new Set(tree.root.findAll((n) => typeof n.type === 'function' && n.props.missing === true && n.props.field).map((n) => n.props.field.label))];
  return ui;
}

const photos = (key, label, extra) => ({ key, label, type: 'photos', order: 5, ...extra });
/** An Elevations section shaped like the real one: section photos, four sides each with photos, a note, and a defect list. */
export const ELEVATIONS = {
  version: 1,
  fields: [
    photos('photos', 'Section photos', { order: 0 }),
    photos('extraPhotos', 'Other photos', { order: 1 }),
    { key: 'note', label: 'Section note', type: 'textarea', order: 2, placeholder: 'section note' },
    {
      key: 'sides', label: 'Sides', type: 'repeating-group', order: 3, required: true,
      repeat: { presentation: 'fixed-tabs', fixedInstances: ['front', 'left', 'rear', 'right'].map((key) => ({ key, label: key })) },
      itemFields: [
        { key: 'material', label: 'Material', type: 'text', order: 0, required: true, placeholder: 'material' },
        { key: 'sideNote', label: 'Side note', type: 'textarea', order: 1, placeholder: 'side note' },
        photos('photos', 'Side photos'),
        photos('roofPhotos', 'Roof edge photos', { order: 6 }),
        {
          key: 'damages', label: 'Damages', type: 'damage-list', order: 9, repeat: { presentation: 'strip', addButtonLabel: 'Add damage' },
          itemFields: [{ key: 'notes', label: 'Notes', type: 'textarea', order: 0, placeholder: 'damage note' }, photos('photos', 'Damage photos')],
        },
      ],
    },
  ],
};

/** The app with the Elevations section open. `went` lists the ways it was left. */
export const openElevations = (before) => openSection(ELEVATIONS, { before });

/** The app with one section open, `answers` already in it. */
export async function openSection(template, { before, key = 'elevations', property = 'residential_house', inspection = 'dilapidation', answers, top } = {}) {
  const ui = await startApp(before);
  ui.went = [];
  ui.draft.setTop({ inspectionTypeId: inspection, propertyTypeId: property, ...top });
  ui.draft.setActiveTemplate(`${inspection}:${property}:${key}`, template);
  if (answers) ui.draft.setAnswers(key, answers);
  ui.section = () => ui.React.createElement(ui.DynamicSectionScreen, {
    sectionKey: key, sectionName: key, icon: '', order: 9,
    onBack: () => ui.went.push('back'), onComplete: () => ui.went.push('complete'), onGoHome: () => ui.went.push('home'),
  });
  await ui.show(ui.section());
  ui.answers = () => ui.draft.getAnswers(key) ?? {};
  ui.sent = () => JSON.stringify(ui.draft.buildPayload((u) => u).sections);
  return ui;
}
