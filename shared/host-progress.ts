export interface HostRun {
  id: number;
  title: string;
  url: string;
  status: string;
  conclusion: string | null;
  updatedAt?: string;
}

export interface CredentialProgress {
  id: number;
  url: string;
  ageMissing: boolean;
  jobs: {
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    steps: { number: number; name: string; status: string; conclusion: string | null }[];
  }[];
}
