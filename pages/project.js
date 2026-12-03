import '../src/ui/style.css'
import './project.css'
import { applySavedAppearance } from '../src/ui/settings'
applySavedAppearance()
window.addEventListener('pageshow', applySavedAppearance)
window.addEventListener('storage', applySavedAppearance)
matchMedia('(prefers-color-scheme: dark)').addEventListener(
  'change',
  applySavedAppearance,
)
const frame = document.querySelector('#demo')
for (const button of document.querySelectorAll('[data-site]')) {
  button.onclick = () => {
    const site = button.dataset.site
    if (button.getAttribute('aria-pressed') === 'true') return
    const url = 'https://qianyuan1437.github.io/' + site + '/'
    frame.title = site + ' 在线演示'
    frame.src = url
    document.querySelector('#visit').href = url
    for (const option of document.querySelectorAll('[data-site]'))
      option.setAttribute('aria-pressed', option === button)
  }
}
