---
name: yogurt
description: >-
  Find and read the user's meetings in Yogurt, the meeting notes app on their own computer: notes, summaries, transcripts and calendar details. Use when the user asks what was said or decided in a meeting, wants a meeting found by topic, person or date, or asks about upcoming meetings.
---

# Yogurt

MCP server `yogurt`, started through `npx yogurt-mcp`. The server is inside the Yogurt app on this computer. Meetings are read from the app, not from an online service.

## Workflow

1. Find the meeting: `search` for words in titles, notes and transcripts, or `list_meetings` for the newest (optional `person`, `folder`, `before`). `list_people` and `list_folders` give the names to pass.
2. Read it: `get_meeting` for the user's notes and the summary, `get_transcript` for what was said and by whom.
3. For a question that needs several meetings read and put together, `ask` has Yogurt answer it on the computer with numbered sources. It is slower than `search`.
4. Answer with the meeting's title and date, and quote the transcript when exact words matter.

## When a tool says something is off or missing

- "Yogurt isn't installed": the user downloads it at https://yogurt.so, opens it, then restarts Hermes.
- "connecting AI apps turned off": the user turns on Settings → AI apps → Let AI apps read your meetings, in Yogurt.
- "not change them": changes are a second switch, "Let AI apps make changes". Don't ask for it unless the user wants something changed.

## Changes

Tools that rename, file, edit or trash meetings, or start and stop a recording, work only with that second switch on. Use them only when the user asks. A trashed meeting stays in Yogurt's Trash for 30 days, and `restore_meeting` brings it back.
