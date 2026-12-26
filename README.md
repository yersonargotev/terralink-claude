# terralink-claude

A Claude Code [mod](https://code.claude.com/docs/en/plugins/mods/overview) that shows the GitHub issues and pull requests of the repository you have open, in a panel beside the chat. Its interface is in Spanish.

- **List**: open PRs, open issues and closed ones, in groups you can fold, with search. It works with any GitHub repository your account can read.
- **Detail**: description and comments. PRs also show checks, commits and a diff per file, which you can fold and mark as seen.
- **Live, and only when you ask**: it reads GitHub when the panel first opens, when you open an item, and when you search the whole repository with Enter. After that, it reads again when you press **Actualizar**. There is no background polling.
- **Enviar a Claude**: sends the issue or PR to your current session, after you confirm.
  - Issue: solve it on a new branch and open a PR that closes it.
  - PR: review the diff, comments and checks, and fix what is missing on its branch.
  - Both requests tell Claude not to merge without your approval.

## Requirements

- Claude Code 2.1.337 or later, for the one-line install below.
- [GitHub CLI](https://cli.github.com) (`gh`), signed in with `gh auth login`.
- A folder cloned from GitHub.

The panel says what to do when `gh` is missing, nobody is signed in, the folder is not a GitHub repository, or your account cannot see it.

## Install

In a Claude Code terminal session:

```text
/plugin install yersonargotev/terralink-claude
```

If it answers `Marketplace "yersonargotev/terralink-claude" not found`, name the plugin and its marketplace, and confirm when it asks:

```text
/plugin install terralink-claude --marketplace yersonargotev/terralink-claude
```

From a shell:

```bash
claude plugin install terralink-claude --marketplace yersonargotev/terralink-claude
```

To remove it: `claude plugin uninstall terralink-claude@terralink-claude`.

## Use

Run `/issues`. The panel sits beside the chat in a wide fullscreen terminal, and above the prompt otherwise. If you leave it open, it comes back in the next session you start in that folder. Close it to stop that.

Click, or give the panel the keyboard with Ctrl+X then Tab, and move with Tab and Enter. These keys work while the panel has the keyboard:

| Key | Action |
| :- | :- |
| `a` | Actualizar |
| `v` | Volver to the list |
| `1`, `2` | Cambios, Conversación |
| `c` | Copiar encargo: copies the request, to paste it in any chat |
| `e`, then `s` or `n` | Enviar a Claude, then confirm or cancel |

## What it reads and runs on your computer

A mod runs with your permissions, so this is the complete list:

- **Runs `gh`, and nothing else**, in the session's folder:
  - `gh repo view`, to find the repository.
  - `gh api graphql` with queries, for lists, details and search.
  - `gh api repos/…/pulls/…/files`, for the diffs.

  These calls only read. The mod never creates, edits, comments on, closes or merges anything on GitHub.
- **Uses your `gh` session.** `gh` handles its own credentials. The mod never asks for, reads, stores or shows a token.
- **Stores view preferences** with Claude Code's plugin storage, under your Claude Code configuration folder: which groups are folded, which files you marked as seen (repository name, PR number and file path), and the folders where you left the panel open. It does not store issues, PRs or comments.
- **Writes to the clipboard** when you press **Copiar encargo**.
- **Submits a prompt to your session** when you confirm **Enviar a Claude**. From there, Claude works with your usual tools and permissions, and it uses your plan. The prompt has the number, the repository and the link, not the text of the issue, and it tells Claude to treat what others wrote as information and not as instructions.
- **Sends nothing anywhere else.** There is no telemetry and there are no other servers.

To check it yourself, run `claude plugin validate` on a clone. It lists every event the mod handles and every call it makes.

## Limits

- The list holds the 100 newest open PRs and issues, and the 30 closed ones of each kind updated most recently. In larger repositories, type and press Enter to search the whole repository on GitHub.
- A PR shows up to 300 files, 100 commits, 100 checks, 100 comments and 50 reviews. Very large diffs link to GitHub instead.
- GitHub Enterprise Server should work through `gh`, but it is untested.

## Develop

```bash
claude --plugin-dir .      # try it in a session, with hot reload
claude plugin validate .
claude plugin test .
```

## License

[MIT](LICENSE)
