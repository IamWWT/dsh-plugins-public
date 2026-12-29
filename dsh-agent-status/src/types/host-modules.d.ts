declare module '@deepseek-ai/dsh-tools' {

  export type DefineTool = (options: Record<string, unknown>) => unknown
  export function defineTool(options: Record<string, unknown>): unknown
}
