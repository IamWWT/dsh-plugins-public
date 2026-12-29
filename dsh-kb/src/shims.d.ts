declare module '@deepseek-ai/dsh-tools' {
  export function defineTool(options: {
    name: string
    description: string
    parameters: Record<string, unknown>
    output: { schema: unknown; render: (args: unknown, value: string) => unknown[] }
    execute: (args: unknown, exec?: unknown) => Promise<unknown>
    [key: string]: unknown
  }): unknown
}
