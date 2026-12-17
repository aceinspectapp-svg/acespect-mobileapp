import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * This phone's own id, made once and kept on the phone. Sent with each save so the server can tell a save this phone resends (its answer was
 * lost) from a save made on top of an older copy (services/serverCopy.ts). It only has to differ from other phones' ids, so it is made from
 * the time and random numbers. Same file in acespect-mobile and acespect-ios.
 */
const DEVICE_KEY = 'device:install-id:v1';

function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const r = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${Date.now().toString(16)}-${r()}-${r()}-${r()}`;
}

let device: Promise<string> | null = null;
export function deviceId(): Promise<string> {
  if (!device) {
    device = (async () => {
      const saved = await AsyncStorage.getItem(DEVICE_KEY).catch(() => null);
      if (saved) return saved;
      const id = newId();
      await AsyncStorage.setItem(DEVICE_KEY, id).catch(() => undefined);
      return id;
    })();
  }
  return device;
}

/** For tests: read it from the phone's storage again. */
export function resetDeviceId(): void {
  device = null;
}
