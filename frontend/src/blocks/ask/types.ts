/**
 * Ask's panel is one for every music tool; the tool says how to ask, how to
 * hear a suggestion and how to take it. `T` is whatever a suggestion is there:
 * a path in Horizon, a print in Overprint.
 */
export interface AskState {
  enabled: boolean;
  ready: boolean;
  model: string;
  problem: string;
}

export interface AskEdit {
  text: string;
  reason: string;
}

export interface AskSkipped {
  text: string;
  why: string;
}

export interface AskOffer<T> {
  edits: AskEdit[];
  skipped: AskSkipped[];
  value: T;
}

/** A call that can be stopped: the model is told to give up. */
export type Cancellable<T> = Promise<T> & { cancel?: () => unknown };

export interface AskAdapter<T> {
  state(): Promise<AskState>;
  enable(on: boolean): Promise<AskState>;
  ideas(wish: string): Cancellable<AskOffer<T>>;
  /** Plays a suggestion without taking it (null = back to the piece). */
  hear?: (value: T | null) => void;
  take(value: T): void;
}
