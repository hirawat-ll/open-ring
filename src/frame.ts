// The top and bottom shared by the reading pages. The build puts them in place of <!--header--> and <!--footer-->.
const mark = '<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path class="metal" fill-rule="evenodd" d="M12.93 10.15L25.52 4.02A22 28 -26 0 1 50.07 54.35L37.48 60.48A22 28 -26 0 1 12.93 10.15ZM14.91 14.20A17.5 23.5 -26 0 0 35.51 56.44A17.5 23.5 -26 0 0 14.91 14.20Z"/><path class="lit" d="M20.72 15.33A15 21 -26 1 0 38.19 51.16A17.5 23.5 -26 0 1 20.72 15.33Z"/></svg>';

export const header = `<header class="bar wrap">
  <a class="home" href="/">${mark}open-ring</a>
  <nav aria-label="Main"><a href="/rings/">Rings</a><a href="/guides/">Guides</a><a href="/privacy/">Privacy</a></nav>
  <a class="button main" href="/app/">Open the app</a>
</header>`;

export const footer = `<footer class="foot"><div class="wrap">
  <nav aria-label="Footer"><a href="/">Home</a><a href="/rings/">Supported rings</a><a href="/guides/">Guides</a><a href="/privacy/">Privacy</a><a href="https://github.com/hirawat-ll/open-ring">Source code</a></nav>
  <p class="fine">Not a medical device. Don't use it to diagnose or treat anything. Unofficial project, not connected with aabo, boAt or Ultrahuman. Their names belong to their owners.</p>
</div></footer>`;
