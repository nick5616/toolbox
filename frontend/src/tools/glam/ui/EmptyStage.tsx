/** Glam's empty state (SPEC §7.3): a candy drop zone, Add photos, From Library and the tagline. */
import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, Icon } from "@/components";
import { addPaths, pickFiles, photoExts } from "../actions";
import styles from "./glam.module.css";

export function EmptyStage({ compact }: { compact?: boolean }) {
  return (
    <div className={styles.empty}>
      <div className={styles.emptyBox} id="glam-drop" data-file-drop-target="" data-tip="Drop photos here from your computer">
        <Icon name="sparkles" size={compact ? 28 : 40} className={styles.sparkleBig} />
        <h2>Drop your photos</h2>
        <p>Hundreds of cute looks for your photos. All on this computer.</p>
        <div className={styles.emptyActions}>
          <Button variant="primary" icon="plus" kbd="Mod+O" data-tip="Choose photos to give looks to" onClick={() => void pickFiles()}>
            Add photos
          </Button>
          <FromLibraryButton size="md" title="Choose photos from Library" exts={photoExts()} multiple onPick={(p) => void addPaths(p)} />
        </div>
      </div>
    </div>
  );
}
