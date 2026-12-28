/**
 * Anonymous reads of the public collections over Firestore's REST API.
 *
 * The function has no credentials on purpose: it sees exactly what
 * `firestore.rules` lets any visitor see, so no bug in it can expose more.
 */
const BASE =
  "https://firestore.googleapis.com/v1/projects/lucferbux-web-page/databases/(default)/documents";
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 8000;

export type Row = Record<string, unknown>;
export type Collection = "intro" | "patent" | "project" | "team" | "teaching";

type Value = Record<string, unknown> & {
  mapValue?: { fields?: Record<string, Value> };
  arrayValue?: { values?: Value[] };
};

function decode(value: Value): unknown {
  if (value.mapValue) return decodeFields(value.mapValue.fields ?? {});
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(decode);
  if ("integerValue" in value) return Number(value.integerValue);
  if ("nullValue" in value) return null;
  return Object.values(value)[0];
}

const decodeFields = (fields: Record<string, Value>): Row =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));

const cache = new Map<Collection, { at: number; rows: Promise<Row[]> }>();

async function fetchCollection(name: Collection): Promise<Row[]> {
  const response = await fetch(`${BASE}/${name}?pageSize=300`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Firestore answered ${response.status}`);
  const body = (await response.json()) as {
    documents?: { fields?: Record<string, Value> }[];
  };
  return (body.documents ?? []).map((d) => decodeFields(d.fields ?? {}));
}

/** Kept for ten minutes per instance, so a busy agent costs one read. */
export function readCollection(name: Collection): Promise<Row[]> {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;
  const rows = fetchCollection(name);
  cache.set(name, { at: Date.now(), rows });
  // A failure must not be served for ten minutes.
  rows.catch(() => cache.delete(name));
  return rows;
}

export const clearCache = () => cache.clear();
