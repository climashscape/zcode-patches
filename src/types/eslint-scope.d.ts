/** Minimal declaration for the CommonJS scope analyser; it ships no types of its own. */
declare module 'eslint-scope' {
  export interface ScopeReference {
    identifier: { name: string };
  }
  export interface Scope {
    through: ScopeReference[];
  }
  export interface ScopeManager {
    globalScope?: Scope;
  }
  export interface AnalyzeOptions {
    ecmaVersion?: number;
    sourceType?: 'script' | 'module';
    ignoreEval?: boolean;
  }
  export function analyze(ast: unknown, options?: AnalyzeOptions): ScopeManager;
}
