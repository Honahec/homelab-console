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

const settings = {
  image: {
    title: "help.image",
    fields: {
      imageSource: { name: "help.imageSource", description: "help.imageSourceHelp" },
      deploymentTag: { name: "help.deploymentTag", description: "help.deploymentTagHelp" },
    },
  },
  network: {
    title: "help.networkAndPorts",
    fields: {
      networkMode: { name: "help.networkMode", description: "help.networkModeHelp" },
      networks: { name: "controls.containerNetworks", description: "help.networksHelp" },
      hostPort: { name: "help.hostPort", description: "help.hostPortHelp" },
      containerPort: { name: "help.containerPort", description: "help.containerPortHelp" },
      protocol: { name: "help.protocol", description: "help.protocolHelp" },
      exposure: { name: "help.listenScope", description: "help.exposureHelp" },
    },
  },
  environment: {
    title: "environment.environmentVariables",
    fields: {
      serviceVariable: {
        name: "environment.serviceVariable",
        description: "help.serviceVariableHelp",
      },
      hostVariable: { name: "environment.hostVariable", description: "help.hostVariableHelp" },
      composeValue: { name: "environment.composeLiteral", description: "help.composeValueHelp" },
      undeclared: {
        name: "environment.undeclaredHostVariable",
        description: "help.undeclaredHelp",
      },
      newValue: { name: "environment.newValue", description: "help.newValueHelp" },
    },
  },
  startup: {
    title: "help.startupAndHealth",
    fields: {
      dependsOn: { name: "forms.dependency", description: "help.dependsOnHelp" },
      condition: { name: "help.dependencyCondition", description: "help.conditionHelp" },
      healthMethod: { name: "forms.healthCheckMethod", description: "help.healthMethodHelp" },
      args: { name: "forms.commandAndArguments", description: "help.argsHelp" },
      shell: { name: "forms.shellCommand", description: "help.shellHelp" },
      interval: { name: "forms.interval", description: "help.intervalHelp" },
      timeout: { name: "forms.timeout", description: "help.timeoutHelp" },
      grace: { name: "forms.startPeriod", description: "help.graceHelp" },
      retries: { name: "forms.retries", description: "help.retriesHelp" },
    },
  },
  resources: {
    title: "help.resourcesAndPermissions",
    fields: {
      memory: { name: "forms.memoryLimit", description: "help.memoryHelp" },
      pids: { name: "forms.processLimit", description: "help.pidsHelp" },
      logSize: { name: "forms.maxLogFileSize", description: "help.logSizeHelp" },
      logs: { name: "forms.logFilesToKeep", description: "help.logsHelp" },
      capabilities: { name: "forms.linuxCapabilities", description: "help.capabilitiesHelp" },
      readOnly: { name: "forms.readOnlyRootFilesystem", description: "help.readOnlyHelp" },
    },
  },
  mounts: {
    title: "help.storageMounts",
    fields: {
      mountType: { name: "forms.mountType", description: "help.mountTypeHelp" },
      access: { name: "forms.accessMode", description: "help.accessHelp" },
      hostPath: { name: "forms.hostPath", description: "help.hostPathHelp" },
      volume: { name: "forms.namedVolume", description: "help.volumeHelp" },
      containerPath: { name: "forms.containerPath", description: "help.containerPathHelp" },
    },
  },
} as const;

export type SettingsSection = keyof typeof settings;

export function ServiceSettingsHelp({ section }: { section: SettingsSection }) {
  const { t } = useTranslation();
  const { title, fields } = settings[section];
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant="ghost" size="sm" />}>
        <CircleHelp data-icon="inline-start" />
        {t("help.settingsHelp")}
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("help.titleSettingsHelp", { title: t(title) })}</DialogTitle>
        </DialogHeader>
        <dl className="grid gap-4">
          {Object.entries(fields).map(([key, { name, description }]) => (
            <div key={key} className="grid gap-1">
              <dt className="text-sm font-medium">{t(name)}</dt>
              <dd className="wrap-anywhere text-sm text-muted-foreground">{t(description)}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}

export function FieldHelp({
  field,
}: {
  field: "capabilities" | "healthMethod" | "imageDelivery" | "imageProxy";
}) {
  const { t } = useTranslation();

  const { name, description } =
    field === "capabilities"
      ? settings.resources.fields.capabilities
      : field === "healthMethod"
        ? settings.startup.fields.healthMethod
        : field === "imageDelivery"
          ? { name: "workspace.imageDelivery", description: "help.imageDeliveryHelp" }
          : { name: "workspace.imageProxy", description: "help.imageProxyHelp" };
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t("help.aboutName", { name: t(name) })}
          />
        }
      >
        <CircleHelp />
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverTitle>{t(name)}</PopoverTitle>
        <PopoverDescription>{t(description)}</PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
