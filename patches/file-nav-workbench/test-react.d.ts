declare module 'react' {
  export const act: (callback: () => Promise<void> | void) => Promise<void>;
  export function useState<T>(initial: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void];
  export function useRef<T>(initial: T): { current: T };
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps?: readonly unknown[]): T;
  export function useCallback<T>(callback: T, deps?: readonly unknown[]): T;
  export function createElement(
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ): unknown;
}

declare module 'react-dom/client' {
  export interface Root {
    render(node: unknown): void;
    unmount(): void;
  }
  export function createRoot(container: Element): Root;
}

declare module 'react/jsx-runtime' {
  export const jsx: (type: unknown, props: Record<string, unknown> | null, key?: unknown) => unknown;
  export const jsxs: (type: unknown, props: Record<string, unknown> | null, key?: unknown) => unknown;
}
