// Native Google Sign-In (Android). Returns a Google ID token for the backend to verify.
import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';
import { GOOGLE_WEB_CLIENT_ID } from '../config';
import { IS_AMAZON } from '../variant';

let configured = false;
// Amazon (Fire OS) has no Google Play services, so Google sign-in cannot work there: hide the button.
export const googleAvailable = !IS_AMAZON;

export type GoogleResult = { idToken: string; email: string; name: string } | { cancelled: true } | { error: 'unavailable' | 'failed' };

export async function googleSignIn(): Promise<GoogleResult> {
  try {
    if (!configured) { GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID, scopes: ['email', 'profile'] }); configured = true; }
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Always show the account picker so the user can choose which Google account to use.
    await GoogleSignin.signOut().catch(() => {});
    const r = await GoogleSignin.signIn();
    if (!isSuccessResponse(r)) return { cancelled: true };
    const idToken = r.data.idToken;
    if (!idToken) return { error: 'failed' };
    return { idToken, email: r.data.user.email, name: r.data.user.name ?? '' };
  } catch (e) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS) return { cancelled: true };
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) return { error: 'unavailable' };
    }
    return { error: 'failed' };
  }
}

export async function googleSignOut() {
  try { await GoogleSignin.signOut(); } catch { /* not signed in with Google */ }
}
