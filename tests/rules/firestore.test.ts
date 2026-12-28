import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  type Firestore,
} from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const text = { en: "Text", es: "Texto" };
const now = Timestamp.fromMillis(0);

/** One valid document per collection, and fields whose absence must be refused. */
const COLLECTIONS: Record<
  string,
  { valid: Record<string, unknown>; required: string[] }
> = {
  intro: {
    valid: { title: text, description: text, timestamp: now },
    required: ["title", "description", "timestamp"],
  },
  patent: { valid: { title: text, date: now }, required: ["title", "date"] },
  project: {
    valid: { title: text, date: now, featured: true },
    required: ["title", "date", "featured"],
  },
  team: { valid: { name: text, importance: 1 }, required: ["importance"] },
  teaching: {
    valid: { title: text, institution: text, importance: 1 },
    required: ["title", "institution", "importance"],
  },
};
const NAMES = Object.keys(COLLECTIONS);

let env: RulesTestEnvironment;
// The compat instance rules-unit-testing returns works with the modular API.
const as = (context: { firestore: () => unknown }) =>
  context.firestore() as Firestore;
const visitor = () => as(env.unauthenticatedContext());
const user = () => as(env.authenticatedContext("someone"));
const admin = () => as(env.authenticatedContext("owner", { admin: true }));

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rules",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});
afterAll(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    for (const name of NAMES) {
      await setDoc(doc(as(context), name, "existing"), COLLECTIONS[name].valid);
    }
  });
});

describe.each(NAMES)("%s", (name) => {
  const { valid, required } = COLLECTIONS[name];

  it("is readable by anyone", async () => {
    await assertSucceeds(getDocs(collection(visitor(), name)));
  });

  it.each([
    ["a visitor", visitor],
    ["a signed-in user without the admin claim", user],
  ])("refuses every write from %s", async (_label, db) => {
    await assertFails(setDoc(doc(db(), name, "new"), valid));
    await assertFails(updateDoc(doc(db(), name, "existing"), { extra: "x" }));
    await assertFails(deleteDoc(doc(db(), name, "existing")));
  });

  it("lets an admin create, update and delete", async () => {
    await assertSucceeds(setDoc(doc(admin(), name, "new"), valid));
    await assertSucceeds(
      updateDoc(doc(admin(), name, "existing"), { extra: "x" })
    );
    await assertSucceeds(deleteDoc(doc(admin(), name, "existing")));
  });

  it.each(required)("refuses an admin's document without %s", async (field) => {
    const rest = { ...valid };
    delete rest[field];
    await assertFails(setDoc(doc(admin(), name, "new"), rest));
  });
});

describe("anything else", () => {
  it("is closed, even to an admin", async () => {
    await assertFails(getDoc(doc(visitor(), "users", "1")));
    await assertFails(getDoc(doc(admin(), "users", "1")));
    await assertFails(setDoc(doc(admin(), "users", "1"), { a: 1 }));
    await assertFails(getDoc(doc(visitor(), "intro/existing/private", "1")));
  });

  it("ignores an admin claim that is not exactly true", async () => {
    const forged = as(env.authenticatedContext("x", { admin: "true" }));
    await assertFails(deleteDoc(doc(forged, "intro", "existing")));
    expect((await getDoc(doc(visitor(), "intro", "existing"))).exists()).toBe(
      true
    );
  });
});
