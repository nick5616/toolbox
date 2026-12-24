// The choice lists of the music steps. The twists mirror
// modules/overprint/twists.go (a Go test there fails if they drift); Cabinet's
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
  { value: "", label: "No twist", line: "One whole record from your songs, as it comes." },
  { value: "bass-takes-over", label: "Bass takes over", line: "Every other section starts with only the bass and drums." },
  { value: "through-the-wall", label: "Through the wall", line: "Muffled like next door, until the first chorus opens up." },
  { value: "chop-vocals", label: "Chop the vocals", line: "Bits of words stutter on the beat." },
  { value: "echo-word", label: "Echo the last word", line: "The end of a sung line rings away in echoes." },
  { value: "call-and-answer", label: "Call and answer", line: "The voice sings, then the music answers on its own." },
  { value: "build-ups", label: "Big build-ups", line: "The sound thins and the drums roll into each chorus." },
  { value: "drop-everything", label: "Drop everything", line: "A moment of silence just before each chorus." },
  { value: "half-time", label: "Half-time break", line: "The drums drop to half speed for a stretch." },
  { value: "record-stuck", label: "Record gets stuck", line: "The end of a section catches and repeats." },
  { value: "telephone", label: "Telephone voice", line: "The voice comes down a phone line." },
  { value: "strip-back", label: "Strip it back", line: "Loses a layer each time round, and all of it returns for the end." },
  { value: "tape-stop", label: "Tape stop endings", line: "The music slows to a stop before each chorus and at the end." },
  { value: "joke-beat", label: "Joke beat", line: "Swears and shouts land on the beat, and a line can end right on one." },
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
