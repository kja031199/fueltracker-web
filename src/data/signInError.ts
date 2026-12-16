/**
 * Turns a Firebase Auth error into something worth reading on screen (#195).
 *
 * Outside `firebase/` on purpose: it needs only the error's `code`, not the
 * SDK, so the suite can test every sentence without importing Firebase. The
 * raw codes would leak through to users otherwise, and two of these are
 * things the person can act on rather than faults in the app.
 */
export function explainSignInError(cause: unknown): string {
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause ? String((cause as { code: unknown }).code) : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in was cancelled.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.';
    case 'auth/network-request-failed':
      return 'No connection. Signing in for the first time on a device needs the network.';
    case 'auth/unauthorized-domain':
      return 'This address is not an authorized domain in the Firebase project.';
    default:
      return cause instanceof Error && cause.message !== '' ? `Sign-in failed. (${cause.message})` : 'Sign-in failed.';
  }
}
