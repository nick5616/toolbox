/** The dev/QA window `/?window=musiclab&study=<id>` (Phase 29 look studies). */
import { useEffect, useRef } from "react";
import { mountLab } from "./mount";

export default function MusicLab() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? mountLab(ref.current, window.location.search) : undefined), []);
  return <div ref={ref} />;
}
