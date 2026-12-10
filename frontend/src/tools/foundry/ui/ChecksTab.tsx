import type { FoundryItem } from "@/lib/api";
import { Empty } from "./kit";

/** Wave 0 stub; F8 builds it (SPEC §9.4). Frozen props. */
export function ChecksTab({ item }: { item: FoundryItem }) {
  return <Empty title="Checks are being built">{item.id}</Empty>;
}
