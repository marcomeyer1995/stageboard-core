# Night review page

A small page on the dev server to review each night's PRs per issue: before/after images side by side,
marking on the images (frame, arrow, numbered pin with text, pen), notes per section, a checklist,
and a decision per open question. Everything is saved automatically and committed to this branch
(about 20 s after the last change).

Open: http://192.168.178.31:8787 (LAN; from outside via a private network such as Tailscale).

## Run

systemd user service `stageboard-night-review` (unit file `review/stageboard-night-review.service`,
copied to `~/.config/systemd/user/`), working directory `~/night-work/reports` (a worktree of the
`night-reports` branch). Logs: `journalctl --user -u stageboard-night-review`.

## Data (per night `<YYYY-MM-DD>/`)

Written by the night run:

- `night.json` - `{ finished, order: [issue numbers], summary: [md lines], questions: [Question] }`
- `<n>/issue.json` - one issue:
  `{ title, status: "pr"|"question"|"too-big"|"skipped", pr, ci: "green"|"red"|"pending", scope?,
     before, after, reproduced?, images: [{ label, before?, after?, compare?, extra?: [{file, label}] }],
     evidence?: [{ label, file }], code?: [md], tested?: md, check?: [md], risks?: [md], next?: [md],
     questions?: [Question] }`
- `Question` - `{ id, text, options: [md], recommendation?: index, why? }`
- Image and text files next to `issue.json`; paths in `issue.json` are relative to `<n>/`.
- Text fields allow `code`, **bold**, [links](https://…) and `#123` issue links.

Written by the page (Marco's review - read these before acting on an issue):

- `<n>/notes.json` - `{ review: "open"|"ok"|"changes"|"rejected", general, sections: {before, after, code,
  tested, check, risks, next, "img:<label>"}, checks: {index: bool}, decisions: {questionId: {choice, comment}},
  marks: {file: [shapes]}, attachments: [{file, caption}] }`. `choice` is the option index;
  `choice === options.length` means "other, see comment".
- `<n>/marked/<image>.png` - the image with Marco's markings burned in.
- `<n>/attachments/*.png` - screenshots Marco added himself.
- `night-notes.json` - `{ general, decisions }` for the night overview.
