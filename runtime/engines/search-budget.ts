let active = false;
/** One native search across all workspaces/providers in this runtime process. */
export function takeEngineSearchSlot() {
  if (active) throw Error("RESOURCE_LIMIT: 原生求解槽已满");
  active = true;
  let released = false;
  return () => {
    if (!released) {
      active = false;
      released = true;
    }
  };
}
