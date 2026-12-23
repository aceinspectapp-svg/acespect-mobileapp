import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { claimUntaggedDrafts } from '../services/drafts';
import { setCurrentUserId } from '../services/owner';
import { claimQueueFor, onConnectionBack, processQueue } from '../services/syncManager';
import { compareWithServer } from '../services/serverCopy';
import { sendNow } from '../services/liveSync';
import { holdUnsentWork, type LeftOnPhone } from '../services/signedInElsewhere';
import { recordExit } from '../services/inspectionExit';
import { describeUnsent, nothingUnsent, sendEverything, unsentTotal } from '../services/unsent';
import { colors, radius, spacing, typography } from '../theme';
import { authApi } from '../services/authApi';
import { consumeSignOutReason, setOnUnauthorized } from '../services/apiClient';
import { tokenStorage } from '../services/tokenStorage';
import { AuthUser, RegisterInput } from '../types/auth';

/** Thrown by signIn when the account has two-step verification: the screen then asks for the code. */
/** The account is activated but its role must set up two-step verification on the web portal before it can sign in on the phone. */
export class MfaEnrollNeeded extends Error {
  constructor() {
    super('Your role needs two-step verification. Sign in on the ACE SPECT web portal to set it up, then sign in here.');
    this.name = 'MfaEnrollNeeded';
  }
}

export class MfaChallenge extends Error {
  constructor(public readonly mfaToken: string) {
    super('Enter the code from your authenticator app');
    this.name = 'MfaChallenge';
  }
}

interface AuthState {
  user: AuthUser | null;
  isAuthenticated: boolean;
  /** True only during the initial "is there a valid session?" check at launch. */
  isBootstrapping: boolean;
  /** True while a sign-in / sign-up request is in flight. */
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Second sign-in step: the authenticator (or backup) code. */
  verifyMfa: (mfaToken: string, code: string) => Promise<void>;
  /** Activates an invited account (sets the password the invitation allows) and signs in. */
  acceptInvitation: (token: string, password: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  /** Exchange a verified Google ID token for an app session. */
  loginWithGoogleIdToken: (idToken: string) => Promise<void>;
  /**
   * Signs out. Anything not yet on the server (sections, photos, finished inspections, discards) is sent first, with progress shown; if it
   * cannot all be sent within about 30 seconds, or there is no connection, the inspector is told what is missing and chooses Cancel or
   * "Log out anyway". Nothing is deleted: it stays on this phone under its inspector and is sent when they next sign in here.
   */
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | undefined>(undefined);

/**
 * Real auth backed by the acespect-backend API.
 *
 * Access is denied by default: on launch we treat the user as unauthenticated
 * and only set them once a stored session is validated against `/auth/me`
 * (with automatic token refresh). Navigation is gated on `isAuthenticated`,
 * so the inspection screens are unreachable without a valid token.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  /** Shown while sending before signing out: what is being sent. */
  const [sending, setSending] = useState<string | null>(null);
  /** Signed out because this inspector signed in on another phone: what this phone kept, not sent. */
  const [elsewhere, setElsewhere] = useState<LeftOnPhone[] | null>(null);

  // Whose drafts, queued inspections and discards this phone shows and sends (services/owner.ts). Work from before drafts were tagged is
  // claimed by the first inspector signed in.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (user) {
        await claimUntaggedDrafts(user.id).catch(() => 0);
        await claimQueueFor(user.id).catch(() => undefined);
      }
      if (cancelled) return;
      setCurrentUserId(user?.id ?? null);
      // Each unfinished inspection on this phone is compared with the server's copy: one the server has moved past (carried on on another
      // device) is kept read-only; the rest, including work held when this phone was signed out, is sent as normal.
      if (user) await compareNow();
    })();
    return () => { cancelled = true; };
  }, [user]);
  // Without a connection at sign-in, the comparison is made when it comes back.
  useEffect(() => (user ? onConnectionBack(() => void compareNow()) : undefined), [user]);

  // Restore session on launch + react to a hard auth failure from the client.
  useEffect(() => {
    // If a refresh ultimately fails mid-session, drop the user back to login.
    setOnUnauthorized(() => {
      const why = consumeSignOutReason();
      // Signed in on another phone: what this phone has not sent stays here, read-only, and is listed by section (before the phone forgets
      // who was signed in).
      if (why === 'SIGNED_IN_ELSEWHERE') {
        void holdUnsentWork()
          .catch(() => [] as LeftOnPhone[])
          .then((left) => {
            setElsewhere(left);
            setUser(null);
          });
        return;
      }
      setUser(null);
      // Switched off by an administrator: say so. Anything still waiting to send stays on this phone.
      if (why === 'ACCOUNT_INACTIVE') {
        Alert.alert('Your account has been switched off', 'You have been signed out. Contact your administrator. Inspections and photos that have not been sent yet are kept on this phone.');
      }
    });

    // Dev-only escape hatch: when EXPO_PUBLIC_AUTH_BYPASS=1, seed a fake user so
    // the whole app is reachable with no backend / no sign-in. Inert (and absent
    // from real builds) unless the flag is explicitly set.
    if (process.env.EXPO_PUBLIC_AUTH_BYPASS === '1') {
      setUser({
        id: 'dev-bypass',
        email: 'dev@local',
        name: 'Dev Inspector',
        role: 'INSPECTOR',
      });
      setIsBootstrapping(false);
      return;
    }

    (async () => {
      try {
        const [access, refresh] = await Promise.all([
          tokenStorage.getAccessToken(),
          tokenStorage.getRefreshToken(),
        ]);
        if (!access && !refresh) return; // no stored session → stay logged out
        const me = await authApi.me(); // interceptor refreshes if access expired
        setUser(me);
      } catch {
        await tokenStorage.clear();
        setUser(null);
      } finally {
        setIsBootstrapping(false);
      }
    })();

    return () => setOnUnauthorized(null);
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setIsLoading(true);
    try {
      const res = await authApi.login({ email, password });
      if ('mfaRequired' in res) throw new MfaChallenge(res.mfaToken);
      if ('mfaEnrollRequired' in res) {
        throw new Error('Your role needs two-step verification. Sign in on the ACE SPECT web portal to set it up, then sign in here.');
      }
      await tokenStorage.setTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const acceptInvitation = useCallback(async (token: string, password: string) => {
    setIsLoading(true);
    try {
      const res = await authApi.acceptInvitation(token, password);
      if ('mfaRequired' in res) throw new MfaChallenge(res.mfaToken);
      if ('mfaEnrollRequired' in res) throw new MfaEnrollNeeded();
      await tokenStorage.setTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const verifyMfa = useCallback(async (mfaToken: string, code: string) => {
    setIsLoading(true);
    try {
      const res = await authApi.verifyMfa(mfaToken, code);
      await tokenStorage.setTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    setIsLoading(true);
    try {
      const res = await authApi.register(input);
      await tokenStorage.setTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loginWithGoogleIdToken = useCallback(async (idToken: string) => {
    setIsLoading(true);
    try {
      const res = await authApi.google(idToken);
      await tokenStorage.setTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const signOutNow = useCallback(async () => {
    await recordExit('logout'); // the inspection open now is left (services/inspectionExit.ts)
    const refresh = await tokenStorage.getRefreshToken();
    if (refresh) {
      try {
        await authApi.logout(refresh); // best-effort server-side revoke
      } catch {
        // ignore — we clear locally regardless
      }
    }
    await tokenStorage.clear();
    setUser(null);
  }, []);

  const signOut = useCallback(async () => {
    const before = await unsentTotal().catch(() => null);
    if (!before || nothingUnsent(before)) return signOutNow();
    setSending(`Sending ${describeUnsent(before)}…`);
    const left = await sendEverything(30_000).catch(() => before);
    setSending(null);
    if (nothingUnsent(left)) return signOutNow();
    await new Promise<void>((done) => {
      Alert.alert(
        left.offline ? 'No connection' : 'Not everything is sent yet',
        `${describeUnsent(left)} ${left.sections + left.photos + left.submissions + left.discards === 1 ? 'is' : 'are'} not on the server yet. They stay on this phone and are sent the next time you sign in here.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => done() },
          { text: 'Log out anyway', style: 'destructive', onPress: () => void signOutNow().finally(done) },
        ],
        { cancelable: true, onDismiss: () => done() },
      );
    });
  }, [signOutNow]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      isAuthenticated: !!user,
      isBootstrapping,
      isLoading,
      signIn,
      verifyMfa,
      acceptInvitation,
      register,
      loginWithGoogleIdToken,
      signOut,
    }),
    [user, isBootstrapping, isLoading, signIn, verifyMfa, acceptInvitation, register, loginWithGoogleIdToken, signOut],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <Modal visible={elsewhere !== null} animationType="slide" onRequestClose={() => setElsewhere(null)}>
        <View testID="signed-in-elsewhere" style={styles.screen}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.screenBody}>
            <Text style={styles.screenTitle}>You signed in on another device</Text>
            <Text style={styles.screenText}>
              You can use one phone at a time, so this phone was signed out. Carry on on the other device: it continues from the last copy saved to the server.
            </Text>
            {elsewhere && elsewhere.length > 0 && (
              <>
                <Text style={styles.screenHead}>Not sent from this phone</Text>
                <Text style={styles.screenText}>Kept on this phone, read-only. Nothing was deleted.</Text>
                {elsewhere.map((w) => (
                  <View key={w.draftId} testID={`left-${w.draftId}`} style={styles.leftCard}>
                    <Text style={styles.leftLabel}>{w.label}{w.finished ? ' (finished, not submitted)' : ''}</Text>
                    {w.sections.length > 0 && <Text style={styles.leftLine}>Sections: {w.sections.join(', ')}</Text>}
                    {w.photos > 0 && <Text style={styles.leftLine}>{w.photos} photo{w.photos === 1 ? '' : 's'}</Text>}
                  </View>
                ))}
                <Text style={styles.screenNote}>
                  If you sign in on this phone again before anything more is saved on the other device, these are sent as normal. Otherwise they stay here as an older copy, and you continue from the newer one.
                </Text>
              </>
            )}
          </ScrollView>
          <Pressable testID="signed-in-elsewhere-ok" style={styles.okButton} onPress={() => setElsewhere(null)} accessibilityRole="button">
            <Text style={styles.okText}>OK</Text>
          </Pressable>
        </View>
      </Modal>
      <Modal visible={sending !== null} transparent animationType="fade">
        <View style={styles.backdrop}>
          <View testID="signout-sending" style={styles.sheet}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.sheetText}>{sending}</Text>
            <Text style={styles.sheetNote}>Before signing out, so nothing is left only on this phone.</Text>
          </View>
        </View>
      </Modal>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  sheet: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, alignItems: 'center', gap: spacing.sm, maxWidth: 360 },
  sheetText: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary, textAlign: 'center' },
  sheetNote: { ...typography.bodySm, color: colors.textSecondary, textAlign: 'center' },
  screen: { flex: 1, backgroundColor: colors.background, paddingTop: spacing.xl },
  screenBody: { padding: spacing.lg, gap: spacing.sm },
  screenTitle: { ...typography.h2, color: colors.textPrimary },
  screenHead: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary, marginTop: spacing.md },
  screenText: { ...typography.body, color: colors.textSecondary },
  screenNote: { ...typography.bodySm, color: colors.textMuted, marginTop: spacing.sm },
  leftCard: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 2 },
  leftLabel: { ...typography.bodySm, fontWeight: '700', color: colors.textPrimary },
  leftLine: { ...typography.bodySm, color: colors.textSecondary },
  okButton: { margin: spacing.lg, backgroundColor: colors.primary, borderRadius: radius.md, paddingVertical: spacing.md, alignItems: 'center' },
  okText: { ...typography.body, fontWeight: '700', color: colors.surface },
});

/** Compares this phone's unfinished inspections with the server, then sends whatever may be sent. Never throws. */
async function compareNow(): Promise<void> {
  try {
    await compareWithServer();
  } catch {
    /* no connection: held copies stay held until it works */
  }
  sendNow();
  void processQueue().catch(() => undefined);
}
