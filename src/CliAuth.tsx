import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Check, Copy, LogIn, Terminal } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { Issue } from "./Controls";
import { LanguageSelect } from "./LanguageSelect";

const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const statePattern = /^[A-Za-z0-9._-]{16,128}$/;

function validLoopbackPort(raw: string | null): number | null {
  if (!raw || !/^\d{4,5}$/.test(raw)) return null;
  const port = Number(raw);
  return port >= 1024 && port <= 65535 ? port : null;
}

export function CliAuth({
  login,
  configured,
  checking,
  sessionError,
  params,
}: {
  login: string | null;
  configured: boolean;
  checking: boolean;
  sessionError: unknown;
  params: URLSearchParams;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const codeChallenge = params.get("code_challenge") ?? "";
  const state = params.get("state") ?? "";
  const port = validLoopbackPort(params.get("port"));
  const validRequest = challengePattern.test(codeChallenge) && statePattern.test(state);

  const approve = useMutation({
    mutationFn: () =>
      api<{ code: string; login: string }>(
        "auth/cli/approve",
        { codeChallenge, state },
        null,
      ),
    onSuccess: ({ code }) => {
      if (port) {
        const callback = new URL(`http://127.0.0.1:${port}/callback`);
        callback.searchParams.set("code", code);
        callback.searchParams.set("state", state);
        window.location.assign(callback.href);
      }
    },
  });

  async function copyCode() {
    if (!approve.data?.code) return;
    await navigator.clipboard.writeText(approve.data.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  const returnTo = "/" + (params.toString() ? "?" + params.toString() : "");
  const loginHref = "/api/auth/login?return_to=" + encodeURIComponent(returnTo);

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center p-5">
      <Card>
        <CardHeader>
          <div className="mb-3 flex items-center justify-between gap-3">
            <Terminal className="size-7 text-primary" aria-hidden="true" />
            <LanguageSelect />
          </div>
          <h1 className="font-heading text-2xl leading-snug font-medium">{t("cliAuth.title")}</h1>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!validRequest ? (
            <Alert variant="destructive">
              <AlertDescription>{t("cliAuth.invalidRequest")}</AlertDescription>
            </Alert>
          ) : checking ? (
            <div className="flex items-center gap-2 text-sm">
              <Spinner aria-label={t("app.checkingSignInStatus")} />
              <span>{t("app.checkingSignInStatus")}</span>
            </div>
          ) : !login ? (
            <>
              <p className="text-sm text-muted-foreground">{t("cliAuth.signInPrompt")}</p>
              {configured ? (
                <Button render={<a href={loginHref} />} nativeButton={false}>
                  <LogIn data-icon="inline-start" />
                  {t("app.signInWithGithub")}
                </Button>
              ) : (
                <Alert>
                  <AlertDescription>{t("app.setupRequired")}</AlertDescription>
                </Alert>
              )}
              <Issue error={sessionError} />
            </>
          ) : approve.data ? (
            <div className="flex flex-col gap-3" aria-live="polite">
              <Alert>
                <AlertDescription>
                  {port ? t("cliAuth.redirecting") : t("cliAuth.codeReady")}
                </AlertDescription>
              </Alert>
              <div className="rounded-md border bg-muted/50 p-3">
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  {t("cliAuth.oneTimeCode")}
                </p>
                <code className="block break-all font-mono text-xs select-all">
                  {approve.data.code}
                </code>
              </div>
              <Button type="button" variant="outline" onClick={() => void copyCode()}>
                {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
                {copied ? t("cliAuth.copied") : t("cliAuth.copyCode")}
              </Button>
            </div>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">{t("cliAuth.description")}</p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">{t("cliAuth.account")}</span>
                <Badge variant="outline" className="font-mono">
                  {login}
                </Badge>
              </div>
              <Issue error={approve.error} />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  onClick={() => approve.mutate()}
                  disabled={approve.isPending}
                >
                  {approve.isPending && <Spinner />}
                  {t("cliAuth.authorize")}
                </Button>
                <Button render={<a href="/" />} nativeButton={false} variant="outline">
                  {t("cliAuth.cancel")}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
