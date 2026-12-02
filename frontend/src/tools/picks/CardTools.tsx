/**
 * What every picture card carries (docs/specs/picks-free.md §7): the hover
 * toolbar (Pick, Favorite, Reject, Labels, Look closer), the label dots and
 * the label menu (T). Stub: WP-B implements.
 */
export interface CardToolsProps {
  /** The picture (item index). */
  item: number;
  /** The pictures the buttons act on when this card is among them (Lineup's selection). */
  group?: number[];
  /** The list the inspector walks from this card. */
  list?: number[];
}

export function CardTools(_props: CardToolsProps) {
  return null;
}

/** The label menu for store.labelMenu (mounted once by the stage). */
export function LabelMenu() {
  return null;
}
