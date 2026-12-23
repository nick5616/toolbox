// The choice lists of the music steps. The angles mirror
// modules/overprint/angles (a Go test there fails if they drift); Cabinet's
// effects and presets come from the effects themselves.
import { EFFECTS } from "@/blocks/cabinet/registry";

export interface Choice {
  value: string;
  label: string;
  /** One line about it, shown under the list. */
  line?: string;
}

export const FINISHES: Choice[] = [
  { value: "clean", label: "Clean" },
  { value: "club", label: "Club" },
  { value: "hyperpop", label: "Hyperpop" },
];

export const SHAPES: Choice[] = [
  { value: "rise", label: "Rise" },
  { value: "wave", label: "Wave" },
  { value: "flat", label: "Flat" },
  { value: "valley", label: "Valley" },
  { value: "cliff", label: "Cliff" },
  { value: "drawn", label: "Draw it" },
  { value: "ghost", label: "Follow a song" },
];

export const FORMS: Choice[] = [
  { value: "", label: "Follow a shape" },
  { value: "edm", label: "Club remix", line: "Mix in, build, drop, break, a second drop, mix out." },
  { value: "pop", label: "Pop song", line: "Opens cold, gets to the hook fast and saves 20 seconds of it." },
];

export const ANGLES: Choice[] = [
  { value: "", label: "Straight over", line: "One song printed over another, and nothing clever." },
  { value: "basslines-side", label: "The bassline’s side of the story", line: "The bass leads. Everything else only reacts." },
  { value: "between-the-words", label: "Between the words", line: "Built from breaths, tails and room noise. The voice itself appears once." },
  { value: "twenty-years-later", label: "Twenty years later", line: "Slower, fewer, faded. One thing is still perfectly clear." },
  { value: "never-gets-there", label: "Never gets there", line: "The chorus is always about to arrive." },
  { value: "one-word", label: "One word", line: "A single syllable becomes the whole band." },
  { value: "the-other-person", label: "The other person", line: "The second voice is who the first one was singing to." },
  { value: "next-door", label: "Next door", line: "The whole thing through a wall, until somebody opens the door." },
  { value: "speedrun", label: "Speedrun", line: "Every good part, in sixty seconds." },
  { value: "voicemail", label: "Voicemail", line: "Each line left after the tone, and nobody picks up." },
  { value: "last-one-standing", label: "Last one standing", line: "Starts with everything. Loses somebody every time round." },
  { value: "stuck-record", label: "Stuck record", line: "One bar won’t let go, and every pass it catches somewhere else." },
  { value: "walking-backwards", label: "Walking backwards", line: "Told last thing first. It ends where it began." },
  { value: "thrown", label: "Thrown to the echo", line: "Drums and bass hold still while single words are thrown into the room." },
  { value: "lighthouse", label: "Lighthouse", line: "One thing keeps coming round, sooner each time." },
];

export const JAM_ACTIONS: Choice[] = [
  { value: "replay", label: "Replay a performance" },
  { value: "stage", label: "Set up a new Jam", line: "The files become channels and the session sheet’s sections become four hot cues." },
];

export const JAM_MOVES: Choice[] = [
  { value: "", label: "A performance I saved" },
  { value: "strip-back", label: "Strip it back", line: "Drop parts out, filter, echo, then slam everything back." },
  { value: "filter-ride", label: "Filter ride", line: "A long filter sweep down and up again." },
  { value: "call-and-answer", label: "Call and answer", line: "Parts take turns." },
];

export const EFFECT_CHOICES: Choice[] = EFFECTS.map((e) => ({ value: e.id, label: e.name, line: e.line }));

export const KIT_KINDS: Choice[] = [
  { value: "cells", label: "Numbered loops", line: "Each part cut into loops that are unlike each other." },
  { value: "layers", label: "Calm, tense, danger", line: "Three loops of the same bars that swap on any bar." },
  { value: "onesound", label: "A band from one sound", line: "Drums, bass, chords and a lead made by replaying one recording." },
];

export const PAGE_MODES: Choice[] = [
  { value: "living", label: "Never the same twice" },
  { value: "slow", label: "Opens a little each day" },
  { value: "hour", label: "Changes with the hour" },
  { value: "twin", label: "Two pieces, one slider", line: "Needs two pieces, such as a piece and its twin." },
  { value: "game", label: "Calm, tense, danger buttons" },
  { value: "toy", label: "A kit to play" },
  { value: "table", label: "Arrangement solitaire" },
];

export const PRINT_KINDS: Choice[] = [
  { value: "map", label: "Poster: how it works" },
  { value: "musicbox", label: "Music box punch strip" },
  { value: "cards", label: "Arrangement cards" },
  { value: "guide", label: "Field guide booklet" },
  { value: "sleeve", label: "Record sleeve" },
  { value: "postcard", label: "Postcards" },
];
