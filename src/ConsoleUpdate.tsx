import { Tag } from "lucide-react";
import { MessageError } from "@/i18n/message-error";
import { releaseNotes } from "./i18n/release-notes";
import { useTranslation } from "react-i18next";
import { lazy, Suspense, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api } from "@/lib/api";
import { Issue } from "./Controls";
import type { ConsoleDeployment } from "../shared/console-deployment";
import { version } from "../package.json";

type Status = {
  current: string;
  latest: string;
  breaking: boolean;
  deploymentFiles: boolean;
  managed: boolean;
  deployment: ConsoleDeployment | null;
  deploymentError?: string;
  deploymentErrorCode?: string;
  deploymentErrorValues?: Record<string, string>;
  releases: { tag: string; notes: string }[];
};
const project = "https://github.com/Honahec/homelab-console";
const ReleaseNotes = lazy(() =>
  import("./ReleaseNotes").catch(() => ({
    // A tab opened before a console rollout may no longer have its renderer chunk.
    default: ({ notes, language }: { notes: string; language: string }) => (
      <div className="wrap-anywhere whitespace-pre-wrap">{releaseNotes(notes, language)}</div>
    ),
  })),
);

function DeploymentProgress({ deployment }: { deployment: ConsoleDeployment }) {
  const { t } = useTranslation();
  const message = {
    waiting: t("updates.buildWaiting"),
    queued: t("updates.theCloudflareBuildIsQueued"),
    building: t("updates.buildInProgress"),
    built: t("updates.buildPassed"),
    failed: t("updates.buildFailed"),
    cancelled: t("updates.buildCancelled"),
    noAccess: t("updates.buildPermissionDenied"),
    unavailable: t("updates.buildUnavailable"),
  }[deployment.state];
  return (
    <div className="grid gap-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">
        {t("updates.deploymentProgressForTag", { tag: deployment.tag })}
      </p>
      <p role="status">{message}</p>
      <div className="flex flex-wrap gap-4">
        <a className="underline" href={deployment.commit} target="_blank" rel="noreferrer">
          {t("updates.viewUpdateCommit")}
        </a>
        {deployment.details && (
          <a className="underline" href={deployment.details} target="_blank" rel="noreferrer">
            {t("updates.viewCloudflareBuild")}
          </a>
        )}
      </div>
    </div>
  );
}

export function ConsoleUpdate({ projectName, compact }: { projectName: string; compact: boolean }) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [includeStarter, setIncludeStarter] = useState(true);
  const [acknowledged, setAcknowledged] = useState("");
  const status = useQuery({
    queryKey: ["console-update"],
    queryFn: () => api<Status>("console/update"),
    staleTime: 60_000,
    refetchInterval: (query) =>
      open && (query.state.data?.deployment || query.state.data?.deploymentError) ? 10_000 : false,
  });
  const starter = useMutation({
    mutationFn: (tag: string) =>
      api<{ pull: string | null }>("project/starter-update", {
        tag,
        acknowledgeBreaking: acknowledged === tag,
      }),
  });
  const update = useMutation({
    mutationFn: async (tag: string) => {
      const { data } = await status.refetch({ throwOnError: true });
      if (data?.deploymentError || data?.deployment || data?.current !== "v" + version) return;
      if (data.latest !== tag) throw new MessageError("updates.targetChanged");
      if (data.deploymentFiles && includeStarter) await starter.mutateAsync(tag);
      return api<{ commit: string }>("console/update", {
        tag,
        acknowledgeBreaking: acknowledged === tag,
      });
    },
    onSuccess: (result, tag) => {
      if (!result) return;
      client.setQueryData<Status>(
        ["console-update"],
        (current) =>
          current && {
            ...current,
            deployment: { tag, commit: result.commit, state: "waiting", details: null },
          },
      );
      void status.refetch();
    },
    onError: () => {
      void status.refetch();
    },
  });
  const info = status.data;
  const available = Boolean(info?.releases.length);
  const reload = info && info.current !== "v" + version;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void status.refetch();
      }}
    >
      <DialogTrigger
        title={t("updates.consoleUpdate")}
        render={
          <Button
            variant="ghost"
            size={compact ? "icon-sm" : "sm"}
            className="relative max-w-full"
          />
        }
      >
        {compact && <Tag aria-hidden="true" />}
        {available && (
          <span
            aria-hidden="true"
            className={
              compact
                ? "absolute right-0 top-0 size-2 rounded-full bg-info"
                : "size-2 rounded-full bg-info"
            }
          />
        )}
        <span className={compact ? "sr-only" : undefined}>v{version}</span>
        {info?.deployment || reload ? (
          <span className={compact ? "sr-only" : "truncate"}>
            {reload ? t("updates.refreshToUseUpdate") : t("updates.deploymentProgress")}
          </span>
        ) : (
          <span className="sr-only">
            {available ? t("updates.updateAvailableViewDetails") : t("updates.checkForUpdates")}
          </span>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("updates.consoleUpdate")}</DialogTitle>
        </DialogHeader>
        {status.isPending && <p role="status">{t("updates.checkingForUpdates")}</p>}
        <Issue
          error={
            status.error ||
            (info?.deploymentErrorCode
              ? t("errors." + info.deploymentErrorCode, { ...info.deploymentErrorValues, defaultValue: info.deploymentError })
              : info?.deploymentError) ||
            update.error ||
            starter.error
          }
        />
        {info?.deploymentFiles && starter.data && (
          <p role="status">
            {starter.data.pull ? (
              <a href={starter.data.pull} className="underline" target="_blank" rel="noreferrer">
                {t("updates.viewProjectPR", { projectName })}
              </a>
            ) : (
              t("updates.deploymentFilesCurrent")
            )}
          </p>
        )}
        {reload && (
          <div className="grid justify-items-start gap-2">
            <p role="status">{t("updates.currentIsLive", { current: info.current })}</p>
            <Button onClick={() => window.location.reload()}>
              {t("updates.refreshToUseTheNewVersion")}
            </Button>
          </div>
        )}
        {!reload && info?.deployment && <DeploymentProgress deployment={info.deployment} />}
        {!reload && info && !available && <p>{t("updates.noUpdatesAvailable")}</p>}
        <Suspense fallback={<p role="status">{t("updates.loadingReleaseNotes")}</p>}>
          {info?.releases.map(({ tag, notes }) => (
            <section key={tag} className="grid min-w-0 gap-2 text-base/6">
              <h3 className="font-medium">
                <a
                  className="underline"
                  href={project + "/releases/tag/" + tag}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("updates.releaseNotesForTag", { tag })}
                </a>
              </h3>
              <ReleaseNotes notes={notes} language={i18n.language} project={project} tag={tag} />
            </section>
          ))}
          {!reload && available && info && !info.deployment && (
            <>
              {info.breaking && (
                <Alert>
                  <AlertDescription>{t("updates.breakingChanges")}</AlertDescription>
                </Alert>
              )}
              {info.managed ? (
                <>
                  {(info.deploymentFiles || info.breaking) && (
                    <FieldGroup className="gap-4">
                      {info.deploymentFiles && (
                        <Field orientation="horizontal">
                          <Checkbox
                            id="include-starter"
                            aria-describedby="private-pr-action"
                            checked={includeStarter}
                            disabled={update.isPending}
                            onCheckedChange={setIncludeStarter}
                          />
                          <FieldContent>
                            <FieldLabel htmlFor="include-starter">
                              {t("updates.createAPullRequestInProjectname", { projectName })}
                            </FieldLabel>
                            <FieldDescription id="private-pr-action">
                              {t(includeStarter ? "updates.migrationBeforeUpgrade" : "updates.migrationAfterUpgrade")}
                            </FieldDescription>
                          </FieldContent>
                        </Field>
                      )}
                      {info.breaking && (
                        <Field orientation="horizontal">
                          <Checkbox
                            id="acknowledge-breaking"
                            checked={acknowledged === info.latest}
                            disabled={update.isPending}
                            onCheckedChange={checked => setAcknowledged(checked ? info.latest : "")}
                          />
                          <FieldLabel htmlFor="acknowledge-breaking">
                            {t("updates.iHaveReadTheMigrationStepsAndAm")}
                          </FieldLabel>
                        </Field>
                      )}
                    </FieldGroup>
                  )}
                  <Button
                    disabled={
                      status.isFetching ||
                      status.isError ||
                      !!info.deploymentError ||
                      update.isPending ||
                      (info.breaking && acknowledged !== info.latest)
                    }
                    onClick={() => update.mutate(info.latest)}
                  >
                    {starter.isPending
                      ? t("updates.checkingPrivateChanges")
                      : update.isPending
                        ? t("updates.updatingDeploymentBranch")
                        : t("updates.confirmUpdateToLatest", { latest: info.latest })}
                  </Button>
                </>
              ) : (
                <a
                  className="underline"
                  href={
                    project +
                    (i18n.language === "zh-CN"
                      ? "/blob/latest/docs/setup.zh.md#更新已安装的控制台"
                      : "/blob/latest/docs/setup.md#update-an-installed-console")
                  }
                >
                  {t("updates.updateInstructions")}
                </a>
              )}
            </>
          )}
        </Suspense>
        <Button
          variant="outline"
          aria-busy={status.isFetching}
          disabled={status.isFetching || update.isPending}
          onClick={() => void status.refetch()}
        >
          {status.isFetching && <Spinner data-icon="inline-start" aria-hidden="true" />}
          {status.isFetching ? t("updates.checking") : t("activity.checkAgain")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
