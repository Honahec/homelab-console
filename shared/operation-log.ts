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

export interface TraceSpan {
  id: string;
  name: string;
  parentId?: string;
  service: string;
  startMs?: number;
  durationMs?: number;
  status?: string;
  httpStatus?: number;
  method?: string;
  destination?: string;
  attributes: Record<string, string | number>;
}

export interface OperationTrace {
  traceId?: string;
  spans: TraceSpan[];
  truncated?: boolean;
}
