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

export type Session = { token: string; login: string };
export type Environment = { Bindings: Bindings; Variables: { session: Session; project: Project; canWriteProject: boolean; diagnosis?: string; hostTarget?: string } };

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

async function decrypt(c: Context<Environment>, name: string) {
  const value = getCookie(c, name);
  if (!value) return undefined;
  try {
    const { payload } = await jwtDecrypt(value, await key(c.env), {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    return payload;
  } catch {
    return undefined;
  }
}

const stateSchema = z.object({ state: z.string(), verifier: z.string() });
const sessionSchema = z.object({ token: z.string(), login: z.string() });

export async function setOAuthState(c: Context<Environment>, state: string, verifier: string) {
  setCookie(c, oauthName, await encrypt(c.env, { state, verifier }, 600), {
    ...cookieOptions(c),
    maxAge: 600,
  });
}

export async function consumeOAuthState(c: Context<Environment>) {
  const state = stateSchema.safeParse(await decrypt(c, oauthName));
  deleteCookie(c, oauthName, cookieOptions(c));
  return state.data;
}

export async function readSession(c: Context<Environment>) {
  return sessionSchema.safeParse(await decrypt(c, sessionName)).data;
}

export async function createSession(c: Context<Environment>, session: Session, lifetime: number) {
  setCookie(c, sessionName, await encrypt(c.env, session, lifetime), {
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
