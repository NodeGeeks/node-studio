import Module, { type ManifoldToplevel } from 'manifold-3d';

let loading: Promise<ManifoldToplevel> | null = null;
let chain: Promise<unknown> = Promise.resolve();

async function instantiate(): Promise<ManifoldToplevel> {
  const wasm = await Module();
  wasm.setup();
  return wasm;
}

/** Load the manifold-3d WASM module once. Failures stay on the rejected promise until the next attempt. */
export function loadManifold(): Promise<ManifoldToplevel> {
  if (!loading) {
    loading = instantiate().catch((error: unknown) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

/**
 * Run a manifold operation after previous ones finish.
 * The WASM heap is not safe to use from overlapping compiles.
 */
export function withManifold<T>(fn: (wasm: ManifoldToplevel) => T | Promise<T>): Promise<T> {
  const run = chain.then(async () => fn(await loadManifold()));
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
