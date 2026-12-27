export function activity(list, filter, clear, empty) {
  const format = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
  const entries = []
  function summary() {
    const item = list.lastElementChild
    const line = document.getElementById('summary')
    line.textContent = item?.lastElementChild.textContent ?? '暂无记录'
    line.classList.toggle(
      'warning',
      item?.classList.contains('warning') ?? false,
    )
  }
  function visible(entry) {
    return filter.value === 'all' || entry.warning
  }
  function row(entry) {
    const item = document.createElement('li'),
      time = document.createElement('time'),
      badge = document.createElement('strong'),
      note = document.createElement('span')
    time.dateTime = entry.when.toISOString()
    time.textContent = format.format(entry.when)
    badge.textContent = entry.warning ? '警告' : '操作'
    item.classList.toggle('warning', entry.warning)
    note.textContent = entry.text
    item.append(time, badge, note)
    return item
  }
  function render() {
    list.replaceChildren(...entries.filter(visible).map(row))
    empty.hidden = !!list.childElementCount
    summary()
  }
  filter.onchange = () => {
    render()
    list.scrollTop = list.scrollHeight
  }
  clear.onclick = () => {
    entries.length = 0
    render()
  }
  render()
  return (text, warning = false, group = '') => {
    if (!text) return
    const pinned = list.scrollHeight - list.scrollTop - list.clientHeight < 12
    const entry = { text, warning, group, when: new Date() }
    const previous = entries.at(-1)
    if (group && previous?.group === group && previous.warning === warning) {
      entries.pop()
      if (visible(previous)) list.lastElementChild?.remove()
    }
    entries.push(entry)
    if (entries.length > 200 && visible(entries.shift()))
      list.firstElementChild?.remove()
    if (visible(entry)) list.append(row(entry))
    empty.hidden = !!list.childElementCount
    summary()
    if (pinned) list.scrollTop = list.scrollHeight
  }
}
