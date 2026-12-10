import type { DeploymentOutcome } from "../../shared/deployment-log";
import { MessageError } from "@/i18n/message-error";
// Capture the repository displayed by this document, including in older open tabs.
export const projectId = new URLSearchParams(location.search).get("project");
export interface Project {
  id: string;
  name: string;
  pending: boolean;
}

export class ApiError extends MessageError {
  readonly status: number;
  readonly requestId?: string;
  constructor(message: string, status: number, code?: string, values?: Record<string, string>, requestId?: string) {
    super(code ? "errors." + code : message ? "" : "api.requestFailed", message, values);
    this.status = status;
    this.requestId = requestId;
  }
}

export async function apiResponse(path: string, body?: unknown, targetId = projectId): Promise<Response> {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(targetId ? { "X-Homelab-Project": targetId } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const result = await response.json();
    throw new ApiError(result.error ?? "", response.status, result.code, result.values, response.headers.get("X-Request-Id") ?? undefined);
  }
  return response;
}

export async function api<T>(path: string, body?: unknown, targetId = projectId): Promise<T> {
  return (await apiResponse(path, body, targetId)).json() as Promise<T>;
}

export interface Snapshot {
  revision: string;
  files: Record<string, string>;
}

export interface Change {
  head: string;
  number: number;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
}

export interface ChangeDetail extends Change {
  canApprove: boolean;
  check: string | null;
  files: { filename: string; patch: string }[];
  reviews: {
    id: number;
    reviewer: string;
    state: string;
    body: string;
    revision: string | null;
    submittedAt: string;
  }[];
}

export interface DeploymentSource {
  title: string;
  manual: boolean;
  // A null host explicitly targets all active hosts.
  host?: string | null;
  batch?: boolean;
  pull?: number;
  consoleChange?: boolean;
}

export interface Run {
  id: number;
  revision: string;
  status: string;
  conclusion: string | null;
  outcome?: DeploymentOutcome;
  createdAt: string;
  attempt: number;
  source: DeploymentSource;
}
