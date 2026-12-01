// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
/** What the worker answers and posts: the stored total. */
export type CounterTotal = { total: number }

declare module 'orca' {
  interface PluginRequests {
    /** The total the worker keeps in storage. */
    'counter.get': { output: CounterTotal }
    /** Adds `by` to the stored total and answers the new total. */
    'counter.add': { input: { by: number }; output: CounterTotal }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after the total changes. */
    'counter.changed': CounterTotal
  }
}
