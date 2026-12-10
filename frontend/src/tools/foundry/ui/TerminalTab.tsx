import type { FoundryItem } from "@/lib/api";
import { Empty } from "./kit";

/** Wave 0 stub; F7 builds it (SPEC §9.3). Frozen props. */
export function TerminalTab({ item }: { item: FoundryItem }) {
  return <Empty title="The terminal is being built">{item.id}</Empty>;
}
