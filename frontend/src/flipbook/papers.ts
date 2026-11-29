/**
 * Built-in papers (SPEC §3.4). Paper colours are document data, not UI
 * colours, so they're exempt from the "colours come from tokens" rule.
 */

export interface Paper {
  id: string;
  name: string;
  color: string;
}

export const PAPERS: readonly Paper[] = [
  { id: "cream", name: "Cream", color: "#f6f1e3" },
  { id: "white", name: "White", color: "#ffffff" },
  { id: "kraft", name: "Kraft", color: "#c9a878" },
  { id: "slate", name: "Slate", color: "#2b2f36" },
  { id: "black", name: "Black", color: "#111111" },
  { id: "mint", name: "Mint", color: "#dff3e4" },
  { id: "blush", name: "Blush", color: "#f9e0e0" },
  { id: "sky", name: "Sky", color: "#dcecf8" },
];

export const DEFAULT_PAPER = "#f6f1e3";
