// Edit by replacement. Snapshots share unchanged rows, never the live joint array.
export function waypointHistory(kin, saved) {
  const { home, lower, upper } = kin
  const valid =
    Array.isArray(saved) &&
    saved.length <= 32 &&
    saved.every(
      (row) =>
        Array.isArray(row) &&
        row.length === home.length &&
        row.every(
          (v, i) => Number.isFinite(v) && v >= lower[i] && v <= upper[i],
        ),
    )
  const initial = valid
    ? saved
    : [
        home.slice(),
        home.map((a, i) => a + 0.12 * (i % 2 ? lower[i] - a : upper[i] - a)),
      ]
  const steps = [initial]
  let index = 0
  return {
    get points() {
      return steps[index]
    },
    get canUndo() {
      return index > 0
    },
    get canRedo() {
      return index < steps.length - 1
    },
    edit(rows) {
      steps.splice(index + 1, Infinity, rows)
      if (steps.length > 51) steps.shift()
      index = steps.length - 1
    },
    undo() {
      if (this.canUndo) index--
    },
    redo() {
      if (this.canRedo) index++
    },
  }
}
