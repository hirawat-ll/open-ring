# open-ring artwork

The mark is a wide ring tipped toward you, lit green on the inside, where it touches the skin and takes its readings. Always write the name in lowercase with a hyphen: **open-ring**.

<img src="logo.gif" alt="The mark turning from a plain circle into a tilted ring, beside the name open-ring" width="400">

| File | Use |
|---|---|
| `logo.svg`, `logo-dark.svg` | Mark and name together, for light and dark backgrounds |
| `mark.svg`, `mark-dark.svg`, `.png` | The mark alone, from 32 px up |
| `mark-small.svg`, `mark-small-dark.svg` | The mark at 16 to 24 px |
| `mark-mono.svg`, `wordmark.svg` | One colour, taken from the text around it. The mark needs 32 px or more. |
| `banner.png`, `banner-dark.png` | Project header, 1280 by 640. The light one also fits GitHub's social preview. |
| `poster-ring.png`, `poster-day.png` | Posters, 1200 by 1600 |
| `logo.gif`, `demo.gif` | The turning mark, and a tour of the app with made-up data |

Favicons and app icons are in [`public/`](../public).

The light and dark files are not interchangeable: the dark ring disappears on a dark background.

## Colours and type

| | Light | Dark |
|---|---|---|
| Background | `#f7f1e8` | `#1b1a19` |
| Ring | `#3d3a35` | `#c9c0b4` |
| Green | `#007513` | `#0aac23` |
| Text | `#3d3a35` | `#f3ece1` |

The logo and interface use [Familjen Grotesk](https://github.com/Familjen-Sthlm/Familjen-Grotesk). Large headings on the site use [Imbue](https://github.com/Etcetera-Type-Co/Imbue). Both are under the SIL Open Font License.

## Rebuild

```bash
npm run brand
```

This needs Chrome and ffmpeg. If Chrome isn't in the usual macOS place, set `CHROME` to its path. Edit `mark*.svg`, `wordmark.svg` or [`scripts/brand.mjs`](../scripts/brand.mjs); everything else is generated. The app's header has its own copy of the mark in `index.html` and `app/index.html`, and the turning logo has its measurements in the script, so change those too.

The artwork has the same [MIT License](../LICENSE) as the code. It doesn't use aabo's logo or pictures, and please keep it that way.
