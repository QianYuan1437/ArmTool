// Edit by replacement. Snapshots share unchanged rows, never the live joint array.
export function waypointHistory(kin, snapshot) {
  // v1 stored only the joint rows.
  const saved = Array.isArray(snapshot) ? snapshot : snapshot?.points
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
  const modes = initial
    .slice(1)
    .map((_, i) =>
      valid && Array.isArray(snapshot.modes) && snapshot.modes[i] === 'linear'
        ? 'linear'
        : 'joint',
    )
  const steps = [{ points: initial, modes }]
  let index = 0
  return {
    get points() {
      return steps[index].points
    },
    get modes() {
      return steps[index].modes
    },
    get canUndo() {
      return index > 0
    },
    get canRedo() {
      return index < steps.length - 1
    },
    setMode(i, mode) {
      const modes = this.modes.slice()
      modes[i] = mode
      this.edit(this.points, modes)
    },
    edit(rows, modes) {
      // Replacing a point preserves its adjacent modes. After a deletion,
      // only carry modes for pairs that are still adjacent.
      modes ??= rows.slice(1).map((end, i) => {
        if (rows.length === this.points.length) return this.modes[i]
        const k = this.points.indexOf(rows[i])
        return k >= 0 && this.points[k + 1] === end ? this.modes[k] : 'joint'
      })
      steps.splice(index + 1, Infinity, { points: rows, modes })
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
