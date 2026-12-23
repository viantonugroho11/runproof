export type TestStatus = "passed" | "failed" | "not_run" | "blocked" | "unknown";

export type TestType = "unit" | "integration" | "api" | "e2e" | "custom";

export interface Failure {
  message: string;
  location?: string;
  stack?: string;
  expected?: unknown;
  actual?: unknown;
}

export interface Artifact {
  name: string;
  path: string;
  contentType?: string;
  sizeBytes?: number;
}

export interface TestResult {
  id: string;
  name: string;
  type: TestType;
  status: TestStatus;
  durationMs?: number;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  failures?: Failure[];
  artifacts?: Artifact[];
  /** Passed only after a retry. */
  flaky?: boolean;
}

export interface Evidence {
  kind: string;
  data: unknown;
  timestamp: string;
}
