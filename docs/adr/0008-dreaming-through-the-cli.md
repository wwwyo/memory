# 0008: Dreaming goes through the CLI, not MCP

Status: accepted (2026-12-05). Changes how a client runs dreaming in [0004](0004-dreaming-run-by-the-client.md) and how the Claude Code plugin dreams in [0005](0005-uses-and-the-claude-code-plugin.md). Who runs dreaming and when stays as 0004 decided.

## Context

Dreaming was a `dream` prompt and four MCP tools (`dream_status`, `dream_begin`, `dream_apply`, `dream_abort`) on the same server as the conversation tools. A conversation never uses them, but every client that connects carries their descriptions and the plan's schema in every turn. The owner does not use them day to day and asked to move them out of MCP into the CLI.

## Decision

- **MCP is for conversations only:** `rg`, `read`, `edit` and MEMORY.md as a resource. No dream prompt and no dream tools, on stdio or HTTP.
- **Dreaming is `memory dream <step>`:**
  - `status`: what a client needs to decide when (JSON). It replaces `memory status`.
  - `begin`: holds the dream and prints the token, the day, the instructions and the material, as text for a model to read; `--json` prints one JSON object that also holds the plan's JSON Schema, for a client that asks its model for structured output.
  - `apply --token <t>`: takes the plan as JSON on stdin or from `--plan <file>`, checks it with the same schema and the same source checks, and prints the result (JSON). A refused plan exits 3 with the reason on stderr, changes nothing, and the dream stays held; any other failure exits 1, so a client retries only a refused plan.
  - `abort --token <t>`: gives the dream up.
- **No dream-only MCP mode.** One way to dream is enough; a second server would be one more thing to keep in step.
- **The plugin's background dream gives the model no tools.** The hook (`hook.mjs dream`, started detached at session start when it is due) runs the loop itself with the CLI: `begin --json`, then Claude Code headless with the instructions as its system prompt, the material on stdin, `--json-schema` with the plan's schema, `--tools ''`, no settings and no MCP servers, then `apply`. A refused plan (exit 3) is judged once more with the reason, then given up; any other failure gives up at once. An unattended model that reads text anyone may have written into the log can now neither call tools nor run commands.
- **The `/memory:dream` skill runs the CLI through Bash** in the owner's session, pre-allowed only for `node "${CLAUDE_PLUGIN_ROOT}/server/memory.mjs" dream *`. Its plan goes in a file (`--plan`), since a heredoc does not match that rule.

## Consequences

- A client that dreamed over MCP must call the CLI instead; it runs on the same machine as the memory, as everything does for now ([0001](0001-local-first.md)). A hosted version will need its own way to dream.
- The background dream depends on Claude Code's `--json-schema` and its `structured_output` answer.
- Writing the plan file in `/memory:dream` may ask the owner once.
