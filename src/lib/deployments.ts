import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, projectId, type Run } from "./api";

type DeploymentTarget = { host: string; revision: string };

export interface DeploymentSubmission {
  id: number;
  submittedAt: number;
  target?: DeploymentTarget;
}

const submissionsKey = ["deployment-submissions", projectId];
const storageKey = "deployment-submissions:" + projectId;
export const deploymentListKey = ["deployments", "list"] as const;

function readSubmissions(): DeploymentSubmission[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) return saved;
  } catch {
    // Keep tracking submissions in memory if storage is unavailable.
  }
  return [];
}

function saveSubmissions(client: QueryClient, submissions: DeploymentSubmission[]) {
  client.setQueryData(submissionsKey, submissions);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(submissions));
  } catch {
    // The current tab can still show the submission.
  }
}

export function useDeploymentSubmissions() {
  return useQuery({
    queryKey: submissionsKey,
    queryFn: readSubmissions,
    initialData: readSubmissions,
    enabled: false,
    gcTime: Infinity,
  }).data;
}

export function isRecentSubmission({ submittedAt }: DeploymentSubmission) {
  return Date.now() - submittedAt < 30_000;
}

export function recordDeploymentSubmission(client: QueryClient, id: number, target?: DeploymentTarget) {
  const submissions = client.getQueryData<DeploymentSubmission[]>(submissionsKey) ?? readSubmissions();
  saveSubmissions(client, [
    { id, target, submittedAt: Date.now() },
    ...submissions.filter((submission) => submission.id !== id),
  ]);
  void client.invalidateQueries({ queryKey: deploymentListKey });
}

export function reconcileDeploymentSubmissions(client: QueryClient, runs: Run[]) {
  const submissions = client.getQueryData<DeploymentSubmission[]>(submissionsKey);
  if (!submissions?.length) return;
  const listed = new Set(runs.map((run) => run.id));
  const unlisted = submissions.filter((submission) => !listed.has(submission.id));
  if (unlisted.length < submissions.length) saveSubmissions(client, unlisted);
}

export function useDispatchDeployment(onDispatch: (id: number) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (target: DeploymentTarget) => api<{ id: number }>("deployments", target),
    onSuccess: ({ id }, target) => {
      recordDeploymentSubmission(client, id, target);
      onDispatch(id);
    },
  });
}
