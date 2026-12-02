/** Share one in-flight promise per key so HUD clients cannot stampede slow pulls.
 *  Pinned on globalThis so Next/Turbopack duplicate module graphs still share. */

type FlightMap = Map<string, Promise<unknown>>;

function store(): FlightMap {
  const g = globalThis as typeof globalThis & { __westInflight?: FlightMap };
  if (!g.__westInflight) g.__westInflight = new Map();
  return g.__westInflight;
}

export function inflightDedupe<T>(key: string, run: () => Promise<T>): Promise<T> {
  const flights = store();
  const existing = flights.get(key);
  if (existing) return existing as Promise<T>;
  const flight = Promise.resolve()
    .then(run)
    .finally(() => {
      if (flights.get(key) === flight) flights.delete(key);
    });
  flights.set(key, flight);
  return flight;
}

/** Test helper — clear outstanding keys between cases. */
export function resetInflightDedupe() {
  store().clear();
}
