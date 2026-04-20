# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Polaria Tasks — a personal task management app for an AI engineer/trainer juggling multiple client projects, training sessions, and technical development. Also used as a **demo project in live training sessions**, so code clarity and pedagogical structure matter.

## Commands

- `npm run dev` — start Vite dev server (port 5173, auto-opens browser)
- `npm run build` — type-check (`tsc -b`) then production build (`vite build`)
- `npx tsc -b` — type-check only (no lint or test suite configured)

No test framework or linter is set up. Validate changes with `tsc -b`.

## Architecture

**Mono-file SPA.** The entire application lives in `src/App.tsx` (~1050 lines), structured in numbered sections:

1. **Types & constants** — `Task`, `Project`, `Priority`, `TaskType`, `Status` types; metadata maps for labels/colors/icons
2. **Utils** — date arithmetic (`toDayISO`, `addDays`, `startOfWeek`), localStorage helpers, quick-capture parser
3. **Seed data** — default projects (Théâtre IA, BSPE POC, EDC, etc.) and sample tasks
4. **`useTaskStore` hook** — single source of truth, persists to `localStorage` key `polaria.tasks.v1`
5. **Atomic UI components** — `ProjectDot`, `ProjectChip`, `TypeBadge`, `DueBadge`, `TaskCard`
6. **QuickCapture** — input bar with token parsing (`#project 🔴 @demain :type`) and live preview
7. **Sidebar & Header** — navigation, project list with counts, filters, theme toggle
8. **Views** — `TodayView`, `KanbanView` (drag & drop via @dnd-kit/core), `AgendaView` (week grid), `StatsView`
9. **TaskEditor** — modal for editing a task's fields
10. **CommandPalette** — `Ctrl+K` fuzzy search
11. **App root** — wires views, keyboard shortcuts, filtering, export

## Key conventions

- **Palette Polaria**: navy `#1B3A5C`, gold `#C5A55A`. Defined in `tailwind.config.js` as `polaria.navy` / `polaria.gold`. Theme tokens live as CSS variables in `src/index.css` (dark/light mode via `.dark` class on `<html>`).
- **Persistence**: all state in `localStorage` under `polaria.tasks.v1`. Reset via `localStorage.clear()` in browser console.
- **Drag & drop**: uses `@dnd-kit/core` only (not sortable). Columns are droppable zones (id = status), cards use `useDraggable`. Agenda days are also droppable (`day-YYYY-MM-DD`).
- **Quick capture syntax**: `#slug` → project, `🔴`/`🟡`/`🟢` or `!u`/`!i`/`!n` → priority, `@demain`/`@lundi`/`@YYYY-MM-DD` → due date, `:dev`/`:formation`/etc. → type.
- **French UI**: all labels, day names, date formatting are in French.
- **No backend**: purely client-side. No API calls, no auth.
https://todo-app-moetez.netlify.app/