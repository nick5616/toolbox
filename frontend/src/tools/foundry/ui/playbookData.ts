import { useCallback, useEffect, useState } from "react";
import { FoundryService, type FoundryLesson, type FoundryPlaybookFile, type FoundryPlaybookVersion, type FoundryProposal } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useFoundry } from "@/foundry/state";

export interface PlaybookData {
  files: FoundryPlaybookFile[];
  version: string;
  versions: FoundryPlaybookVersion[];
  lessons: FoundryLesson[];
  proposals: FoundryProposal[];
  loaded: boolean;
  error: string;
  reloadPlaybook: () => Promise<void>;
  reloadLessons: () => Promise<void>;
  reloadProposals: () => Promise<void>;
}

/** Proposed first, then newest first. */
export function sortLessons(list: readonly FoundryLesson[]): FoundryLesson[] {
  const rank = (l: FoundryLesson) => (l.status === "proposed" ? 0 : l.status === "accepted" ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt);
}

export function sortProposals(list: readonly FoundryProposal[]): FoundryProposal[] {
  const rank = (p: FoundryProposal) => (p.status === "proposed" ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || b.createdAt - a.createdAt);
}

/** Playbook files, lessons and Scout proposals, loaded once and reloadable. */
export function usePlaybookData(): PlaybookData {
  const [files, setFiles] = useState<FoundryPlaybookFile[]>([]);
  const [version, setVersion] = useState("");
  const [versions, setVersions] = useState<FoundryPlaybookVersion[]>([]);
  const [lessons, setLessons] = useState<FoundryLesson[]>([]);
  const [proposals, setProposals] = useState<FoundryProposal[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const reloadPlaybook = useCallback(async () => {
    const p = await FoundryService.Playbook();
    setFiles(p.files ?? []);
    setVersion(p.version);
    setVersions(p.versions ?? []);
  }, []);
  const reloadLessons = useCallback(async () => {
    setLessons(sortLessons((await FoundryService.Lessons()) ?? []));
    // The sidebar dot and the Lessons count read the status.
    void FoundryService.Status().then((s) => useFoundry.getState().setStatus(s), () => undefined);
  }, []);
  const reloadProposals = useCallback(async () => {
    setProposals(sortProposals((await FoundryService.Proposals()) ?? []));
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([reloadPlaybook(), reloadLessons(), reloadProposals()]).then(
      () => live && setLoaded(true),
      (e: unknown) => {
        if (!live) return;
        setError(toAppError(e).message);
        setLoaded(true);
      },
    );
    return () => {
      live = false;
    };
  }, [reloadPlaybook, reloadLessons, reloadProposals]);

  return { files, version, versions, lessons, proposals, loaded, error, reloadPlaybook, reloadLessons, reloadProposals };
}
