/**
 * PLACEHOLDER (F4): F5 overwrites this file with the Sound drawer. It only
 * fixes the props the studio mounts it with.
 */
import { Button } from "../ui";

export interface SoundDrawerProps {
  projectId: string;
  onClose(): void;
}

export function SoundDrawer({ onClose }: SoundDrawerProps) {
  return (
    <div role="region" aria-label="Sound drawer">
      <Button icon="x" tip="Close the Sound drawer" onClick={onClose} />
    </div>
  );
}

export default SoundDrawer;
