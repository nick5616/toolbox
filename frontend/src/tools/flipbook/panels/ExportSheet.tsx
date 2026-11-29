/**
 * PLACEHOLDER (F4): F5 overwrites this file with the Export sheet. It only
 * fixes the props the studio mounts it with.
 */
import { Dialog, Button } from "../ui";

export interface ExportSheetProps {
  projectId: string;
  onClose(): void;
}

export function ExportSheet({ onClose }: ExportSheetProps) {
  return (
    <Dialog title="Export" onClose={onClose} actions={<Button tip="Close" onClick={onClose}>Close</Button>}>
      <p>The Export sheet is coming.</p>
    </Dialog>
  );
}

export default ExportSheet;
