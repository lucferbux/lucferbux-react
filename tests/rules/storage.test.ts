import { readFileSync } from "node:fs";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  deleteObject,
  getBytes,
  ref,
  uploadBytes,
  type FirebaseStorage,
} from "firebase/storage";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

const PNG = { contentType: "image/png" };
const bytes = (size: number) => new Uint8Array(size);

let env: RulesTestEnvironment;
const as = (context: { storage: () => unknown }) =>
  context.storage() as FirebaseStorage;
const visitor = () => as(env.unauthenticatedContext());
const user = () => as(env.authenticatedContext("someone"));
const admin = () => as(env.authenticatedContext("owner", { admin: true }));

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-rules",
    storage: { rules: readFileSync("storage.rules", "utf8") },
  });
});
afterAll(() => env.cleanup());

const FOLDERS = ["images/intro", "banners"];

beforeEach(async () => {
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (context) => {
    for (const folder of [...FOLDERS, "private"]) {
      await uploadBytes(ref(as(context), `${folder}/a.png`), bytes(8), PNG);
    }
  });
});

describe.each(FOLDERS)("%s", (folder) => {
  const at = (storage: FirebaseStorage, name = "new.png") =>
    ref(storage, `${folder}/${name}`);

  it("is readable by anyone", async () => {
    await assertSucceeds(getBytes(at(visitor(), "a.png")));
  });

  it("refuses uploads and deletes without the admin claim", async () => {
    for (const storage of [visitor(), user()]) {
      await assertFails(uploadBytes(at(storage), bytes(8), PNG));
      await assertFails(deleteObject(at(storage, "a.png")));
    }
  });

  it("lets an admin upload and delete an image", async () => {
    await assertSucceeds(uploadBytes(at(admin()), bytes(8), PNG));
    await assertSucceeds(deleteObject(at(admin(), "a.png")));
  });

  it("refuses SVG, non-images and anything over 5 MB", async () => {
    for (const contentType of ["image/svg+xml", "text/html"]) {
      await assertFails(uploadBytes(at(admin()), bytes(8), { contentType }));
    }
    await assertFails(uploadBytes(at(admin()), bytes(5 * 1024 * 1024), PNG));
  });
});

it("keeps every other path closed, even to an admin", async () => {
  await assertFails(getBytes(ref(visitor(), "private/a.png")));
  await assertFails(uploadBytes(ref(admin(), "private/b.png"), bytes(8), PNG));
});
