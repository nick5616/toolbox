/** What a desktop window shows: the Library, Settings, a tool, or Coming soon (Phase 28 §5.2). */
import { lazy, Suspense } from "react";
import { ErrorBoundary } from "@/components";
import { getToolView } from "@/lib/toolActions";
import { toolViews } from "@/tools";
import { ComingSoonView } from "@/views/ComingSoonView";
import { LIBRARY_APP, SETTINGS_APP } from "../apps";
import type { AppId } from "../types";

const LibraryView = lazy(() => import("@/views/LibraryView").then((m) => ({ default: m.LibraryView })));
const SettingsView = lazy(() => import("@/views/SettingsView").then((m) => ({ default: m.SettingsView })));

export function AppContent({ app }: { app: AppId }) {
  let body;
  if (app === LIBRARY_APP) body = <LibraryView />;
  else if (app === SETTINGS_APP) body = <SettingsView />;
  else {
    const Tool = toolViews[app] ?? getToolView(app);
    body = Tool ? <Tool moduleId={app} /> : <ComingSoonView moduleId={app} />;
  }
  return (
    <ErrorBoundary label="This app" resetKey={app}>
      <Suspense fallback={null}>{body}</Suspense>
    </ErrorBoundary>
  );
}
