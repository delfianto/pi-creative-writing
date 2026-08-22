export function toolError(error: unknown) {
  return {
    content: [{ type: "text" as const, text: (error as Error).message }],
    details: {},
    isError: true,
  };
}
