import type { FoundryItem } from "@/lib/api";
import { Empty } from "./kit";

/** Wave 0 stub; F7 builds it (SPEC §8.2). Frozen props. */
export function ChangesTab({ item }: { item: FoundryItem }) {
  return <Empty title="Changes are being built">{item.id}</Empty>;
}
