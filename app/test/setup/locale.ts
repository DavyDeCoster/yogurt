// The tests are written in US English ("today", "nov 10", 11/12 as month/day). Code that isn't given a locale falls back
// to the computer's, so on a PC set to Dutch (nl-BE) "today" parsed as Dutch and the search tests failed. LANG doesn't
// change Node's locale on Windows, so the default is pinned here instead; anything that names a locale is unchanged.
// navigator.language is the renderer's regional locale (Search.tsx), which Node also takes from the computer.
Object.defineProperties(navigator, { language: { value: 'en-US' }, languages: { value: ['en-US'] } })
const DateTimeFormat = Intl.DateTimeFormat
Intl.DateTimeFormat = new Proxy(DateTimeFormat, {
  construct: (target, [locales, options]) => new target(locales ?? 'en-US', options),
  apply: (target, _this, [locales, options]) => target(locales ?? 'en-US', options),
})
