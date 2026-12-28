/**
 * The environment of a build for the browser suites: the seed corpus instead of
 * Firestore, and a made-up Firebase project. The SDK refuses to start without a
 * configuration, and CI has no `.env`. These win over a local `.env`, so both
 * run the same and no test can reach the real project.
 */
export const FIXTURE_ENV = {
  VITE_FIXTURE_DATA: "1",
  VITE_FIREBASE_API: "fixture",
  VITE_FIREBASE_AUTH_DOMAIN: "fixture.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: "fixture",
  VITE_FIREBASE_STORAGE_BUCKET: "fixture.appspot.com",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "0",
  VITE_FIREBASE_APP_ID: "fixture",
};
