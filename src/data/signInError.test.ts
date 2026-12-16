import { describe, expect, test } from 'vitest';
import { explainSignInError } from './signInError';

/**
 * Every sign-in failure the person can see (#195). The codes are Firebase
 * Auth's; the sentences are what the sign-in screen shows under the button.
 */
const failure = (code: string, message = 'Firebase: Error (' + code + ').'): Error =>
  Object.assign(new Error(message), { code });

describe('a sign-in failure, in words', () => {
  test.each([
    ['auth/popup-closed-by-user', 'Sign-in was cancelled.'],
    ['auth/cancelled-popup-request', 'Sign-in was cancelled.'],
    ['auth/popup-blocked', 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'],
    ['auth/network-request-failed', 'No connection. Signing in for the first time on a device needs the network.'],
    ['auth/unauthorized-domain', 'This address is not an authorized domain in the Firebase project.'],
  ])('%s says what happened, not the code', (code, sentence) => {
    expect(explainSignInError(failure(code))).toBe(sentence);
  });

  test('an unknown code keeps the error message, in brackets', () => {
    expect(explainSignInError(failure('auth/internal-error', 'Something broke'))).toBe(
      'Sign-in failed. (Something broke)',
    );
  });

  test('an error with an empty message says only that sign-in failed', () => {
    expect(explainSignInError(new Error(''))).toBe('Sign-in failed.');
  });

  test.each([
    ['a string', 'auth/popup-blocked'],
    ['null', null],
    ['undefined', undefined],
    ['a plain object with a message', { message: 'not an Error' }],
  ])('a cause that is not an Error (%s) says only that sign-in failed', (_, cause) => {
    expect(explainSignInError(cause)).toBe('Sign-in failed.');
  });

  test('a plain object carrying a known code is still explained', () => {
    expect(explainSignInError({ code: 'auth/popup-blocked' })).toMatch(/blocked the sign-in window/);
  });
});
