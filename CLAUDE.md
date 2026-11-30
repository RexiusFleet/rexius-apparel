@AGENTS.md

## Claude Code only

Everything shared is in AGENTS.md, imported above. Don't add shared instructions here.

- **Previewing the page:** open `index.html` by its file address. Don't use the `static` entry in `.claude/launch.json` with the preview tool; it has hung before. Before trying any handler that would write, block `fetch` so nothing reaches the live Supabase project.
- **Worktrees:** Claude Code sessions work in `.claude/worktrees/<name>` on a `claude/<topic>` branch. The git hook setting is shared with the main checkout, so the version stamp works there too.
- **Skills:** each file in `.claude/skills/` is only a pointer to the shared procedure in `.agents/skills/` (AGENTS.md, Shared skills), and runs only when typed (`/project-start` and so on). Edit the procedure there, never here. A session sees them only if its branch includes them, and may need to be a new session.
- **Settings:** `.claude/settings.json` is part of the repository. It refuses outright the three Supabase commands that would overwrite the shared project (`db push`, `db pull`, `config push`), a force-push, and reading a `.env` file; it makes Claude Code ask before deploying a function, setting a secret, pushing or merging; and it turns off the claude.ai connectors of whichever account is signed in. It backs up AGENTS.md and doesn't replace it: a command can be worded to slip past a pattern, and a connector the desktop app attaches itself may still appear. It takes effect in a new session.
- **No local Deno:** test Edge Function logic with Node, as AGENTS.md describes.
