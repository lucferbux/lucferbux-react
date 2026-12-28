import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { cert, getApps, initializeApp } from "firebase-admin/app";

// Outside the repository, so no commit, archive, build or agent working in it
// can pick the key up.
const KEY_PATH = join(homedir(), ".config/lucferbux/serviceAccount.json");

/**
 * Initialise the Admin SDK.
 *
 * Credentials come from, in order:
 *  1. `FIRESTORE_EMULATOR_HOST` — no credentials needed at all, which is how
 *     the seed can be rehearsed end to end before anyone hands over a key;
 *  2. `GOOGLE_APPLICATION_CREDENTIALS`;
 *  3. `~/.config/lucferbux/serviceAccount.json`, readable only by its owner.
 *
 * gcloud's default credentials are not used on their own: they are global to
 * the machine and may belong to a different (work) account.
 */
export function initAdmin({ projectId } = {}) {
  if (getApps().length > 0) return getApps()[0];

  const resolvedProjectId =
    projectId ??
    process.env.FIREBASE_PROJECT_ID ??
    readProjectIdFromRc() ??
    "lucferbux-web-page";

  if (process.env.FIRESTORE_EMULATOR_HOST) {
    return initializeApp({ projectId: resolvedProjectId });
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    return initializeApp({ projectId: resolvedProjectId });
  }

  if (existsSync(KEY_PATH)) {
    const key = readPrivateKey();
    return initializeApp({
      credential: cert(key),
      projectId: key.project_id ?? resolvedProjectId,
      storageBucket: `${key.project_id ?? resolvedProjectId}.appspot.com`,
    });
  }

  throw new Error(
    [
      "No Firebase credentials found. Use one of:",
      "  • FIRESTORE_EMULATOR_HOST=localhost:8080  (no credentials needed)",
      "  • GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json",
      `  • a service account key at ${KEY_PATH} (chmod 600)`,
    ].join("\n")
  );
}

/** Checks and reads through one descriptor, so both see the same file. */
function readPrivateKey() {
  const file = openSync(KEY_PATH, "r");
  try {
    if (fstatSync(file).mode & 0o077) {
      throw new Error(
        `Other users can read ${KEY_PATH}. Run: chmod 600 ${KEY_PATH}`
      );
    }
    return JSON.parse(readFileSync(file, "utf8"));
  } finally {
    closeSync(file);
  }
}

function readProjectIdFromRc() {
  const rc = resolve(process.cwd(), ".firebaserc");
  if (!existsSync(rc)) return null;
  try {
    return JSON.parse(readFileSync(rc, "utf8"))?.projects?.default ?? null;
  } catch {
    return null;
  }
}
