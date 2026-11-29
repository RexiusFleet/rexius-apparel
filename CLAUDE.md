@AGENTS.md

## Claude Code only

Everything shared is in AGENTS.md, imported above. Don't add shared instructions here.

- **Previewing the page:** open `index.html` by its file address. Don't use the `static` entry in `.claude/launch.json` with the preview tool; it has hung before. Before trying any handler that would write, block `fetch` so nothing reaches the live Supabase project.
- **Worktrees:** Claude Code sessions work in `.claude/worktrees/<name>` on a `claude/<topic>` branch. The git hook setting is shared with the main checkout, so the version stamp works there too.
- **Skills:** each file in `.claude/skills/` is only a pointer to the shared procedure in `.agents/skills/` (AGENTS.md, Shared skills), and runs only when typed (`/project-start` and so on). Edit the procedure there, never here. A session sees them only if its branch includes them, and may need to be a new session.
- **No local Deno:** test Edge Function logic with Node, as AGENTS.md describes.
