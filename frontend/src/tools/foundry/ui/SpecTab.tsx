import type { FoundryItem } from "@/lib/api";
import { Empty } from "./kit";

/** Wave 0 stub; F6 builds it (SPEC §9.1–9.2). Frozen props. */
export function SpecTab({ item }: { item: FoundryItem }) {
  return <Empty title="The spec view is being built">{item.id}</Empty>;
}
