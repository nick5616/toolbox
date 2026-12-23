/**
 * Wall previews kept between sessions, so a sheet that is opened again answers
 * the first hover at once. Eight seconds are about 1 MB; the oldest go first.
 * Everything here may fail (private windows, a full disk): then it is as if
 * nothing had been kept.
 */
const DB = "toolbox-overprint-previews";
const STORE = "takes";
const MOST = 240;

export interface Kept {
  rate: number;
  L: Int16Array;
  R: Int16Array;
  at: number;
}

let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE).createIndex("at", "at");
      r.onsuccess = () => resolve(r.result);
      r.onerror = r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/** `id:hash:warped` without the last part: the same music, stretched properly or not yet. */
export const musicOf = (key: string): string => key.slice(0, key.lastIndexOf(":"));

/** The kept take of a key, the properly stretched one first. */
export async function recall(key: string): Promise<Kept | null> {
  const db = await open();
  if (!db) return null;
  const get = (k: string) =>
    new Promise<Kept | null>((resolve) => {
      try {
        const r = db.transaction(STORE).objectStore(STORE).get(k);
        r.onsuccess = () => resolve((r.result as Kept | undefined) ?? null);
        r.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  const music = musicOf(key);
  return (await get(`${music}:1`)) ?? (await get(`${music}:0`));
}

const pack = (x: Float32Array): Int16Array => {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(x[i]! * 32767)));
  return out;
};

export const unpack = (x: Int16Array): Float32Array<ArrayBuffer> => {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i]! / 32767;
  return out;
};

export async function remember(key: string, b: AudioBuffer): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    store.put({ rate: b.sampleRate, L: pack(b.getChannelData(0)), R: pack(b.getChannelData(b.numberOfChannels > 1 ? 1 : 0)), at: Date.now() } satisfies Kept, key);
    if (key.endsWith(":1")) store.delete(`${musicOf(key)}:0`);
    const count = store.count();
    count.onsuccess = () => {
      let over = count.result - MOST;
      if (over <= 0) return;
      const cur = store.index("at").openCursor();
      cur.onsuccess = () => {
        if (!cur.result || over-- <= 0) return;
        cur.result.delete();
        cur.result.continue();
      };
    };
  } catch {
    // not kept
  }
}
