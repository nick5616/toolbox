import { concatBytes } from "./bytes";

/** What to do after feeding the merger. */
export interface MergeResult {
  /** Bytes to write to the terminal now (possibly empty). */
  write: Uint8Array;
  /** The stream skipped ahead (the backlog was trimmed past what we had): clear the terminal first. */
  reset: boolean;
  /** A live chunk arrived ahead of what we have: fetch the backlog again from `next`. */
  gap: boolean;
}

const EMPTY = new Uint8Array(0);

interface Chunk {
  seq: number;
  bytes: Uint8Array;
}

/**
 * Merges a run's terminal backlog and its live `foundry:term` chunks by byte
 * offset (`seq` = offset of the chunk's first byte). Each byte is written
 * exactly once, in order: duplicates and overlaps are trimmed, chunks that
 * arrive before the first backlog wait for it, and a chunk past the end of what
 * was written is held back and reported as a gap until the backlog fills it.
 */
export class TermMerge {
  /** Offset of the next byte to write. */
  next = 0;
  private started = false;
  private pending: Chunk[] = [];

  get ready(): boolean {
    return this.started;
  }

  /** The first (or a re-fetched) backlog: `from` is the offset of `bytes`' first byte. */
  applyBacklog(from: number, bytes: Uint8Array): MergeResult {
    const parts: Uint8Array[] = [];
    let reset = false;
    if (!this.started) {
      this.started = true;
      this.next = from + bytes.length;
      parts.push(bytes);
    } else if (from > this.next) {
      // Trimmed past what we showed: start over from the backlog.
      reset = true;
      this.next = from + bytes.length;
      parts.push(bytes);
    } else {
      const skip = this.next - from;
      if (skip < bytes.length) {
        parts.push(bytes.subarray(skip));
        this.next = from + bytes.length;
      }
    }
    const drained = this.drain();
    if (drained.write.length) parts.push(drained.write);
    return { write: concatBytes(parts), reset, gap: drained.gap };
  }

  /** A live chunk. */
  applyLive(seq: number, bytes: Uint8Array): MergeResult {
    this.pending.push({ seq, bytes });
    if (!this.started) return { write: EMPTY, reset: false, gap: false };
    return { ...this.drain(), reset: false };
  }

  private drain(): { write: Uint8Array; gap: boolean } {
    this.pending.sort((a, b) => a.seq - b.seq);
    const parts: Uint8Array[] = [];
    const keep: Chunk[] = [];
    let gap = false;
    for (const c of this.pending) {
      const end = c.seq + c.bytes.length;
      if (end <= this.next) continue; // duplicate
      if (c.seq > this.next) {
        keep.push(c);
        gap = true;
        continue;
      }
      parts.push(c.bytes.subarray(this.next - c.seq));
      this.next = end;
    }
    this.pending = keep;
    return { write: concatBytes(parts), gap };
  }
}
