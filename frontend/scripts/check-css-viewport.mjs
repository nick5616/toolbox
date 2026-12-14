// Phase 28 §11.3: tools lay out by their window, not the screen.
// Fails on width/height `@media` rules or vh/vw units in CSS outside the shell,
// the desktop and the global styles. PENDING lists the files W4a/W4b still
// have to move to `@container app (...)` / cqh/cqw; it must end empty.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const ALLOWED = [/^shell\//, /^desktop\//, /^styles\//, /^views\/setup\//, /^views\/BootError\./, /^components\/Toaster\./, /^blocks\/library-picker\//];
const PENDING = new Set([
  "blocks/app-picker/AppPicker.module.css",
  "blocks/visuals/designer/designer.module.css",
  "components/ClickIn.module.css",
  "components/ConfirmDialog.module.css",
  "components/Modal.module.css",
  "editor/export/ExportBanner.module.css",
  "editor/export/ExportDialog.module.css",
  "editor/inspector/EffectPicker.module.css",
  "editor/matte/MatteDialog.module.css",
  "tools/_kit/FileToolLayout.module.css",
  "tools/_kit/image/image.module.css",
  "tools/chat/Chat.module.css",
  "tools/clipboard/ClipboardView.module.css",
  "tools/devutils/DevUtils.module.css",
  "tools/edit-studio/autofill/AutofillDialog.module.css",
  "tools/edit-studio/sectionstyle/SectionStyleDialog.module.css",
  "tools/exif/ExifView.module.css",
  "tools/focus/FrictionDialog.module.css",
  "tools/focus/ProfilesPanel.module.css",
  "tools/foundry/ui/SpecTab.module.css",
  "tools/foundry/ui/playbook.module.css",
  "tools/glam/ui/glam.module.css",
  "tools/grade/Grade.module.css",
  "tools/lan-share/Dialog.module.css",
  "tools/paint/editor.module.css",
  "tools/photo-composer/Modal.module.css",
  "tools/picks/Picks.module.css",
  "tools/picks/rounds/Report.module.css",
  "tools/picks/rounds/Strip.module.css",
  "tools/pipelines/CellPopover.module.css",
  "tools/pipelines/RunSheet.module.css",
  "tools/pipelines/TemplateGallery.module.css",
  "tools/redact/RedactView.module.css",
  "tools/sheet-split/PagePreview.module.css",
  "tools/transcribe/TranscribeView.module.css",
  "tools/unwatermark/LogoStage.module.css",
  "tools/vault/vault.module.css",
  "tools/video-editor/VideoEditorView.module.css",
  "views/library/Library.module.css",
]);
const MEDIA = /@media[^{]*\((?:min-|max-)?(?:width|height)\s*:/;
const UNITS = /(?<![\w-])-?\d*\.?\d+(?:d|s|l)?v(?:h|w|min|max)\b/;

const hits = [];
const pendingSeen = new Set();
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      walk(p);
      continue;
    }
    if (!name.endsWith(".css")) continue;
    const rel = relative(root, p).split(sep).join("/");
    if (ALLOWED.some((r) => r.test(rel))) continue;
    const lines = readFileSync(p, "utf8").split("\n");
    const bad = [];
    lines.forEach((line, i) => {
      if (MEDIA.test(line) || UNITS.test(line)) bad.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
    if (bad.length === 0) continue;
    if (PENDING.has(rel)) {
      pendingSeen.add(rel);
      continue;
    }
    hits.push(...bad);
  }
}

walk(root);
const stale = [...PENDING].filter((p) => !pendingSeen.has(p));
if (hits.length || stale.length) {
  if (hits.length) console.error("Viewport-relative CSS outside the shell (use @container app / cqw / cqh):\n" + hits.join("\n"));
  if (stale.length) console.error("Remove from PENDING in scripts/check-css-viewport.mjs (already clean):\n" + stale.join("\n"));
  process.exit(1);
}
console.log("check:css-viewport OK");
