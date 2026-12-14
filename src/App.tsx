import { useTranslation } from "react-i18next";
import { LanguageSelect } from "./LanguageSelect";
import { lazy, Suspense } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  GitBranch,
  GitPullRequest,
  Layers3,
  History,
  FolderGit2,
  LogIn,
  LogOut,
  Server,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Badge } from "@/components/ui/badge";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { api, projectId, type Project } from "@/lib/api";
import type { Snapshot } from "@/lib/api";
import { cue } from "@/lib/cue";
import type { Host } from "@/lib/cue";
import { Issue } from "./Controls";
import { Changes, Deployments } from "./Activity";

import { ConsoleUpdate } from "./ConsoleUpdate";
import { PrivateDeploymentUpdate } from "./PrivateDeploymentUpdate";
import { navigate, positiveId, useLocationParams } from "./lib/navigation";
import { useDispatchDeployment } from "./lib/deployments";
import { Operations } from "./Operations";
import { Projects } from "./Projects";
import { CliAuth } from "./CliAuth";

const Workspace = lazy(() =>
  import("./Workspace").then(({ Workspace }) => ({ default: Workspace })),
);

const navigation = [
  { key: "servers", label: "app.servers", icon: Server },
  { key: "changes", label: "app.changes", icon: GitPullRequest },
  { key: "deployments", label: "app.deployments", icon: Workflow },
  { key: "operations", label: "operations.title", icon: History },
] as const;

function NavButton({
  page,
  brand = false,
}: {
  page: (typeof navigation)[number];
  brand?: boolean;
}) {
  const { t } = useTranslation();
  const params = useLocationParams();
  const { isMobile, setOpenMobile } = useSidebar();
  const Icon = brand ? Layers3 : page.icon;
  const label = brand ? t("app.name") : t(page.label);
  const current = navigation.find(item => item.key === params.get("page"))?.key ?? "servers";
  const active = !brand && current === page.key;
  for (const key of ["pull", "run", "historyPage"]) params.delete(key);
  params.set("page", page.key);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        size={brand ? "lg" : "default"}
        isActive={active}
        aria-current={active ? "page" : undefined}
        aria-label={label}
        render={<a href={"?" + params} />}
        tooltip={label}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          navigate({ page: page.key, pull: undefined, run: undefined, historyPage: undefined });
          if (isMobile) setOpenMobile(false);
          requestAnimationFrame(() => {
            (document.querySelector<HTMLElement>("main h1") ?? document.getElementById("main-content"))?.focus();
          });
        }}
      >
        <Icon className={brand ? "text-primary" : undefined} />
        <span className={brand ? "font-semibold" : undefined}>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function ConsolePreferences({ projectName }: { projectName: string }) {
  const { state, isMobile } = useSidebar();
  const compact = !isMobile && state === "collapsed";
  return (
    <div className="flex flex-wrap items-center gap-1 group-data-[collapsible=icon]:flex-col">
      <LanguageSelect compact={compact} />
      <ConsoleUpdate projectName={projectName} compact={compact} />
    </div>
  );
}

export default function App() {
  const { t } = useTranslation();
  const params = useLocationParams();
  const page = navigation.find((item) => item.key === params.get("page"))?.key ?? "servers";
  const pull = positiveId(params.get("pull"));
  const setPull = (number?: number) =>
    navigate({ page: "changes", pull: number, run: undefined, historyPage: undefined });
  const pageLabel = t((navigation.find((item) => item.key === page) ?? navigation[0]).label);
  const showingChange = page === "changes" && pull !== undefined;
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () =>
      api<{ login: string | null; configured: boolean; project: Project | null }>("session"),
  });
  const selected = session.data?.project;
  const connected = !!selected && !selected.pending && selected.id === projectId;
  const config = useQuery({
    queryKey: ["config"],
    enabled: Boolean(session.data?.login && connected),
    queryFn: async () => {
      const snapshot = await api<Snapshot>("config");
      return {
        snapshot,
        hosts: await cue<Record<string, Host>>({ action: "inspect", files: snapshot.files }),
      };
    },
  });
  const configuration = config.data;
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: () => api("auth/logout", {}),
    onSuccess: () => {
      location.replace("/");
    },
  });
  const deployment = useDispatchDeployment((id) => {
    navigate({ page: "deployments", run: id, pull: undefined, historyPage: undefined });
  });

  if (params.get("cli_auth") === "1") {
    return (
      <CliAuth
        login={session.data?.login ?? null}
        configured={Boolean(session.data?.configured)}
        checking={session.isPending}
        sessionError={session.error}
        params={params}
      />
    );
  }

  if (!session.data?.login) {
    return (
      <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center p-5">
        <Card>
          <CardHeader>
            <div className="mb-3 flex items-center justify-between gap-3">
              <Layers3 className="size-7 text-primary" aria-hidden="true" />
              <LanguageSelect />
            </div>
            <h1 className="font-heading text-2xl leading-snug font-medium">{t("app.name")}</h1>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {session.isPending && <Spinner aria-label={t("app.checkingSignInStatus")} />}
            {session.data?.configured && (
              <Button render={<a href="/api/auth/login" />} nativeButton={false}>
                <LogIn data-icon="inline-start" />
                {t("app.signInWithGithub")}
              </Button>
            )}
            <Issue error={session.error} />
            {session.data && !session.data.configured && (
              <Alert>
                <AlertDescription>{t("app.setupRequired")}</AlertDescription>
              </Alert>
            )}
            {new URLSearchParams(location.search).has("auth") && (
              <Alert variant="destructive">
                <AlertDescription>{t("app.signInDidNotFinishTryAgain")}</AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!connected)
    return (
      <Projects
        login={session.data.login}
        project={selected ?? null}
        onLogout={() => logout.mutate()}
        logoutError={logout.error}
      />
    );

  return (
    <TooltipProvider>
      <SidebarProvider>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:bg-background focus:px-4 focus:py-3 focus:ring-2 focus:ring-ring"
        >
          {t("app.skipToMain")}
        </a>
        <Sidebar collapsible="icon" role="complementary" aria-label={t("app.name")}>
          <SidebarHeader className="border-b">
            <SidebarMenu>
              <NavButton page={navigation[0]} brand />
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <nav aria-label={t("app.projectNavigation")}>
              <SidebarGroup>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {navigation.map((page) => (
                      <NavButton key={page.key} page={page} />
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </nav>
          </SidebarContent>
          <SidebarFooter>
            <ConsolePreferences projectName={selected.name} />
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  onClick={() => location.assign("/")}
                  tooltip={t("app.switchProject")}
                >
                  <FolderGit2 />
                  <span>{t("app.switchProject")}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  onClick={() => logout.mutate()}
                  disabled={logout.isPending}
                  tooltip={t("app.signOut")}
                >
                  <LogOut />
                  <span>{t("app.signOut")}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset className="min-w-0">
          <header className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <SidebarTrigger />
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem className="hidden sm:inline-flex">{selected.name}</BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden sm:block" />
                  <BreadcrumbItem>
                    {showingChange ? (
                      <BreadcrumbLink
                        render={<button type="button" onClick={() => setPull(undefined)} />}
                        className="cursor-pointer"
                      >
                        {pageLabel}
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage>{pageLabel}</BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                  {showingChange && (
                    <>
                      <BreadcrumbSeparator />
                      <BreadcrumbItem>
                        <BreadcrumbPage>#{pull}</BreadcrumbPage>
                      </BreadcrumbItem>
                    </>
                  )}
                </BreadcrumbList>
              </Breadcrumb>
            </div>
            <div className="ml-auto flex items-center gap-2">
              {config.data && (
                <Badge variant="outline" className="font-mono">
                  <GitBranch data-icon="inline-start" />
                  <span>main</span> <span className="text-muted-foreground">{config.data.snapshot.revision.slice(0, 7)}</span>
                </Badge>
              )}
            </div>
          </header>
          <div id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-4 p-4 sm:p-6 lg:p-8">
            <PrivateDeploymentUpdate project={selected.id} />
            <Issue error={logout.error || deployment.error} />
            {page === "servers" && (
              <>
                {config.isPending && (
                  <div className="flex items-center gap-2 text-sm">
                    <Spinner />
                    {t("app.loadingConfigurationFromGithub")}
                  </div>
                )}
                <Issue error={config.error} />
                {configuration && (
                  <Suspense fallback={<Spinner aria-label={t("app.loadingEditor")} />}>
                    <Workspace
                      {...configuration}
                      onDeploy={(host) => deployment.mutate({ host, revision: configuration.snapshot.revision })}
                      deploying={deployment.isPending}
                      onChange={(number) => {
                        setPull(number);
                        void queryClient.invalidateQueries({ queryKey: ["changes"] });
                      }}
                    />
                  </Suspense>
                )}
              </>
            )}
            {page === "operations" && <Operations />}
            {page === "changes" && (
              <Changes number={pull} onSelect={setPull} revision={config.data?.snapshot.revision} />
            )}
            {page === "deployments" && (
              <Deployments
                revision={config.data?.snapshot.revision}
                onChange={(number) => {
                  setPull(number);
                }}
              />
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
