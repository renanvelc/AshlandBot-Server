let trigger: (() => void) | undefined;

export function setDenunciaEvidenceSyncTrigger(nextTrigger: (() => void) | undefined): void {
  trigger = nextTrigger;
}

export function triggerDenunciaEvidenceSync(): void {
  try {
    trigger?.();
  } catch {
    // A persistência local nunca depende da tentativa best-effort.
  }
}
