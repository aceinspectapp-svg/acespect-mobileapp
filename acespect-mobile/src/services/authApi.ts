import axios from 'axios';
import { API_URL } from '../config/api';
import { api } from './apiClient';
import { appHeaders } from './auditEvents';
import { AuthResponse, AuthUser, InvitationInfo, LoginInput, LoginResult, RegisterInput } from '../types/auth';

/**
 * Auth API.
 *
 * register / login / logout use a bare client (no auth interceptor): a 401 on
 * login means "bad credentials", and must NOT trigger a token-refresh+retry.
 * `me` uses the authenticated `api` so it benefits from auto-refresh.
 */
const bare = axios.create({ baseURL: API_URL, timeout: 15000 });
// Says it is the phone app, and which phone (the server keeps one phone signed in per inspector, and names it).
bare.interceptors.request.use((config) => {
  config.headers['X-App-Client'] = 'mobile';
  for (const [k, v] of Object.entries(appHeaders())) config.headers[k] = v;
  return config;
});

export const authApi = {
  register: (input: RegisterInput): Promise<AuthResponse> =>
    bare.post<AuthResponse>('/auth/register', input).then((r) => r.data),

  /** Is "Create account" available? Unknown (offline, older server) counts as yes, so the screen never hides it by mistake. */
  signupOpen: (): Promise<boolean> =>
    bare.get<{ selfSignup?: boolean }>('/auth/sso/config', { timeout: 6000 }).then((r) => r.data.selfSignup !== false, () => true),

  login: (input: LoginInput): Promise<LoginResult> =>
    bare.post<LoginResult>('/auth/login', input).then((r) => r.data),

  verifyMfa: (mfaToken: string, code: string): Promise<AuthResponse> =>
    bare.post<AuthResponse>('/auth/mfa/verify', { mfaToken, code }).then((r) => r.data),

  invitationInfo: (token: string): Promise<InvitationInfo> =>
    bare.get<InvitationInfo>(`/auth/invitations/${encodeURIComponent(token)}`).then((r) => r.data),

  acceptInvitation: (token: string, password: string): Promise<LoginResult> =>
    bare.post<LoginResult>(`/auth/invitations/${encodeURIComponent(token)}/accept`, { password, acceptTerms: true }).then((r) => r.data),

  /** Asks for a password reset link (the server answers the same whether or not the account exists). */
  forgotPassword: (email: string): Promise<void> =>
    bare.post('/auth/password/forgot', { email }).then(() => undefined),

  google: (idToken: string): Promise<AuthResponse> =>
    bare.post<AuthResponse>('/auth/google', { idToken }).then((r) => r.data),

  logout: (refreshToken: string): Promise<void> =>
    bare.post('/auth/logout', { refreshToken }).then(() => undefined),

  me: (): Promise<AuthUser> =>
    api.get<{ user: AuthUser }>('/auth/me').then((r) => r.data.user),
};
