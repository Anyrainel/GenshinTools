import { CheckCircle2, Info, Loader2, XCircle } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { toast } from "sonner";
import { ScrollableDialogContent as DialogContent } from "@/components/shared/ScrollableDialogContent";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { useLanguage } from "@/contexts/LanguageContext";
import type { AccountState } from "@/domain/game-account/types";
import { useArtifactManagerConnection } from "@/hooks/useArtifactManagerConnection";
import type { JobInput } from "@/hooks/useArtifactManagerJob";
import { useArtifactManagerJob } from "@/hooks/useArtifactManagerJob";
import { useToggleSet } from "@/hooks/useToggleSet";
import { fetchArtifacts } from "@/providers/scanner/companion/client";
import { filterUnchangedEquipInstructions } from "@/providers/scanner/companion/instructions";
import type {
  EquipPayload,
  InstructionStatus,
  ManagePayload,
  ResultResponse,
} from "@/providers/scanner/companion/types";
import type { IGOODArtifact } from "@/providers/scanner/formats/goodConversion";
import {
  analyzeManageResults,
  computeSnapshotDiff,
  type JobAnalysis,
  rebuildAccountFromSnapshot,
  type SnapshotDiff,
} from "@/services/scanner/storeSync";
import { applyAccountImport } from "@/stores/applyAccountImport";
import { getActiveAccount, useAccountStore } from "@/stores/useAccountStore";
import { ConnectionStatus, SetupInstructions } from "./managerSharedUI";

export type ArtifactManagerJobConfig =
  | { type: "manage"; build: (rarities?: readonly (4 | 5)[]) => ManagePayload }
  | { type: "equip"; build: () => EquipPayload };

interface ArtifactManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  job: ArtifactManagerJobConfig;
  actionLabel: string;
  actionDisabled?: boolean;
  idleContent?: ReactNode;
}

const DEFAULT_PORT = 8765;

const STATUS_LABELS: Record<InstructionStatus, string> = {
  success: "Success",
  already_correct: "Already correct",
  not_found: "Not found in inventory",
  invalid_input: "Invalid input",
  ocr_error: "OCR failed",
  ui_error: "UI interaction failed",
  aborted: "Cancelled",
  skipped: "Skipped",
};

export function ArtifactManagerDialog({
  open,
  onOpenChange,
  job,
  actionLabel,
  actionDisabled = false,
  idleContent,
}: ArtifactManagerDialogProps) {
  const { t } = useLanguage();
  const [port, setPort] = useState(DEFAULT_PORT);
  const [portInput, setPortInput] = useState(String(DEFAULT_PORT));
  const [includeLock, setIncludeLock] = useState(true);
  const [includeUnlock, setIncludeUnlock] = useState(true);
  const [selectedRarities, toggleRarity] = useToggleSet<4 | 5>([4, 5]);
  const [skipUnchangedEquip, setSkipUnchangedEquip] = useState(false);

  const { connection } = useArtifactManagerConnection(open, port);
  const { phase, submit, reset } = useArtifactManagerJob(port);
  const activeAccount = useAccountStore(getActiveAccount);

  // Sync port input → port number on blur or enter
  const commitPort = useCallback(() => {
    const n = Number.parseInt(portInput, 10);
    if (n > 0 && n <= 65535) {
      setPort(n);
    } else {
      setPortInput(String(port));
    }
  }, [portInput, port]);

  // Reset job state when dialog closes
  useEffect(() => {
    if (!open && phase.type !== "idle") {
      // Only reset if completed or errored — don't reset running jobs
      if (phase.type === "stale") {
        toast.warning(t.ui("manager.syncSkipped"));
        reset();
      } else if (
        phase.type === "completed" ||
        phase.type === "error" ||
        phase.type === "disconnected"
      ) {
        reset();
      }
    }
  }, [open, phase.type, reset, t]);

  const isConnected = connection.status === "connected";
  const isReady =
    isConnected &&
    connection.health.enabled &&
    connection.health.gameAlive &&
    !connection.health.busy;
  const isJobActive =
    phase.type === "submitting" ||
    phase.type === "submitted" ||
    phase.type === "syncing" ||
    phase.type === "running";

  const buildManagePayload = job.type === "manage" ? job.build : undefined;
  const managePayload = useMemo(() => {
    if (!open || phase.type !== "idle" || !buildManagePayload) return null;
    const full = buildManagePayload([...selectedRarities]);
    return {
      request: {
        lock: includeLock ? full.request.lock : [],
        unlock: includeUnlock ? full.request.unlock : [],
      },
      lockIds: includeLock ? full.lockIds : [],
      unlockIds: includeUnlock ? full.unlockIds : [],
    };
  }, [
    open,
    phase.type,
    buildManagePayload,
    selectedRarities,
    includeLock,
    includeUnlock,
  ]);
  const lockCount = managePayload?.request.lock.length ?? 0;
  const unlockCount = managePayload?.request.unlock.length ?? 0;

  const handleAction = useCallback(() => {
    if (job.type === "manage") {
      if (managePayload && lockCount + unlockCount > 0)
        submit({ type: "manage", payload: managePayload });
    } else {
      const full = job.build();
      const payload = skipUnchangedEquip
        ? filterUnchangedEquipInstructions(full)
        : full;
      if (payload.request.equip.length > 0) {
        submit({ type: "equip", payload });
      }
    }
  }, [job, submit, managePayload, lockCount, unlockCount, skipUnchangedEquip]);

  const applySnapshot = useCallback(
    (account: AccountState, snapshot: IGOODArtifact[]) => {
      if (getActiveAccount(useAccountStore.getState()) !== account) {
        toast.warning(t.ui("manager.syncSkipped"));
        return;
      }
      const { data: updated, artifactIdMap } = rebuildAccountFromSnapshot(
        account.data,
        snapshot
      );
      applyAccountImport({
        accountId: account.id,
        data: updated,
        artifactIdMap,
      });
      console.log(`Synced ${snapshot.length} artifacts from scanner`);
    },
    [t]
  );

  const handleFetchAndSync = useCallback(async () => {
    if (!activeAccount) return;
    try {
      const snapshot = await fetchArtifacts(port);
      if (!snapshot?.length) {
        console.warn("No artifacts available to sync");
        return;
      }
      applySnapshot(activeAccount, snapshot);
    } catch (e) {
      console.error("Failed to fetch artifacts:", e);
    }
  }, [port, applySnapshot, activeAccount]);

  const handleClose = useCallback(() => {
    if (
      phase.type === "completed" ||
      phase.type === "error" ||
      phase.type === "disconnected" ||
      phase.type === "stale"
    ) {
      reset();
    }
    onOpenChange(false);
  }, [phase.type, reset, onOpenChange]);

  const handleApplySnapshot = useCallback(() => {
    if (phase.type === "completed" && phase.snapshot) {
      applySnapshot(phase.snapshot.target, phase.snapshot.artifacts);
    }
    handleClose();
  }, [phase, applySnapshot, handleClose]);

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.ui("manager.title")}</DialogTitle>
          <DialogDescription>
            {t.ui("manager.connectionDesc")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Setup Instructions + Port + Connection Status */}
          {phase.type === "idle" && (
            <div className="space-y-4">
              <SetupInstructions t={t} />
              <div className="flex items-end gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="manager-port" className="text-xs">
                    {t.ui("manager.port")}
                  </Label>
                  <Input
                    id="manager-port"
                    className="w-24 h-8 text-sm"
                    value={portInput}
                    onChange={(e) => setPortInput(e.target.value)}
                    onBlur={commitPort}
                    onKeyDown={(e) => e.key === "Enter" && commitPort()}
                  />
                </div>
                <ConnectionStatus connection={connection} t={t} />
              </div>
              {connection.status === "disconnected" && (
                <Alert className="bg-yellow-500/10 border-yellow-500/20 text-yellow-600 dark:text-yellow-400 [&>svg]:text-yellow-600 dark:[&>svg]:text-yellow-400">
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    {t.ui("manager.offlineHint")}
                  </AlertDescription>
                </Alert>
              )}
              {job.type === "manage" && (
                <>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">
                      {t.ui("manager.artifactRarity")}
                    </legend>
                    <div className="flex flex-wrap gap-4">
                      {([4, 5] as const).map((rarity) => (
                        <Label key={rarity} className="cursor-pointer">
                          <Checkbox
                            checked={selectedRarities.has(rarity)}
                            onCheckedChange={() => toggleRarity(rarity)}
                          />
                          {rarity === 4
                            ? t.ui("manager.fourStar")
                            : t.ui("manager.fiveStar")}
                        </Label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id="include-lock"
                        checked={includeLock}
                        onCheckedChange={(v) => setIncludeLock(!!v)}
                      />
                      <label htmlFor="include-lock">
                        {t.ui("manager.includeLock")}
                      </label>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id="include-unlock"
                        checked={includeUnlock}
                        onCheckedChange={(v) => setIncludeUnlock(!!v)}
                      />
                      <label htmlFor="include-unlock">
                        {t.ui("manager.includeUnlock")}
                      </label>
                    </div>
                  </div>
                  <p aria-live="polite" className="text-sm tabular-nums">
                    {t.format(
                      "manager.manageCounts",
                      String(lockCount),
                      String(unlockCount)
                    )}
                  </p>
                </>
              )}
              {job.type === "equip" && (
                <div className="space-y-1.5 rounded-lg border border-border p-3">
                  <div className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id="skip-unchanged-equip"
                      checked={skipUnchangedEquip}
                      onCheckedChange={(v) => setSkipUnchangedEquip(!!v)}
                    />
                    <label
                      htmlFor="skip-unchanged-equip"
                      className="cursor-pointer font-medium"
                    >
                      {t.ui("manager.skipUnchangedEquip")}
                    </label>
                  </div>
                  <p className="pl-6 text-xs text-muted-foreground">
                    {t.ui("manager.skipUnchangedEquipDesc")}
                  </p>
                </div>
              )}
              {idleContent}
            </div>
          )}

          {/* Job Progress */}
          {(phase.type === "submitting" || phase.type === "submitted") && (
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              <span className="text-sm">
                {phase.type === "submitting"
                  ? t.ui("manager.submitting")
                  : t.ui("manager.waitingForGame")}
              </span>
            </div>
          )}

          {phase.type === "syncing" && (
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              <span className="text-sm">{t.ui("manager.verifyingLocks")}</span>
            </div>
          )}

          {phase.type === "running" && (
            <div className="space-y-3">
              <Progress
                value={phase.total ? (phase.completed / phase.total) * 100 : 0}
                className="h-2"
              />
              <p className="text-sm text-muted-foreground">
                {t
                  .ui("manager.processed")
                  .replace("{0}", String(phase.completed))
                  .replace("{1}", String(phase.total))}
              </p>
            </div>
          )}

          {phase.type === "completed" && (
            <JobResultSummary
              result={phase.result}
              input={phase.input}
              snapshot={
                phase.snapshot && phase.snapshot.target === activeAccount
                  ? phase.snapshot.artifacts
                  : null
              }
              t={t}
              onApplySync={handleApplySnapshot}
              onSkipSync={handleClose}
            />
          )}

          {(phase.type === "error" ||
            phase.type === "stale" ||
            phase.type === "disconnected") && (
            <div className="flex items-start gap-3">
              <XCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
              <p className="text-sm">
                {phase.type === "stale"
                  ? t.ui("manager.syncSkipped")
                  : phase.type === "disconnected"
                    ? t.ui("manager.pollingFailed")
                    : phase.message}
              </p>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          {phase.type === "idle" && (
            <>
              <Button
                disabled={
                  actionDisabled ||
                  !isReady ||
                  (job.type === "manage" && lockCount + unlockCount === 0)
                }
                onClick={handleAction}
              >
                {actionLabel}
              </Button>
              {import.meta.env.DEV && (
                <Button
                  variant="secondary"
                  disabled={!isConnected}
                  onClick={handleFetchAndSync}
                >
                  {t.ui("manager.syncArtifacts")}
                </Button>
              )}
            </>
          )}
          <Button variant="outline" onClick={handleClose}>
            {isJobActive ? t.ui("manager.minimize") : t.ui("manager.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function JobResultSummary({
  result,
  input,
  snapshot,
  t,
  onApplySync,
  onSkipSync,
}: {
  result: ResultResponse;
  input: JobInput;
  snapshot: IGOODArtifact[] | null;
  t: ReturnType<typeof useLanguage>["t"];
  onApplySync: () => void;
  onSkipSync: () => void;
}) {
  const { summary } = result;
  const failed = result.results.filter(
    (r) => r.status !== "success" && r.status !== "already_correct"
  );
  const confirmed = summary.success + summary.already_correct;
  const complete =
    summary.total > 0 &&
    confirmed === summary.total &&
    result.results.length === summary.total &&
    !failed.length &&
    !summary.errors &&
    !summary.not_found &&
    !summary.aborted;
  const reason = failed.find((r) => r.message?.trim())?.message?.split("\n")[0];

  // Compute analysis for manage jobs
  const analysis: JobAnalysis | null =
    input.type === "manage"
      ? analyzeManageResults(input.payload, result.results)
      : null;

  // Compute snapshot diff if available
  const diff: SnapshotDiff | null = (() => {
    if (!snapshot) return null;
    const account = getActiveAccount(useAccountStore.getState());
    if (!account) return null;
    return computeSnapshotDiff(account.data, snapshot);
  })();

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        {complete ? (
          <CheckCircle2 className="h-5 w-5 text-green-500" />
        ) : (
          <XCircle className="h-5 w-5 text-destructive" />
        )}
        <span className="text-sm font-medium">
          {complete
            ? t.format("manager.completed", String(summary.total))
            : t.format(
                "manager.incomplete",
                String(confirmed),
                String(summary.total)
              )}
        </span>
      </div>
      {!complete && (
        <div role="alert" className="space-y-1 text-sm break-words">
          <p>{reason || t.ui("manager.checkLog")}</p>
          {input.type === "manage" && <p>{t.ui("manager.verifyLocks")}</p>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        {(summary.success > 0 || !complete) && (
          <SummaryRow
            label={t.ui("manager.applied")}
            count={summary.success}
            color={summary.success ? "text-green-500" : "text-muted-foreground"}
          />
        )}
        {summary.already_correct > 0 && (
          <SummaryRow
            label={t.ui("manager.alreadyCorrect")}
            count={summary.already_correct}
            color="text-muted-foreground"
          />
        )}
        {summary.not_found > 0 && (
          <SummaryRow
            label={t.ui("manager.notFound")}
            count={summary.not_found}
            color="text-yellow-500"
          />
        )}
        {summary.errors > 0 && (
          <SummaryRow
            label={t.ui("manager.errors")}
            count={summary.errors}
            color="text-destructive"
          />
        )}
        {summary.aborted > 0 && (
          <SummaryRow
            label={t.ui("manager.aborted")}
            count={summary.aborted}
            color="text-muted-foreground"
          />
        )}
      </div>

      {/* Discrepancy details for manage jobs */}
      {analysis?.hasDiscrepancies && (
        <div className="space-y-1 text-xs text-muted-foreground">
          {analysis.notFoundCount > 0 && (
            <p>
              {t
                .ui("manager.notFoundInfo")
                .replace("{0}", String(analysis.notFoundCount))}
            </p>
          )}
          {analysis.alreadyCorrectCount > 0 && (
            <p>
              {t
                .ui("manager.alreadyCorrectInfo")
                .replace("{0}", String(analysis.alreadyCorrectCount))}
            </p>
          )}
          {analysis.errorCount > 0 && (
            <p>
              {t
                .ui("manager.errorInfo")
                .replace("{0}", String(analysis.errorCount))}
            </p>
          )}
        </div>
      )}

      {failed.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {t.ui("manager.showDetails")}
          </summary>
          <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto">
            {failed.map((r) => (
              <li key={r.id} className="text-muted-foreground">
                <span className="font-mono">{r.id}</span>:{" "}
                {STATUS_LABELS[r.status]}
                {r.message && (
                  <p className="whitespace-pre-wrap break-words">{r.message}</p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Snapshot sync section */}
      {diff && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm font-medium">
            {t.ui("manager.snapshotAvailable")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t
              .ui("manager.snapshotDiff")
              .replace("{0}", String(diff.snapshotCount))
              .replace("{1}", String(diff.snapshotLocked))
              .replace("{2}", String(diff.localCount))
              .replace("{3}", String(diff.localLocked))}
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={onApplySync}>
              {t.ui("manager.applyFullSync")}
            </Button>
            <Button size="sm" variant="outline" onClick={onSkipSync}>
              {t.ui("manager.skipSync")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryRow({
  label,
  count,
  color,
}: {
  label: string;
  count: number;
  color: string;
}) {
  return (
    <>
      <span className="text-muted-foreground">{label}</span>
      <span className={color}>{count}</span>
    </>
  );
}
