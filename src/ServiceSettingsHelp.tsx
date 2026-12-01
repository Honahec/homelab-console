import { useTranslation } from "react-i18next";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
  PopoverDescription,
} from "@/components/ui/popover";
import { CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

function useSettings() {
  const { t } = useTranslation();
 return {
  image: {
    title: t("help.image"),
    fields: {
      imageSource: { name: t("help.imageSource"), description: t("help.theHostPullsTheImageFromThisAddress") },
      deploymentTag: { name: t("help.deploymentTag"), description: t("help.theHostTagsThePulledImageForCompose") },
    },
  },
  network: {
    title: t("help.networkAndPorts"),
    fields: {
      networkMode: { name: t("help.networkMode"), description: t("help.containersUseContainerNetworkingByDefaultUseHost") },
      networks: { name: t("controls.containerNetworks"), description: t("help.aServiceCanJoinMultipleNetworksServicesOn") },
      hostPort: { name: t("help.hostPort"), description: t("help.clientsConnectToThisPortOnTheHost") },
      containerPort: { name: t("help.containerPort"), description: t("help.thePortTheApplicationListensOnInsideThe") },
      protocol: { name: t("help.protocol"), description: t("help.selectTheTransportProtocolTheApplicationUsesTcp") },
      exposure: { name: t("help.listenScope"), description: t("help.loopbackAcceptsLocalConnectionsOnlyPublicListensOn") },
    },
  },
  environment: {
    title: t("environment.environmentVariables"),
    fields: {
      serviceVariable: { name: t("environment.serviceVariable"), description: t("help.theValueComesFromAServiceEnvironmentFile") },
      hostVariable: { name: t("environment.hostVariable"), description: t("help.multipleServicesCanReferenceThisVariableReviewThe") },
      composeValue: { name: t("environment.composeLiteral"), description: t("help.thisValueIsStoredInThePrivateRepository") },
      undeclared: { name: t("environment.undeclaredHostVariable"), description: t("help.theServiceReferencesAVariableTheHostHas") },
      newValue: { name: t("environment.newValue"), description: t("help.yourBrowserEncryptsTheValueBeforeSubmissionAfter") },
    },
  },
  startup: {
    title: t("help.startupAndHealth"),
    fields: {
      dependsOn: { name: t("forms.dependency"), description: t("help.selectServicesOnTheSameHostAndThe") },
      condition: { name: t("help.dependencyCondition"), description: t("help.serviceStartedWaitsForStartupServiceHealthyWaits") },
      healthMethod: { name: t("forms.healthCheckMethod"), description: t("help.defaultsToTheImageSSettingsCmdRuns") },
      args: { name: t("forms.commandAndArguments"), description: t("help.forCmdEnterTheProgramOnTheFirst") },
      shell: { name: t("forms.shellCommand"), description: t("help.cmdShellRunsOneShellCommandExitCode") },
      interval: { name: t("forms.interval"), description: t("help.timeBetweenChecksSuchAs30s") },
      timeout: { name: t("forms.timeout"), description: t("help.maximumDurationOfOneCheckSuchAs5s") },
      grace: { name: t("forms.startPeriod"), description: t("help.gracePeriodBeforeFailuresCountDuringStartupSuch") },
      retries: { name: t("forms.retries"), description: t("help.consecutiveFailuresBeforeTheContainerIsMarkedUnhealthy") },
    },
  },
  resources: {
    title: t("help.resourcesAndPermissions"),
    fields: {
      memory: { name: t("forms.memoryLimit"), description: t("help.maximumContainerMemorySuchAs256mOr1g") },
      pids: { name: t("forms.processLimit"), description: t("help.maximumNumberOfConcurrentProcessesAndThreadsIn") },
      logSize: { name: t("forms.maxLogFileSize"), description: t("help.rotateEachLogFileWhenItReachesThis") },
      logs: { name: t("forms.logFilesToKeep"), description: t("help.maximumNumberOfLogFilesToKeepIncluding") },
      capabilities: { name: t("forms.linuxCapabilities"), description: t("help.netAdminAllowsManagingNetworkInterfacesAndRoutes") },
      readOnly: { name: t("forms.readOnlyRootFilesystem"), description: t("help.preventsWritesToTheContainerSRootFilesystem") },
    },
  },
  mounts: {
    title: t("help.storageMounts"),
    fields: {
      mountType: { name: t("forms.mountType"), description: t("help.bindMountsAFileOrDirectoryFromThe") },
      access: { name: t("forms.accessMode"), description: t("help.roAllowsReadingRwAllowsBothReadingAnd") },
      hostPath: { name: t("forms.hostPath"), description: t("help.forBindMountsEnterThePathOfA") },
      volume: { name: t("forms.namedVolume"), description: t("help.forVolumeMountsSelectAVolumeDeclaredIn") },
      containerPath: { name: t("forms.containerPath"), description: t("help.absolutePathWhereTheApplicationAccessesTheMounted") },
    },
  },
};
}

export type SettingsSection = keyof ReturnType<typeof useSettings>;

export function ServiceSettingsHelp({ section }: { section: SettingsSection }) {
  const { t } = useTranslation();
  const { title, fields } = useSettings()[section];
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant="ghost" size="sm" />}>
        <CircleHelp data-icon="inline-start" />{t("help.settingsHelp")}</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("help.titleSettingsHelp", { title })}</DialogTitle>
        </DialogHeader>
        <dl className="grid gap-4">
          {Object.entries(fields).map(([key, {name, description}]) => (
            <div key={key} className="grid gap-1">
              <dt className="text-sm font-medium">{name}</dt>
              <dd className="wrap-anywhere text-sm text-muted-foreground">{description}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

export function FieldHelp({ field }: { field: "capabilities" | "healthMethod" }) {
  const { t } = useTranslation();
  const settings = useSettings();
  const { name, description } =
    field === "capabilities" ? settings.resources.fields.capabilities : settings.startup.fields.healthMethod;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button type="button" size="icon-sm" variant="ghost" aria-label={t("help.aboutName", { name })} />}
      >
        <CircleHelp />
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverTitle>{name}</PopoverTitle>
        <PopoverDescription>{description}</PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
