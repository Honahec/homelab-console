export interface OperationEntry {
  requestId: string;
  time: string;
  method: string;
  route: string;
  actor?: string;
  project?: string;
  target?: string;
  status: number;
  durationMs: number;
  code?: string;
  permissions?: string;
  diagnosis?: string;
  values?: Record<string, string>;
  run?: number;
  pull?: number;
}

export interface OperationPage {
  entries: OperationEntry[];
  next: string | null;
}

export interface OperationTrace {
  traceId?: string;
  spans: { id: string; name: string; durationMs?: number; status?: string }[];
  truncated?: boolean;
}
