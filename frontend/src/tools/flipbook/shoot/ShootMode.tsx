/**
 * PLACEHOLDER (F4): F5 overwrites this file with Shoot mode. It only fixes the
 * props the studio mounts it with.
 */
import { Button } from "../ui";

export interface ShootModeProps {
  projectId: string;
  /** A photo was captured and saved (`FlipbookService.SavePhoto`): the studio inserts the frame. */
  onCapture(photoId: string): void;
  onExit(): void;
}

export function ShootMode({ onExit }: ShootModeProps) {
  return (
    <div role="region" aria-label="Shoot mode">
      <Button tip="Leave Shoot mode" onClick={onExit}>
        Back to the Desk
      </Button>
    </div>
  );
}

export default ShootMode;
