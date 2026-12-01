export interface ConsoleDeployment {
  tag: string;
  commit: string;
  state:
    | "waiting"
    | "queued"
    | "building"
    | "built"
    | "failed"
    | "cancelled"
    | "noAccess"
    | "unavailable";
  details: string | null;
}
