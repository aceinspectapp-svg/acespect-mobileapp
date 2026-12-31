// Stand-ins for the native modules, so the real screens and services run in Node. One object per bundle load; tests drive it through `native`.
const listeners = { app: new Set(), back: [] };
// React Native's FormData takes { uri, name, type } for a file: kept as it was given, so a test can see which file was sent.
globalThis.FormData = class FormData { constructor() { this.parts = []; } append(k, v) { this.parts.push([k, v]); } };
const native = {
  os: 'android',
  alerts: [], // Alert.alert calls: { title, message, buttons }
  files: new Map(), // path -> size
  storage: new Map(), // AsyncStorage
  picks: [], // camera / gallery calls still waiting: { kind, give(uris), cancel() }
  pending: null, // what ImagePicker.getPendingResultAsync returns
  copyFails: false,
  puts: [],
  posts: [], // { url, body }
  uploads: [], // photo files sent
  /** Set to make a save (PUT) fail: (url, body) => undefined (it goes through) or { status, code } (no status: no connection). */
  putFails: null,
  /** Photo files whose upload the server refuses. */
  uploadFails: new Set(),
  online: true,
  netListeners: new Set(),
  /** The phone's connection changes. */
  network(online) { native.online = online; native.netListeners.forEach((l) => l({ isConnected: online, isInternetReachable: online, type: 'WIFI' })); },
  server: {}, // what a GET answers, by address
  /** A test's own server, shared by two phones: (method, url, body) => its answer, undefined (not handled), or it throws (an error answer). */
  handle: null,
  appState(state) { listeners.app.forEach((l) => l(state)); },
  /** Android's back button: the last listener added that returns true handles it. False: nobody did, the system would leave the screen. */
  hardwareBack() { return [...listeners.back].reverse().some((l) => l() === true); },
  lastAlert() { return native.alerts[native.alerts.length - 1]; },
};
const result = (uris) => ({ canceled: false, assets: uris.map((uri) => ({ uri, width: 1, height: 1 })) });
native.result = result;

const launch = (kind) => new Promise((resolve) => {
  native.picks.push({
    kind,
    give(uris) { for (const u of uris) native.files.set(u, 100); resolve(result(uris)); },
    cancel() { resolve({ canceled: true, assets: null }); },
  });
});

class File {
  constructor(...parts) { this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/').replace(/([^:/])\/+/g, '$1/'); }
  get exists() { return native.files.has(this.uri); }
  get size() { return native.files.get(this.uri) ?? null; }
  // Asynchronous, as in expo-file-system 56 and later: the copy is there only once the promise has resolved.
  async copy(dest) {
    const size = native.files.get(this.uri);
    await new Promise((r) => setTimeout(r, 5));
    if (native.copyFails || size === undefined) throw new Error('No space left on device');
    native.files.set(dest.uri, size);
  }
  delete() { if (!native.files.delete(this.uri)) throw new Error('not found'); }
}
class Directory { constructor(...parts) { this.uri = new File(...parts).uri; this.exists = true; } create() {} }

const React = require('react');
// Any component not given here is a plain element of its own name (<View>, <Pressable> ...). Held in the prototype: the bundler copies a
// module's own properties when it is imported, and keeps its prototype.
const components = new Proxy({}, { get: (_, k) => (typeof k === 'string' && /^[A-Z]/.test(k) ? k : undefined) });
const open = (bag) => Object.assign(Object.create(components), { __esModule: true }, bag);
const flat = (s) => (Array.isArray(s) ? Object.assign({}, ...s.map(flat)) : s || {});
const anim = () => ({ start: (cb) => cb && cb({ finished: true }), stop() {} });

module.exports = {
  native,
  'react-native': open({
    Platform: { get OS() { return native.os; }, Version: 34, select: (o) => o[native.os] ?? o.native ?? o.default },
    StyleSheet: { create: (s) => s, flatten: flat, absoluteFill: {}, absoluteFillObject: {}, hairlineWidth: 1 },
    Alert: { alert: (title, message, buttons) => native.alerts.push({ title, message, buttons: buttons ?? [] }) },
    AppState: { currentState: 'active', addEventListener: (_, l) => { listeners.app.add(l); return { remove: () => listeners.app.delete(l) }; } },
    BackHandler: { addEventListener: (_, l) => { listeners.back.push(l); return { remove: () => listeners.back.splice(listeners.back.indexOf(l), 1) }; } },
    Keyboard: { addListener: () => ({ remove() {} }), dismiss() {} },
    Dimensions: { get: () => ({ width: 400, height: 800 }), addEventListener: () => ({ remove() {} }) },
    useWindowDimensions: () => ({ width: 400, height: 800 }),
    PanResponder: { create: (config) => ({ panHandlers: { pan: config } }) },
    Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: anim, spring: anim, loop: anim, sequence: anim, View: 'View', Text: 'Text' },
    UIManager: {}, NativeModules: {}, Linking: { openURL: async () => {} },
    Modal: ({ visible, children, ...p }) => (visible === false ? null : React.createElement('Modal', p, children)),
  }),
  'react-native-safe-area-context': open({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }),
  'react-native-svg': open({ default: 'Svg' }),
  'react-native-view-shot': { __esModule: true, captureRef: async () => { native.files.set('file:///tmp/marked.jpg', 50); return 'file:///tmp/marked.jpg'; } },
  '@expo/vector-icons': open({}),
  'expo-status-bar': open({}),
  'expo-linear-gradient': open({}),
  'expo-constants': { __esModule: true, default: { expoConfig: { extra: {} } }, ExecutionEnvironment: {} },
  'expo-crypto': {
    __esModule: true,
    randomUUID: () => require('node:crypto').randomUUID(),
    digestStringAsync: async (_a, text) => require('node:crypto').createHash('sha256').update(text).digest('hex'),
    CryptoDigestAlgorithm: { SHA256: 'SHA256' },
  },
  'expo-file-system': { __esModule: true, File, Directory, Paths: { document: { uri: 'file:///docs' }, availableDiskSpace: 1e12 } },
  'expo-network': {
    __esModule: true,
    getNetworkStateAsync: async () => ({ isConnected: native.online, isInternetReachable: native.online, type: 'WIFI' }),
    useNetworkState: () => ({ isConnected: native.online, isInternetReachable: native.online, type: 'WIFI' }),
    addNetworkStateListener: (l) => { native.netListeners.add(l); return { remove: () => native.netListeners.delete(l) }; },
    NetworkStateType: { WIFI: 'WIFI' },
  },
  'expo-keep-awake': { __esModule: true, activateKeepAwakeAsync: async () => {}, deactivateKeepAwake: async () => {} },
  // The in-app camera: each press of its shutter is a pick (kind 'shot') the test gives a file to.
  'expo-camera': {
    __esModule: true,
    CameraView: React.forwardRef(function CameraView({ onCameraReady }, ref) {
      React.useImperativeHandle(ref, () => ({ takePictureAsync: () => launch('shot').then((r) => (r.canceled ? null : { uri: r.assets[0].uri })) }));
      React.useEffect(() => { onCameraReady?.(); }, []);
      return React.createElement('CameraView');
    }),
  },
  'expo-image-picker': {
    __esModule: true,
    requestCameraPermissionsAsync: async () => ({ granted: true }),
    requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
    launchCameraAsync: () => launch('camera'),
    launchImageLibraryAsync: () => launch('library'),
    getPendingResultAsync: async () => { const r = native.pending; native.pending = null; return r; },
    UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
  },
  '@react-native-async-storage/async-storage': {
    __esModule: true,
    default: {
      getItem: async (k) => native.storage.get(k) ?? null,
      setItem: async (k, v) => void native.storage.set(k, v),
      removeItem: async (k) => void native.storage.delete(k),
    },
  },
  '@react-navigation/native': { __esModule: true, useFocusEffect: (cb) => React.useEffect(cb, [cb]), useIsFocused: () => true, useNavigation: () => ({}) },
  // The app's own server client and local database.
  apiClient: {
    __esModule: true,
    api: {
      get: async (url) => {
        const r = native.handle ? await native.handle('get', url) : undefined;
        return { data: r !== undefined ? r : native.server[url] ?? {} };
      },
      post: async (url, body) => {
        if (url === '/inspections/photos') {
          const file = body.parts?.find((p) => p[0] === 'photo')?.[1]?.uri;
          if (!native.online) throw new Error('Network Error');
          // A photo the server keeps refusing (answered at once: a dropped connection is retried for ~25 s inside uploadPhoto).
          if (native.uploadFails.has(file)) throw Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: { message: 'refused' } } } });
          native.uploads.push(file);
          await native.handle?.('post', url, body);
          const id = body.parts.find((p) => p[0] === 'photoId')?.[1] ?? require('node:crypto').randomUUID();
          return { data: { url: `/api/v1/media/${id}` } };
        }
        const r = native.handle ? await native.handle('post', url, body) : undefined;
        native.posts.push({ url, body });
        return { data: r ?? {} };
      },
      put: async (url, body) => {
        const fail = !native.online ? {} : native.putFails?.(url, body);
        if (fail) throw Object.assign(new Error(fail.status ? `Request failed with status code ${fail.status}` : 'Network Error'), fail.status ? { response: { status: fail.status, data: { error: { code: fail.code, message: fail.message } } } } : {});
        const r = native.handle ? await native.handle('put', url, body) : undefined;
        native.puts.push({ url, body });
        return { data: r ?? {} };
      },
    },
    ensureFreshAccessToken: async () => {},
    refreshAccessToken: async () => true,
  },
  db: { __esModule: true, database: null },
};
