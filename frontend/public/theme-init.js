// Sets the light/dark theme before the page is drawn, so it never flashes the wrong colours.
// This is a separate file (not inline in index.html) so a strict Content-Security-Policy can allow it.
(function () {
  var THEME_KEY = 'interview-prep-theme'
  try {
    var saved = localStorage.getItem(THEME_KEY)
    if (saved) {
      document.documentElement.setAttribute('data-theme', saved)
    } else if (
      window.matchMedia('(prefers-color-scheme: light)').matches
    ) {
      document.documentElement.setAttribute('data-theme', 'light')
    } else {
      document.documentElement.setAttribute('data-theme', 'dark')
    }
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark')
  }
})()
