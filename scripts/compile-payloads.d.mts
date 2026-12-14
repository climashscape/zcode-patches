/** Type surface of scripts/compile-payloads.mjs for the test helper. */
export function compilePayloads(repoRoot: string): Promise<Map<string, string>>;
export function compileExpression(entryFile: string, repoRoot: string): Promise<string>;
