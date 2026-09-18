export function toolError(error: unknown): never {
  // Agent-core marks thrown tool failures as errors. A returned isError property is
  // not honored by all supported Pi versions and can turn rejected commits into successes.
  throw error instanceof Error ? error : new Error(String(error));
}
