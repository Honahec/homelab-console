import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";

export type Bindings = {
  [binding: `HOMELAB_ENV_${string}`]: { fetch(input: Request): Promise<Response> } | string | undefined;
  OBSERVABILITY_ACCOUNT_ID?: string;
  OBSERVABILITY_API_TOKEN?: string;
  DOCKERHUB_USERNAME?: string;
  DOCKERHUB_TOKEN?: string;
  GHCR_USERNAME?: string;
  GHCR_TOKEN?: string;
  CONSOLE_REPOSITORY?: string;
  CONSOLE_BRANCH?: string;
  CONSOLE_WORKER_NAME?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
};

export type Session = { token: string; login: string; exp?: number };
export type AuthMode = "cookie" | "bearer";
export type Environment = {
  Bindings: Bindings;
  Variables: {
    session: Session;
    authMode: AuthMode;
    project: Project;
    canWriteProject: boolean;
    diagnosis?: string;
    hostTarget?: string;
  };
};

const sessionName = "homelab_session";
const oauthName = "homelab_oauth";

function cookieOptions(c: Context<Environment>) {
  return {
    httpOnly: true,
    sameSite: "Lax" as const,
    secure: c.req.url.startsWith("https:"),
    path: "/",
  };
}

async function key(env: Bindings) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new Error("Configure a session secret with at least 32 characters");
  }
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.SESSION_SECRET)),
  );
}

async function encrypt(env: Bindings, payload: Record<string, unknown>, lifetime: number) {
  return new EncryptJWT(payload)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setExpirationTime(Math.floor(Date.now() / 1000) + lifetime)
    .encrypt(await key(env));
}

async function decryptToken(env: Bindings, value: string | undefined) {
  if (!value) return undefined;
  try {
    const { payload } = await jwtDecrypt(value, await key(env), {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    return payload;
  } catch {
    return undefined;
  }
}

async function decrypt(c: Context<Environment>, name: string) {
  return decryptToken(c.env, getCookie(c, name));
}

const stateSchema = z.object({
  state: z.string(),
  verifier: z.string(),
  returnTo: z.string().optional(),
});
const sessionSchema = z.object({
  token: z.string(),
  login: z.string(),
  exp: z.number().optional(),
  kind: z.string().optional(),
});
const cliCodeSchema = z.object({
  kind: z.literal("cli_code"),
  token: z.string(),
  login: z.string(),
  sessionExp: z.number().int().positive(),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  state: z.string().min(16).max(128),
});
const cliTokenSchema = z.object({
  kind: z.literal("cli_token"),
  token: z.string(),
  login: z.string(),
  exp: z.number().optional(),
});

export function safeReturnPath(value: string | undefined): string | undefined {
  if (!value || value.length > 2048) return undefined;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return undefined;
  try {
    const parsed = new URL(value, "https://console.invalid");
    if (parsed.origin !== "https://console.invalid") return undefined;
    return parsed.pathname + parsed.search;
  } catch {
    return undefined;
  }
}

export async function setOAuthState(
  c: Context<Environment>,
  state: string,
  verifier: string,
  returnTo?: string,
) {
  const safe = safeReturnPath(returnTo);
  setCookie(
    c,
    oauthName,
    await encrypt(c.env, safe ? { state, verifier, returnTo: safe } : { state, verifier }, 600),
    {
      ...cookieOptions(c),
      maxAge: 600,
    },
  );
}

export async function consumeOAuthState(c: Context<Environment>) {
  const state = stateSchema.safeParse(await decrypt(c, oauthName));
  deleteCookie(c, oauthName, cookieOptions(c));
  return state.data;
}

export async function readSession(c: Context<Environment>): Promise<Session | undefined> {
  const parsed = sessionSchema.safeParse(await decrypt(c, sessionName)).data;
  if (!parsed || (parsed.kind && parsed.kind !== "session")) return undefined;
  return { token: parsed.token, login: parsed.login, exp: parsed.exp };
}

export function bearerToken(c: Context<Environment>): string | undefined {
  const header = c.req.header("Authorization");
  if (!header) return undefined;
  const match = header.match(/^Bearer\s+([^\s]+)$/);
  return match?.[1];
}

export async function readBearerSession(c: Context<Environment>): Promise<Session | undefined> {
  const raw = bearerToken(c);
  if (!raw) return undefined;
  const parsed = cliTokenSchema.safeParse(await decryptToken(c.env, raw)).data;
  if (!parsed) return undefined;
  return { token: parsed.token, login: parsed.login, exp: parsed.exp };
}

export async function createCliCode(
  env: Bindings,
  session: Session,
  challenge: string,
  state: string,
) {
  const now = Math.floor(Date.now() / 1000);
  const sessionExp = session.exp && session.exp > now ? session.exp : now + 28_800;
  return encrypt(
    env,
    {
      kind: "cli_code",
      token: session.token,
      login: session.login,
      sessionExp,
      challenge,
      state,
    },
    120,
  );
}

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function sha256Base64Url(value: string) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  return btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export async function exchangeCliCode(
  env: Bindings,
  code: string,
  codeVerifier: string,
  state: string,
): Promise<{ token: string; login: string; expiresAt: string } | undefined> {
  const parsed = cliCodeSchema.safeParse(await decryptToken(env, code)).data;
  if (!parsed) return undefined;
  if (!constantTimeEqual(parsed.state, state)) return undefined;
  const computed = await sha256Base64Url(codeVerifier);
  if (!constantTimeEqual(computed, parsed.challenge)) return undefined;
  const now = Math.floor(Date.now() / 1000);
  const remaining = parsed.sessionExp - now;
  if (remaining < 30) return undefined;
  const lifetime = Math.min(remaining, 30 * 24 * 60 * 60);
  const token = await encrypt(
    env,
    { kind: "cli_token", token: parsed.token, login: parsed.login },
    lifetime,
  );
  return {
    token,
    login: parsed.login,
    expiresAt: new Date((now + lifetime) * 1000).toISOString(),
  };
}

export async function createSession(c: Context<Environment>, session: Session, lifetime: number) {
  setCookie(c, sessionName, await encrypt(c.env, { token: session.token, login: session.login }, lifetime), {
    ...cookieOptions(c),
    maxAge: lifetime,
  });
}

export function clearSession(c: Context<Environment>) {
  deleteCookie(c, sessionName, cookieOptions(c));
}

export function oauthReady(env: Bindings) {
  return Boolean(
    env.GITHUB_CLIENT_ID &&
    env.GITHUB_CLIENT_SECRET &&
    (env.SESSION_SECRET?.length ?? 0) >= 32,
  );
}

const projectSchema = z.object({
  id: z.string().regex(/^\d+$/),
  name: z.string(),
  login: z.string(),
  pending: z.boolean(),
});
export type Project = z.infer<typeof projectSchema>;

export async function readProject(c: Context<Environment>, login: string) {
  const result = projectSchema.safeParse(await decrypt(c, "homelab_project")).data;
  return result?.login === login ? result : undefined;
}

export async function selectProject(c: Context<Environment>, project: Project) {
  c.set("project", project);
  const lifetime = 30 * 24 * 60 * 60;
  setCookie(c, "homelab_project", await encrypt(c.env, project, lifetime), {
    ...cookieOptions(c), maxAge: lifetime,
  });
}
